from agent_service.core.breaker import BreakerState, CircuitBreaker


class FakeClock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def make(clock: FakeClock) -> CircuitBreaker:
    return CircuitBreaker(name="test", _clock=clock)


def test_starts_closed() -> None:
    b = make(FakeClock())
    assert b.state == BreakerState.CLOSED
    assert b.allow()


def test_opens_after_threshold_failures() -> None:
    clock = FakeClock()
    b = make(clock)
    for _ in range(5):
        b.record_failure()
    assert b.state == BreakerState.OPEN
    assert not b.allow()


def test_failures_outside_window_ignored() -> None:
    clock = FakeClock()
    b = make(clock)
    for _ in range(4):
        b.record_failure()
    clock.t += 61  # window expires
    b.record_failure()
    assert b.state == BreakerState.CLOSED


def test_half_open_after_recovery() -> None:
    clock = FakeClock()
    b = make(clock)
    for _ in range(5):
        b.record_failure()
    clock.t += 30
    assert b.state == BreakerState.HALF_OPEN
    assert b.allow()  # probe allowed


def test_half_open_probe_success_closes() -> None:
    clock = FakeClock()
    b = make(clock)
    for _ in range(5):
        b.record_failure()
    clock.t += 30
    b.record_success()
    assert b.state == BreakerState.CLOSED


def test_half_open_probe_failure_reopens() -> None:
    clock = FakeClock()
    b = make(clock)
    for _ in range(5):
        b.record_failure()
    clock.t += 30
    assert b.state == BreakerState.HALF_OPEN
    b.record_failure()
    assert b.state == BreakerState.OPEN
    clock.t += 29
    assert b.state == BreakerState.OPEN  # recovery clock restarted
    clock.t += 1
    assert b.state == BreakerState.HALF_OPEN


def test_success_resets() -> None:
    clock = FakeClock()
    b = make(clock)
    for _ in range(4):
        b.record_failure()
    b.record_success()
    for _ in range(4):
        b.record_failure()
    assert b.state == BreakerState.CLOSED
