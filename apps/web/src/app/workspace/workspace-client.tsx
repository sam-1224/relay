"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  createTask,
  createThread,
  fetchStatus,
  getThreadTasks,
  listModels,
  streamTask,
  uploadDocument,
  type StepEventData,
  type TaskComplete,
} from "@/lib/agent-api";
import { Markdown } from "@/components/markdown";
import { announceThreadsChanged } from "./sidebar";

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
  { icon: "🌐", text: "What changed in the latest Next.js release?" },
  { icon: "📄", text: "Summarize my uploaded documents" },
  { icon: "🐙", text: "What is the fastapi/fastapi repo about?" },
];

// Static floor for the switcher — replaced by live /v1/models when it loads.
const FALLBACK_MODELS = ["gpt-4o", "gpt-4o-mini", "gemini-2.5-flash"];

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
      className="animate-fade-in flex items-center gap-2.5 border-b border-warning/30 bg-warning/[0.07] px-6 py-2.5 text-xs"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5 shrink-0 text-warning">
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
    <li className="animate-slide-in relative pl-5">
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
        <pre className="animate-fade-in mb-2 max-h-52 overflow-auto rounded-lg border border-border bg-background p-2.5 font-mono text-[10.5px] leading-relaxed text-muted">
          {JSON.stringify(detail, null, 2)}
        </pre>
      ) : null}
    </li>
  );
}

function AssistantAvatar() {
  return (
    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--gradient-from)] to-[var(--gradient-via)] font-display text-[12px] font-bold italic text-white shadow-md shadow-accent/20">
      r
    </span>
  );
}

