"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createTask,
  fetchStatus,
  streamTask,
  type StepEventData,
  type TaskComplete,
} from "@/lib/agent-api";
import { Markdown } from "@/components/markdown";

type ChatEntry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; degraded?: boolean; fallback?: boolean }
  | { kind: "error"; text: string };

const CAPABILITY_LABELS: Record<string, string> = {
  "web-search": "web search",
  docs: "document search",
  github: "GitHub",
};

const SUGGESTIONS = [
  "What changed in the latest Next.js release?",
  "Summarize my uploaded documents",
  "What is the fastapi/fastapi repo about?",
];

export function StatusPill() {
  const [status, setStatus] = useState<
    "operational" | "degraded" | "outage" | "unknown"
  >("unknown");
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const s = await fetchStatus();
      if (alive) setStatus(s?.status ?? "unknown");
    };
    poll();
    const id = setInterval(poll, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  const color =
    status === "operational"
      ? "bg-success"
      : status === "degraded"
        ? "bg-warning"
        : status === "outage"
          ? "bg-danger"
          : "bg-faint";
  const label = status === "unknown" ? "connecting…" : status;
  return (
    <span
      className="flex items-center gap-2 rounded-full border border-border bg-surface-2 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted"
      role="status"
      aria-label={`System status: ${label}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} aria-hidden />
      {label}
    </span>
  );
}

/** Degraded banner (spec §7): names the capability that's unavailable. */
export function DegradedBanner() {
  const [downCapabilities, setDownCapabilities] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const s = await fetchStatus();
      if (!alive) return;
      const caps = s?.capabilities ?? {};
      setDownCapabilities(
        Object.entries(caps)
          .filter(([, state]) => state !== "ok")
          .map(([name]) => CAPABILITY_LABELS[name] ?? name),
      );
    };
    poll();
    const id = setInterval(poll, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  if (downCapabilities.length === 0) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 border-b border-warning/30 bg-warning/[0.07] px-6 py-2.5 text-xs text-warning"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5 shrink-0">
        <path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      </svg>
      <span className="text-foreground/90">
        {downCapabilities.join(" and ")} currently unavailable — the agent will
        answer using its remaining capabilities.
      </span>
    </div>
  );
}

const STEP_META: Record<
  string,
  { label: string; color: string; icon: React.ReactNode }
> = {
  thinking: {
    label: "thinking",
    color: "text-faint",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3 w-3">
        <circle cx="12" cy="12" r="9" /><path d="M12 8v4l2.5 2.5" />
      </svg>
    ),
  },
  tool_call: {
    label: "call",
    color: "text-accent-hover",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3 w-3">
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    ),
  },
  tool_result: {
    label: "result",
    color: "text-success",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3 w-3">
        <path d="M19 12H5M11 18l-6-6 6-6" />
      </svg>
    ),
  },
};

function TimelineStep({ step }: { step: StepEventData }) {
  const [expanded, setExpanded] = useState(false);
  const meta = STEP_META[step.type] ?? STEP_META.thinking;
  const detail = step.input ?? step.output;
  return (
    <li className="relative pl-5">
      {/* connector dot */}
      <span
        className={`absolute left-0 top-[7px] flex h-3.5 w-3.5 items-center justify-center ${meta.color}`}
        aria-hidden
      >
        {meta.icon}
      </span>
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="group flex w-full items-baseline gap-2 py-1 text-left"
        aria-expanded={expanded}
        disabled={!detail}
      >
        <span className="font-mono text-[11px] text-foreground/85">
          {step.tool_name ?? meta.label}
        </span>
        {step.latency_ms != null ? (
          <span className="font-mono text-[10px] text-faint">
            {step.latency_ms} ms
          </span>
        ) : null}
        {detail ? (
          <span className="ml-auto font-mono text-[10px] text-faint transition-colors group-hover:text-muted">
            {expanded ? "−" : "+"}
          </span>
        ) : null}
      </button>
      {expanded && detail ? (
        <pre className="mb-2 max-h-52 overflow-auto rounded-lg border border-border bg-background p-2.5 font-mono text-[10.5px] leading-relaxed text-muted">
          {JSON.stringify(detail, null, 2)}
        </pre>
      ) : null}
    </li>
  );
}

function AssistantAvatar() {
  return (
    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--gradient-from)] to-[var(--gradient-via)] font-display text-[11px] font-bold text-white">
      r.
    </span>
  );
}

export default function WorkspaceClient() {
  const { getToken } = useAuth();
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [steps, setSteps] = useState<StepEventData[]>([]);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries, steps]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(
    async (raw?: string) => {
      const text = (raw ?? prompt).trim();
      if (!text || running) return;
      setPrompt("");
      setRunning(true);
      setSteps([]);
      setEntries((prev) => [...prev, { kind: "user", text }]);

      try {
        const token = await getToken();
        if (!token) throw new Error("Not signed in");
        const { task_id } = await createTask(token, text);
        const controller = new AbortController();
        abortRef.current = controller;

        // F11: auto-reconnect on stream drop, resuming from the last seen
        // step via Last-Event-ID (server replays from task_steps).
        let lastSeq = 0;
        let completed = false;
        const MAX_RECONNECTS = 3;
        for (let attempt = 0; attempt <= MAX_RECONNECTS && !completed; attempt++) {
          let dropped = false;
          await streamTask(
            token,
            task_id,
            {
              onStep: (step) => {
                lastSeq = Math.max(lastSeq, step.seq);
                if (step.type === "answer") return;
                setSteps((prev) =>
                  prev.some((s) => s.seq === step.seq) ? prev : [...prev, step],
                );
              },
              onComplete: (result: TaskComplete) => {
                completed = true;
                setEntries((prev) => [
                  ...prev,
                  {
                    kind: "assistant",
                    text: result.answer ?? "(no answer)",
                    degraded: result.status === "degraded",
                    fallback: result.fallback_used,
                  },
                ]);
              },
              onError: (message) => {
                dropped = true;
                if (attempt === MAX_RECONNECTS) {
                  setEntries((prev) => [...prev, { kind: "error", text: message }]);
                }
              },
            },
            attempt > 0 ? String(lastSeq) : undefined,
            controller.signal,
          );
          if (!dropped || controller.signal.aborted) break;
          await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        }
      } catch (err) {
        setEntries((prev) => [
          ...prev,
          { kind: "error", text: err instanceof Error ? err.message : "Task failed" },
        ]);
      } finally {
        setRunning(false);
        abortRef.current = null;
        inputRef.current?.focus();
      }
    },
    [prompt, running, getToken],
  );

  return (
    <div className="flex flex-1 overflow-hidden">
      {/* Center: conversation */}
      <main className="relative flex flex-1 flex-col">
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-8">
          {entries.length === 0 && !running ? (
            <div className="flex h-full flex-col items-center justify-center">
              <h1 className="font-display text-2xl font-semibold tracking-tight">
                What should the agent{" "}
                <em className="font-serif italic text-gradient">dig into</em>?
              </h1>
              <p className="mt-3 max-w-sm text-center text-sm text-muted">
                Live web, your documents, public GitHub repos — every answer
                cited, every step visible.
              </p>
              <div className="mt-8 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => run(s)}
                    className="rounded-full border border-border bg-surface px-4 py-2 text-xs text-muted transition-all hover:border-accent/40 hover:text-foreground"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {entries.map((entry, i) =>
            entry.kind === "user" ? (
              <div
                key={i}
                className="ml-auto w-fit max-w-[78%] rounded-2xl rounded-br-md bg-accent-soft px-4.5 py-3 text-sm"
              >
                {entry.text}
              </div>
            ) : entry.kind === "error" ? (
              <div
                key={i}
                className="flex w-fit max-w-[78%] items-center gap-2.5 rounded-2xl border border-danger/30 bg-danger/[0.07] px-4.5 py-3 text-sm"
              >
                <span className="text-danger">⚠</span> {entry.text}
              </div>
            ) : (
              <div key={i} className="flex max-w-[85%] gap-3">
                <AssistantAvatar />
                <div className="min-w-0 rounded-2xl rounded-tl-md border border-border bg-surface px-4.5 py-3.5">
                  {entry.degraded || entry.fallback ? (
                    <p className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-warning">
                      <span className="h-1 w-1 rounded-full bg-warning" />
                      {entry.degraded ? "partial result" : "backup model"}
                    </p>
                  ) : null}
                  <Markdown>{entry.text}</Markdown>
                </div>
              </div>
            ),
          )}

          {running ? (
            <div className="flex max-w-[85%] gap-3" aria-live="polite">
              <AssistantAvatar />
              <div className="w-72 space-y-2.5 rounded-2xl rounded-tl-md border border-border bg-surface px-4.5 py-4">
                <div className="skeleton h-3 w-4/5 rounded" />
                <div className="skeleton h-3 w-3/5 rounded" />
                <div className="skeleton h-3 w-2/3 rounded" />
              </div>
            </div>
          ) : null}
          <div ref={chatEndRef} />
        </div>

        {/* input bar */}
        <div className="px-6 pb-6">
          <form
            className="glow relative flex items-center gap-2 rounded-2xl border border-border bg-surface p-2 shadow-xl shadow-black/20"
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <input
              ref={inputRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={running ? "Agent is working…" : "Ask the agent anything…"}
              disabled={running}
              aria-label="Task prompt"
              className="flex-1 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-faint"
            />
            <button
              type="submit"
              disabled={running || !prompt.trim()}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white transition-all hover:bg-accent-hover disabled:opacity-40"
              aria-label="Run task"
            >
              {running ? (
                <span className="pulse-dot h-2 w-2 rounded-full bg-white" />
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              )}
            </button>
          </form>
        </div>
      </main>

      {/* Right: agent timeline */}
      <aside className="hidden w-80 shrink-0 flex-col border-l border-border bg-surface xl:flex">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
            Agent timeline
          </span>
          {running ? (
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
          ) : null}
        </div>
        <ol className="relative flex-1 space-y-0.5 overflow-y-auto p-5" aria-label="Agent steps">
          {steps.length === 0 ? (
            <p className="text-xs leading-relaxed text-faint">
              {running
                ? "Waiting for the first step…"
                : "Tool calls stream here while a task runs — inputs, outputs, latency."}
            </p>
          ) : (
            steps.map((step) => <TimelineStep key={step.seq} step={step} />)
          )}
        </ol>
      </aside>
    </div>
  );
}
