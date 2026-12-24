// ─── 「稍后」定时取消（deferUntil，2026-11-26 collector_a14db82e「稍后现在不是
//     能设置定时取消嘛，这个怎么在 ui 上没有体现？」）───
// 数据面与路由器同键同义（scripts/collector-router/lib/candidates.mjs 的
// deferPending / releaseDueDefers）：
// - metadata.deferRoute = true ——「暂不自动分拣」，路由器巡检跳过；
// - metadata.deferUntil（ms，可选）—— 自动取消时刻：到期后路由器每轮巡检
//   自动解除（清两键 + 作废旧判定痕迹）重新纳入判定；不带 = 永久稍后，
//   只能手动解除。
// ⚠️ 输入侧只有指令 token 本身（`/稍后` `/稍等`，2026-11-26
// collector_9d2d63dc 用户定案「只要稍后、稍等这些，不需要时间表达式」）：
// `/稍后 4:20 任务` 的「4:20」是普通正文（照常按提醒识别），不是取消时刻。
// 定时取消的设置入口 = 卡片「稍后」徽标点击 / 菜单「稍后到…」弹窗。
// 本文件只放**纯函数**（键读写 / 到期判定 / 快捷档位），不碰 db 与 UI——
// 写动作在 features/items/actions（markDefer / releaseDefer），展示在
// components/defer-badge 与 components/defer-time-dialog。

import { parseWhen } from "./when-parse";

export type DeferMeta = Record<string, unknown> | null | undefined;

/** 「稍后」两键的增量形态（新建保存面 spread 进 metadata 用）：不带时刻 =
 *  只有 deferRoute。 */
export function deferKeys(until: number | null): { deferRoute: true; deferUntil?: number } {
	return until == null ? { deferRoute: true } : { deferRoute: true, deferUntil: until };
}

/** 自动取消时刻（ms）。只在 deferRoute 置位态才认——解除后残留的孤儿
 *  deferUntil 不算数（旧版「取消稍后」只删 deferRoute，存量行上还挂着
 *  这个键；路由器 deferPending 同样先看 deferRoute）。 */
export function deferUntilOf(metadata: DeferMeta): number | null {
	const m = metadata as { deferRoute?: unknown; deferUntil?: unknown } | null | undefined;
	if (m?.deferRoute !== true) return null;
	const u = m.deferUntil;
	return typeof u === "number" && Number.isFinite(u) ? u : null;
}

/** 已到自动取消时刻。数据此时还没变（路由器 5 分钟一轮，下轮才清键），
 *  展示层据此把徽标切成「已到期」态。 */
export function deferExpired(until: number | null, now: number = Date.now()): boolean {
	return until != null && now >= until;
}

/** 置位「稍后」。until 为空 = 永久稍后（不带 deferUntil，与 `/稍后` 指令、
 *  菜单「稍后」同义）；带时刻 = 到点自动取消。传入的 metadata 里若有旧的
 *  deferUntil 而 until 为空，旧值删掉——「不带时间」是显式表达（编辑/召回
 *  路径把整份 metadata 合并后交给它，删键只能在这里做）。 */
export function withDeferKeys(meta: DeferMeta, until: number | null): Record<string, unknown> {
	const next = { ...(meta ?? {}), ...deferKeys(until) };
	if (until == null) delete next.deferUntil;
	return next;
}

/** 解除「稍后」：两键同清（顺带带走存量孤儿 deferUntil）。手动指定路由、
 *  发送脱个人标志等「条目离开稍后态」的写路径统一走它。 */
export function stripDeferKeys(meta: DeferMeta): Record<string, unknown> {
	const next = { ...(meta ?? {}) };
	delete next.deferRoute;
	delete next.deferUntil;
	return next;
}

// ─── 快捷档位（「稍后到…」弹窗的 chips）───

export type DeferPickKind = "h1" | "h4" | "midnight" | "tomorrow" | "d3";
export interface DeferPick {
	kind: DeferPickKind;
	ms: number;
}

/** 相对延时（1 / 4 小时后、3 天后）+ 日界（今天 24:00 = 明天 0 点）+ 明天
 *  （缺省时刻走 when-parse 的日期缺省，随设置 whenDayAt——与口语「明天」
 *  同口径）。按时刻升序给出；离现在不足 1 分钟的档位不出现（点了即到期
 *  没有意义）。 */
export function deferPicks(now: Date = new Date()): DeferPick[] {
	const t = now.getTime();
	const tomorrow = parseWhen("明天", now)?.ms;
	const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0).getTime();
	const all: DeferPick[] = [
		{ kind: "h1", ms: t + 3_600_000 },
		{ kind: "h4", ms: t + 4 * 3_600_000 },
		{ kind: "midnight", ms: midnight },
		...(tomorrow != null ? [{ kind: "tomorrow" as const, ms: tomorrow }] : []),
		{ kind: "d3", ms: t + 3 * 86_400_000 },
	];
	return all.filter((p) => Number.isFinite(p.ms) && p.ms > t + 60_000).sort((a, b) => a.ms - b.ms);
}
