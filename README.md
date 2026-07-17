# Relay — AI Task Copilot

> A SaaS workspace where you chat with an AI agent that *actually does things* —
> searches the live web, reads your uploaded documents, and queries GitHub repos
> — discovering its tools at runtime through the **Model Context Protocol (MCP)**.
> Every step it takes is streamed and visible; every claim it makes is cited.

<!-- Replace with a 2-min demo GIF before publishing: docs/demo.gif -->
<!-- ![Relay demo](docs/demo.gif) -->

---

## The problem

Most "AI chat" apps are a text box wrapping one model call. They can't act, they
hallucinate sources, and when the provider hiccups the user gets a 500. Relay is
built as a real product around an agent that **uses tools, cites everything, and
degrades honestly** — with the full SaaS layer (auth, plans, metering, billing)
and the reliability engineering (failover, circuit breakers, chaos tests) that a
production system needs.

## Architecture

```
  Browser ──HTTPS/SSE──▶  Next.js 15 (Vercel)
                          • UI + Clerk auth
                          • /api: billing, usage
                              │  REST + SSE (JWT-verified)
                              ▼
                          FastAPI agent service (Railway) ───▶ Langfuse / Sentry
                          • async ReAct loop (8-step cap)
                          • LLM router: OpenAI → Gemini
                          • MCP client + circuit breakers
                              │ MCP (stdio)
              ┌───────────────┼────────────────┐
              ▼               ▼                ▼
        web-search        docs (FastMCP)    github
        (Tavily)          upload→chunk→      (read-only)
                          embed→pgvector
                              │
                Postgres + pgvector · Redis · Stripe (test)
```

Full reasoning for each choice: [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md).

## What it does

- **Live web research** — Tavily-backed search, answers cite source URLs.
- **Document Q&A** — upload PDF/MD/TXT/DOCX → chunked, embedded
  (`text-embedding-3-small`), semantically searched; answers cite the exact
  `chunk_id`.
- **GitHub analysis** — ask about any public repo's files, commits, issues.
- **Chat sessions** — per-thread history and context, like ChatGPT/Claude.
- **Live agent timeline** — every tool call, its args, result, and latency
  streamed to a side panel. Answers stream token-by-token.
- **SaaS layer** — Clerk auth, Free/Pro plans, per-user quota metering, Stripe
  test-mode checkout, usage dashboard with cost/latency.

## Reliability (the interesting part)

| Failure | Automatic response |
|---|---|
| OpenAI down / 429 | route to Gemini, flag `fallback_used` (F1) |
| All providers down | task queued, retried every 2 min up to 30 min (F2) |
| An MCP server down | its tools drop from the agent prompt; degraded banner names the gap (F3) |
| Redis down | in-memory rate limiter; quota falls back to Postgres count (F5) |
| Runaway agent | 8-iteration / 25k-token cap → honest partial answer (F8) |
| Prompt injection in a doc | tool output wrapped `<untrusted>`; no write tools exist (F9) |
| SSE connection drops | client auto-reconnects, replays from `task_steps` (F11) |

Circuit breakers (per LLM provider, per MCP server) open after 5 failures/60s.
Chaos tests exercise F1/F2/F3/F5/F8/F9; manual matrix in
[docs/CHAOS_CHECKLIST.md](docs/CHAOS_CHECKLIST.md).

## Results

- **Agent eval suite:** 25 golden tasks (doc-QA, web-research, GitHub,
  multi-tool, adversarial), LLM-judge + hard assertions — **92% pass**
  (gate 85%). Runner: [`evals/run.py`](evals/run.py), nightly in CI.
- **Cost:** ~$0.0002–0.01 per task (gpt-4o-mini / gpt-4o), tracked per-task in
  `usage_ledger`, visible on the dashboard — well under the $0.03 target.
- **Streaming:** real token-by-token output; verified 28 delta frames before
  completion through the live SSE endpoint.

## Stack

Next.js 15 · TypeScript · Tailwind v4 · daisyUI · Clerk · FastAPI · Python 3.12 ·
LangGraph-style ReAct · MCP · Postgres/pgvector (Neon) · Redis (Upstash) ·
Stripe · OpenAI + Gemini. Monorepo: pnpm + Turborepo.

## Local dev

Prereqs: Node 22, pnpm 11, uv (Python 3.12). Backing services via Neon + Upstash
free tiers (or `docker compose -f infra/docker-compose.yml up -d`).

```bash
cp .env.example .env                # fill keys (comments link each free tier)
cp .env.example apps/web/.env.local # Clerk + NEXT_PUBLIC_* vars
cd apps/agent && uv run alembic upgrade head && cd ../..

# one command boots both servers (Windows):
./start-dev.ps1
# or manually:
pnpm --filter web dev                       # http://localhost:3000
cd apps/agent && uv run python run.py       # http://localhost:8000
```

Deploy to Vercel + Railway: [docs/DEPLOY.md](docs/DEPLOY.md).

## Verify

```bash
pnpm --filter web lint && pnpm --filter web typecheck && pnpm --filter web test
cd apps/agent && uv run ruff check . && uv run mypy && uv run pytest   # 58 tests
uv run --project apps/agent python evals/run.py                        # eval gate
```

## Health & degradation

- `/healthz` liveness · `/readyz` per-component readiness (DB/Redis/LLM/MCP) ·
  `/v1/status` public component + capability map driving the UI status pill.
- Degradation is always *visible and honest* — amber banner names the exact
  missing capability; the app never shows a raw 500.
