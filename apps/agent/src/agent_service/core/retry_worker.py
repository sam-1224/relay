"""F2 retry worker: re-runs queued tasks when LLM providers come back.

A task lands in `queued` when every provider was down mid-run. This worker
scans every 2 minutes and re-runs queued tasks; after 30 minutes a task is
marked failed with an honest message.

Fresh tasks are also briefly `queued` (between POST and their runner picking
them up) — the GRACE_S window keeps the worker's hands off those.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import structlog
from sqlalchemy import select

from agent_service.db.models import Task, User
from agent_service.db.session import get_session_factory

logger = structlog.get_logger()

SCAN_INTERVAL_S = 120.0  # spec F2: retry every 2 min
MAX_AGE_MIN = 30  # spec F2: give up after 30 min
GRACE_S = 90  # ignore tasks newer than this (their own runner owns them)


async def retry_queued_tasks_once() -> int:
    """One scan pass. Returns number of tasks re-dispatched. Testable unit."""
    from agent_service.api.tasks import _run_task

    factory = get_session_factory()
    now = datetime.now(UTC)
    redispatched = 0

    async with factory() as session:
        result = await session.execute(
            select(Task, User.clerk_id)
            .join(User, User.id == Task.user_id)
            .where(Task.status == "queued", Task.created_at < now - timedelta(seconds=GRACE_S))
        )
        rows = list(result.all())

    for task, clerk_id in rows:
        age = now - task.created_at
        if age > timedelta(minutes=MAX_AGE_MIN):
            async with factory() as session:
                stale = await session.get(Task, task.id)
                if stale is not None and stale.status == "queued":
                    stale.status = "failed"
                    stale.answer = (
                        "AI providers stayed unavailable for 30 minutes, so this "
                        "task was cancelled. Please try again."
                    )
                    await session.commit()
            logger.warning("retry_worker_gave_up", task_id=str(task.id))
            continue

        logger.info("retry_worker_redispatch", task_id=str(task.id))
        asyncio.create_task(
            _run_task(
                uuid.UUID(str(task.id)),
                clerk_id,
                task.prompt,
                str(task.user_id),
                thread_id=task.thread_id,  # keep thread-scoped context on retry
            )
        )
        redispatched += 1

    return redispatched


async def retry_worker_loop() -> None:
    while True:
        await asyncio.sleep(SCAN_INTERVAL_S)
        try:
            await retry_queued_tasks_once()
        except Exception:
            logger.exception("retry_worker_scan_failed")
