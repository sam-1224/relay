"""MCP client registry (spec §4): discovers tools from configured MCP servers,
tracks health, and exposes only healthy servers' tools to the agent (F3).

Servers run as stdio subprocesses managed per-call: a session is opened for
each tool call. Simple and robust for v1 — no long-lived subprocess to babysit;
week 5 can optimize to pooled sessions if latency demands it.
"""

import asyncio
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import structlog
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import get_default_environment, stdio_client

from agent_service.config import get_settings
from agent_service.llm.types import ToolSpec

logger = structlog.get_logger()

REPO_ROOT = Path(__file__).resolve().parents[4]


@dataclass
class MCPServerConfig:
    name: str
    command: str
    args: list[str]
    env_keys: list[str] = field(default_factory=list)  # env vars to pass through
    required_setting: str = ""  # settings attr that must be non-empty to enable

    def server_params(self) -> StdioServerParameters:
        # Passing env REPLACES the subprocess environment — start from the
        # SDK defaults (PATH, SystemRoot, ...) or the child can't even launch.
        env = dict(get_default_environment())
        env.update({k: v for k in self.env_keys if (v := os.environ.get(k))})
        settings = get_settings()
        # Settings may have loaded values from .env that aren't in os.environ.
        for key in self.env_keys:
            attr = key.lower()
            if key not in env and hasattr(settings, attr):
                value = getattr(settings, attr)
                if value:
                    env[key] = value
        return StdioServerParameters(command=self.command, args=self.args, env=env)


def default_server_configs() -> list[MCPServerConfig]:
    web_search_dir = REPO_ROOT / "mcp-servers" / "web-search"
    return [
        MCPServerConfig(
            name="web-search",
            command="uv",
            args=[
                "run",
                "--project",
                str(web_search_dir),
                "python",
                str(web_search_dir / "server.py"),
            ],
            env_keys=["TAVILY_API_KEY"],
            required_setting="tavily_api_key",
        )
    ]


@dataclass
class DiscoveredTool:
    server: str
    spec: ToolSpec


class MCPRegistry:
    def __init__(self, configs: list[MCPServerConfig]) -> None:
        self.configs = {c.name: c for c in configs}
        self.tools: dict[str, DiscoveredTool] = {}  # tool name -> tool
        self.health: dict[str, bool] = {c.name: False for c in configs}

    async def refresh(self) -> None:
        """Discover tools from every configured server; mark health per server."""
        settings = get_settings()
        for config in self.configs.values():
            # A server whose required key is missing is unavailable, not broken —
            # skip the probe entirely so the agent prompt names the gap (F3).
            if config.required_setting and not getattr(settings, config.required_setting, ""):
                self.health[config.name] = False
                self.tools = {n: t for n, t in self.tools.items() if t.server != config.name}
                logger.info("mcp_server_skipped_unconfigured", server=config.name)
                continue
            try:
                tools = await asyncio.wait_for(self._list_tools(config), timeout=15.0)
                for spec in tools:
                    self.tools[spec.name] = DiscoveredTool(server=config.name, spec=spec)
                self.health[config.name] = True
                logger.info("mcp_server_healthy", server=config.name, tools=len(tools))
            except Exception as exc:
                self.health[config.name] = False
                # Drop this server's tools from the agent's view (F3).
                self.tools = {name: t for name, t in self.tools.items() if t.server != config.name}
                logger.warning("mcp_server_down", server=config.name, error=str(exc))

    async def _list_tools(self, config: MCPServerConfig) -> list[ToolSpec]:
        async with stdio_client(config.server_params()) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.list_tools()
                return [
                    ToolSpec(
                        name=t.name,
                        description=t.description or "",
                        parameters=t.inputSchema,
                    )
                    for t in result.tools
                ]

    def healthy_tools(self) -> list[ToolSpec]:
        return [t.spec for t in self.tools.values() if self.health.get(t.server)]

    def unhealthy_servers(self) -> list[str]:
        return [name for name, ok in self.health.items() if not ok]

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> str:
        tool = self.tools.get(tool_name)
        if tool is None:
            raise ValueError(f"Unknown tool: {tool_name}")
        config = self.configs[tool.server]
        settings = get_settings()

        async def _call() -> str:
            async with stdio_client(config.server_params()) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    result = await session.call_tool(tool_name, arguments)
                    parts: list[str] = []
                    for block in result.content:
                        text = getattr(block, "text", None)
                        if text:
                            parts.append(text)
                    return "\n".join(parts)

        # Per spec §8: 20 s timeout, 1 retry.
        try:
            return await asyncio.wait_for(_call(), timeout=settings.tool_timeout_s)
        except Exception:
            await asyncio.sleep(0.5)
            return await asyncio.wait_for(_call(), timeout=settings.tool_timeout_s)


_registry: MCPRegistry | None = None


def get_registry() -> MCPRegistry:
    global _registry
    if _registry is None:
        _registry = MCPRegistry(default_server_configs())
    return _registry
