"""Provider adapters: OpenAI + Google Gemini normalized to neutral types (F1)."""

import json
import uuid
from collections.abc import Awaitable, Callable
from typing import Any, Protocol

from agent_service.config import get_settings
from agent_service.llm.types import LLMError, LLMResponse, Message, ToolCall, ToolSpec

# Cost per 1M tokens (input, output) USD — for cost_usd tracking (G5).
MODEL_COSTS: dict[str, tuple[float, float]] = {
    "gpt-4o-mini": (0.15, 0.60),
    "gpt-4o": (2.50, 10.00),
    "gpt-4-turbo": (10.00, 30.00),
    "gpt-4.1": (2.00, 8.00),
    "gpt-4.1-mini": (0.40, 1.60),
    "gpt-4.1-nano": (0.10, 0.40),
    "gpt-5": (1.25, 10.00),
    "gpt-5-mini": (0.25, 2.00),
    "gpt-5-nano": (0.05, 0.40),
    "gpt-5-chat-latest": (1.25, 10.00),
    "o1": (15.00, 60.00),
    "o3": (2.00, 8.00),
    "o4-mini": (1.10, 4.40),
    "gemini-2.5-flash": (0.15, 0.60),
    "gemini-2.5-pro": (1.25, 10.00),
}

# Rough family defaults so unknown/new snapshots still estimate cost instead
# of logging $0 (which silently understates spend on the usage dashboard).
_FAMILY_FALLBACK: tuple[tuple[str, tuple[float, float]], ...] = (
    ("nano", (0.10, 0.40)),
    ("mini", (0.40, 1.60)),
    ("gpt-5", (1.25, 10.00)),
    ("gpt-4.1", (2.00, 8.00)),
    ("gpt-4o", (2.50, 10.00)),
    ("gpt-4", (10.00, 30.00)),
    ("gemini", (0.30, 1.20)),
    ("o1", (15.00, 60.00)),
    ("o3", (2.00, 8.00)),
    ("o4", (1.10, 4.40)),
)


def _rate(model: str) -> tuple[float, float]:
    if model in MODEL_COSTS:
        return MODEL_COSTS[model]
    for needle, rate in _FAMILY_FALLBACK:
        if needle in model:
            return rate
    return (0.0, 0.0)


def cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    inp, out = _rate(model)
    return (input_tokens * inp + output_tokens * out) / 1_000_000


OnDelta = Callable[[str], Awaitable[None]]


class Provider(Protocol):
    name: str
    model: str

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolSpec],
        on_delta: OnDelta | None = None,
    ) -> LLMResponse: ...


class OpenAIProvider:
    name = "openai"

    # gpt-4o over -mini: eval run showed mini drops citation markers and
    # misreads tool output (64% vs 85% gate). ~2k tokens/task ⇒ ~$0.01,
    # still well under the $0.03/task budget (G5).
    def __init__(self, model: str = "gpt-4o") -> None:
        self.model = model
        self._client: Any = None

    def _get_client(self) -> Any:
        if self._client is None:
            from openai import AsyncOpenAI

            settings = get_settings()
            self._client = AsyncOpenAI(
                api_key=settings.openai_api_key, timeout=settings.llm_timeout_s
            )
        return self._client

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolSpec],
        on_delta: OnDelta | None = None,
    ) -> LLMResponse:
        payload_messages: list[dict[str, Any]] = []
        for m in messages:
            entry: dict[str, Any] = {"role": m.role, "content": m.content}
            if m.tool_calls:
                entry["tool_calls"] = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {"name": tc.name, "arguments": json.dumps(tc.arguments)},
                    }
                    for tc in m.tool_calls
                ]
            if m.tool_call_id:
                entry["tool_call_id"] = m.tool_call_id
            payload_messages.append(entry)

        payload_tools = [
            {
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters,
                },
            }
            for t in tools
        ]

        try:
            stream = await self._get_client().chat.completions.create(
                model=self.model,
                messages=payload_messages,
                tools=payload_tools or None,
                stream=True,
                stream_options={"include_usage": True},
            )
            content_parts: list[str] = []
            # Streaming tool calls arrive as fragments keyed by index.
            tool_frags: dict[int, dict[str, str]] = {}
            input_tokens = output_tokens = 0
            async for chunk in stream:
                if chunk.usage is not None:
                    input_tokens = chunk.usage.prompt_tokens
                    output_tokens = chunk.usage.completion_tokens
                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta
                if delta is None:
                    continue
                if delta.content:
                    content_parts.append(delta.content)
                    if on_delta is not None:
                        await on_delta(delta.content)
                for tc in delta.tool_calls or []:
                    frag = tool_frags.setdefault(tc.index, {"id": "", "name": "", "args": ""})
                    if tc.id:
                        frag["id"] = tc.id
                    if tc.function is not None:
                        if tc.function.name:
                            frag["name"] += tc.function.name
                        if tc.function.arguments:
                            frag["args"] += tc.function.arguments
        except Exception as exc:
            raise LLMError(f"openai: {exc}") from exc

        tool_calls = [
            ToolCall(
                id=frag["id"] or f"call_{idx}",
                name=frag["name"],
                arguments=json.loads(frag["args"] or "{}"),
            )
            for idx, frag in sorted(tool_frags.items())
        ]
        return LLMResponse(
            message=Message(
                role="assistant", content="".join(content_parts), tool_calls=tool_calls
            ),
            model=self.model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
        )


