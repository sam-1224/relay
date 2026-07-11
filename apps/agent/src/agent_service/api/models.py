"""Model discovery — lists chat-capable models the configured keys can use.

GET /v1/models queries each provider's list endpoint (cached 10 min) so the
UI dropdown always reflects what the keys actually unlock.
"""

import re
import time
from typing import Any

import httpx
import structlog
from fastapi import APIRouter, Depends

from agent_service.config import get_settings
from agent_service.core.security import get_current_clerk_id

logger = structlog.get_logger()
router = APIRouter(prefix="/v1", tags=["models"])

CACHE_TTL_S = 600.0
_cache: dict[str, list[str]] = {}
_cache_at: float = 0.0

# Snapshot ids (gpt-4o-2024-08-06) and non-chat specialties clutter the UI.
_DATED = re.compile(r"-\d{4}")
_EXCLUDE = ("audio", "realtime", "transcribe", "tts", "search", "image", "embed", "moderation")


def _clean_openai(ids: list[str]) -> list[str]:
    return sorted(
        m
        for m in ids
        if m.startswith(("gpt-4", "gpt-5", "o1", "o3", "o4"))
        and not _DATED.search(m)
        and not any(x in m for x in _EXCLUDE)
    )


async def _openai_models(api_key: str) -> list[str]:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            "https://api.openai.com/v1/models",
            headers={"Authorization": f"Bearer {api_key}"},
        )
        resp.raise_for_status()
        return _clean_openai([m["id"] for m in resp.json().get("data", [])])


async def _gemini_models(api_key: str) -> list[str]:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            "https://generativelanguage.googleapis.com/v1beta/models",
            params={"key": api_key, "pageSize": 100},
        )
        resp.raise_for_status()
        models = resp.json().get("models", [])
        return sorted(
            m["name"].removeprefix("models/")
            for m in models
            if "generateContent" in m.get("supportedGenerationMethods", [])
            and not any(x in m["name"] for x in _EXCLUDE)
        )


async def get_available_models() -> dict[str, list[str]]:
    """Vendor -> model ids. Cached; failures leave that vendor empty."""
    global _cache, _cache_at
    now = time.monotonic()
    if _cache and now - _cache_at < CACHE_TTL_S:
        return dict(_cache)
    settings = get_settings()
    result: dict[str, list[str]] = {"openai": [], "gemini": []}
    if settings.openai_api_key:
        try:
            result["openai"] = await _openai_models(settings.openai_api_key)
        except Exception as exc:
            logger.warning("model_list_failed", vendor="openai", error=str(exc)[:150])
    if settings.google_api_key:
        try:
            result["gemini"] = await _gemini_models(settings.google_api_key)
        except Exception as exc:
            logger.warning("model_list_failed", vendor="gemini", error=str(exc)[:150])
    if result["openai"] or result["gemini"]:
        _cache = result
        _cache_at = now
    return dict(result)


async def is_model_available(model: str) -> bool:
    available = await get_available_models()
    if any(model in ids for ids in available.values()):
        return True
    # Discovery down entirely → loose prefix fallback so the switcher
    # keeps working (router still falls back on a bad model at call time).
    if not available["openai"] and not available["gemini"]:
        return model.startswith(("gpt-", "gemini-", "o1", "o3", "o4"))
    return False


@router.get("/models")
async def list_models(
    clerk_id: str = Depends(get_current_clerk_id),
) -> dict[str, Any]:
    available = await get_available_models()
    return {
        "default": "auto",
        "models": [
            {"id": m, "vendor": vendor}
            for vendor, ids in available.items()
            for m in ids
        ],
    }
