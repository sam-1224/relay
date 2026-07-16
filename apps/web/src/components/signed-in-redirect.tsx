"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Auth pages guard: if clerk-js holds an active session (even when the
 * server cookie is momentarily out of sync), leave immediately — Clerk's
 * <SignIn/> renders nothing when already signed in, which looks like a dead
 * page. One-shot: if the redirect somehow bounces back here, stop auto-
 * redirecting and show a manual link so the user is never stuck in a loop. */
export function SignedInRedirect() {
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  const [looped, setLooped] = useState(false);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const KEY = "relay:redirecting";
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    // Bounced back within 5s → cookie sync is failing; stop looping.
    if (last && Date.now() - last < 5000) {
      sessionStorage.removeItem(KEY);
      setLooped(true);
      return;
    }
    sessionStorage.setItem(KEY, String(Date.now()));
    // Full navigation so the middleware handshake runs and syncs the cookie.
    window.location.assign("/workspace");
  }, [isLoaded, isSignedIn, router]);

  if (!isLoaded || !isSignedIn) return null;

  if (looped) {
    return (
      <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-border bg-surface px-6 py-5 text-center">
        <p className="text-sm text-muted">
          You&apos;re signed in, but your session cookie isn&apos;t syncing —
          often a browser shield blocking cookies on localhost.
        </p>
        <Link
          href="/workspace"
          className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
        >
          Open workspace
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-6 py-4">
      <span className="loading loading-spinner loading-sm text-accent" />
      <span className="text-sm text-muted">Signed in — opening your workspace…</span>
    </div>
  );
}
