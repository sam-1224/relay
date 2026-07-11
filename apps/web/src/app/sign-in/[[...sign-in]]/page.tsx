import Link from "next/link";
import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      {/* brand panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-border p-10 lg:flex">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
          <div className="orb absolute -bottom-32 -left-24 h-[420px] w-[560px] rounded-full bg-[radial-gradient(ellipse,rgba(110,107,245,0.25),transparent_70%)]" />
          <div className="hero-grid absolute inset-0" />
        </div>
        <Link href="/" className="font-display text-lg font-semibold tracking-tight">
          relay<span className="text-accent">.</span>
        </Link>
        <div>
          <h1 className="max-w-md font-display text-4xl font-semibold leading-tight tracking-tight">
            Welcome back to your{" "}
            <em className="font-serif italic text-gradient">copilot</em>
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
            Your documents, your repos, the live web — one agent, every step
            visible.
          </p>
        </div>
        <p className="text-xs text-faint">Read-only by design. Cited by default.</p>
      </div>
      {/* form panel */}
      <div className="flex items-center justify-center p-6">
        <SignIn />
      </div>
    </main>
  );
}
