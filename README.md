# Relay — AI Task Copilot

> A SaaS workspace where you chat with an AI agent that *actually does things* — searches the web, reads your documents, and queries GitHub repos — discovering its tools dynamically through the **Model Context Protocol (MCP)**.

**Status: Week 1 — scaffold, auth, schema, health checks.** (Case-study README with architecture diagram, eval results, and demo GIF lands at launch — spec §13.)

## Stack

Next.js 15 + Clerk + Tailwind v4 (web) · FastAPI + LangGraph + MCP (agent) · Postgres/pgvector · Redis · Stripe test mode · Langfuse + Sentry. Full rationale: [docs/adr/ADR-001-stack.md](docs/adr/ADR-001-stack.md).

## Monorepo

```
relay/
├── apps/web/          # Next.js UI + SaaS API routes (auth, billing, usage)
├── apps/agent/        # FastAPI agent service (LangGraph + MCP client)
├── mcp-servers/docs/  # Custom FastMCP server for document tools
├── packages/shared/   # Shared TS types (API contracts)
├── evals/             # Golden task set (25 tasks target, ≥85% pass gate)
├── infra/             # docker-compose, Railway config, k6 (later)
└── docs/              # ADRs, TECHNICAL_DECISIONS.md (later)
```

## Local dev

Prereqs: Node 22, pnpm 11, uv (Python 3.12), Docker (for local Postgres+Redis — or use Neon/Upstash free tiers).

```bash
# 1. Env
cp .env.example .env                # fill keys (see comments for free-tier links)
cp .env.example apps/web/.env.local # Next.js reads its NEXT_PUBLIC_* / CLERK_* here

# 2. Backing services
docker compose -f infra/docker-compose.yml up -d

# 3. DB schema
cd apps/agent && uv run alembic upgrade head && cd ../..

# 4. Web (http://localhost:3000)
pnpm install
pnpm --filter web dev

# 5. Agent service (http://localhost:8000)
cd apps/agent && uv run uvicorn agent_service.main:app --reload   # macOS/Linux
cd apps/agent && uv run python run.py                             # Windows (see run.py docstring)
```

## Verify

```bash
pnpm --filter web lint && pnpm --filter web typecheck && pnpm --filter web test
cd apps/agent && uv run ruff check . && uv run mypy && uv run pytest
curl http://localhost:8000/healthz   # {"status":"alive"}
curl http://localhost:8000/readyz    # component map, 503 until DB is up
```

## Health & degradation

- `/healthz` — liveness, always 200 while the process lives.
- `/readyz` — per-component checks (DB, Redis, LLM, MCP), 2 s budget each, cached 10 s. DB down ⇒ 503; Redis down ⇒ ready-but-degraded (in-memory fallback, spec F5).
- `/v1/status` — public component map driving the UI status pill.
