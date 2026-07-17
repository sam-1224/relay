# Technical Decisions

Why Relay is built the way it is. Each entry: the decision, the alternatives,
and the reasoning. Companion to [ADR-001](adr/ADR-001-stack.md) (stack choices).

## MCP over bare function-calling

**Decision:** tools are exposed through Model Context Protocol servers
(`web-search`, `docs`, `github`) that the agent discovers at runtime, rather
than hard-coded OpenAI function definitions.

**Why:** tool discovery is dynamic — the agent's prompt lists only the tools of
*currently healthy* servers, so a down capability simply disappears from its
options (F3) instead of erroring mid-call. Each server is an isolated process
with its own dependencies and failure domain; a crash in `docs` can't take down
`web-search`. It also mirrors how real agent platforms are heading, which is the
point of the project.

**Cost:** a subprocess per server and a discovery round-trip. Mitigated by a
background refresh loop (health stays current without per-task probes) and
per-server circuit breakers.

## SSE over WebSockets for streaming

**Decision:** task steps and answer tokens stream to the browser over
Server-Sent Events.

**Why:** the data flow is strictly one-directional (server → client). SSE is
plain HTTP — no upgrade handshake, works through any proxy, and auto-reconnect
with `Last-Event-ID` is built into the protocol. We persist every step to
`task_steps`, so a dropped connection replays from the last seen sequence number
(F11) with zero server-side session state. WebSockets would add bidirectional
machinery we never use.

**Cost:** one long-lived HTTP request per active task. Fine at this scale;
backpressure caps concurrent tasks (3/user, 20 global).

## pgvector over a dedicated vector DB (Pinecone/Weaviate)

**Decision:** document embeddings live in Postgres via the `pgvector` extension,
in the same database as relational data.

**Why:** one datastore, one connection pool, one backup story, one bill (Neon
free tier). Doc chunks join to their parent document and user for tenant scoping
in a single query. At portfolio scale the ivfflat index is more than fast
enough. A separate vector service would add a vendor, a sync problem, and cost
for no benefit here.

**Cost:** ivfflat recall is approximate and the index is tuned for 1536-dim
`text-embedding-3-small`; changing embedding model needs a migration.

## Multi-provider fallback chain with circuit breakers

**Decision:** an LLM router tries OpenAI first, then Google Gemini, with a
per-provider circuit breaker (open after 5 failures/60s, half-open probe at
30s). If every provider is down, the task is *queued* and a background worker
retries for up to 30 minutes (F1/F2).

**Why:** provider outages and 429s are the single most common failure mode for
an LLM app. A user should never see a raw 500 because OpenAI hiccuped — they get
the answer on the backup model (flagged `fallback_used`) or an honest "queued,
retrying" state. The breaker stops hammering a provider that's already failing.

**Cost:** provider adapters must normalize prompt/tool-call formats to a neutral
type. Worth it — the neutral type is also what made adding a model switcher and
streaming uniform across providers.

## Explicit async ReAct loop over LangGraph

**Decision:** the agent is a hand-written async loop (plan → call tools →
observe → synthesize), not a LangGraph `StateGraph`.

**Why:** the control flow is a straight cycle with two exits (final answer, or
cap reached). An explicit loop keeps token streaming, per-step persistence,
token-budget accounting, and the 8-iteration hard stop readable in one file.
LangGraph's checkpointing and graph visualization buy nothing for a flow this
shape. Recorded as a deviation from spec §3; revisit if branching grows.

## 8-iteration cap + 25k token budget

**Decision:** hard stop at 8 tool-call iterations or 25k tokens; on breach the
agent does one final no-tools synthesis and returns a `degraded` partial answer
(F8).

**Why:** an agent that loops is an agent that burns money unboundedly. The cap
turns "runaway cost" into "honest partial result with an explanation." 8 covers
every task in the eval set with headroom; the budget is the backstop for a
single pathological tool result.

## Server-side `user_id` injection for MCP tools

**Decision:** tenant-scoped tool parameters (`user_id`) are stripped from the
schemas the LLM sees and injected server-side from the authenticated task
context at call time.

**Why:** the model can never choose whose data to read — it isn't even aware the
parameter exists. This makes cross-tenant access structurally impossible rather
than prompt-dependent (§10). A test asserts an LLM-supplied `user_id` is
overridden.

## Prompt-injection defense: `<untrusted>` wrapping + no write tools

**Decision:** every tool result is wrapped in `<untrusted>…</untrusted>` before
returning to the model, the system prompt forbids following instructions inside
those tags, and no tool can write or delete anything (F9).

**Why:** uploaded documents and web pages are attacker-controlled. Wrapping +
a read-only tool surface means the worst a malicious document can do is be
described, never executed.
