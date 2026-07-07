import { UserButton } from "@clerk/nextjs";
import { currentUser } from "@clerk/nextjs/server";

export default async function Workspace() {
  const user = await currentUser();

  return (
    <div className="flex min-h-screen">
      {/* Slim sidebar — spec §7 screen 2 */}
      <aside className="flex w-52 flex-col border-r border-border bg-surface p-4">
        <span className="mb-8 text-sm font-semibold tracking-tight">
          Relay
        </span>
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
        <div className="mt-auto">
          <UserButton />
        </div>
      </aside>

      {/* Center conversation area — chat lands in week 2 */}
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 className="text-xl font-semibold">
          Welcome{user?.firstName ? `, ${user.firstName}` : ""}.
        </h1>
        <p className="max-w-md text-sm text-muted">
          Your agent workspace is ready. Task running, document upload, and
          the live agent timeline arrive with the agent service (week 2).
        </p>
      </main>
    </div>
  );
}
