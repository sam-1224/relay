"""Task endpoints (spec §6): create, stream (SSE), fetch, usage."""

import asyncio
import json
import uuid
from typing import Any

import structlog
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from agent_service.agent.loop import AgentRun
from agent_service.core.problems import ProblemException, QuotaExceededError
from agent_service.core.quota import (
    check_quota,
    check_rate_limit,
    current_period,
    quota_for,
    tasks_used_this_month,
)
from agent_service.core.security import get_current_clerk_id
from agent_service.db.models import Task, TaskStep, UsageLedger, User
from agent_service.db.session import get_db, get_session_factory
from agent_service.llm.router import get_router
from agent_service.mcp_registry import get_registry

logger = structlog.get_logger()
router = APIRouter(prefix="/v1", tags=["tasks"])

# Global backpressure (spec §8): max 3 concurrent per user, 20 global.
_global_semaphore = asyncio.Semaphore(20)
_user_running: dict[str, int] = {}
MAX_CONCURRENT_PER_USER = 3

# Conversation memory: prior turns injected into each run.
HISTORY_TURNS = 3
HISTORY_ANSWER_CHARS = 1500

# Live token relay: task_id -> subscriber queues. Deltas are ephemeral —
# never persisted; reconnects just miss them and get the final answer.
_live_subscribers: dict[uuid.UUID, list[asyncio.Queue[str | None]]] = {}


def _broadcast_delta(task_id: uuid.UUID, token: str | None) -> None:
    for queue in _live_subscribers.get(task_id, []):
        queue.put_nowait(token)


class CreateTaskRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=8000)
    doc_ids: list[str] | None = None
    task_id: uuid.UUID | None = None  # client-generated for idempotency (§8)
    thread_id: uuid.UUID | None = None  # chat session this task belongs to
    model: str | None = None  # optional model override (allowlisted)


class CreateTaskResponse(BaseModel):
    task_id: uuid.UUID


async def get_or_create_user(session: AsyncSession, clerk_id: str) -> User:
    result = await session.execute(select(User).where(User.clerk_id == clerk_id))
    user = result.scalar_one_or_none()
    if user is None:
        user = User(clerk_id=clerk_id, email="", plan="free")
        session.add(user)
        await session.commit()
        await session.refresh(user)
    return user


