"""Monthly quota from usage_ledger (source of truth, spec §5) + rate limiting.

Rate limit: Redis token bucket 10 tasks/min per user; Redis down → in-memory
per-instance limiter at a conservative 5/min (F5). Quota check always hits
Postgres — correct even when Redis is gone.
"""

import time
from datetime import UTC, datetime

import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from agent_service.db.models import UsageLedger, User

logger = structlog.get_logger()

PLAN_QUOTAS = {"free": 20, "pro": 500}

RATE_LIMIT_PER_MIN = 10
FALLBACK_RATE_LIMIT_PER_MIN = 5  # in-memory fallback is per-instance, so stricter


def current_period() -> str:
    return datetime.now(UTC).strftime("%Y-%m")


def quota_for(plan: str) -> int:
    return PLAN_QUOTAS.get(plan, PLAN_QUOTAS["free"])


async def tasks_used_this_month(session: AsyncSession, user: User) -> int:
    result = await session.execute(
        select(func.count())
        .select_from(UsageLedger)
        .where(UsageLedger.user_id == user.id, UsageLedger.period_month == current_period())
    )
    return int(result.scalar_one())


async def check_quota(session: AsyncSession, user: User) -> tuple[bool, int, int]:
    """Returns (allowed, used, quota)."""
    used = await tasks_used_this_month(session, user)
    quota = quota_for(user.plan)
    return used < quota, used, quota


class InMemoryRateLimiter:
    """Sliding-window fallback limiter (F5). Per-instance, conservative."""

    def __init__(self, per_minute: int = FALLBACK_RATE_LIMIT_PER_MIN) -> None:
        self.per_minute = per_minute
        self._hits: dict[str, list[float]] = {}

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        hits = [t for t in self._hits.get(key, []) if now - t < 60]
        if len(hits) >= self.per_minute:
            self._hits[key] = hits
            return False
        hits.append(now)
        self._hits[key] = hits
        return True


_fallback_limiter = InMemoryRateLimiter()


async def check_rate_limit(clerk_id: str) -> bool:
    """Redis token bucket; falls back to in-memory on any Redis failure."""
    import redis.asyncio as aioredis

    from agent_service.config import get_settings

    settings = get_settings()
    key = f"rl:{clerk_id}:{int(time.time() // 60)}"
    client: aioredis.Redis = aioredis.from_url(
        settings.redis_url, socket_connect_timeout=settings.redis_timeout_s
    )
    try:
        count = await client.incr(key)
        if count == 1:
            await client.expire(key, 60)
        return int(count) <= RATE_LIMIT_PER_MIN
    except Exception as exc:
        logger.warning("redis_rate_limit_fallback", error=str(exc))
        return _fallback_limiter.allow(clerk_id)
    finally:
        try:
            await client.aclose()
        except Exception:
            pass
