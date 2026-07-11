"""Provider adapters: OpenAI + Google Gemini normalized to neutral types (F1)."""

import json
import uuid
from typing import Any, Protocol

from agent_service.config import get_settings
from agent_service.llm.types import LLMError, LLMResponse, Message, ToolCall, ToolSpec

# Cost per 1M tokens (input, output) — used for cost_usd tracking (G5).
MODEL_COSTS: dict[str, tuple[float, float]] = {
    "gpt-4o-mini": (0.15, 0.60),
    "gpt-4o": (2.50, 10.00),
    "gemini-2.5-flash": (0.15, 0.60),
}


def cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    inp, out = MODEL_COSTS.get(model, (0.0, 0.0))
    return (input_tokens * inp + output_tokens * out) / 1_000_000


class Provider(Protocol):
    name: str
    model: str

    async def chat(self, messages: list[Message], tools: list[ToolSpec]) -> LLMResponse: ...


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

    async def chat(self, messages: list[Message], tools: list[ToolSpec]) -> LLMResponse:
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
            resp = await self._get_client().chat.completions.create(
                model=self.model,
                messages=payload_messages,
                tools=payload_tools or None,
            )
        except Exception as exc:
            raise LLMError(f"openai: {exc}") from exc

        choice = resp.choices[0].message
        tool_calls = [
            ToolCall(
                id=tc.id,
                name=tc.function.name,
                arguments=json.loads(tc.function.arguments or "{}"),
            )
            for tc in (choice.tool_calls or [])
        ]
        usage = resp.usage
        return LLMResponse(
            message=Message(role="assistant", content=choice.content or "", tool_calls=tool_calls),
            model=self.model,
            input_tokens=usage.prompt_tokens if usage else 0,
            output_tokens=usage.completion_tokens if usage else 0,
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

    async def chat(self, messages: list[Message], tools: list[ToolSpec]) -> LLMResponse:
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

        try:
            resp = await self._get_client().aio.models.generate_content(
                model=self.model,
                contents=contents,
                config=gt.GenerateContentConfig(
                    system_instruction=system_text or None, tools=gemini_tools
                ),
            )
        except Exception as exc:
            raise LLMError(f"gemini: {exc}") from exc

        tool_calls: list[ToolCall] = []
        text_parts: list[str] = []
        candidate = resp.candidates[0] if resp.candidates else None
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
                    text_parts.append(part.text)

        usage = resp.usage_metadata
        return LLMResponse(
            message=Message(role="assistant", content="".join(text_parts), tool_calls=tool_calls),
            model=self.model,
            input_tokens=(usage.prompt_token_count or 0) if usage else 0,
            output_tokens=(usage.candidates_token_count or 0) if usage else 0,
        )
