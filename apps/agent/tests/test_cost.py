from agent_service.llm.providers import cost_usd


def test_known_model_priced() -> None:
    # gpt-4o: $2.50/1M in, $10/1M out
    assert cost_usd("gpt-4o", 1_000_000, 0) == 2.50
    assert cost_usd("gpt-4o", 0, 1_000_000) == 10.00


def test_gpt5_family_priced() -> None:
    assert cost_usd("gpt-5", 1_000_000, 0) == 1.25
    assert cost_usd("gpt-5-mini", 1_000_000, 0) == 0.25


def test_unknown_snapshot_falls_back_to_family_not_zero() -> None:
    # A dated snapshot we don't list explicitly must still estimate > 0.
    c = cost_usd("gpt-5-2025-08-07", 1_000_000, 1_000_000)
    assert c > 0
    # matches the gpt-5 family rate (1.25 + 10.00)
    assert c == 11.25


def test_truly_unknown_is_zero() -> None:
    assert cost_usd("some-random-model", 1_000_000, 1_000_000) == 0.0
