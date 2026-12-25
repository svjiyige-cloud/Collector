// ─── 已有条目的 metadata 补丁（2026-12-23 collector_17b46b03 / collector_c6d7c49c）───
// 服务端 items.metadata 是**整列 JSON**（update 字段级 SET，metadata 作为一列整体
// 覆盖）——用户编辑已有条目时只要带 metadata，就必须带整列。各保存面此前一律
// 「手里的旧副本当基线 + 本次增量」整列写回：quick 窗召回编辑的基线是历史列表
// 的快照（可能已过期几分钟到几天），保存一次就把路由器 / Agent 期间写入的
// claimedBy / heldBy / claimSid / router 整体洗掉。
// 实锤（2026-12-23 collector_c6d7c49c）：条目派发并被会话领取后，用户 ↑ 召回
// 追加三段需求保存——领取键被清空而顶层 claimed 聚合列仍是 true，卡片落进
// 「进行中 / 通用」挂着「路由中」，路由器随后二次派发（同条目双派）。
//
// 改法：编辑已有条目**不再整列写 metadata**，只提交「要改什么」（MetaPatch）——
// 内容字段照旧走离线队列立即落；补丁进本机 localStorage 待发箱，由任一活着的
// 窗口按**服务端最新行**现算合并后在线写入。基线永远是写入前一刻的服务端行，
// 旧副本洗掉他端状态这一类问题从机制上消失；保存窗口随后被销毁 / 挂起、断网
// 都不丢（待发箱跨窗口共享，主窗 30s 兜底扫 + 启动扫）。
// ⚠️ 只用于「编辑已有条目」：新建条的 metadata 是当场从零拼的，没有并发基线，
// 照旧随创建 op 整列落。
import { dropPersonalOnShare } from "./task-list";
import { withDeferKeys } from "./defer";
import { withRouteNowKeys } from "./route-now";
import { projectTransport } from "./reserve-dispatch";
import { logDiag } from "@/lib/diag";
import { trackOnlineJob } from "./online-jobs";

/** 一条条目上「要改什么」。各键语义与既有保存面的合并顺序一致：
 *  set / unset → `/稍后` → 路由开关 → 交代出去脱个人标志。 */
export interface MetaPatch {
	/** 置位或覆盖的键。 */
	set?: Record<string, unknown>;
	/** 摘除的键。 */
	unset?: string[];
	/** 「交给路由 Agent」开关：true = 置位 routeNow（顺带清掉直派失败痕迹与
	 *  unrouted 旧判定）；false = 摘键（真解除）；缺省 = 不碰。 */
	routeNow?: boolean;
	/** `/稍后` 一律永久稍后（清掉行上原有的 deferUntil）。 */
	defer?: boolean;
	/** 交代出去（发送 / 推桶）：待办、提醒、稍后键族一并作废。 */
	dropPersonal?: boolean;
}

/** 待发箱里的一条。rev = 入箱版本（防「A 窗写完清箱时误删 B 窗刚追加的补丁」）。 */
interface StoredPatch {
	rev: string;
	at: number;
	patch: MetaPatch;
	/** 服务端一直查不到这行的次数（新建内容迟迟没同步 / 条目已被删）。 */
	misses?: number;
}

const KEY = "collector:metaPatches";
/** 推不出去的补丁的留存上限（条目已删 / 内容始终没同步上去的兜底）。 */
const MAX_AGE_MS = 7 * 24 * 3600_000;
/** 服务端查不到行的重试上限（30s 节拍下 ≈ 15 分钟）：行始终不来即作废，不再空查。 */
const MAX_MISSES = 30;
/** 一次查询的 id 上限（服务端 DO SQLite 绑定变量上限 100）。 */
const QUERY_CHUNK = 90;
/** dropPersonalOnShare 只看第二参真值；这里只需要「有交代对象」这一事实。 */
const SENTINEL = "__team__";

export function isEmptyPatch(p: MetaPatch | null | undefined): boolean {
	return !p || (Object.keys(p.set ?? {}).length === 0 && (p.unset ?? []).length === 0 &&
		p.routeNow === undefined && !p.defer && !p.dropPersonal);
}

