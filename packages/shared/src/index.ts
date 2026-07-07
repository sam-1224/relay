/**
 * Shared types mirroring the agent-service API contracts (spec §6).
 * Week 2 stretch: replace hand-written types with OpenAPI-generated client.
 */

export type TaskStatus = "queued" | "running" | "done" | "failed" | "degraded";
export type DocumentStatus = "processing" | "ready" | "failed";
export type StepType = "thinking" | "tool_call" | "tool_result" | "answer";
export type ComponentState = "ok" | "down" | "not_configured";
export type SystemStatus = "operational" | "degraded" | "outage";

export interface TaskStep {
  id: string;
  seq: number;
  type: StepType;
  tool_name?: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  latency_ms?: number;
}

export interface Task {
  id: string;
  prompt: string;
  status: TaskStatus;
  answer?: string;
  model_used?: string;
  fallback_used: boolean;
  total_tokens: number;
  cost_usd: number;
  duration_ms?: number;
  created_at: string;
  steps?: TaskStep[];
}

export interface RelayDocument {
  id: string;
  filename: string;
  status: DocumentStatus;
  size: number;
  created_at: string;
}

export interface Usage {
  tasks_used: number;
  quota: number;
  cost_month: number;
}

export interface StatusResponse {
  status: SystemStatus;
  components: Record<string, ComponentState>;
}

/** RFC-7807 problem+json error shape. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  [key: string]: unknown;
}
