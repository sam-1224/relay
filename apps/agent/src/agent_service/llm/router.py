"""LLM router: fallback chain with per-provider circuit breakers (F1/F2)."""

from dataclasses import dataclass
from typing import Any

import structlog

from agent_service.core.breaker import CircuitBreaker
from agent_service.llm.providers import GeminiProvider, OpenAIProvider, Provider
from agent_service.llm.types import (
    AllProvidersDownError,
    LLMError,
    LLMResponse,
    Message,
    ToolSpec,
)

logger = structlog.get_logger()


@dataclass
class RoutedResponse:
    response: LLMResponse
    provider_name: str
    fallback_used: bool


class LLMRouter:
    def __init__(self, providers: list[Provider] | None = None) -> None:
        self.providers: list[Provider] = providers if providers is not None else []
        self.breakers: dict[str, CircuitBreaker] = {}

    def _breaker(self, name: str) -> CircuitBreaker:
        if name not in self.breakers:
            self.breakers[name] = CircuitBreaker(name=name)
        return self.breakers[name]

    def any_available(self) -> bool:
        return any(self._breaker(p.name).allow() for p in self.providers)

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolSpec],
        on_delta: Any = None,
    ) -> RoutedResponse:
        import inspect

        errors: list[str] = []
        for idx, provider in enumerate(self.providers):
            breaker = self._breaker(provider.name)
            if not breaker.allow():
                errors.append(f"{provider.name}: breaker open")
                continue
            try:
                # Streaming callback only for providers that support it —
                # signature check keeps simple test doubles working.
                if (
                    on_delta is not None
                    and "on_delta" in inspect.signature(provider.chat).parameters
                ):
                    response = await provider.chat(messages, tools, on_delta=on_delta)
                else:
                    response = await provider.chat(messages, tools)
                breaker.record_success()
                return RoutedResponse(
                    response=response,
                    provider_name=provider.name,
                    fallback_used=idx > 0,
                )
            except LLMError as exc:
                breaker.record_failure()
                errors.append(str(exc))
                logger.warning("llm_provider_failed", provider=provider.name, error=str(exc))
        raise AllProvidersDownError("; ".join(errors) or "no providers configured")


_router: LLMRouter | None = None


def vendor_of(model: str) -> str:
    return "gemini" if model.startswith("gemini") else "openai"


def get_router(model: str | None = None) -> LLMRouter:
    """Default chain per spec §3: OpenAI primary → Gemini fallback.

    With `model`, that model's provider leads the chain (the rest stay as
    fallback — breaker semantics unchanged). Availability is validated at
    the API layer against live provider model lists.
    """
    from agent_service.config import get_settings

    settings = get_settings()

    if model:
        providers: list[Provider] = []
        if vendor_of(model) == "openai" and settings.openai_api_key:
            providers.append(OpenAIProvider(model=model))
            if settings.google_api_key:
                providers.append(GeminiProvider())
        elif vendor_of(model) == "gemini" and settings.google_api_key:
            providers.append(GeminiProvider(model=model))
            if settings.openai_api_key:
                providers.append(OpenAIProvider())
        if providers:
            return LLMRouter(providers)

    global _router
    if _router is None:
        providers = []
        if settings.openai_api_key:
            providers.append(OpenAIProvider())
        if settings.google_api_key:
            providers.append(GeminiProvider())
        _router = LLMRouter(providers)
    return _router
