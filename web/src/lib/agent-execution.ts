import { DEFAULT_EXECUTION, validExecution, type AgentExecution } from "../../shared/execution.mjs";
export { DEFAULT_EXECUTION, type AgentExecution };

// 手动指定本机项目才默认 Codex，分拣、定时和普通 Agent 仍使用共享默认值。
export const PROJECT_EXECUTION = Object.freeze({ agent: "codex" } as const);

// CLI IDs use the context suffix configured for each Claude Code provider.
export const ccModels: Record<string, string> = {
  [DEFAULT_EXECUTION.model]: "GLM 5.4",
  "glm-5.3[1M]": "GLM 5.3",
  "glm-5.3-flash[1M]": "GLM 5.3 Flash",
  "deepseek-flash[1m]": "DeepSeek Flash",
};

export function modelLabel(agent: AgentExecution["agent"], id: string) {
  return agent === "claude" && Object.hasOwn(ccModels, id) ? ccModels[id] : id;
}

export function executionOf(metadata: unknown): AgentExecution | undefined {
  const v = (metadata as { agentExecution?: unknown } | null)?.agentExecution;
  return validExecution(v) ? v : undefined;
}

/** Only use historical settings to locate a compatible session or on explicit request. */
export function originalExecution(metadata?: Record<string, unknown> | null) {
  const snapshot = (metadata?.router as Run | undefined)?.execution;
  const incident = metadata?.incident as { continueSession?: unknown } | undefined;
  return executionOf(incident?.continueSession) ?? executionOf(metadata?.continueSession) ?? (validExecution(snapshot) ? snapshot : undefined) ?? executionOf(metadata);
}

