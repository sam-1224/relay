import pytest

from agent_service.llm.types import ToolSpec
from agent_service.mcp_registry import DiscoveredTool, MCPRegistry, MCPServerConfig


def make_registry() -> MCPRegistry:
    config = MCPServerConfig(
        name="docs",
        command="noop",
        args=[],
        injected_params=["user_id"],
    )
    registry = MCPRegistry([config])
    registry.health["docs"] = True
    registry.tools["search_documents"] = DiscoveredTool(
        server="docs",
        spec=ToolSpec(
            name="search_documents",
            description="search",
            parameters={
                "type": "object",
                "properties": {
                    "user_id": {"type": "string"},
                    "query": {"type": "string"},
                },
                "required": ["user_id", "query"],
            },
        ),
    )
    return registry


def test_injected_params_stripped_from_llm_schema() -> None:
    registry = make_registry()
    specs = registry.healthy_tools()
    assert len(specs) == 1
    params = specs[0].parameters
    assert "user_id" not in params["properties"]
    assert "user_id" not in params["required"]
    assert "query" in params["properties"]


async def test_call_tool_requires_context() -> None:
    registry = make_registry()
    with pytest.raises(ValueError, match="Missing injected param"):
        await registry.call_tool("search_documents", {"query": "x"}, context={})


async def test_llm_supplied_user_id_is_overridden() -> None:
    registry = make_registry()
    captured: dict[str, object] = {}

    async def fake_wait_for(coro: object, timeout: float) -> str:  # noqa: ASYNC109
        # Intercept before any real subprocess spawns.
        coro.close()  # type: ignore[attr-defined]
        raise RuntimeError("stop")

    import asyncio as aio

    original = aio.wait_for
    aio.wait_for = fake_wait_for  # type: ignore[assignment]
    try:
        args = {"query": "x", "user_id": "attacker-uuid"}
        with pytest.raises(RuntimeError):
            await registry.call_tool("search_documents", args, context={"user_id": "real-uuid"})
        captured = args
    finally:
        aio.wait_for = original  # type: ignore[assignment]
    assert captured["user_id"] == "real-uuid"
