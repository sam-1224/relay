from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from agent_service import __version__
from agent_service.api.health import router as health_router
from agent_service.config import get_settings
from agent_service.core.logging import configure_logging
from agent_service.core.middleware import RequestIdMiddleware
from agent_service.core.problems import register_problem_handlers


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    configure_logging()
    yield
    # Graceful shutdown hooks (in-flight task draining) land in week 2.


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Relay Agent Service",
        version=__version__,
        lifespan=lifespan,
        docs_url="/docs" if settings.environment == "development" else None,
    )

    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.app_origin],
        allow_credentials=True,
        allow_methods=["GET", "POST"],
        allow_headers=["authorization", "content-type", "x-request-id"],
    )

    register_problem_handlers(app)
    app.include_router(health_router)
    return app


app = create_app()
