"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useState } from "react";

const AGENT_URL =
  process.env.NEXT_PUBLIC_AGENT_SERVICE_URL ?? "http://localhost:8000";

interface Daily {
  day: string;
  tasks: number;
  cost_usd: number;
  avg_latency_ms: number;
  done: number;
}

interface RecentTask {
  id: string;
  prompt: string;
  status: string;
  model_used: string | null;
  fallback_used: boolean;
  total_tokens: number;
  cost_usd: number;
  duration_ms: number | null;
  created_at: string;
}

interface Details {
  daily: Daily[];
  recent: RecentTask[];
  summary: {
    tasks_30d: number;
    cost_30d: number;
    avg_latency_ms: number;
    success_rate: number;
  };
}

interface Usage {
  tasks_used: number;
  quota: number;
  cost_month: number;
  plan: string;
}

/** Tiny inline SVG sparkline — no chart lib needed. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return <div className="h-8" aria-hidden />;
  }
  const max = Math.max(...values, 1);
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${30 - (v / max) * 28}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 32" className="h-8 w-full" preserveAspectRatio="none" aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function StatCard({
  label,
  value,
  spark,
}: {
  label: string;
  value: string;
  spark: number[];
}) {
  return (
    <div className="rounded-[10px] border border-border bg-surface p-5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      <div className="mt-3">
        <Sparkline values={spark} />
      </div>
    </div>
  );
}

export default function UsageClient() {
  const { getToken } = useAuth();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const headers = { authorization: `Bearer ${token}` };
        const [usageResp, detailsResp] = await Promise.all([
          fetch(`${AGENT_URL}/v1/usage`, { headers, cache: "no-store" }),
          fetch(`${AGENT_URL}/v1/usage/details`, { headers, cache: "no-store" }),
        ]);
        if (usageResp.ok) setUsage(await usageResp.json());
        if (detailsResp.ok) setDetails(await detailsResp.json());
        if (!usageResp.ok || !detailsResp.ok) setError("Some data failed to load");
      } catch {
        setError("Could not reach the agent service");
      }
    })();
  }, [getToken]);

  const spark = (pick: (d: Daily) => number) =>
    details?.daily.map(pick) ?? [];

  return (
    <main className="flex-1 overflow-y-auto p-8">
      <h1 className="mb-6 text-lg font-semibold">Usage</h1>

      {error ? (
        <div className="mb-6 rounded-[10px] border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
          {error}
        </div>
      ) : null}

      {usage === null || details === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 animate-pulse rounded-[10px] bg-border" />
          ))}
        </div>
      ) : (
        <>
          {/* Hero metric first (F-pattern prime spot, spec §7) */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label={`Tasks used · ${usage.plan} plan`}
              value={`${usage.tasks_used} / ${usage.quota}`}
              spark={spark((d) => d.tasks)}
            />
            <StatCard
              label="Cost this month"
              value={`$${usage.cost_month.toFixed(4)}`}
              spark={spark((d) => d.cost_usd)}
            />
            <StatCard
              label="Avg latency"
              value={
                details.summary.avg_latency_ms > 0
                  ? `${(details.summary.avg_latency_ms / 1000).toFixed(1)} s`
                  : "—"
              }
              spark={spark((d) => d.avg_latency_ms)}
            />
            <StatCard
              label="Success rate (30d)"
              value={`${Math.round(details.summary.success_rate * 100)}%`}
              spark={spark((d) => (d.tasks ? d.done / d.tasks : 0))}
            />
          </div>

          <h2 className="mb-3 mt-10 text-sm font-semibold">Recent tasks</h2>
          {details.recent.length === 0 ? (
            <p className="text-sm text-muted">No tasks yet — run one from the Tasks page.</p>
          ) : (
            <div className="overflow-x-auto rounded-[10px] border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">Prompt</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Model</th>
                    <th className="px-4 py-2 font-medium">Tokens</th>
                    <th className="px-4 py-2 font-medium">Cost</th>
                    <th className="px-4 py-2 font-medium">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {details.recent.map((t) => (
                    <tr key={t.id}>
                      <td className="max-w-xs truncate px-4 py-2">{t.prompt}</td>
                      <td className="px-4 py-2">
                        <span
                          className={
                            t.status === "done"
                              ? "text-success"
                              : t.status === "failed"
                                ? "text-danger"
                                : "text-warning"
                          }
                        >
                          {t.status}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-muted">
                        {t.model_used ?? "—"}
                        {t.fallback_used ? " (fallback)" : ""}
                      </td>
                      <td className="px-4 py-2 text-muted">{t.total_tokens}</td>
                      <td className="px-4 py-2 text-muted">
                        ${t.cost_usd.toFixed(5)}
                      </td>
                      <td className="px-4 py-2 text-muted">
                        {t.duration_ms != null
                          ? `${(t.duration_ms / 1000).toFixed(1)} s`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </main>
  );
}
