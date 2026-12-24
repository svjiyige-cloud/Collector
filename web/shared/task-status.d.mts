export const TWO_HOURS: number;
export function activeTask(item: unknown): boolean;
export function roundOf(item: unknown): number;
export function sinceOf(item: unknown): number;
export function time(value: unknown): number;
export function statusSince(item: unknown): number;
export function taskStatus(item: unknown, now: number): {
  phase: "blocked" | "handling" | "waiting" | "dispatching" | "decision" | "unconfirmed" | "overdue";
  since: number;
  detail?: string;
} | null;
