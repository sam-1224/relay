import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from agent_service import __version__
from agent_service.api.documents import router as documents_router
from agent_service.api.health import router as health_router
from agent_service.api.models import router as models_router
from agent_service.api.tasks import router as tasks_router
from agent_service.api.threads import router as threads_router
from agent_service.config import get_settings
from agent_service.core.logging import configure_logging
from agent_service.core.middleware import RequestIdMiddleware
from agent_service.core.problems import register_problem_handlers

KEEPALIVE_INTERVAL_S = 60.0
MCP_REFRESH_INTERVAL_S = 60.0


async def _mcp_refresh_loop() -> None:
    """Re-probe MCP servers on a timer so health self-corrects without a task.

    A cold boot can mark web-search/github down (first `uv` venv build exceeds
    the discovery timeout); without this loop the degraded banner would show
    stale until the user runs a task."""
    from agent_service.mcp_registry import get_registry

    while True:
        await asyncio.sleep(MCP_REFRESH_INTERVAL_S)
        try:
            await get_registry().refresh()
        except Exception:
            pass  # /v1/status reflects it; next tick retries


async def _keepalive() -> None:
    """Ping DB + Redis every minute so cloud free-tier connections never go
    cold — otherwise the first readyz probe after idle pays a full TLS
    reconnect, blows its 2 s budget, and the status pill flaps to degraded."""
    from agent_service.core.redis_client import get_redis
    from agent_service.db.session import get_engine

    while True:
        await asyncio.sleep(KEEPALIVE_INTERVAL_S)
        try:
            async with get_engine().connect() as conn:
                await conn.execute(text("SELECT 1"))
        except Exception:
            pass  # readyz reports it; keepalive just retries next tick
        try:
            await get_redis().ping()
        except Exception:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    configure_logging()
    # Tool discovery at startup (spec §4); failures are non-fatal — the
    # registry marks servers unhealthy and the agent prompt adapts (F3).
    from agent_service.mcp_registry import get_registry

    try:
        await get_registry().refresh()
    except Exception:
        pass
    from agent_service.core.retry_worker import retry_worker_loop

    keepalive_task = asyncio.create_task(_keepalive())
    retry_task = asyncio.create_task(retry_worker_loop())  # F2
    mcp_refresh_task = asyncio.create_task(_mcp_refresh_loop())
    yield
    for task in (keepalive_task, retry_task, mcp_refresh_task):
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Relay Agent Service",
        version=__version__,
        lifespan=lifespan,
        docs_url="/docs" if settings.environment == "development" else None,
    )

    app.add_middleware(RequestIdMiddleware)
    # rstrip: browsers send Origin with no trailing slash; a slash in the env
    # value silently breaks the exact-match CORS check.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.app_origin.rstrip("/")],
        allow_credentials=True,
        allow_methods=["GET", "POST"],
        allow_headers=["authorization", "content-type", "x-request-id"],
    )

    register_problem_handlers(app)
    app.include_router(health_router)
    app.include_router(tasks_router)
    app.include_router(documents_router)
    app.include_router(threads_router)
    app.include_router(models_router)
    return app


app = create_app()