/** One session per distinct selection. Metadata key order can vary after sync. */
export function groupByExecution<T extends { metadata?: unknown }>(items: T[], override?: AgentExecution, fallback: AgentExecution = PROJECT_EXECUTION): T[][] {
  if (override && items.length) return [items];
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const v: AgentExecution = executionOf(item.metadata) ?? fallback;
    const key = JSON.stringify([v.agent, v.model, v.effort]);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

/** 两个 Agent 的会话 ID 不互通。旧的 Claude 通知没有 Agent 标记。 */
export function continuationTarget(
  execution: AgentExecution | undefined,
  origin: AgentExecution | undefined,
  where?: string,
) {
  execution ??= DEFAULT_EXECUTION;
  const codex = execution.agent === "codex";
  return {
    canResume: codex
      ? where === "mac" && origin?.agent === "codex"
      : origin?.agent !== "codex",
    args: { execution, ...(codex && { device: "mac" }) },
  };
}

type Run = { sid?: string; status?: string; key?: string; where?: string; at?: number; queued?: boolean; execution?: AgentExecution };

/** 直派占位卡住的宽限（2026-12-23 collector_17b46b03）：发起侧占位写 → 派发
 *  → 终态 / 回滚整条联网序列正常几秒内走完；过了一分钟回执还没落（key 仍空）
 *  且没有会话领取，就是发起窗口中途被销毁 / 挂起——卡片如实显示「派发超时」，
 *  主窗的兜底排水（features/items/dispatch-backstop）据此接管补派。排队受理
 *  （等 Mac 上线）与会话已领取（heldBy 非空 = 派发其实成功、只是回执没落）
 *  都不算卡住。 */
export const DISPATCH_STUCK_AFTER_MS = 60_000;

export function dispatchStuck(row: { metadata?: Record<string, unknown> | null }, now = Date.now()): boolean {
  const m = row.metadata ?? {};
  const a = m.agentDispatch as Run | undefined;
  return !!a && typeof a.key === "string" && !a.key && a.queued !== true && a.where !== "waiting-mac" &&
    !m.heldBy && typeof a.at === "number" && now - a.at >= DISPATCH_STUCK_AFTER_MS;
}

export type DispatchPending = "queued" | "dispatching" | "dispatchStuck";

/** Prefer the execution bound to the dispatched session. The next-turn
 * preference can change while that session is still working. */
export function runningExecution(row: {
  metadata?: Record<string, unknown> | null;
  resolved?: boolean | null; archived?: boolean | null; claimed?: boolean | null; inProgress?: boolean | null;
}) {
  if (row.resolved || row.archived) return null;
  const m = row.metadata ?? {};
  const { router, agentDispatch, schedule, explore, autoRun, resumeNote } = m as Record<string, Run | undefined>;
  const active = [
    resumeNote?.execution ? resumeNote : undefined,
    agentDispatch,
    router?.status === "dispatched" ? router : undefined,
    autoRun?.status === "dispatched" ? autoRun : undefined,
    schedule?.status === "running" ? schedule : undefined,
    explore?.status === "running" ? explore : undefined,
  ].reduce<Run | undefined>((latest, r) => r && (!latest || (r.at ?? 0) > (latest.at ?? 0)) ? r : latest, undefined);
  const claimed = row.claimed || row.inProgress || Object.values(m.claimedBy ?? {}).some(Boolean);
  if (!active && (!claimed || (m.routeNow && !m.heldBy))) return null;
  // A direct assignment can have both a local reservation and a router receipt.
  // Only reconcile the same dispatch. A later request still owns its own badge.
  const confirmed = active === agentDispatch && agentDispatch?.key && router?.status === "dispatched"
    && router.key === agentDispatch.key && router.execution && validExecution(router.execution)
    && (!agentDispatch.sid || router.sid === agentDispatch.sid) ? router.execution : undefined;
  const snapshot = confirmed ?? active?.execution;
  const execution = snapshot && validExecution(snapshot) ? snapshot
    : executionOf(m) ?? (active ? { agent: "claude" as const } : undefined);
  const starting = active && active === agentDispatch && !active.key && !m.heldBy;
  const queued = active?.queued || active?.where === "waiting-mac";
  return { execution, pending: starting ? (queued ? "queued" : dispatchStuck(row) ? "dispatchStuck" : "dispatching") : null };
}

/** Attribute only dispatches in this round. A later directive without a
 * snapshot is still a boundary. Never substitute editable agentExecution. */
export function noteExecution(
  metadata: unknown,
  note: { execution?: unknown; sid?: string | null; at?: number },
  previous?: { at?: number },
): AgentExecution | undefined {
  if (note.execution && validExecution(note.execution)) return note.execution;
  const m = (metadata ?? {}) as Record<string, Run | undefined>;
  const directives: Run[] = Array.isArray(m.resumeNotes) ? m.resumeNotes : [];
  const runs = [
    m.resumeNote, ...directives, m.agentDispatch,
    m.router?.status === "dispatched" && m.router,
    m.autoRun?.status === "dispatched" && m.autoRun,
    m.schedule?.execution && m.schedule,
    m.explore?.execution && m.explore,
  ];
  let latest: Run | undefined;
  for (const run of runs) {
    if (!run || typeof run !== "object") continue;
    const at = run.at ?? 0;
    if (!Number.isFinite(at) || (note.at && at > note.at)) continue;
    if (previous?.at && at <= previous.at) continue;
    // Migrated notes may lack a timestamp. Don't borrow a later turn.
    const sameSession = run.sid && run.sid === note.sid;
    if (!note.at && !sameSession) continue;
    if (previous && !previous.at && !sameSession && !directives.includes(run)) continue;
    if (!latest || at > (latest.at ?? 0)) latest = run;
  }
  if (latest?.sid && note.sid && latest.sid !== note.sid) return;
  return validExecution(latest?.execution) ? latest?.execution : undefined;
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Review follows the last reply. Notification follow-ups and new tasks
 * keep their own defaults. A dispatch key is never a session ID. */
export function reviewPlan(metadata?: Record<string, unknown> | null, override?: AgentExecution) {
  const m = metadata ?? {};
  const rounds = Array.isArray(m.aiNotes)
    ? m.aiNotes.filter(r => typeof r?.text === "string" && r.text)
    : [];
  const last = rounds.at(-1);
  const sid = [last?.sid, m.noteSid].find((v): v is string => typeof v === "string" && SESSION_ID.test(v));
  const dispatch = m.agentDispatch as Run | undefined;
  const router = m.router as Run | undefined;
  const auto = m.autoRun as Run | undefined;
  const sources = [dispatch, router?.status === "dispatched" && router, auto?.status === "dispatched" && auto]
    .filter((r): r is Run => !!r && typeof r === "object" && (!sid || !r.sid || r.sid === sid)
      && (!last?.at || !r.at || r.at <= last.at))
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const source = sources[0];
  const snapshot = noteExecution(m, { ...last, sid }, rounds.at(-2));
  // Old single notes sometimes have no timestamp or only an item-level selection.
  const single = rounds.length <= 1 && !m.resumeNote && !(Array.isArray(m.resumeNotes) && m.resumeNotes.length);
  const legacy = single && source && validExecution(source.execution) ? source.execution
    : single && !dispatch && !router && !auto ? originalExecution(m) : undefined;
  const origin = snapshot ?? legacy;
  const execution = override ?? origin ?? DEFAULT_EXECUTION;
  // Codex runs only on the Mac. Claude needs a known dispatch location.
  const where = origin?.agent === "codex" ? "mac" : source?.where;
  const { canResume, args } = continuationTarget(execution, origin, where);
  const session = sid ?? [source?.sid, m.claimSid].find((v): v is string => typeof v === "string" && SESSION_ID.test(v));
  const hint = canResume && session && (where === "mac" || where === "local") ? { sid: session, where } as const : null;
  return { origin, execution, args, hint, canResume };
}
