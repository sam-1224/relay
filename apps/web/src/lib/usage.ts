/** Plan quotas — spec §3: Free 20 tasks/mo, Pro 500 tasks/mo. */
export const PLAN_QUOTAS = {
  free: 20,
  pro: 500,
} as const;

export type Plan = keyof typeof PLAN_QUOTAS;

export function quotaFor(plan: string): number {
  return plan in PLAN_QUOTAS ? PLAN_QUOTAS[plan as Plan] : PLAN_QUOTAS.free;
}

export function remainingTasks(plan: string, used: number): number {
  return Math.max(0, quotaFor(plan) - used);
}