function WorkspaceInner() {
  const { getToken } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const threadId = params.get("thread");

  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [steps, setSteps] = useState<StepEventData[]>([]);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [model, setModel] = useState<string>("auto");
  const [attachNote, setAttachNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [modelOptions, setModelOptions] = useState<string[]>(FALLBACK_MODELS);
  useEffect(() => {
    const saved = localStorage.getItem("relay:model");
    if (saved) setModel(saved);
    (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const models = await listModels(token);
        if (models.length) setModelOptions(models.map((m) => m.id));
      } catch {
        // keep fallback list
      }
    })();
  }, [getToken]);
  const pickModel = useCallback((value: string) => {
    setModel(value);
    localStorage.setItem("relay:model", value);
  }, []);

  // Chat attach (+ button): uploads to the document library; the agent's
  // document search picks it up once processing finishes.
  const attach = useCallback(
    async (files: FileList) => {
      try {
        const token = await getToken();
        if (!token) return;
        for (const file of Array.from(files)) {
          setAttachNote(`Uploading ${file.name}…`);
          await uploadDocument(token, file);
        }
        setAttachNote(
          files.length === 1
            ? `${files[0].name} uploaded — processing; ask about it in a moment`
            : `${files.length} files uploaded — processing`,
        );
        setTimeout(() => setAttachNote(null), 6000);
      } catch (err) {
        setAttachNote(err instanceof Error ? err.message : "Upload failed");
        setTimeout(() => setAttachNote(null), 6000);
      }
    },
    [getToken],
  );

  // Load history when the active thread changes.
  useEffect(() => {
    let alive = true;
    setSteps([]);
    if (!threadId) {
      setEntries([]);
      return;
    }
    setLoadingThread(true);
    (async () => {
      try {
        const token = await getToken();
        if (!token || !alive) return;
        const tasks = await getThreadTasks(token, threadId);
        if (!alive) return;
        const restored: ChatEntry[] = [];
        for (const t of tasks) {
          restored.push({ kind: "user", text: t.prompt });
          if (t.answer) {
            restored.push({
              kind: "assistant",
              text: t.answer,
              degraded: t.status === "degraded",
              fallback: t.fallback_used,
            });
          }
        }
        setEntries(restored);
      } catch {
        if (alive) setEntries([{ kind: "error", text: "Could not load this chat" }]);
      } finally {
        if (alive) setLoadingThread(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [threadId, getToken]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries, steps, streamingText]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(
    async (raw?: string) => {
      const text = (raw ?? prompt).trim();
      if (!text || running) return;
      setPrompt("");
      setRunning(true);
      setSteps([]);
      setStreamingText("");
      setEntries((prev) => [...prev, { kind: "user", text }]);

      try {
        const token = await getToken();
        if (!token) throw new Error("Not signed in");

        // Ensure a thread exists so every conversation lands in history.
        let activeThread = threadId;
        if (!activeThread) {
          const thread = await createThread(token);
          activeThread = thread.id;
          router.replace(`/workspace?thread=${thread.id}`, { scroll: false });
        }

        const { task_id } = await createTask(token, text, activeThread, model);
        announceThreadsChanged(); // title/recency updates in the sidebar
        const controller = new AbortController();
        abortRef.current = controller;

        // F11: auto-reconnect on stream drop, resuming via Last-Event-ID.
        let lastSeq = 0;
        let completed = false;
        const MAX_RECONNECTS = 3;
        for (let attempt = 0; attempt <= MAX_RECONNECTS && !completed; attempt++) {
          let dropped = false;
          // Clerk tokens expire in ~60 s — a reconnect after that with the
          // original token 401s. Always fetch a fresh one per attempt.
          const streamToken = attempt === 0 ? token : ((await getToken()) ?? token);
          await streamTask(
            streamToken,
            task_id,
            {
              onStep: (step) => {
                lastSeq = Math.max(lastSeq, step.seq);
                if (step.type === "answer") return;
                if (step.type === "tool_call") {
                  // Tool iteration started — any streamed preamble is stale.
                  setStreamingText("");
                }
                setSteps((prev) =>
                  prev.some((s) => s.seq === step.seq) ? prev : [...prev, step],
                );
              },
              onDelta: (text) => setStreamingText((prev) => prev + text),
              onComplete: (result: TaskComplete) => {
                completed = true;
                setStreamingText("");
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
        setStreamingText("");
        abortRef.current = null;
        inputRef.current?.focus();
      }
    },
    [prompt, running, getToken, threadId, router, model],
  );

  return (
    <div className="flex flex-1 overflow-hidden">
      {/* Center: conversation */}
      <main className="relative flex flex-1 flex-col">
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-8">
          {loadingThread ? (
            <div className="mx-auto max-w-2xl space-y-4">
              <div className="skeleton-warm ml-auto h-10 w-1/2 rounded-2xl" />
              <div className="skeleton-warm h-24 w-3/4 rounded-2xl" />
              <div className="skeleton-warm ml-auto h-10 w-2/5 rounded-2xl" />
            </div>
          ) : null}

          {!loadingThread && entries.length === 0 && !running ? (
            <div className="flex h-full flex-col items-center justify-center">
              <h1 className="animate-fade-up text-balance text-center font-display text-3xl font-medium tracking-tight">
                What should we{" "}
                <em className="text-gradient italic">dig into</em> today?
              </h1>
              <p className="animate-fade-up delay-1 mt-3 max-w-sm text-center text-sm leading-relaxed text-muted">
                Live web, your documents, public GitHub repos — every answer
                cited, every step visible.
              </p>
              <div className="animate-fade-up delay-2 mt-8 flex flex-col gap-2 sm:flex-row">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s.text}
                    type="button"
                    onClick={() => run(s.text)}
                    className="pressable rounded-xl border border-border bg-surface px-4 py-3 text-left text-xs text-muted transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:text-foreground hover:shadow-lg hover:shadow-black/20"
                  >
                    <span className="mr-2" aria-hidden>{s.icon}</span>
                    {s.text}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="mx-auto w-full max-w-2xl space-y-5">
            {entries.map((entry, i) =>
              entry.kind === "user" ? (
                <div
                  key={i}
                  className="animate-pop-in ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-accent-soft px-4.5 py-3 text-sm leading-relaxed"
                >
                  {entry.text}
                </div>
              ) : entry.kind === "error" ? (
                <div
                  key={i}
                  className="animate-pop-in flex w-fit max-w-[80%] items-center gap-2.5 rounded-2xl border border-danger/30 bg-danger/[0.07] px-4.5 py-3 text-sm"
                >
                  <span className="text-danger">⚠</span> {entry.text}
                </div>
              ) : (
                <div key={i} className="animate-pop-in flex gap-3">
                  <AssistantAvatar />
                  <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-border bg-surface px-5 py-4">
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
              <div className="animate-pop-in flex gap-3" aria-live="polite">
                <AssistantAvatar />
                {streamingText ? (
                  <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-border bg-surface px-5 py-4">
                    <Markdown>{streamingText}</Markdown>
                    <span className="pulse-dot ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 bg-accent" aria-hidden />
                  </div>
                ) : (
                  <div className="flex items-center gap-3 rounded-2xl rounded-tl-md border border-border bg-surface px-5 py-4">
                    <span className="loading loading-dots loading-sm text-accent" />
                    <span className="font-mono text-[11px] text-faint">
                      {steps.length > 0
                        ? `${steps[steps.length - 1]?.tool_name ?? "working"}…`
                        : "thinking…"}
                    </span>
                  </div>
                )}
              </div>
            ) : null}
            <div ref={chatEndRef} />
          </div>
        </div>

        {/* input bar */}
        <div className="px-6 pb-6">
          <div className="mx-auto max-w-2xl">
            {attachNote ? (
              <div className="animate-fade-in mb-2 flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-2 text-xs text-muted">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-3.5 w-3.5 shrink-0 text-accent-hover">
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66L9.41 17.4a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                </svg>
                {attachNote}
              </div>
            ) : null}
            <form
              className="glow relative flex items-center gap-1.5 rounded-2xl border border-border bg-surface p-2 shadow-xl shadow-black/25 transition-shadow focus-within:shadow-accent/10"
              onSubmit={(e) => {
                e.preventDefault();
                run();
              }}
            >
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".pdf,.md,.txt,.docx"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) attach(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                title="Attach documents (pdf, md, txt, docx)"
                aria-label="Attach documents"
                className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border text-muted transition-colors hover:border-accent/40 hover:text-accent-hover"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
              <input
                ref={inputRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={running ? "Agent is working…" : "Ask the agent anything…"}
                disabled={running}
                aria-label="Task prompt"
                className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm outline-none placeholder:text-faint"
              />
              <select
                value={model}
                onChange={(e) => pickModel(e.target.value)}
                aria-label="Model"
                title="Model"
                className="h-9 max-w-[130px] shrink-0 cursor-pointer rounded-xl border border-border bg-surface-2 px-2 font-mono text-[10.5px] text-muted outline-none transition-colors hover:text-foreground"
              >
                <option value="auto">auto</option>
                {modelOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={running || !prompt.trim()}
                className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white transition-all hover:bg-accent-hover disabled:opacity-40"
                aria-label="Run task"
              >
                {running ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                    <path d="M12 19V5M5 12l7-7 7 7" />
                  </svg>
                )}
              </button>
            </form>
          </div>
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

export default function WorkspaceClient() {
  return (
    <Suspense
      fallback={<div className="flex-1" aria-busy="true" />}
    >
      <WorkspaceInner />
    </Suspense>
  );
}
