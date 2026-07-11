import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { StatusPill } from "./workspace-client";

const ICONS: Record<string, React.ReactNode> = {
  Tasks: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[17px] w-[17px]">
      <path d="M8 10h8M8 14h5M21 12a9 9 0 1 1-4.5-7.8L21 3l-.7 4.5A8.96 8.96 0 0 1 21 12z" />
    </svg>
  ),
  Documents: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[17px] w-[17px]">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" />
      <path d="M14 3v5h5" />
    </svg>
  ),
  Usage: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[17px] w-[17px]">
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  ),
  Billing: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-[17px] w-[17px]">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </svg>
  ),
};

const NAV = [
  { label: "Tasks", href: "/workspace" },
  { label: "Documents", href: "/workspace/documents" },
  { label: "Usage", href: "/workspace/usage" },
  { label: "Billing", href: "/workspace/billing" },
] as const;

export function Sidebar({ active }: { active: string }) {
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-surface p-4">
      <Link
        href="/"
        className="mb-8 px-2 font-display text-base font-semibold tracking-tight"
      >
        relay<span className="text-accent">.</span>
      </Link>
      <nav className="flex flex-col gap-0.5">
        {NAV.map((item) => {
          const isActive = item.label === active;
          return (
            <Link
              key={item.label}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={
                isActive
                  ? "flex items-center gap-3 rounded-xl bg-accent-soft px-3 py-2.5 text-sm font-medium text-accent-hover"
                  : "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-foreground"
              }
            >
              {ICONS[item.label]}
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-3">
        <StatusPill />
        <div className="flex items-center gap-3 border-t border-border px-2 pt-4">
          <UserButton />
          <span className="text-xs text-faint">Account</span>
        </div>
      </div>
    </aside>
  );
}
