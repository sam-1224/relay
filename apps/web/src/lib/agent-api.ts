/** Client for the agent service (spec §6). EventSource can't send an
 * Authorization header, so SSE is consumed via fetch + stream parsing. */

export interface StepEventData {
  seq: number;
  type: "thinking" | "tool_call" | "tool_result" | "answer";
  tool_name?: string | null;
  input?: Record<string, unknown> | null;
  output?: Record<string, unknown> | null;
  latency_ms?: number | null;
}

export interface TaskComplete {
  status: "done" | "failed" | "degraded";
  answer: string | null;
  model_used: string | null;
  fallback_used: boolean;
  cost_usd: number;
  duration_ms: number | null;
}

const AGENT_URL =
  process.env.NEXT_PUBLIC_AGENT_SERVICE_URL ?? "http://localhost:8000";

export interface Thread {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ThreadTask {
  id: string;
  prompt: string;
  status: string;
  answer: string | null;
  fallback_used: boolean;
  created_at: string;
}

async function authed(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(`${AGENT_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      authorization: `Bearer ${token}`,
    },
  });
}

export async function createThread(token: string): Promise<Thread> {
  const resp = await authed(token, "/v1/threads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!resp.ok) throw new Error(`Could not create chat (${resp.status})`);
  return resp.json();
}

export async function listThreads(token: string): Promise<Thread[]> {
  const resp = await authed(token, "/v1/threads", { cache: "no-store" });
  if (!resp.ok) throw new Error(`Could not load chats (${resp.status})`);
  return resp.json();
}

export async function getThreadTasks(
  token: string,
  threadId: string,
): Promise<ThreadTask[]> {
  const resp = await authed(token, `/v1/threads/${threadId}/tasks`, {
    cache: "no-store",
  });
  if (!resp.ok) throw new Error(`Could not load chat (${resp.status})`);
  return resp.json();
}

export async function deleteThread(token: string, threadId: string): Promise<void> {
  const resp = await authed(token, `/v1/threads/${threadId}`, { method: "DELETE" });
  if (!resp.ok && resp.status !== 404) {
    throw new Error(`Could not delete chat (${resp.status})`);
  }
}

export async function createTask(
  token: string,
  prompt: string,
  threadId?: string,
  model?: string,
): Promise<{ task_id: string }> {
  const resp = await fetch(`${AGENT_URL}/v1/tasks`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      prompt,
      thread_id: threadId ?? null,
      model: model && model !== "auto" ? model : null,
    }),
  });
  if (!resp.ok) {
    const problem = await resp.json().catch(() => null);
    throw new Error(
      problem?.detail ?? problem?.title ?? `Request failed (${resp.status})`,
    );
  }
  return resp.json();
}

/** Parse an SSE stream from fetch. Calls handlers per event; resolves when
 * the task completes or the stream ends. Supports resume via lastEventId. */
export async function streamTask(
  token: string,
  taskId: string,
  handlers: {
    onStep: (step: StepEventData) => void;
    onComplete: (result: TaskComplete) => void;
    onError: (message: string) => void;
    onDelta?: (text: string) => void;
  },
  lastEventId?: string,
  signal?: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    accept: "text/event-stream",
  };
  if (lastEventId) headers["last-event-id"] = lastEventId;

  let resp: Response;
  try {
    resp = await fetch(`${AGENT_URL}/v1/tasks/${taskId}/stream`, {
      headers,
      signal,
    });
  } catch (err) {
    if (signal?.aborted) return;
    handlers.onError(err instanceof Error ? err.message : "Connection failed");
    return;
  }
  if (!resp.ok || !resp.body) {
    handlers.onError(`Stream failed (${resp.status})`);
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventType = "";
  let dataLines: string[] = [];

  const dispatch = () => {
    if (!dataLines.length) return;
    const data = dataLines.join("\n");
    dataLines = [];
    const type = eventType;
    eventType = "";
    try {
      if (type === "task_complete") {
        handlers.onComplete(JSON.parse(data) as TaskComplete);
      } else if (type === "answer_delta") {
        handlers.onDelta?.((JSON.parse(data) as { text: string }).text);
      } else if (type && type !== "ping") {
        handlers.onStep(JSON.parse(data) as StepEventData);
      }
    } catch {
      // Malformed frame — skip.
    }
  };

  for (;;) {
    let done: boolean, value: Uint8Array | undefined;
    try {
      ({ done, value } = await reader.read());
    } catch {
      if (!signal?.aborted) handlers.onError("Stream interrupted");
      return;
    }
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.replace(/\r$/, "");
      if (line === "") {
        dispatch();
      } else if (line.startsWith("event:")) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
      // id: lines tracked by caller via step.seq if resume is needed.
    }
  }
}

export interface RelayDocument {
  id: string;
  filename: string;
  status: "processing" | "ready" | "failed";
  size: number;
  created_at: string;
}

export async function uploadDocument(
  token: string,
  file: File,
): Promise<{ doc_id: string; status: string }> {
  const form = new FormData();
  form.append("file", file);
  const resp = await fetch(`${AGENT_URL}/v1/documents`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
  if (!resp.ok) {
    const problem = await resp.json().catch(() => null);
    throw new Error(
      problem?.detail ?? problem?.title ?? `Upload failed (${resp.status})`,
    );
  }
  return resp.json();
}

export async function listDocuments(token: string): Promise<RelayDocument[]> {
  const resp = await fetch(`${AGENT_URL}/v1/documents`, {
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!resp.ok) throw new Error(`List failed (${resp.status})`);
  return resp.json();
}

export async function listModels(
  token: string,
): Promise<{ id: string; vendor: string }[]> {
  const resp = await fetch(`${AGENT_URL}/v1/models`, {
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!resp.ok) throw new Error(`Model list failed (${resp.status})`);
  const data = await resp.json();
  return data.models ?? [];
}

export async function deleteDocument(token: string, docId: string): Promise<void> {
  const resp = await fetch(`${AGENT_URL}/v1/documents/${docId}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!resp.ok && resp.status !== 404) {
    throw new Error(`Delete failed (${resp.status})`);
  }
}

export async function retryDocument(
  token: string,
  docId: string,
): Promise<void> {
  const resp = await fetch(`${AGENT_URL}/v1/documents/${docId}/retry`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    const problem = await resp.json().catch(() => null);
    throw new Error(problem?.title ?? `Retry failed (${resp.status})`);
  }
}

export async function fetchStatus(): Promise<{
  status: "operational" | "degraded" | "outage";
  components: Record<string, string>;
  capabilities?: Record<string, string>;
} | null> {
  try {
    const resp = await fetch(`${AGENT_URL}/v1/status`, { cache: "no-store" });
    if (!resp.ok) return null;
    return resp.json();
  } catch {
    return null;
  }
}
