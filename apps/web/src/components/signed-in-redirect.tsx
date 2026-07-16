"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Auth pages guard: if clerk-js holds an active session (even when the
 * server-side cookie is out of sync), leave immediately — Clerk's <SignIn/>
 * renders nothing when already signed in, which looks like a dead page. */
export function SignedInRedirect() {
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      router.replace("/workspace");
    }
  }, [isLoaded, isSignedIn, router]);

  if (isLoaded && isSignedIn) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-6 py-4">
        <span className="loading loading-spinner loading-sm text-accent" />
        <span className="text-sm text-muted">
          Signed in — opening your workspace…
        </span>
      </div>
    );
  }
  return null;
}
