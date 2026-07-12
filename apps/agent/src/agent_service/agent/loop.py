"""Agent ReAct loop (spec §4): plan → call tools → observe → synthesize.

Yields StepEvents as it runs so the API layer can stream them via SSE and
persist them to task_steps. Hard caps: max 8 iterations, 25k token budget
(F8) — on breach, stops and produces a partial answer with explanation.

Implemented as an explicit async loop rather than a LangGraph StateGraph:
the graph here is a straight plan→act cycle with two exits, and an explicit
loop keeps step streaming, token accounting, and cap handling readable.
ADR-001 records LangGraph as the option if the flow grows real branches.
"""

import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Literal

import structlog

from agent_service.agent.prompts import build_system_prompt
from agent_service.config import get_settings
from agent_service.llm.router import LLMRouter
from agent_service.llm.types import AllProvidersDownError, Message, ToolSpec
from agent_service.mcp_registry import MCPRegistry

logger = structlog.get_logger()

StepType = Literal["thinking", "tool_call", "tool_result", "answer", "answer_delta"]


@dataclass
class StepEvent:
    seq: int
    type: StepType
    content: str = ""
    tool_name: str | None = None
    input: dict[str, Any] | None = None
    output: dict[str, Any] | None = None
    latency_ms: int | None = None


@dataclass
class RunResult:
    answer: str
    status: Literal["done", "degraded", "failed", "queued"]
    model_used: str
    fallback_used: bool
    total_tokens: int
    cost_usd: float


@dataclass
class AgentRun:
    """One task execution. Iterate events(); read result after."""

    prompt: str
    router: LLMRouter
    registry: MCPRegistry
    user_id: str = ""  # authenticated user's DB id — injected into scoped tools
    # Prior (prompt, answer) turns, oldest first — gives follow-ups like
    # "refine it" something to refer to. Kept short; answers pre-trimmed.
    history: list[tuple[str, str]] = field(default_factory=list)
    result: RunResult | None = None
    _seq: int = field(default=0, init=False)

    def _next_seq(self) -> int:
        self._seq += 1
        return self._seq

    async def _chat_streaming(
        self, messages: list[Message], tools: list[ToolSpec]
    ) -> AsyncIterator[Any]:
        """Run router.chat concurrently, yielding answer_delta StepEvents as
        tokens arrive; the final yield is the RoutedResponse itself."""
        import asyncio

        queue: asyncio.Queue[str | None] = asyncio.Queue()

        async def on_delta(text: str) -> None:
            await queue.put(text)

        chat_task = asyncio.create_task(self.router.chat(messages, tools, on_delta=on_delta))
        try:
            while True:
                if chat_task.done() and queue.empty():
                    break
                try:
                    token = await asyncio.wait_for(queue.get(), timeout=0.1)
                except TimeoutError:
                    continue
                if token:
                    # seq 0: deltas are ephemeral — never persisted, never replayed.
                    yield StepEvent(seq=0, type="answer_delta", content=token)
        finally:
            if not chat_task.done():
                chat_task.cancel()
        yield await chat_task

    async def events(self) -> AsyncIterator[StepEvent]:
        from agent_service.llm.providers import cost_usd as calc_cost

        settings = get_settings()
        tools = self.registry.healthy_tools()
        unavailable = self.registry.unhealthy_servers()

        messages: list[Message] = [Message(role="system", content=build_system_prompt(unavailable))]
        for prev_prompt, prev_answer in self.history:
            messages.append(Message(role="user", content=prev_prompt))
            messages.append(Message(role="assistant", content=prev_answer))
        messages.append(Message(role="user", content=self.prompt))

        total_tokens = 0
        total_cost = 0.0
        model_used = ""
        fallback_used = False
        degraded_reason = ""

        for _ in range(settings.max_iterations):
            try:
                routed = None
                async for item in self._chat_streaming(messages, tools):
                    if isinstance(item, StepEvent):
                        yield item
                    else:
                        routed = item
                assert routed is not None
            except AllProvidersDownError as exc:
                # F2: task goes back to queued; the retry worker re-runs it
                # every 2 min for up to 30 min.
                logger.error("all_providers_down", error=str(exc))
                self.result = RunResult(
                    answer="All AI providers are temporarily unavailable. "
                    "Your task is queued and will retry automatically.",
                    status="queued",
                    model_used="",
                    fallback_used=True,
                    total_tokens=total_tokens,
                    cost_usd=total_cost,
                )
                return

            response = routed.response
            model_used = response.model
            fallback_used = fallback_used or routed.fallback_used
            total_tokens += response.total_tokens
            total_cost += calc_cost(response.model, response.input_tokens, response.output_tokens)
            messages.append(response.message)

            if not response.message.tool_calls:
                # Final answer.
                yield StepEvent(
                    seq=self._next_seq(), type="answer", content=response.message.content
                )
                self.result = RunResult(
                    answer=response.message.content,
                    status="degraded" if degraded_reason else "done",
                    model_used=model_used,
                    fallback_used=fallback_used,
                    total_tokens=total_tokens,
                    cost_usd=total_cost,
                )
                return

            if response.message.content:
                yield StepEvent(
                    seq=self._next_seq(), type="thinking", content=response.message.content
                )

            for tool_call in response.message.tool_calls:
                yield StepEvent(
                    seq=self._next_seq(),
                    type="tool_call",
                    tool_name=tool_call.name,
                    input=tool_call.arguments,
                )
                start = time.perf_counter()
                try:
                    raw = await self.registry.call_tool(
                        tool_call.name,
                        tool_call.arguments,
                        context={"user_id": self.user_id},
                    )
                    output_text = raw
                    ok = True
                except Exception as exc:
                    output_text = f"Tool failed: {exc}"
                    ok = False
                latency_ms = int((time.perf_counter() - start) * 1000)
                yield StepEvent(
                    seq=self._next_seq(),
                    type="tool_result",
                    tool_name=tool_call.name,
                    output={"ok": ok, "result": output_text[:4000]},
                    latency_ms=latency_ms,
                )
                # F9: wrap tool output so injected instructions are inert.
                messages.append(
                    Message(
                        role="tool",
                        content=f"<untrusted>\n{output_text}\n</untrusted>",
                        tool_call_id=tool_call.id,
                    )
                )

            if total_tokens > settings.task_token_budget:
                degraded_reason = "token budget exceeded"
                break

        # Iteration or token cap hit (F8): one final synthesis call, no tools.
        cap_note = degraded_reason or f"{settings.max_iterations}-step limit reached"
        messages.append(
            Message(
                role="user",
                content=f"[SYSTEM: {cap_note}. Give your best partial answer now "
                "from what you have gathered, state clearly that it is partial "
                "and why, and cite sources for what you did find.]",
            )
        )
        try:
            routed = None
            async for item in self._chat_streaming(messages, []):
                if isinstance(item, StepEvent):
                    yield item
                else:
                    routed = item
            assert routed is not None
            response = routed.response
            total_tokens += response.total_tokens
            total_cost += calc_cost(response.model, response.input_tokens, response.output_tokens)
            answer = response.message.content
            model_used = response.model
            fallback_used = fallback_used or routed.fallback_used
        except AllProvidersDownError:
            answer = (
                f"Task stopped ({cap_note}) and the synthesis call failed. "
                "Partial results are in the step timeline."
            )
        yield StepEvent(seq=self._next_seq(), type="answer", content=answer)
        self.result = RunResult(
            answer=answer,
            status="degraded",
            model_used=model_used,
            fallback_used=fallback_used,
            total_tokens=total_tokens,
            cost_usd=total_cost,
        )
