import Link from "next/link";
import { SignedIn, SignedOut } from "@clerk/nextjs";

/* ─── tiny inline icons (no icon lib — keep bundle lean) ─── */
const GlobeIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9s1.3-6.4 3.8-9z" />
  </svg>
);
const DocIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </svg>
);
const BranchIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
    <circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="9" r="2.5" />
    <path d="M6 8.5v7M6 12c0-2 1.5-3 4-3h5.5" />
  </svg>
);
const EyeIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" />
  </svg>
);
const ShieldIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
    <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" />
  </svg>
);
const BoltIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-5 w-5">
    <path d="M13 2L4.5 13.5H11L9.5 22 19 10h-6.5L13 2z" />
  </svg>
);

const FEATURES = [
  {
    icon: GlobeIcon,
    title: "Live web research",
    body: "Searches the web in real time and cites every source. No stale answers, no invented links.",
    span: "sm:col-span-2",
  },
  {
    icon: DocIcon,
    title: "Your documents, understood",
    body: "Drop in PDFs and notes. Semantic search over every paragraph, answers cited to the exact chunk.",
    span: "",
  },
  {
    icon: BranchIcon,
    title: "GitHub aware",
    body: "Point it at any public repo — architecture, commits, issues, files.",
    span: "",
  },
  {
    icon: EyeIcon,
    title: "Every step visible",
    body: "A live timeline shows each tool call, its inputs, and its results as the agent works. No black box.",
    span: "sm:col-span-2",
  },
];

const STEPS = [
  { n: "01", title: "Ask anything", body: "One prompt. The agent plans which tools it needs." },
  { n: "02", title: "Watch it work", body: "Tool calls stream live — search, read, cross-reference." },
  { n: "03", title: "Get cited answers", body: "Every claim links to a source you can verify." },
];

