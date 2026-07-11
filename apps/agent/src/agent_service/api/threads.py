"""Chat thread endpoints — sessions with their own history (ChatGPT-style)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from agent_service.api.tasks import get_or_create_user
from agent_service.core.problems import ProblemException
from agent_service.core.security import get_current_clerk_id
from agent_service.db.models import Task, Thread
from agent_service.db.session import get_db

router = APIRouter(prefix="/v1", tags=["threads"])


class CreateThreadRequest(BaseModel):
    title: str = Field(default="New chat", max_length=120)


def _thread_json(t: Thread) -> dict[str, Any]:
    return {
        "id": str(t.id),
        "title": t.title,
        "created_at": t.created_at.isoformat(),
        "updated_at": t.updated_at.isoformat(),
    }


@router.post("/threads", status_code=201)
async def create_thread(
    body: CreateThreadRequest,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    user = await get_or_create_user(session, clerk_id)
    thread = Thread(user_id=user.id, title=body.title[:120] or "New chat")
    session.add(thread)
    await session.commit()
    await session.refresh(thread)
    return _thread_json(thread)


@router.get("/threads")
async def list_threads(
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    user = await get_or_create_user(session, clerk_id)
    result = await session.execute(
        select(Thread).where(Thread.user_id == user.id).order_by(Thread.updated_at.desc()).limit(50)
    )
    return [_thread_json(t) for t in result.scalars()]


@router.get("/threads/{thread_id}/tasks")
async def thread_tasks(
    thread_id: uuid.UUID,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Messages of one thread, oldest first — rebuilds the chat on open."""
    user = await get_or_create_user(session, clerk_id)
    thread = await session.get(Thread, thread_id)
    if thread is None or thread.user_id != user.id:
        raise ProblemException(status_code=404, title="Thread not found")
    result = await session.execute(
        select(Task).where(Task.thread_id == thread_id).order_by(Task.created_at)
    )
    return [
        {
            "id": str(t.id),
            "prompt": t.prompt,
            "status": t.status,
            "answer": t.answer,
            "fallback_used": t.fallback_used,
            "created_at": t.created_at.isoformat(),
        }
        for t in result.scalars()
    ]


@router.delete("/threads/{thread_id}", status_code=204)
async def delete_thread(
    thread_id: uuid.UUID,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> None:
    user = await get_or_create_user(session, clerk_id)
    thread = await session.get(Thread, thread_id)
    if thread is None or thread.user_id != user.id:
        raise ProblemException(status_code=404, title="Thread not found")
    await session.delete(thread)
    await session.commit()
