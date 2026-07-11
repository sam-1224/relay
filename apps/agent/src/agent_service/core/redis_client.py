"""Shared Redis client — one connection pool per process.

Health checks and rate limiting previously opened a fresh TLS connection
per call; against Upstash that handshake alone can exceed the 500 ms
budget, making the status pill flap to degraded whenever the app idled.
"""

import redis.asyncio as aioredis

from agent_service.config import get_settings

_client: aioredis.Redis | None = None


def get_redis() -> aioredis.Redis:
    global _client
    if _client is None:
        settings = get_settings()
        _client = aioredis.from_url(
            settings.redis_url,
            socket_connect_timeout=2.0,  # TLS handshake headroom (readyz budget caps at 2 s)
            socket_timeout=settings.redis_timeout_s,  # per-op budget stays 500 ms (spec §8)
            health_check_interval=30,
        )
    return _client


async def close_redis() -> None:
    global _client
    if _client is not None:
        try:
            await _client.aclose()
        except Exception:
            pass
        _client = None
