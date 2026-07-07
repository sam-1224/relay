# ADR-001: Initial Stack Choices

- **Status:** Accepted
- **Date:** 2026-07-07
- **Context:** Relay v1 per spec §3/§14. Solo build, ~6 weeks, infra budget ≈ $0, LLM budget $10–20. Portfolio project — must read as a production mini-product.

## Decisions

| Area | Decision | Why | Rejected alternative |
|---|---|---|---|
| Frontend | Next.js 15 (App Router) + TS + Tailwind v4 + shadcn/ui | SSR + API routes in one deploy, Vercel-native, industry default | Vite SPA (no SSR/API colocation) |
| Auth | Clerk | Fastest path to production auth; JWKS lets the Python service verify JWTs without shared secrets | Auth.js (more resume signal, more time) |
| Agent service | Python 3.12 + FastAPI + LangGraph | LangGraph gives explicit ReAct state machine (step streaming, iteration caps); Python has the mature MCP SDK | LangChain AgentExecutor (less control) |
| Package/deps (py) | uv | Lockfile speed, single tool for venv+deps, Docker-friendly | pip/poetry |
| Monorepo | pnpm workspaces + Turborepo | Task caching in CI, Vercel-native | npm workspaces (no caching) |
| DB | Neon Postgres + pgvector | One DB for relational + vectors; free tier; no second vendor | Pinecone (extra service, cost) |
| Cache/limits | Upstash Redis | Free tier, serverless-friendly; in-memory fallback documented (F5) | self-hosted Redis |
| LLM | OpenAI primary, Gemini fallback | User has OpenAI key today; adapter normalizes both; breaker per provider | single provider (no failover story) |
| Billing | Stripe test mode | Real checkout UX, zero compliance burden | Paddle sandbox |
| Streaming | SSE | One-directional step timeline fits SSE; replay via `last_event_id`; simpler infra than WebSockets | WebSockets (bidirectional not needed) |
| Deploy | Vercel (web) + Railway (agent, Docker) | Free tiers; Docker gives Railway→Render portability (F12) | single-host VPS |

## Consequences

- Two runtimes (Node + Python) — CI runs both toolchains; shared API types live in `packages/shared` (OpenAPI-generated client planned).
- Clerk JWKS verification means the agent service stays stateless with respect to auth.
- pgvector ivfflat index chosen at 1536 dims (`text-embedding-3-small`) — swapping embedding models later requires a migration.
- Free tiers sleep: Vercel cron pings `/readyz` every 5 min to keep Railway warm.

## Local dev notes (this machine)

- Docker Desktop not installed yet — `infra/docker-compose.yml` ready; until then, Neon/Upstash free tiers are the local backing services.
- Python 3.13 on host; project pins 3.12 via uv (`requires-python >=3.12`, CI uses 3.12).
