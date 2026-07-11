"use client";

import { useAuth } from "@clerk/nextjs";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

interface Usage {
  tasks_used: number;
  quota: number;
  cost_month: number;
  plan: string;
}

const AGENT_URL =
  process.env.NEXT_PUBLIC_AGENT_SERVICE_URL ?? "http://localhost:8000";

function BillingInner() {
  const { getToken } = useAuth();
  const params = useSearchParams();
  const checkoutStatus = params.get("status"); // success | cancelled | null
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadUsage = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const resp = await fetch(`${AGENT_URL}/v1/usage`, {
        headers: { authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (resp.ok) setUsage(await resp.json());
    } catch {
      setError("Could not load plan info");
    }
  }, [getToken]);

  // After checkout success, reconcile plan from Stripe (F7) then reload.
  useEffect(() => {
    (async () => {
      if (checkoutStatus === "success") {
        await fetch("/api/billing/sync", { method: "POST" }).catch(() => null);
      }
      await loadUsage();
    })();
  }, [checkoutStatus, loadUsage]);

  const upgrade = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const resp = await fetch("/api/billing/checkout", { method: "POST" });
      const data = await resp.json();
      if (!resp.ok || !data.url) throw new Error(data.error ?? "Checkout failed");
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
      setBusy(false);
    }
  }, []);

  const isPro = usage?.plan === "pro";

  const pct = usage ? Math.min(100, (usage.tasks_used / usage.quota) * 100) : 0;

  return (
    <main className="flex-1 overflow-y-auto px-8 py-10">
      <div className="mx-auto max-w-3xl">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="mt-1.5 mb-8 text-sm text-muted">
          Plan, quota, and checkout — all in Stripe test mode.
        </p>

        {checkoutStatus === "success" ? (
          <div className="mb-6 flex items-center gap-2.5 rounded-xl border border-success/30 bg-success/[0.07] px-4 py-3 text-sm">
            <span className="text-success">✓</span> Payment received — your plan
            has been upgraded.
          </div>
        ) : null}
        {checkoutStatus === "cancelled" ? (
          <div className="mb-6 rounded-xl border border-warning/30 bg-warning/[0.07] px-4 py-3 text-sm">
            Checkout cancelled — no changes made.
          </div>
        ) : null}
        {error ? (
          <div className="mb-6 rounded-xl border border-danger/30 bg-danger/[0.07] px-4 py-3 text-sm">
            {error}
          </div>
        ) : null}

        {usage === null ? (
          <div className="skeleton h-44 rounded-[20px]" />
        ) : (
          <>
            {/* quota meter */}
            <div className="mb-6 rounded-[20px] border border-border bg-surface p-6">
              <div className="flex items-baseline justify-between">
                <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-faint">
                  This month
                </p>
                <p className="font-mono text-[11px] text-muted">
                  ${usage.cost_month.toFixed(4)} compute
                </p>
              </div>
              <p className="mt-2 font-display text-3xl font-semibold tracking-tight">
                {usage.tasks_used}
                <span className="text-lg text-faint"> / {usage.quota} tasks</span>
              </p>
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[var(--gradient-from)] to-[var(--gradient-via)] transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div
                className={`rounded-[20px] border bg-surface p-7 ${!isPro ? "border-accent/40" : "border-border"}`}
              >
                <h2 className="font-display text-base font-semibold">Free</h2>
                <p className="mt-3 font-display text-3xl font-semibold">$0</p>
                <p className="mt-2 text-xs text-muted">20 tasks / month</p>
                {!isPro ? (
                  <p className="mt-5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-accent-hover">
                    <span className="h-1 w-1 rounded-full bg-accent" /> Current plan
                  </p>
                ) : null}
              </div>
              <div
                className={`glow relative rounded-[20px] border bg-surface p-7 ${isPro ? "border-accent/40" : "border-border"}`}
              >
                <h2 className="font-display text-base font-semibold">Pro</h2>
                <p className="mt-3 font-display text-3xl font-semibold">
                  $9<span className="text-sm font-normal text-muted">/mo</span>
                </p>
                <p className="mt-2 text-xs text-muted">500 tasks / month</p>
                {isPro ? (
                  <p className="mt-5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-accent-hover">
                    <span className="h-1 w-1 rounded-full bg-accent" /> Current plan
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={upgrade}
                    disabled={busy}
                    className="mt-5 rounded-xl bg-accent px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-accent/25 transition-colors hover:bg-accent-hover disabled:opacity-50"
                  >
                    {busy ? "Redirecting…" : "Upgrade to Pro"}
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        <p className="mt-6 font-mono text-[11px] text-faint">
          Test mode — card 4242 4242 4242 4242, any future expiry, any CVC.
        </p>
      </div>
    </main>
  );
}

export default function BillingClient() {
  return (
    <Suspense>
      <BillingInner />
    </Suspense>
  );
}
