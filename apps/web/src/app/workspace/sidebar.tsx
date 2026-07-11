"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { UserButton, useAuth } from "@clerk/nextjs";
import {
  createThread,
  deleteThread,
  listThreads,
  type Thread,
} from "@/lib/agent-api";
import { StatusPill } from "./workspace-client";

const ICONS: Record<string, React.ReactNode> = {
  Documents: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[16px] w-[16px]">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" />
      <path d="M14 3v5h5" />
    </svg>
  ),
  Usage: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[16px] w-[16px]">
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  ),
  Billing: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[16px] w-[16px]">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </svg>
  ),
};

const NAV = [
  { label: "Documents", href: "/workspace/documents" },
  { label: "Usage", href: "/workspace/usage" },
  { label: "Billing", href: "/workspace/billing" },
] as const;

/** Fire after any thread mutation so every listener refreshes. */
export function announceThreadsChanged() {
  window.dispatchEvent(new Event("relay:threads-changed"));
}

function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function ThreadList({ activeThreadId }: { activeThreadId: string | null }) {
  const { getToken } = useAuth();
  const router = useRouter();
  const [threads, setThreads] = useState<Thread[] | null>(null);

  const refresh = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      setThreads(await listThreads(token));
    } catch {
      setThreads((prev) => prev ?? []);
    }
  }, [getToken]);

  useEffect(() => {
    refresh();
    window.addEventListener("relay:threads-changed", refresh);
    return () => window.removeEventListener("relay:threads-changed", refresh);
  }, [refresh]);

  const remove = useCallback(
    async (e: React.MouseEvent, threadId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const token = await getToken();
      if (!token) return;
      await deleteThread(token, threadId).catch(() => null);
      announceThreadsChanged();
      if (activeThreadId === threadId) router.push("/workspace");
    },
    [getToken, activeThreadId, router],
  );

  if (threads === null) {
    return (
      <div className="space-y-2 px-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton-warm h-8 rounded-lg" />
        ))}
      </div>
    );
  }
  if (threads.length === 0) {
    return (
      <p className="px-3 text-[11px] leading-relaxed text-faint">
        No chats yet — start one above.
      </p>
    );
  }
  return (
    <ul className="space-y-0.5">
      {threads.map((t, i) => (
        <li key={t.id} className="animate-fade-in" style={{ animationDelay: `${Math.min(i * 30, 300)}ms` }}>
          <Link
            href={`/workspace?thread=${t.id}`}
            className={`group flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px] transition-all duration-150 ${
              activeThreadId === t.id
                ? "bg-accent-soft text-foreground"
                : "text-muted hover:translate-x-0.5 hover:bg-surface-2 hover:text-foreground"
            }`}
          >
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            <span className="shrink-0 font-mono text-[9px] text-faint group-hover:hidden">
              {timeAgo(t.updated_at)}
            </span>
            <button
              type="button"
              aria-label={`Delete chat ${t.title}`}
              onClick={(e) => remove(e, t.id)}
              className="hidden shrink-0 text-faint transition-colors hover:text-danger group-hover:block"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5">
                <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
              </svg>
            </button>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SidebarInner({ active }: { active: string }) {
  const { getToken } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const activeThreadId = active === "Tasks" ? params.get("thread") : null;
  const [creating, setCreating] = useState(false);

  const newChat = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const token = await getToken();
      if (!token) return;
      const thread = await createThread(token);
      announceThreadsChanged();
      router.push(`/workspace?thread=${thread.id}`);
    } finally {
      setCreating(false);
    }
  }, [creating, getToken, router]);

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-surface">
      <div className="p-4 pb-2">
        <Link
          href="/"
          className="block px-2 font-display text-lg font-semibold tracking-tight"
        >
          relay<span className="text-accent">.</span>
        </Link>
      </div>

      <div className="px-4 pb-2 pt-3">
        <button
          type="button"
          onClick={newChat}
          disabled={creating}
          className="pressable flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-[13px] font-medium text-white shadow-lg shadow-accent/20 transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {creating ? (
            <span className="loading loading-dots loading-xs" />
          ) : (
            <>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                <path d="M12 5v14M5 12h14" />
              </svg>
              New chat
            </>
          )}
        </button>
      </div>

      <nav className="flex flex-col gap-0.5 px-4 py-2">
        {NAV.map((item) => {
          const isActive = item.label === active;
          return (
            <Link
              key={item.label}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={
                isActive
                  ? "flex items-center gap-2.5 rounded-lg bg-accent-soft px-3 py-2 text-[13px] font-medium text-accent-hover"
                  : "flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-muted transition-all duration-150 hover:translate-x-0.5 hover:bg-surface-2 hover:text-foreground"
              }
            >
              {ICONS[item.label]}
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-2 flex min-h-0 flex-1 flex-col px-4">
        <p className="mb-2 px-3 font-mono text-[9px] uppercase tracking-[0.2em] text-faint">
          Chats
        </p>
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          <ThreadList activeThreadId={activeThreadId} />
        </div>
      </div>

      <div className="space-y-3 border-t border-border p-4">
        <StatusPill />
        <div className="flex items-center gap-3 px-1">
          <UserButton />
          <span className="text-xs text-faint">Account</span>
        </div>
      </div>
    </aside>
  );
}

export function Sidebar({ active }: { active: string }) {
  return (
    <Suspense
      fallback={
        <aside className="w-64 shrink-0 border-r border-border bg-surface" />
      }
    >
      <SidebarInner active={active} />
    </Suspense>
  );
}