function DemoPanel() {
  return (
    <div className="glow relative mx-auto w-full max-w-3xl rounded-[20px] border border-border bg-surface/80 text-left shadow-2xl shadow-black/40">
      {/* window chrome */}
      <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
        <span className="h-2.5 w-2.5 rounded-full bg-danger/70" />
        <span className="h-2.5 w-2.5 rounded-full bg-warning/70" />
        <span className="h-2.5 w-2.5 rounded-full bg-success/70" />
        <span className="ml-3 font-mono text-[11px] text-faint">relay — workspace</span>
        <span className="ml-auto flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-[10px] text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-success" /> operational
        </span>
      </div>
      <div className="grid sm:grid-cols-[1fr_240px]">
        {/* chat side */}
        <div className="space-y-4 p-6">
          <div className="ml-auto w-fit max-w-[85%] rounded-xl rounded-br-sm bg-accent-soft px-4 py-2.5 text-sm">
            Compare our Q3 numbers with what competitors reported publicly
          </div>
          <div className="w-fit max-w-[92%] rounded-xl rounded-bl-sm border border-border bg-surface-2 px-4 py-3 text-sm leading-relaxed">
            <p>
              Your Q3 revenue grew <strong>18%</strong>{" "}
              <span className="font-mono text-[11px] text-accent-hover">[chunk:a4f2…]</span>, ahead
              of the 11% sector average reported by{" "}
              <span className="underline decoration-accent/40 underline-offset-2">Reuters</span>.
              Two competitors missed guidance…
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-faint">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent" />
            synthesizing from 6 sources
          </div>
        </div>
        {/* timeline side */}
        <div className="hidden border-l border-border p-5 sm:block">
          <p className="mb-4 font-mono text-[10px] uppercase tracking-widest text-faint">
            Agent timeline
          </p>
          <ol className="space-y-3 font-mono text-[11px]">
            {[
              ["search_documents", "q3 revenue", "text-success"],
              ["web_search", "competitor Q3", "text-success"],
              ["get_chunk", "a4f2…", "text-success"],
              ["synthesize", "", "text-accent-hover"],
            ].map(([tool, arg, color], i) => (
              <li key={i} className="flex items-start gap-2">
                <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current ${color}`} />
                <span className="text-muted">
                  {tool}
                  {arg ? <span className="text-faint">({arg})</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

export default function Landing() {
  return (
    <div className="relative min-h-screen overflow-x-clip">
      {/* ambient background */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="hero-grid absolute inset-x-0 top-0 h-[720px]" />
        <div className="orb absolute -top-40 left-1/2 h-[480px] w-[720px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse,rgba(110,107,245,0.28),rgba(167,139,250,0.12)_55%,transparent_75%)]" />
      </div>

      {/* nav */}
      <header className="glass sticky top-0 z-40 border-b border-border/60">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="font-display text-lg font-semibold tracking-tight">
            relay<span className="text-accent">.</span>
          </Link>
          <nav className="flex items-center gap-2">
            <a
              href="#features"
              className="hidden rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:text-foreground sm:block"
            >
              Features
            </a>
            <a
              href="#pricing"
              className="hidden rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:text-foreground sm:block"
            >
              Pricing
            </a>
            <SignedOut>
              <Link
                href="/sign-in"
                className="rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:text-foreground"
              >
                Sign in
              </Link>
              <Link
                href="/sign-up"
                className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-85"
              >
                Get started
              </Link>
            </SignedOut>
            <SignedIn>
              <Link
                href="/workspace"
                className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-85"
              >
                Open workspace →
              </Link>
            </SignedIn>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6">
        {/* hero */}
        <section className="flex flex-col items-center pb-24 pt-20 text-center sm:pt-28">
          <div className="animate-fade-up mb-6 flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            Powered by the Model Context Protocol
          </div>
          <h1 className="animate-fade-up delay-1 max-w-3xl text-balance font-display text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            An AI agent that{" "}
            <em className="font-serif italic text-gradient">actually does</em>{" "}
            the work
          </h1>
          <p className="animate-fade-up delay-2 mt-6 max-w-xl text-balance text-base leading-relaxed text-muted">
            Relay searches the live web, reads your documents, and digs through
            GitHub repos — streaming every step it takes and citing every claim
            it makes.
          </p>
          <div className="animate-fade-up delay-3 mt-9 flex items-center gap-3">
            <Link
              href="/sign-up"
              className="rounded-xl bg-accent px-6 py-3 text-sm font-medium text-white shadow-lg shadow-accent/25 transition-all hover:bg-accent-hover hover:shadow-accent/40"
            >
              Start free — 20 tasks/mo
            </Link>
            <a
              href="#demo"
              className="rounded-xl border border-border bg-surface px-6 py-3 text-sm text-muted transition-colors hover:border-border-strong hover:text-foreground"
            >
              See it work
            </a>
          </div>
          <div id="demo" className="animate-fade-up delay-4 mt-16 w-full">
            <DemoPanel />
          </div>
        </section>

        {/* features bento */}
        <section id="features" className="scroll-mt-24 py-20">
          <p className="mb-2 text-center font-mono text-xs uppercase tracking-[0.2em] text-accent-hover">
            Capabilities
          </p>
          <h2 className="mx-auto max-w-lg text-balance text-center font-display text-3xl font-semibold tracking-tight">
            Three tools. One agent.{" "}
            <em className="font-serif italic text-muted">Zero hand-waving.</em>
          </h2>
          <div className="mt-12 grid gap-4 sm:grid-cols-3">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className={`group rounded-[20px] border border-border bg-surface p-7 transition-colors hover:border-border-strong ${f.span}`}
              >
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-2 text-accent-hover transition-colors group-hover:border-accent/40">
                  {f.icon}
                </div>
                <h3 className="font-display text-base font-semibold">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* how it works */}
        <section className="border-t border-border py-20">
          <div className="grid gap-10 sm:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n}>
                <p className="font-mono text-xs text-accent-hover">{s.n}</p>
                <h3 className="mt-3 font-display text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* trust strip */}
        <section className="border-t border-border py-14">
          <div className="flex flex-wrap items-center justify-center gap-x-10 gap-y-4 text-xs text-faint">
            <span className="flex items-center gap-2">{ShieldIcon} Read-only by design — the agent can never write or delete</span>
            <span className="flex items-center gap-2">{BoltIcon} Multi-provider failover, circuit-breaker degradation</span>
            <span className="flex items-center gap-2">{EyeIcon} 92% pass rate on a 25-task eval suite</span>
          </div>
        </section>

        {/* pricing */}
        <section id="pricing" className="scroll-mt-24 border-t border-border py-20">
          <h2 className="text-center font-display text-3xl font-semibold tracking-tight">
            Simple pricing
          </h2>
          <p className="mt-3 text-center text-sm text-muted">
            Start free. Upgrade when you need more room.
          </p>
          <div className="mx-auto mt-12 grid max-w-3xl gap-4 sm:grid-cols-2">
            <div className="rounded-[20px] border border-border bg-surface p-8">
              <h3 className="font-display text-base font-semibold">Free</h3>
              <p className="mt-4 font-display text-4xl font-semibold">
                $0<span className="text-sm font-normal text-muted"> forever</span>
              </p>
              <ul className="mt-6 space-y-2.5 text-sm text-muted">
                <li>20 agent tasks / month</li>
                <li>All three tool integrations</li>
                <li>Live step timeline</li>
              </ul>
              <Link
                href="/sign-up"
                className="mt-8 block rounded-xl border border-border py-2.5 text-center text-sm transition-colors hover:border-border-strong"
              >
                Get started
              </Link>
            </div>
            <div className="glow relative rounded-[20px] border border-accent/40 bg-surface p-8">
              <span className="absolute -top-3 right-6 rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-white">
                Most popular
              </span>
              <h3 className="font-display text-base font-semibold">Pro</h3>
              <p className="mt-4 font-display text-4xl font-semibold">
                $9<span className="text-sm font-normal text-muted"> /month</span>
              </p>
              <ul className="mt-6 space-y-2.5 text-sm text-muted">
                <li>500 agent tasks / month</li>
                <li>Priority task queue</li>
                <li>Full usage analytics</li>
              </ul>
              <Link
                href="/sign-up"
                className="mt-8 block rounded-xl bg-accent py-2.5 text-center text-sm font-medium text-white shadow-lg shadow-accent/25 transition-colors hover:bg-accent-hover"
              >
                Start with Pro
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-10 text-xs text-faint sm:flex-row">
          <span className="font-display text-sm font-semibold text-muted">
            relay<span className="text-accent">.</span>
          </span>
          <span>Read-only agent · Stripe test mode · Built on MCP</span>
        </div>
      </footer>
    </div>
  );
}
