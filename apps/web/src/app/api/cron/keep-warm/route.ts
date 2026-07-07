import { NextResponse } from "next/server";

/**
 * Vercel cron (every 5 min) — pings the agent service /readyz to keep the
 * free-tier Railway instance warm (spec §8).
 */
export async function GET() {
  const agentUrl = process.env.AGENT_SERVICE_URL;
  if (!agentUrl) {
    return NextResponse.json({ ok: false, reason: "AGENT_SERVICE_URL not set" });
  }
  try {
    const resp = await fetch(`${agentUrl}/readyz`, {
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    return NextResponse.json({ ok: resp.ok, status: resp.status });
  } catch {
    return NextResponse.json({ ok: false, reason: "agent unreachable" });
  }
}