/** 把补丁套到一份基线 metadata 上（纯函数）。补丁为空 = 原样返回一份拷贝。 */
export function applyMetaPatch(
	base: Record<string, unknown> | null | undefined,
	p: MetaPatch | null | undefined,
): Record<string, unknown> {
	let m: Record<string, unknown> = { ...(base ?? {}), ...(p?.set ?? {}) };
	for (const k of p?.unset ?? []) delete m[k];
	if (p?.defer) m = withDeferKeys(m, null);
	if (p?.routeNow !== undefined && p) m = withRouteNowKeys(m, p.routeNow);
	return dropPersonalOnShare(m, p?.dropPersonal ? SENTINEL : null);
}

/** 同一条目上两份补丁叠加（b 后到，盖在 a 上）。合并后无事可做 = null。 */
export function mergeMetaPatch(a?: MetaPatch | null, b?: MetaPatch | null): MetaPatch | null {
	const pa = isEmptyPatch(a) ? undefined : a!;
	const pb = isEmptyPatch(b) ? undefined : b;
	if (!pa) return pb ? tidyPatch(pb) : null;
	if (!pb) return tidyPatch(pa);
	// 摘除顺序 = 先到的在前、后到的在后（去重）；新置位撤销先到的摘除、新摘除撤销先到的置位
	const unset = [...pa.unset ?? []];
	for (const k of pb.unset ?? []) if (!unset.includes(k)) unset.push(k);
	const set = { ...pa.set };
	for (const k of Object.keys(pb.set ?? {})) {
		const i = unset.indexOf(k);
		if (i >= 0) unset.splice(i, 1);
		set[k] = pb.set![k];
	}
	for (const k of pb.unset ?? []) delete set[k];
	return tidyPatch({
		set,
		unset,
		routeNow: pb.routeNow !== undefined ? pb.routeNow : pa.routeNow,
		defer: !!(pa.defer || pb.defer),
		dropPersonal: !!(pa.dropPersonal || pb.dropPersonal),
	});
}

/** 去掉空壳键（空的 set / unset、未定义的开关），保持入箱形态干净。 */
function tidyPatch(p: MetaPatch): MetaPatch | null {
	const out: MetaPatch = {
		...(p.set && Object.keys(p.set).length ? { set: p.set } : {}),
		...(p.unset?.length ? { unset: p.unset } : {}),
		...(p.routeNow !== undefined ? { routeNow: p.routeNow } : {}),
		...(p.defer ? { defer: true } : {}),
		...(p.dropPersonal ? { dropPersonal: true } : {}),
	};
	return isEmptyPatch(out) ? null : out;
}

/**
 * 编辑已有条目时「本次要改的 metadata」——四个保存面（桌面 quick 召回、移动
 * 端 sheet 编辑 / 召回、主窗编辑器）同一口径：
 * - `set`：提醒、分类来源、待办、今日、疑问 / 探索选项、执行设置等增量键；
 * - `defer`：`/稍后` token（一律永久稍后）；
 * - `routeTouched`：拨过「交给路由 Agent」开关——开 = 置位、关 = 摘键；交代
 *   出去（sent）时不带路由键（协作流量不在路由视野）；
 * - `sent`：本次发送 / 推桶，或条目本就是发送物——脱个人标志。
 * 无事可做返回 null（调用方据此跳过入箱）。
 */
export function editMetaDelta(
	set: Record<string, unknown> | null | undefined,
	o: { defer?: boolean; routeTouched?: boolean; routeNow?: boolean; sent?: boolean },
): MetaPatch | null {
	return mergeMetaPatch(null, {
		...(set && Object.keys(set).length > 0 ? { set } : {}),
		...(o.defer && { defer: true }),
		...(o.routeTouched && { routeNow: !!o.routeNow && !o.sent }),
		...(o.sent && { dropPersonal: true }),
	});
}

