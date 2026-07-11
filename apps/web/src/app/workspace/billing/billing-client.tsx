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

  return (
    <main className="flex-1 overflow-y-auto p-8">
      <h1 className="mb-6 text-lg font-semibold">Billing</h1>

      {checkoutStatus === "success" ? (
        <div className="mb-6 rounded-[10px] border border-success/40 bg-success/10 px-4 py-3 text-sm">
          Payment received — your plan has been upgraded.
        </div>
      ) : null}
      {checkoutStatus === "cancelled" ? (
        <div className="mb-6 rounded-[10px] border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          Checkout cancelled — no changes made.
        </div>
      ) : null}
      {error ? (
        <div className="mb-6 rounded-[10px] border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
          {error}
        </div>
      ) : null}

      {usage === null ? (
        <div className="h-40 max-w-md animate-pulse rounded-[10px] bg-border" />
      ) : (
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <div
            className={`rounded-[10px] border p-6 ${!isPro ? "border-accent" : "border-border"}`}
          >
            <h2 className="text-sm font-semibold">Free</h2>
            <p className="mt-1 text-2xl font-semibold">$0</p>
            <p className="mt-2 text-xs text-muted">20 tasks / month</p>
            {!isPro ? (
              <p className="mt-4 text-xs text-accent">Current plan</p>
            ) : null}
          </div>
          <div
            className={`rounded-[10px] border p-6 ${isPro ? "border-accent" : "border-border"}`}
          >
            <h2 className="text-sm font-semibold">Pro</h2>
            <p className="mt-1 text-2xl font-semibold">
              $9<span className="text-sm font-normal text-muted">/mo</span>
            </p>
            <p className="mt-2 text-xs text-muted">500 tasks / month</p>
            {isPro ? (
              <p className="mt-4 text-xs text-accent">Current plan</p>
            ) : (
              <button
                type="button"
                onClick={upgrade}
                disabled={busy}
                className="mt-4 rounded-[10px] bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                {busy ? "Redirecting…" : "Upgrade to Pro"}
              </button>
            )}
          </div>
        </div>
      )}

      {usage ? (
        <p className="mt-6 text-xs text-muted">
          {usage.tasks_used} of {usage.quota} tasks used this month · $
          {usage.cost_month.toFixed(4)} compute cost
        </p>
      ) : null}
      <p className="mt-2 text-xs text-muted">
        Test mode — use card 4242 4242 4242 4242, any future expiry, any CVC.
      </p>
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
