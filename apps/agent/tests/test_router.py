import pytest

from agent_service.llm.router import LLMRouter
from agent_service.llm.types import (
    AllProvidersDownError,
    LLMError,
    LLMResponse,
    Message,
)


class FakeProvider:
    def __init__(self, name: str, fail: bool = False) -> None:
        self.name = name
        self.model = f"{name}-model"
        self.fail = fail
        self.calls = 0

    async def chat(self, messages, tools):  # type: ignore[no-untyped-def]
        self.calls += 1
        if self.fail:
            raise LLMError(f"{self.name} down")
        return LLMResponse(
            message=Message(role="assistant", content=f"hi from {self.name}"),
            model=self.model,
            input_tokens=10,
            output_tokens=5,
        )


async def test_primary_used_when_healthy() -> None:
    primary, fallback = FakeProvider("openai"), FakeProvider("gemini")
    router = LLMRouter([primary, fallback])
    result = await router.chat([Message(role="user", content="hi")], [])
    assert result.provider_name == "openai"
    assert not result.fallback_used
    assert fallback.calls == 0


async def test_fallback_on_primary_failure() -> None:
    primary, fallback = FakeProvider("openai", fail=True), FakeProvider("gemini")
    router = LLMRouter([primary, fallback])
    result = await router.chat([Message(role="user", content="hi")], [])
    assert result.provider_name == "gemini"
    assert result.fallback_used


async def test_all_down_raises() -> None:
    router = LLMRouter([FakeProvider("openai", fail=True), FakeProvider("gemini", fail=True)])
    with pytest.raises(AllProvidersDownError):
        await router.chat([Message(role="user", content="hi")], [])


async def test_breaker_opens_and_skips_primary() -> None:
    primary, fallback = FakeProvider("openai", fail=True), FakeProvider("gemini")
    router = LLMRouter([primary, fallback])
    for _ in range(5):
        await router.chat([Message(role="user", content="hi")], [])
    assert primary.calls == 5
    # Breaker now open: primary skipped entirely.
    await router.chat([Message(role="user", content="hi")], [])
    assert primary.calls == 5


async def test_any_available() -> None:
    router = LLMRouter([FakeProvider("openai", fail=True)])
    assert router.any_available()
    for _ in range(5):
        with pytest.raises(AllProvidersDownError):
            await router.chat([Message(role="user", content="hi")], [])
    assert not router.any_available()