import { showRouteEdit } from "./route-edit";
import { localRows } from "./local-rows";
const pendingRows = localRows<[string, StoredPatch]>(KEY, ([id])=>id, raw=>Object.entries(raw as Record<string,StoredPatch>));
export function readMetaPatches(): Record<string, StoredPatch> {
  try { return Object.fromEntries(pendingRows.all().values()); } catch { return {}; }
}
function writeMetaPatches(all: Record<string, StoredPatch>) {
  const disk = pendingRows.all();
  for (const [id,row] of Object.entries(all)) if (disk.get(id)?.[1] !== row) pendingRows.put([id,row]);
  for (const id of disk.keys()) if (!Object.hasOwn(all,id)) pendingRows.remove(id);
}
export function hasMetaPatches(): boolean {
	return Object.keys(readMetaPatches()).length > 0;
}

/**
 * 提交一条补丁（同步入箱，立即返回）并当场尝试应用。保存面在内容字段落队列
 * 之后调用——不等待、不阻塞关窗。
 */
export function queueMetaPatch(id: string, patch: MetaPatch | null | undefined): void {
	if (isEmptyPatch(patch)) return;
	const all = readMetaPatches();
	const merged = mergeMetaPatch(all[id]?.patch, patch);
	if (!merged) return;
	all[id] = { rev: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), patch: merged };
	writeMetaPatches(all);
	if (merged.routeNow !== undefined) showRouteEdit(id, merged.routeNow);
	void trackOnlineJob(flushMetaPatches()).catch(() => {});
}

let flushing = false;
let flushQueued = false;

/**
 * 把待发箱里的补丁逐条套到服务端最新行上写回。失败（离线 / 取不到票 / 行还没
 * 同步上去）一律留在箱里等下一拍，绝不退回旧基线硬写。同上下文并发调用合并
 * 成一轮（入箱后紧跟着的那次如果撞上进行中的一轮，排到它后面补跑）。
 */
export async function flushMetaPatches(): Promise<{ applied: string[]; failed: number }> {
	if (flushing) {
		flushQueued = true;
		return { applied: [], failed: 0 };
	}
	flushing = true;
	try {
		const total = { applied: [] as string[], failed: 0 };
		let ran = false;
		do {
			flushQueued = false;
			const r = await flushOnce();
			ran = true;
			if (r.applied.length > 0) logDiag("meta-patch", `已应用到最新行：${r.applied.join(",")}`);
			total.applied.push(...r.applied);
			total.failed = r.failed;
			if (r.failed > 0) break;
		} while (flushQueued);
		return ran ? total : { applied: [], failed: 0 };
	} catch (e) {
		logDiag("meta-patch", `本轮未应用（留箱待发）：${e instanceof Error ? e.message : String(e)}`, "warn");
		return { applied: [], failed: Object.keys(readMetaPatches()).length };
	} finally {
		flushing = false;
	}
}

// 手动直派优先。重读阶段的补丁可以跳过，已发出的写必须先落定，再取最新行。
const directing = new Set<string>();
const writing = new Map<string, Promise<unknown>>();
export function beginDirect(ids: string[]) {
	const queued = new Map(ids.map(id => [id, pendingRows.all().get(id)?.[1]]));
	for (const id of ids) directing.add(id);
	return {
		patch: (id: string) => queued.get(id)?.patch,
		ready: Promise.allSettled(ids.map(id => writing.get(id))),
		finish(reserved: boolean) {
			for (const id of ids) {
				directing.delete(id);
				if (!reserved) continue;
				const current = pendingRows.all().get(id)?.[1];
				if (current && current.rev !== queued.get(id)?.rev) continue;
				if (current) pendingRows.remove(id);
				showRouteEdit(id, false, true);
			}
			if (ids.some(id => pendingRows.all().has(id))) void trackOnlineJob(flushMetaPatches());
		},
	};
}

