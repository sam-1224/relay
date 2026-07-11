import Link from "next/link";
import { SignUp } from "@clerk/nextjs";

export default function SignUpPage() {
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
            Twenty tasks a month,{" "}
            <em className="font-serif italic text-gradient">free forever</em>
          </h1>
          <ul className="mt-6 space-y-3 text-sm text-muted">
            <li className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              Live web research with citations
            </li>
            <li className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              Semantic search over your documents
            </li>
            <li className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              GitHub repo analysis
            </li>
          </ul>
        </div>
        <p className="text-xs text-faint">No card required.</p>
      </div>
      {/* form panel */}
      <div className="flex items-center justify-center p-6">
        <SignUp />
      </div>
    </main>
  );
}
