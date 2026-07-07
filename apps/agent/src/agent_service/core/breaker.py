"""Circuit breaker per spec §8: open after 5 failures/60s, half-open probe after 30s."""

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum


class BreakerState(StrEnum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"


@dataclass
class CircuitBreaker:
    name: str
    failure_threshold: int = 5
    window_s: float = 60.0
    recovery_s: float = 30.0

    _failures: list[float] = field(default_factory=list)
    _opened_at: float | None = None
    _clock: Callable[[], float] = time.monotonic  # injectable for tests

    def _now(self) -> float:
        return self._clock()

    @property
    def state(self) -> BreakerState:
        if self._opened_at is None:
            return BreakerState.CLOSED
        if self._now() - self._opened_at >= self.recovery_s:
            return BreakerState.HALF_OPEN
        return BreakerState.OPEN

    def allow(self) -> bool:
        """May a call proceed? HALF_OPEN allows a single probe."""
        return self.state != BreakerState.OPEN

    def record_success(self) -> None:
        self._failures.clear()
        self._opened_at = None

    def record_failure(self) -> None:
        now = self._now()
        if self.state == BreakerState.HALF_OPEN:
            # Failed probe: re-open, restart recovery clock.
            self._opened_at = now
            return
        self._failures = [t for t in self._failures if now - t < self.window_s]
        self._failures.append(now)
        if len(self._failures) >= self.failure_threshold:
            self._opened_at = now
