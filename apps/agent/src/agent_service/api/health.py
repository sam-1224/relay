"""Liveness + readiness endpoints (spec §6/§8).

/healthz — process up, always 200 if alive.
/readyz  — per-component checks (DB, Redis, >=1 LLM key, >=1 MCP server),
           2 s budget each, result cached 10 s.
/v1/status — public component map for the UI status pill.
"""

import asyncio
import time
from typing import Any, Literal

from fastapi import APIRouter, Response
from sqlalchemy import text

from agent_service.config import get_settings
from agent_service.db.session import get_engine

router = APIRouter()

ComponentState = Literal["ok", "down", "not_configured"]

_cache: dict[str, Any] = {}
_cache_at: float = 0.0


async def _check_db() -> ComponentState:
    try:
        engine = get_engine()
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return "ok"
    except Exception:
        return "down"


async def _check_redis() -> ComponentState:
    from agent_service.core.redis_client import get_redis

    try:
        await get_redis().ping()
        return "ok"
    except Exception:
        return "down"


async def _check_llm() -> ComponentState:
    # Week 1: presence of at least one provider key. Week 2 adds breaker state.
    settings = get_settings()
    if settings.openai_api_key or settings.google_api_key:
        return "ok"
    return "not_configured"


async def _check_mcp() -> ComponentState:
    from agent_service.mcp_registry import get_registry

    registry = get_registry()
    if not registry.configs:
        return "not_configured"
    if any(registry.health.values()):
        return "ok"
    # Configured but nothing discovered yet (or all probes failed).
    settings = get_settings()
    if not settings.tavily_api_key:
        return "not_configured"
    return "down"


async def _run_check(name: str, coro: Any) -> tuple[str, ComponentState]:
    settings = get_settings()
    try:
        result = await asyncio.wait_for(coro, timeout=settings.readyz_check_timeout_s)
        return name, result
    except TimeoutError:
        return name, "down"


async def get_component_map() -> dict[str, ComponentState]:
    global _cache, _cache_at
    settings = get_settings()
    now = time.monotonic()
    if _cache and now - _cache_at < settings.readyz_cache_ttl_s:
        return dict(_cache)

    results = await asyncio.gather(
        _run_check("database", _check_db()),
        _run_check("redis", _check_redis()),
        _run_check("llm", _check_llm()),
        _run_check("mcp", _check_mcp()),
    )
    component_map: dict[str, ComponentState] = dict(results)
    _cache = component_map
    _cache_at = now
    return dict(component_map)


def _is_ready(components: dict[str, ComponentState]) -> bool:
    # Hard requirements: DB up. Redis has an in-memory fallback (F5),
    # LLM/MCP may be unconfigured in week 1 — degraded, not dead.
    return components["database"] == "ok"


@router.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "alive"}


@router.get("/readyz")
async def readyz(response: Response) -> dict[str, Any]:
    components = await get_component_map()
    ready = _is_ready(components)
    response.status_code = 200 if ready else 503
    return {"status": "ready" if ready else "not_ready", "components": components}


@router.get("/v1/status")
async def public_status() -> dict[str, Any]:
    from agent_service.mcp_registry import get_registry

    components = await get_component_map()
    # Per-capability MCP states (drives the "web search unavailable" banner).
    capabilities = get_registry().server_states()
    if all(v == "ok" for v in components.values()):
        overall = "operational"
    elif components["database"] != "ok":
        overall = "outage"
    else:
        overall = "degraded"
    return {"status": overall, "components": components, "capabilities": capabilities}