@router.post("/tasks", status_code=202)
async def create_task(
    body: CreateTaskRequest,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> CreateTaskResponse:
    user = await get_or_create_user(session, clerk_id)

    if not await check_rate_limit(clerk_id):
        raise ProblemException(
            status_code=429,
            title="Rate limit exceeded",
            detail="Max 10 tasks per minute. Slow down a little.",
        )

    allowed, used, quota = await check_quota(session, user)
    if not allowed:
        raise QuotaExceededError(tasks_used=used, quota=quota)

    if _user_running.get(clerk_id, 0) >= MAX_CONCURRENT_PER_USER:
        raise ProblemException(
            status_code=429,
            title="Too many concurrent tasks",
            detail=f"Max {MAX_CONCURRENT_PER_USER} tasks running at once.",
        )

    # Idempotency: client may supply the UUID; re-POST returns the same task.
    task_id = body.task_id or uuid.uuid4()
    existing = await session.get(Task, task_id)
    if existing is not None:
        if existing.user_id != user.id:
            raise ProblemException(status_code=409, title="Task ID conflict")
        return CreateTaskResponse(task_id=task_id)

    # Thread handling: verify ownership, bump recency, auto-title on first task.
    thread_id = body.thread_id
    if thread_id is not None:
        from datetime import UTC, datetime

        from agent_service.db.models import Thread

        thread = await session.get(Thread, thread_id)
        if thread is None or thread.user_id != user.id:
            raise ProblemException(status_code=404, title="Thread not found")
        thread.updated_at = datetime.now(UTC)
        if thread.title == "New chat":
            thread.title = body.prompt[:80]

    task = Task(
        id=task_id, user_id=user.id, thread_id=thread_id, prompt=body.prompt, status="queued"
    )
    session.add(task)
    # Ledger row reserves quota immediately (source of truth, §5).
    session.add(
        UsageLedger(
            user_id=user.id,
            task_id=task_id,
            tokens=0,
            cost_usd=0.0,
            period_month=current_period(),
        )
    )
    await session.commit()

    from agent_service.api.models import is_model_available

    model = body.model if body.model and await is_model_available(body.model) else None
    asyncio.create_task(
        _run_task(task_id, clerk_id, body.prompt, str(user.id), thread_id=thread_id, model=model)
    )
    return CreateTaskResponse(task_id=task_id)


async def _run_task(
    task_id: uuid.UUID,
    clerk_id: str,
    prompt: str,
    user_id: str,
    thread_id: uuid.UUID | None = None,
    model: str | None = None,
) -> None:
    """Background execution; steps persist as they happen so SSE can replay."""
    factory = get_session_factory()
    _user_running[clerk_id] = _user_running.get(clerk_id, 0) + 1
    try:
        async with _global_semaphore:
            async with factory() as session:
                task = await session.get(Task, task_id)
                if task is None:
                    return
                task.status = "running"
                await session.commit()

            # Registry health is kept current by the background refresh loop
            # (main._mcp_refresh_loop) — no per-task refresh, which used to
            # spawn 3 MCP subprocess probes and delay the first streamed token.
            registry = get_registry()

            # Conversation context: prior completed turns, oldest first, so
            # follow-ups like "refine it" resolve. Scoped to the thread when
            # one exists (ChatGPT-style sessions); user-wide otherwise.
            async with factory() as session:
                history_query = select(Task).where(
                    Task.user_id == uuid.UUID(user_id),
                    Task.id != task_id,
                    Task.status.in_(("done", "degraded")),
                    Task.answer.is_not(None),
                )
                if thread_id is not None:
                    history_query = history_query.where(Task.thread_id == thread_id)
                history_result = await session.execute(
                    history_query.order_by(Task.created_at.desc()).limit(HISTORY_TURNS)
                )
                history = [
                    (t.prompt, (t.answer or "")[:HISTORY_ANSWER_CHARS])
                    for t in reversed(list(history_result.scalars()))
                ]

            run = AgentRun(
                prompt=prompt,
                router=get_router(model),
                registry=registry,
                user_id=user_id,
                history=history,
            )

            import time as _time

            started = _time.perf_counter()
            async for event in run.events():
                if event.type == "answer_delta":
                    _broadcast_delta(task_id, event.content)
                    continue
                async with factory() as session:
                    session.add(
                        TaskStep(
                            task_id=task_id,
                            seq=event.seq,
                            type=event.type,
                            tool_name=event.tool_name,
                            input=event.input,
                            output=event.output
                            if event.output is not None
                            else ({"text": event.content} if event.content else None),
                            latency_ms=event.latency_ms,
                        )
                    )
                    await session.commit()

            duration_ms = int((_time.perf_counter() - started) * 1000)
            result = run.result
            async with factory() as session:
                task = await session.get(Task, task_id)
                if task is None:
                    return
                if result is None:
                    task.status = "failed"
                else:
                    task.status = result.status
                    task.answer = result.answer
                    task.model_used = result.model_used
                    task.fallback_used = result.fallback_used
                    task.total_tokens = result.total_tokens
                    task.cost_usd = result.cost_usd
                task.duration_ms = duration_ms
                # Update the ledger row with real usage.
                ledger_result = await session.execute(
                    select(UsageLedger).where(UsageLedger.task_id == task_id)
                )
                ledger = ledger_result.scalar_one_or_none()
                if ledger is not None and result is not None:
                    ledger.tokens = result.total_tokens
                    ledger.cost_usd = result.cost_usd
                await session.commit()
    except Exception:
        logger.exception("task_run_crashed", task_id=str(task_id))
        async with factory() as session:
            task = await session.get(Task, task_id)
            if task is not None:
                task.status = "failed"
                await session.commit()
    finally:
        _user_running[clerk_id] = max(0, _user_running.get(clerk_id, 1) - 1)


def _step_to_sse(step: TaskStep) -> dict[str, Any]:
    return {
        "id": str(step.seq),
        "event": step.type,
        "data": json.dumps(
            {
                "seq": step.seq,
                "type": step.type,
                "tool_name": step.tool_name,
                "input": step.input,
                "output": step.output,
                "latency_ms": step.latency_ms,
            }
        ),
    }


@router.get("/tasks/{task_id}/stream")
async def stream_task(
    task_id: uuid.UUID,
    request: Request,
    clerk_id: str = Depends(get_current_clerk_id),
) -> EventSourceResponse:
    """SSE stream of task steps. Supports Last-Event-ID replay (F11) by
    polling task_steps — steps are persisted as they happen."""
    factory = get_session_factory()

    async with factory() as session:
        user = await get_or_create_user(session, clerk_id)
        task = await session.get(Task, task_id)
        if task is None or task.user_id != user.id:
            raise ProblemException(status_code=404, title="Task not found")

    last_id_header = request.headers.get("last-event-id")
    start_after = int(last_id_header) if last_id_header and last_id_header.isdigit() else 0

    # Subscribe to live token deltas for the duration of this stream.
    delta_queue: asyncio.Queue[str | None] = asyncio.Queue()
    _live_subscribers.setdefault(task_id, []).append(delta_queue)

    def _unsubscribe() -> None:
        subscribers = _live_subscribers.get(task_id, [])
        if delta_queue in subscribers:
            subscribers.remove(delta_queue)
        if not subscribers:
            _live_subscribers.pop(task_id, None)

    async def event_generator() -> Any:
        last_seq = start_after
        try:
            while True:
                if await request.is_disconnected():
                    return
                # Flush any live tokens first — smooth typing beats polling lag.
                while not delta_queue.empty():
                    token = delta_queue.get_nowait()
                    if token:
                        yield {"event": "answer_delta", "data": json.dumps({"text": token})}
                async with factory() as session:
                    steps_result = await session.execute(
                        select(TaskStep)
                        .where(TaskStep.task_id == task_id, TaskStep.seq > last_seq)
                        .order_by(TaskStep.seq)
                    )
                    steps = list(steps_result.scalars())
                    task = await session.get(Task, task_id)
                for step in steps:
                    last_seq = step.seq
                    yield _step_to_sse(step)
                # Terminal states — plus provider-down requeue (F2), which has
                # an answer explaining the retry (fresh queued tasks have none).
                if task is not None and (
                    task.status in ("done", "failed", "degraded")
                    or (task.status == "queued" and task.answer)
                ):
                    yield {
                        "id": str(last_seq + 1),
                        "event": "task_complete",
                        "data": json.dumps(
                            {
                                "status": task.status,
                                "answer": task.answer,
                                "model_used": task.model_used,
                                "fallback_used": task.fallback_used,
                                "cost_usd": task.cost_usd,
                                "duration_ms": task.duration_ms,
                            }
                        ),
                    }
                    return
                # Short poll, woken early by any live token.
                try:
                    token = await asyncio.wait_for(delta_queue.get(), timeout=0.4)
                    if token:
                        yield {"event": "answer_delta", "data": json.dumps({"text": token})}
                except TimeoutError:
                    pass
        finally:
            _unsubscribe()

    return EventSourceResponse(event_generator(), ping=10)


@router.get("/tasks/{task_id}")
async def get_task(
    task_id: uuid.UUID,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    user = await get_or_create_user(session, clerk_id)
    task = await session.get(Task, task_id)
    if task is None or task.user_id != user.id:
        raise ProblemException(status_code=404, title="Task not found")
    steps_result = await session.execute(
        select(TaskStep).where(TaskStep.task_id == task_id).order_by(TaskStep.seq)
    )
    return {
        "id": str(task.id),
        "prompt": task.prompt,
        "status": task.status,
        "answer": task.answer,
        "model_used": task.model_used,
        "fallback_used": task.fallback_used,
        "total_tokens": task.total_tokens,
        "cost_usd": task.cost_usd,
        "duration_ms": task.duration_ms,
        "created_at": task.created_at.isoformat(),
        "steps": [
            {
                "seq": s.seq,
                "type": s.type,
                "tool_name": s.tool_name,
                "input": s.input,
                "output": s.output,
                "latency_ms": s.latency_ms,
            }
            for s in steps_result.scalars()
        ],
    }


@router.get("/usage")
async def get_usage(
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from sqlalchemy import func as sa_func

    user = await get_or_create_user(session, clerk_id)
    used = await tasks_used_this_month(session, user)
    cost_result = await session.execute(
        select(sa_func.coalesce(sa_func.sum(UsageLedger.cost_usd), 0.0)).where(
            UsageLedger.user_id == user.id,
            UsageLedger.period_month == current_period(),
        )
    )
    return {
        "tasks_used": used,
        "quota": quota_for(user.plan),
        "cost_month": float(cost_result.scalar_one()),
        "plan": user.plan,
    }


@router.get("/usage/details")
async def get_usage_details(
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Dashboard data (spec §7 screen 4): 30-day daily aggregates + recent tasks."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import case
    from sqlalchemy import func as sa_func

    user = await get_or_create_user(session, clerk_id)
    since = datetime.now(UTC) - timedelta(days=30)

    day = sa_func.date_trunc("day", Task.created_at)
    daily_result = await session.execute(
        select(
            day.label("day"),
            sa_func.count().label("tasks"),
            sa_func.coalesce(sa_func.sum(Task.cost_usd), 0.0).label("cost"),
            sa_func.coalesce(sa_func.avg(Task.duration_ms), 0.0).label("avg_ms"),
            sa_func.sum(case((Task.status == "done", 1), else_=0)).label("done"),
        )
        .where(Task.user_id == user.id, Task.created_at >= since)
        .group_by(day)
        .order_by(day)
    )
    daily = [
        {
            "day": row.day.strftime("%Y-%m-%d"),
            "tasks": int(row.tasks),
            "cost_usd": float(row.cost),
            "avg_latency_ms": int(row.avg_ms),
            "done": int(row.done or 0),
        }
        for row in daily_result
    ]

    recent_result = await session.execute(
        select(Task).where(Task.user_id == user.id).order_by(Task.created_at.desc()).limit(20)
    )
    recent = [
        {
            "id": str(t.id),
            "prompt": t.prompt[:120],
            "status": t.status,
            "model_used": t.model_used,
            "fallback_used": t.fallback_used,
            "total_tokens": t.total_tokens,
            "cost_usd": t.cost_usd,
            "duration_ms": t.duration_ms,
            "created_at": t.created_at.isoformat(),
        }
        for t in recent_result.scalars()
    ]

    total = sum(d["tasks"] for d in daily)
    done_total = sum(d["done"] for d in daily)
    latencies = [d["avg_latency_ms"] for d in daily if d["avg_latency_ms"] > 0]
    return {
        "daily": daily,
        "recent": recent,
        "summary": {
            "tasks_30d": total,
            "cost_30d": round(sum(d["cost_usd"] for d in daily), 6),
            "avg_latency_ms": int(sum(latencies) / len(latencies)) if latencies else 0,
            "success_rate": round(done_total / total, 3) if total else 1.0,
        },
    }