async function flushOnce(): Promise<{ applied: string[]; failed: number }> {
	const all = readMetaPatches();
	const now = Date.now();
	let pruned = false;
	for (const [id, s] of Object.entries(all)) {
		if (now - s.at <= MAX_AGE_MS) continue;
		delete all[id];
		pruned = true;
	}
	if (pruned) {
		// 只摘过期的那几条（别整份回写，免得盖掉别的窗口刚入的箱）
		const cur = readMetaPatches();
		let touched = false;
		for (const id of Object.keys(cur)) {
			if (!all[id] && cur[id].at < now - MAX_AGE_MS) {
				delete cur[id];
				showRouteEdit(id);
				touched = true;
			}
		}
		if (touched) writeMetaPatches(cur);
	}
	const ids = Object.keys(all).filter(id => !directing.has(id));
	if (ids.length === 0) return { applied: [], failed: 0 };
	const { post, mutate } = await projectTransport("meta-patch");
	const latest = new Map<string, { metadata?: Record<string, unknown> | null }>();
	for (let i = 0; i < ids.length; i += QUERY_CHUNK) {
		const chunk = ids.slice(i, i + QUERY_CHUNK);
		const fresh = await post("query", {
			query: { items: { $: { where: { id: { $in: chunk } }, limit: chunk.length } } },
		}) as { data?: { items?: Array<{ id: string; metadata?: Record<string, unknown> | null }> } };
		for (const row of fresh.data?.items ?? []) latest.set(row.id, row);
	}
	const applied: string[] = [];
	const missed: string[] = [];
	for (const id of ids) {
		if (directing.has(id) || pendingRows.all().get(id)?.[1].rev !== all[id].rev) continue;
		const row = latest.get(id);
		// 服务端还没有这行（新建内容还在离线队列里）——补丁等行到了再套
		if (!row) {
			missed.push(id);
			continue;
		}
		// 直派占位或接单已落地时，不把排队的路由开关重新带回来。
		const patch = { ...all[id].patch };
		if (row.metadata?.agentDispatch)
			delete patch.routeNow;
		if (!isEmptyPatch(patch)) {
			const write = mutate([
				{ op: "update", entity: "items", id, data: { metadata: applyMetaPatch(row.metadata, patch) } },
			]);
			writing.set(id, write);
			try { await write; } finally { writing.delete(id); }
		}
		applied.push(id);
	}
	// 清箱只动「自己这一轮读到的那一代」：期间若被别的窗口追加过新补丁，留着下一轮套
	const cur = readMetaPatches();
	let touched = false;
	for (const id of applied) {
		if (cur[id]?.rev !== all[id].rev) continue;
		delete cur[id];
		if (all[id].patch.routeNow !== undefined) showRouteEdit(id, all[id].patch.routeNow, true);
		touched = true;
	}
	for (const id of missed) {
		if (cur[id]?.rev !== all[id].rev) continue;
		// 行迟迟不来：记一次未命中，等够 MAX_MISSES（条目已删 / 内容永远没上去）即作废
		const misses = (all[id].misses ?? 0) + 1;
		if (misses >= MAX_MISSES) {
			delete cur[id];
			showRouteEdit(id);
			logDiag("meta-patch", `服务端始终没有 ${id}，补丁作废`, "warn");
		} else cur[id] = { ...all[id], misses };
		touched = true;
	}
	if (touched) writeMetaPatches(cur);
	return { applied, failed: missed.length };
}

let flusherStarted = false;

/**
 * 常驻排水（主窗与浮层各挂一次，幂等）：别的窗口入的箱、入箱窗口随后被销毁 /
 * 挂起、断网期间攒下的补丁，都由这里兜底——启动扫 + 跨窗 storage 事件 +
 * 重新联网 + 30s 节拍（有待发才真跑）。
 */
export function ensureMetaPatchFlusher(): void {
	if (flusherStarted) return;
	flusherStarted = true;
	for (const [id, { patch }] of Object.entries(readMetaPatches()))
		if (patch.routeNow !== undefined) showRouteEdit(id, patch.routeNow);
	const kick = () => void trackOnlineJob(flushMetaPatches()).catch(() => {});
	kick();
	window.addEventListener("storage", (e) => {
		if (e.key?.startsWith(KEY + ":row:")) {
			const id = e.key.slice((KEY + ":row:").length);
			const on = pendingRows.all().get(id)?.[1].patch.routeNow;
			if (on !== undefined) showRouteEdit(id, on);
			else if (!e.newValue) showRouteEdit(id);
		}
		if (e.key === KEY) kick();
	});
	window.addEventListener("online", kick);
	setInterval(() => {
		if (hasMetaPatches()) kick();
	}, 30_000);
}
