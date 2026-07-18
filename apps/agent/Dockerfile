# Agent service image (spec §3). Build context = REPO ROOT so the sibling
# mcp-servers/ can be bundled alongside the agent — the registry spawns them
# as subprocesses at runtime, so they must ship in the same image.
#   Railway: infra/railway.toml sets dockerfilePath=apps/agent/Dockerfile;
#   Railway's build context defaults to the repo root, which is what these
#   COPY paths assume.
FROM python:3.12-slim AS base

# uv for fast, reproducible installs
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy

# --- Agent service deps (cached on lockfile) ---
COPY apps/agent/pyproject.toml apps/agent/uv.lock ./
RUN uv sync --frozen --no-install-project --no-dev

COPY apps/agent/src ./src
COPY apps/agent/migrations ./migrations
COPY apps/agent/alembic.ini ./
RUN uv sync --frozen --no-dev

# --- Bundle MCP servers + pre-build each venv so first discovery is fast ---
COPY mcp-servers ./mcp-servers
RUN uv sync --frozen --no-dev --project mcp-servers/web-search \
 && uv sync --frozen --no-dev --project mcp-servers/docs \
 && uv sync --frozen --no-dev --project mcp-servers/github
ENV MCP_SERVERS_DIR=/app/mcp-servers

EXPOSE 8000

# Shell form so Railway's dynamic $PORT expands (exec form can't; the
# healthcheck probes $PORT and found nothing on hardcoded 8000).
# Migrations run first — idempotent, and non-fatal so a cold DB still lets
# the app boot degraded (F6) instead of crashlooping.
# Graceful shutdown: uvicorn handles SIGTERM, finishes in-flight requests (§8).
CMD (uv run alembic upgrade head || echo "migrate failed — continuing") && \
    uv run uvicorn agent_service.main:app --host 0.0.0.0 --port ${PORT:-8000} --timeout-graceful-shutdown 30