class GeminiProvider:
    name = "gemini"

    def __init__(self, model: str = "gemini-2.5-flash") -> None:
        self.model = model
        self._client: Any = None

    def _get_client(self) -> Any:
        if self._client is None:
            from google import genai

            settings = get_settings()
            self._client = genai.Client(api_key=settings.google_api_key)
        return self._client

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolSpec],
        on_delta: OnDelta | None = None,
    ) -> LLMResponse:
        from google.genai import types as gt

        system_text = "\n".join(m.content for m in messages if m.role == "system")
        contents: list[Any] = []
        for m in messages:
            if m.role == "system":
                continue
            if m.role == "user":
                contents.append(gt.Content(role="user", parts=[gt.Part.from_text(text=m.content)]))
            elif m.role == "assistant":
                parts = []
                if m.content:
                    parts.append(gt.Part.from_text(text=m.content))
                for tc in m.tool_calls:
                    parts.append(gt.Part.from_function_call(name=tc.name, args=tc.arguments))
                contents.append(gt.Content(role="model", parts=parts))
            elif m.role == "tool":
                # Gemini matches function responses by name; recover it from the id
                # we minted as "name:uuid" when normalizing the call.
                fn_name = (m.tool_call_id or "").split(":", 1)[0]
                contents.append(
                    gt.Content(
                        role="user",
                        parts=[
                            gt.Part.from_function_response(
                                name=fn_name, response={"result": m.content}
                            )
                        ],
                    )
                )

        gemini_tools: list[Any] | None = (
            [
                gt.Tool(
                    function_declarations=[
                        gt.FunctionDeclaration(
                            name=t.name,
                            description=t.description,
                            parameters=t.parameters,  # type: ignore[arg-type]  # dict accepted at runtime
                        )
                        for t in tools
                    ]
                )
            ]
            if tools
            else None
        )

        config = gt.GenerateContentConfig(
            system_instruction=system_text or None, tools=gemini_tools
        )
        client = self._get_client()

        tool_calls: list[ToolCall] = []
        text_parts: list[str] = []
        input_tokens = output_tokens = 0

        def _consume_parts(candidate: Any) -> str:
            """Collect tool calls + return this chunk's text delta."""
            delta = ""
            if candidate and candidate.content and candidate.content.parts:
                for part in candidate.content.parts:
                    if part.function_call:
                        tool_calls.append(
                            ToolCall(
                                id=f"{part.function_call.name}:{uuid.uuid4().hex[:8]}",
                                name=part.function_call.name or "",
                                arguments=dict(part.function_call.args or {}),
                            )
                        )
                    elif part.text:
                        delta += part.text
            return delta

        try:
            if on_delta is not None:
                stream = await client.aio.models.generate_content_stream(
                    model=self.model, contents=contents, config=config
                )
                async for chunk in stream:
                    candidate = chunk.candidates[0] if chunk.candidates else None
                    delta = _consume_parts(candidate)
                    if delta:
                        text_parts.append(delta)
                        await on_delta(delta)
                    if chunk.usage_metadata is not None:
                        input_tokens = chunk.usage_metadata.prompt_token_count or 0
                        output_tokens = chunk.usage_metadata.candidates_token_count or 0
            else:
                resp = await client.aio.models.generate_content(
                    model=self.model, contents=contents, config=config
                )
                candidate = resp.candidates[0] if resp.candidates else None
                text_parts.append(_consume_parts(candidate))
                usage = resp.usage_metadata
                if usage:
                    input_tokens = usage.prompt_token_count or 0
                    output_tokens = usage.candidates_token_count or 0
        except Exception as exc:
            raise LLMError(f"gemini: {exc}") from exc

        return LLMResponse(
            message=Message(role="assistant", content="".join(text_parts), tool_calls=tool_calls),
            model=self.model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
        )
