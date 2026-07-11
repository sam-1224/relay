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

type ChatEntry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; degraded?: boolean; fallback?: boolean }
  | { kind: "error"; text: string };

const CAPABILITY_LABELS: Record<string, string> = {
  "web-search": "web search",
  docs: "document search",
  github: "GitHub",
};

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
      className="border-b border-warning/40 bg-warning/10 px-6 py-2 text-xs"
    >
      {downCapabilities.join(" and ")} currently unavailable — the agent will
      answer using its remaining capabilities.
    </div>
  );
}

export function StatusPill() {
  const [status, setStatus] = useState<"operational" | "degraded" | "outage" | "unknown">(
    "unknown",
  );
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
          : "bg-muted";
  const label =
    status === "unknown" ? "status unavailable" : status;
  return (
    <span
      className="flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs text-muted"
      role="status"
      aria-label={`System status: ${label}`}
    >
      <span className={`h-2 w-2 rounded-full ${color}`} aria-hidden />
      {label}
    </span>
  );
}

function TimelineStep({ step }: { step: StepEventData }) {
  const [expanded, setExpanded] = useState(false);
  const label =
    step.type === "tool_call"
      ? `→ ${step.tool_name}`
      : step.type === "tool_result"
        ? `← ${step.tool_name} ${step.latency_ms != null ? `(${step.latency_ms} ms)` : ""}`
        : step.type;
  const detail = step.input ?? step.output;
  return (
    <li className="border-l-2 border-border pl-3 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full items-center gap-1 py-1 text-left text-muted transition-colors hover:text-foreground"
        aria-expanded={expanded}
      >
        <span className="font-mono">{label}</span>
        {detail ? <span aria-hidden>{expanded ? "▾" : "▸"}</span> : null}
      </button>
      {expanded && detail ? (
        <pre className="mb-2 max-h-48 overflow-auto rounded-[10px] border border-border bg-background p-2 font-mono text-[11px]">
          {JSON.stringify(detail, null, 2)}
        </pre>
      ) : null}
    </li>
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries, steps]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(async () => {
    const text = prompt.trim();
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
              if (step.type === "answer") return; // answer arrives via task_complete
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
    }
  }, [prompt, running, getToken]);

  return (
    <div className="flex flex-1 overflow-hidden">
      {/* Center: conversation */}
      <main className="flex flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {entries.length === 0 && !running ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-medium">Ask the agent anything.</p>
              <p className="max-w-sm text-xs text-muted">
                It can search the live web and cite sources. Try:
                “What changed in the latest Next.js release?”
              </p>
            </div>
          ) : null}
          {entries.map((entry, i) => (
            <div
              key={i}
              className={
                entry.kind === "user"
                  ? "ml-auto max-w-[80%] rounded-[10px] bg-accent/10 px-4 py-2 text-sm"
                  : entry.kind === "error"
                    ? "max-w-[80%] rounded-[10px] border border-danger/40 bg-danger/10 px-4 py-2 text-sm"
                    : "max-w-[80%] rounded-[10px] border border-border bg-surface px-4 py-2 text-sm"
              }
            >
              {entry.kind === "assistant" && (entry.degraded || entry.fallback) ? (
                <p className="mb-1 text-[11px] text-warning">
                  {entry.degraded ? "partial result" : "ran on backup model"}
                </p>
              ) : null}
              <p className="whitespace-pre-wrap">{entry.text}</p>
            </div>
          ))}
          {running ? (
            <div className="max-w-[80%] space-y-2" aria-live="polite">
              <div className="h-4 w-48 animate-pulse rounded bg-border" />
              <div className="h-4 w-72 animate-pulse rounded bg-border" />
            </div>
          ) : null}
          <div ref={chatEndRef} />
        </div>
        <form
          className="flex gap-2 border-t border-border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={running ? "Agent is working…" : "Ask the agent…"}
            disabled={running}
            aria-label="Task prompt"
            className="flex-1 rounded-[10px] border border-border bg-surface px-4 py-2 text-sm outline-none placeholder:text-muted focus:border-accent"
          />
          <button
            type="submit"
            disabled={running || !prompt.trim()}
            className="rounded-[10px] bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            Run
          </button>
        </form>
      </main>

      {/* Right: agent timeline (spec §7 screen 2) */}
      <aside className="hidden w-80 flex-col border-l border-border bg-surface lg:flex">
        <div className="border-b border-border p-4 text-sm font-semibold">
          Agent timeline
        </div>
        <ol className="flex-1 space-y-1 overflow-y-auto p-4" aria-label="Agent steps">
          {steps.length === 0 ? (
            <p className="text-xs text-muted">
              {running ? "Waiting for first step…" : "Steps appear here while a task runs."}
            </p>
          ) : (
            steps.map((step) => <TimelineStep key={step.seq} step={step} />)
          )}
        </ol>
      </aside>
    </div>
  );
}
