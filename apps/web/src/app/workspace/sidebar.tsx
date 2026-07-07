import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { StatusPill } from "./workspace-client";

const NAV = [
  { label: "Tasks", href: "/workspace" },
  { label: "Documents", href: "/workspace/documents" },
  { label: "Usage", href: "/workspace" }, // week 4: usage dashboard
  { label: "Settings", href: "/workspace" }, // week 4+
] as const;

export function Sidebar({ active }: { active: string }) {
  return (
    <aside className="flex w-52 shrink-0 flex-col border-r border-border bg-surface p-4">
      <span className="mb-8 text-sm font-semibold tracking-tight">Relay</span>
      <nav className="flex flex-col gap-1 text-sm">
        {NAV.map((item) => (
          <Link
            key={item.label}
            href={item.href}
            className={
              item.label === active
                ? "rounded-[10px] bg-border px-3 py-2 text-foreground"
                : "rounded-[10px] px-3 py-2 text-muted transition-colors hover:bg-border hover:text-foreground"
            }
            aria-current={item.label === active ? "page" : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="mt-auto flex items-center justify-between">
        <UserButton />
        <StatusPill />
      </div>
    </aside>
  );
}
