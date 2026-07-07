import { UserButton } from "@clerk/nextjs";
import WorkspaceClient, { StatusPill } from "./workspace-client";

export default function Workspace() {
  return (
    <div className="flex h-screen">
      {/* Slim sidebar — spec §7 screen 2 */}
      <aside className="flex w-52 shrink-0 flex-col border-r border-border bg-surface p-4">
        <span className="mb-8 text-sm font-semibold tracking-tight">Relay</span>
        <nav className="flex flex-col gap-1 text-sm">
          {["Tasks", "Documents", "Usage", "Settings"].map((item) => (
            <span
              key={item}
              className="cursor-default rounded-[10px] px-3 py-2 text-muted transition-colors hover:bg-border hover:text-foreground"
            >
              {item}
            </span>
          ))}
        </nav>
        <div className="mt-auto flex items-center justify-between">
          <UserButton />
          <StatusPill />
        </div>
      </aside>
      <WorkspaceClient />
    </div>
  );
}
