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


# Walk up to the dir containing mcp-servers/ (repo root locally). The Docker
# tree is shallower (/app/src/...) — a fixed parents[4] IndexErrors there; in
# the container MCP_SERVERS_DIR is set so this fallback is never used anyway.
def _find_repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "mcp-servers").is_dir():
            return parent
    return here.parents[-1]


REPO_ROOT = _find_repo_root()


@dataclass
class MCPServerConfig:
    name: str
    command: str
    args: list[str]
    env_keys: list[str] = field(default_factory=list)  # env vars to pass through
    required_setting: str = ""  # settings attr that must be non-empty to enable
    # Tool params injected server-side from authenticated context — stripped
    # from LLM-visible schemas so the model can never set them (§10).
    injected_params: list[str] = field(default_factory=list)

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


def _mcp_root() -> Path:
    # In the container the servers are bundled at a fixed path (MCP_SERVERS_DIR);
    # locally they live at <repo>/mcp-servers.
    configured = get_settings().mcp_servers_dir
    return Path(configured) if configured else REPO_ROOT / "mcp-servers"


def default_server_configs() -> list[MCPServerConfig]:
    root = _mcp_root()
    web_search_dir = root / "web-search"
    docs_dir = root / "docs"
    github_dir = root / "github"
    return [
        MCPServerConfig(
            name="github",
            command="uv",
            args=[
                "run",
                "--project",
                str(github_dir),
                "python",
                str(github_dir / "server.py"),
            ],
            env_keys=["GITHUB_TOKEN"],
            # No required_setting: public repos work without a token.
        ),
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
        ),
        MCPServerConfig(
            name="docs",
            command="uv",
            args=[
                "run",
                "--project",
                str(docs_dir),
                "python",
                str(docs_dir / "server.py"),
            ],
            env_keys=["DATABASE_URL", "OPENAI_API_KEY"],
            required_setting="openai_api_key",
            injected_params=["user_id"],
        ),
    ]


@dataclass
class DiscoveredTool:
    server: str
    spec: ToolSpec


class MCPRegistry:
    def __init__(self, configs: list[MCPServerConfig]) -> None:
        from agent_service.core.breaker import CircuitBreaker

        self.configs = {c.name: c for c in configs}
        self.tools: dict[str, DiscoveredTool] = {}  # tool name -> tool
        self.health: dict[str, bool] = {c.name: False for c in configs}
        # Per-server breakers (spec §8): open after repeated call failures,
        # which also drops the server's tools from the agent's view (F3).
        self.breakers: dict[str, CircuitBreaker] = {
            c.name: CircuitBreaker(name=f"mcp:{c.name}") for c in configs
        }

    def _server_available(self, server: str) -> bool:
        breaker = self.breakers.get(server)
        return bool(self.health.get(server)) and (breaker is None or breaker.allow())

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
                # 45 s: a one-time cold `uv` venv build for a server can exceed
                # 15 s and falsely mark it down on first boot.
                tools = await asyncio.wait_for(self._list_tools(config), timeout=45.0)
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
        """LLM-visible tool specs; injected params stripped from schemas (§10)."""
        specs: list[ToolSpec] = []
        for t in self.tools.values():
            if not self._server_available(t.server):
                continue
            injected = self.configs[t.server].injected_params
            spec = t.spec
            if injected:
                params = dict(spec.parameters)
                properties = {
                    k: v for k, v in dict(params.get("properties", {})).items() if k not in injected
                }
                required = [r for r in params.get("required", []) if r not in injected]
                params["properties"] = properties
                params["required"] = required
                spec = ToolSpec(name=spec.name, description=spec.description, parameters=params)
            specs.append(spec)
        return specs

    def unhealthy_servers(self) -> list[str]:
        return [name for name in self.configs if not self._server_available(name)]

    def server_states(self) -> dict[str, str]:
        """Per-capability states for /v1/status (drives the degraded banner)."""
        settings = get_settings()
        states: dict[str, str] = {}
        for name, config in self.configs.items():
            if config.required_setting and not getattr(settings, config.required_setting, ""):
                states[name] = "not_configured"
            elif self._server_available(name):
                states[name] = "ok"
            else:
                states[name] = "down"
        return states

    async def call_tool(
        self, tool_name: str, arguments: dict[str, Any], context: dict[str, Any] | None = None
    ) -> str:
        """context supplies injected params (e.g. user_id) from the
        authenticated task — always overrides anything the LLM sent."""
        tool = self.tools.get(tool_name)
        if tool is None:
            raise ValueError(f"Unknown tool: {tool_name}")
        config = self.configs[tool.server]
        for param in config.injected_params:
            value = (context or {}).get(param)
            if value is None:
                raise ValueError(f"Missing injected param {param} for tool {tool_name}")
            arguments[param] = value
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

        breaker = self.breakers.get(tool.server)
        if breaker is not None and not breaker.allow():
            raise RuntimeError(f"{tool.server} is temporarily unavailable (circuit open)")

        # Per spec §8: 20 s timeout, 1 retry; breaker records the outcome.
        try:
            result = await asyncio.wait_for(_call(), timeout=settings.tool_timeout_s)
        except Exception:
            await asyncio.sleep(0.5)
            try:
                result = await asyncio.wait_for(_call(), timeout=settings.tool_timeout_s)
            except Exception:
                if breaker is not None:
                    breaker.record_failure()
                raise
        if breaker is not None:
            breaker.record_success()
        return result


_registry: MCPRegistry | None = None


def get_registry() -> MCPRegistry:
    global _registry
    if _registry is None:
        _registry = MCPRegistry(default_server_configs())
    return _registry
