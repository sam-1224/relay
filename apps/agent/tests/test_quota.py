from agent_service.core.quota import (
    InMemoryRateLimiter,
    current_period,
    quota_for,
)


def test_quota_for_plans() -> None:
    assert quota_for("free") == 20
    assert quota_for("pro") == 500
    assert quota_for("weird") == 20


def test_current_period_format() -> None:
    period = current_period()
    assert len(period) == 7 and period[4] == "-"


def test_in_memory_limiter_blocks_after_limit() -> None:
    limiter = InMemoryRateLimiter(per_minute=3)
    assert all(limiter.allow("u1") for _ in range(3))
    assert not limiter.allow("u1")
    # Different user unaffected.
    assert limiter.allow("u2")
