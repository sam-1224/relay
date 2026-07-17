# Deploy Relay (Vercel + Railway)

Total cost: **$0** (all free tiers). ~30 minutes. Do the steps in order — the
web app needs the agent's public URL, and Clerk/Stripe need the web app's URL.

## 0. Prereqs
- GitHub repo pushed (Vercel + Railway deploy from GitHub).
- Accounts: [Vercel](https://vercel.com), [Railway](https://railway.app).
- Keys already in your local `.env` (Clerk, Neon, Upstash, OpenAI, Tavily,
  Stripe test, GitHub PAT).

## 1. Agent service → Railway
1. Railway → **New Project → Deploy from GitHub repo** → pick this repo.
2. Settings → **Root Directory**: leave repo root; Railway uses
   [`infra/railway.toml`](../infra/railway.toml) (Dockerfile build,
   healthcheck `/readyz`).
3. **Variables** — add every non-`NEXT_PUBLIC_` key from `.env`:
   `DATABASE_URL, REDIS_URL, OPENAI_API_KEY, GOOGLE_API_KEY, TAVILY_API_KEY,
   GITHUB_TOKEN, CLERK_JWKS_URL, CLERK_ISSUER, APP_ORIGIN` (set `APP_ORIGIN`
   to your Vercel URL once you have it, step 3).
4. Deploy → copy the public URL, e.g. `https://relay-agent.up.railway.app`.
5. Confirm: open `<url>/readyz` → JSON with all components `ok`.

## 2. Web app → Vercel
1. Vercel → **Add New → Project** → import this repo.
2. **Root Directory**: `apps/web`. Framework preset: Next.js (auto).
3. **Environment Variables**:
   - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`
   - `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`,
     `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`,
     `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/workspace`,
     `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/workspace`
   - `NEXT_PUBLIC_AGENT_SERVICE_URL` = the Railway URL from step 1
   - `AGENT_SERVICE_URL` = same Railway URL (server-side cron/keep-warm)
   - `DATABASE_URL` (Neon), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
     `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_PRICE_ID_PRO`
4. Deploy → copy the URL, e.g. `https://relay.vercel.app`.

## 3. Wire the origins back
1. **Railway** → set `APP_ORIGIN` to the Vercel URL → redeploy (locks CORS to
   your real origin, spec §10).
2. **Clerk dashboard** → add the Vercel URL to allowed origins / redirect URLs.
3. **Stripe dashboard** → Webhooks → add endpoint
   `https://<vercel-url>/api/billing/webhook`, copy the signing secret into
   Vercel's `STRIPE_WEBHOOK_SECRET`, redeploy.

## 4. Migrate the production DB (once)
Neon is shared between local and prod, so it's already migrated. For a fresh
Neon project: `cd apps/agent && DATABASE_URL=<prod> uv run alembic upgrade head`.

## 5. Smoke test the live app
- Visit the Vercel URL → sign up → run a web-research task → see cited answer.
- `<railway-url>/v1/status` → `operational`.
- Billing → upgrade with Stripe test card `4242 4242 4242 4242`.

## Redeploys
Both platforms auto-deploy on push to `main`. CI
([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) gates lint/types/
tests first; nightly evals run separately.

## Portability (F12)
The agent is a plain Dockerfile — if Railway is down, the same image deploys to
Render/Fly with the same env vars; only `NEXT_PUBLIC_AGENT_SERVICE_URL` +
`APP_ORIGIN` change.
