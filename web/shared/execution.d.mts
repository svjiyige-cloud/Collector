export interface AgentExecution {
  agent: "claude" | "codex";
  model?: string;
  effort?: string;
}
export const levels: Record<AgentExecution["agent"], readonly string[]>;
export function validExecution(v: unknown): v is AgentExecution | undefined;
export function upstreamOp(op: string, args: { execution?: unknown } | Record<string, unknown>): string;
export function codexTargetError(args: Record<string, unknown>, privateAgent?: boolean): string | undefined;
export const DEFAULT_EXECUTION: Readonly<{ agent: "claude"; model: string }>;
