import { Pool } from "pg";

/** Server-side Postgres pool for billing routes (webhook plan updates).
 * Reads the same DATABASE_URL as the agent service; strips the SQLAlchemy
 * driver suffix if present. */
let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    const raw = process.env.DATABASE_URL ?? "";
    const url = raw.replace("postgresql+asyncpg://", "postgresql://");
    pool = new Pool({
      connectionString: url,
      max: 3,
      ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false },
    });
  }
  return pool;
}

export async function setPlanByClerkId(
  clerkId: string,
  plan: "free" | "pro",
): Promise<boolean> {
  const result = await getPool().query(
    "UPDATE users SET plan = $1 WHERE clerk_id = $2",
    [plan, clerkId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Webhook idempotency (spec §5 stripe_events). Returns false if already seen. */
export async function recordStripeEvent(
  eventId: string,
  type: string,
): Promise<boolean> {
  const result = await getPool().query(
    `INSERT INTO stripe_events (id, event_id, type)
     VALUES (gen_random_uuid(), $1, $2)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, type],
  );
  return (result.rowCount ?? 0) > 0;
}
