import Link from "next/link";
import { SignedIn, SignedOut } from "@clerk/nextjs";

const features = [
  {
    title: "Web research",
    body: "The agent searches the live web and cites its sources — no stale answers.",
  },
  {
    title: "Your documents",
    body: "Upload PDFs and notes. Ask questions, get answers with chunk-level citations.",
  },
  {
    title: "GitHub aware",
    body: "Point it at a public repo and ask anything — architecture, bugs, history.",
  },
];

export default function Landing() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6">
      <header className="flex items-center justify-between py-6">
        <span className="text-lg font-semibold tracking-tight">Relay</span>
        <nav className="flex items-center gap-4">
          <SignedOut>
            <Link
              href="/sign-in"
              className="text-sm text-muted transition-colors hover:text-foreground"
            >
              Sign in
            </Link>
            <Link
              href="/sign-up"
              className="rounded-[10px] bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
            >
              Get started
            </Link>
          </SignedOut>
          <SignedIn>
            <Link
              href="/workspace"
              className="rounded-[10px] bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
            >
              Open workspace
            </Link>
          </SignedIn>
        </nav>
      </header>

      <section className="flex flex-col items-center gap-6 py-24 text-center">
        <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          An AI agent that actually does things.
        </h1>
        <p className="max-w-xl text-base text-muted">
          Relay searches the web, reads your documents, and queries GitHub
          repos — every step visible, every claim cited.
        </p>
        <Link
          href="/sign-up"
          className="rounded-[10px] bg-accent px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
        >
          Start free — 20 tasks/month
        </Link>
      </section>

      <section className="grid gap-4 pb-24 sm:grid-cols-3">
        {features.map((f) => (
          <div
            key={f.title}
            className="rounded-[10px] border border-border bg-surface p-6"
          >
            <h2 className="mb-2 text-sm font-semibold">{f.title}</h2>
            <p className="text-sm text-muted">{f.body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
