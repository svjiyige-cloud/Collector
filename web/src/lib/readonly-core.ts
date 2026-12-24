// ─── 只读身份核心（2026-11-20 账户只读分享）：写拦截 + 本地草稿域 ───
//
// 语义（用户需求原话）：「虽然只读，但能输入，也能保存（只存在对方本地，
// 不会影响云端和分享者本地）」。实现红线：
// 1. 写**绝不进云端写队列**——拦在 SDK transact 入队之前（lib/realtime.ts
//    的 db 代理）。发出去被服务端拒 = 每笔写都重试刷屏 + 乐观回滚，明令禁止。
// 2. 草稿按数据域分（account-scope 的 `<appId>/<uid>`）：只读身份的 uid 是
//    合成本地 id（`ro~<ownerUid>`），与本地其他账户的数据域天然隔离；本模块
//    的草稿键 `collector:ro-draft` 也列入 account-scope 的账号数据清单，切号
//    时随域停放/还原（切回只读身份草稿还在，绝不串到别的账户）。
// 3. 渲染侧把草稿叠回行集（use-items / useSetting 的读路径）——UI 里编辑、
//    新建、勾选、归档照常立刻生效，只是「生效」只发生在本地。
//
// ⚠️ 刻意零业务静态 import（account-scope / item-scope / setting-scope 同手法）：
// realtime.ts 与 settings.ts 在底层消费本模块，绕开
// platform-auth→relay→settings→realtime 环。只引 react（hook 订阅用）。
import { useSyncExternalStore } from "react";

const AUTH_KEY = "collector:platform-auth";
const DRAFT_KEY = "collector:ro-draft";
/** 草稿变化事件（同窗）：use-items 的订阅版本号 + 别窗 storage 事件。 */
export const READONLY_DRAFT_EVENT = "collector:readonly-draft";

interface AuthLike {
	readonly?: boolean;
	uid?: string;
	ownerUid?: string | null;
	ownerName?: string | null;
	tokenExp?: number;
}

// ── auth 解析（同串零 parse 缓存；auth 写落盘换串自动失效）──
let authRawCache: string | null = null;
let authValCache: AuthLike | null = null;

function authOf(): AuthLike | null {
	try {
		const raw = localStorage.getItem(AUTH_KEY);
		if (raw === authRawCache) return authValCache;
		authRawCache = raw;
		authValCache = raw ? (JSON.parse(raw) as AuthLike) : null;
		return authValCache;
	} catch {
		authRawCache = null;
		authValCache = null;
		return null;
	}
}

/** 当前登录态是否只读身份（整条写拦截/草稿域的总开关）。 */
export function isReadonlyAuth(): boolean {
	return authOf()?.readonly === true;
}

/** 只读身份看到的库属主（真实 owner uid；只读 auth 自己的 uid 是合成值）。 */
export function readonlyOwnerUid(): string | null {
	const a = authOf();
	return a?.readonly ? (a.ownerUid ?? null) : null;
}

export function readonlyOwnerName(): string | null {
	const a = authOf();
	return a?.readonly ? (a.ownerName ?? null) : null;
}

/** 只读票过期时刻（ms；0/缺省 = 未知）。 */
export function readonlyTokenExp(): number {
	const a = authOf();
	return a?.readonly && typeof a.tokenExp === "number" ? a.tokenExp : 0;
}

// ── 草稿存储 ──
// 形状：`{ "<entity>:<id>": { entity, id, del?, created?, data } }`。
// update 语义 = 字段级 patch（与服务端 update 一致）；delete 只打 del 标记
// （行集叠加时滤掉）。整组只存**本域**的草稿——切号随 account-scope 停放。
export interface DraftRow {
	entity: string;
	id: string;
	/** 被删除（渲染时滤掉；值保留便于诊断）。 */
	del?: boolean;
	/** create 语义（渲染层允许在行集尾部 append——update 未知 id 也按行形态
	 *  处理，与桥接乐观层一致）。 */
	created?: boolean;
	data: Record<string, unknown>;
}

type DraftStore = Record<string, DraftRow>;

import {localRows} from "./local-rows";
const drafts = localRows<DraftRow>(DRAFT_KEY, row=>row.entity+":"+row.id, data=>Object.values(data as DraftStore));
let draftValCache: DraftStore|null = null;
function readDraftStore(): DraftStore {
  if (draftValCache) return draftValCache;
  try { return draftValCache = Object.fromEntries(drafts.all()); }
  catch { return {}; }
}
let draftVersion = 0;
const draftSubs = new Set<() => void>();

/** React hook：草稿版本订阅（useSyncExternalStore；渲染 memo 依赖它）。 */
export function useReadonlyDraftVersion(): number {
	// 静态引 react——本模块被 realtime/settings 在底层消费，Web 运行时必有
	return useSyncExternalStore(
		subscribeReadonlyDrafts,
		readonlyDraftVersion,
		readonlyDraftVersion
	);
}

/** 订阅草稿变化（useSyncExternalStore 的 subscribe；返回退订）。 */
export function subscribeReadonlyDrafts(cb: () => void): () => void {
	draftSubs.add(cb);
	const h = (e: StorageEvent) => {
		if (e.key !== DRAFT_KEY && !e.key?.startsWith(DRAFT_KEY+":row:")) return;
    draftValCache = null;
		// 别窗写入：也让版本号前进（useSyncExternalStore 的快照才有变化）
		draftVersion++;
		cb();
	};
	window.addEventListener("storage", h);
	return () => {
		draftSubs.delete(cb);
		window.removeEventListener("storage", h);
	};
}

/** 草稿版本号（渲染 memo 依赖——transact 被拦截后引用变化触发重算）。 */
export function readonlyDraftVersion(): number {
	return draftVersion;
}

function notifyDrafts(): void {
	draftVersion++;
	window.dispatchEvent(new Event(READONLY_DRAFT_EVENT));
	draftSubs.forEach((f) => f());
}

function writeDraftStore(store: DraftStore): void {
	try {
    const existing = drafts.all();
    for (const [key,r] of Object.entries(store)) if (r !== existing.get(key)) drafts.put(r);
    for (const key of existing.keys()) if (!store[key]) drafts.remove(key);
	} catch {
		/* 隐私模式/配额：本次会话内的草稿仍在内存，尽力而为 */
	}
  draftValCache = store;
	notifyDrafts();
}

/** SDK/桥接的 TxOp 宽松形状（只认写拦截关心的字段）。 */
export interface LooseTxOp {
	op?: string;
	entity?: string;
	id?: string;
	data?: Record<string, unknown>;
	deleteFields?: string[];
	lookup?: [string, unknown];
}

function opId(op: LooseTxOp): string | null {
	if (typeof op.id === "string" && op.id) return op.id;
	// upsert（lookup 形态）：只认 [field, id] 且 field 是 id / 值为字符串
	if (Array.isArray(op.lookup) && typeof op.lookup[1] === "string") {
		if (op.lookup[0] === "id" || op.lookup[0] === "slug") return op.lookup[1];
	}
	if (typeof op.data?.id === "string") return op.data.id;
	return null;
}

/** 把一次 transact 的 ops 记进本地草稿域（只读模式下替代真实入队）。
 *  幂等：同一 op 重放 = 同值合并。 */
export function recordReadonlyOps(ops: LooseTxOp[]): void {
	const flat = ops.flat(3) as LooseTxOp[];
	const store = { ...readDraftStore() };
	let changed = false;
	for (const op of flat) {
		const entity = typeof op?.entity === "string" ? op.entity : "";
		if (!entity) continue;
		const id = opId(op);
		if (!id) continue; // lookup 无法定位 id 的 upsert 丢弃（草稿域无行可落）
		const key = `${entity}:${id}`;
		const prev = store[key];
		const kind = op.op ?? "update";
		if (kind === "delete") {
			store[key] = {
				entity,
				id,
				del: true,
				created: prev?.created,
				data: prev?.data ?? {},
			};
			changed = true;
			continue;
		}
		if (kind === "link" || kind === "unlink") continue;
		const patch = (op.data ?? {}) as Record<string, unknown>;
		if (kind === "create") {
			store[key] = { entity, id, created: true, data: { ...patch } };
			changed = true;
			continue;
		}
		// update / upsert：字段级合并；deleteFields 清键（服务端 update 语义）
		const data = { ...(prev?.data ?? {}), ...patch };
		for (const f of op.deleteFields ?? []) delete data[f];
		store[key] = {
			entity,
			id,
			// 删后再写 = 用户显式重建（否则一改就永远看不见）
			del: false,
			created: prev?.created ?? false,
			data,
		};
		changed = true;
	}
	if (changed) writeDraftStore(store);
}

/** 清空本域草稿（退出只读身份时可选——默认保留，切回来还在）。 */
export function clearReadonlyDrafts(): void {
	writeDraftStore({});
}

/** 只读分享的逐条已读只存在于本域草稿。 */
export function readonlySettingIds(prefix: string): string[] {
  if (!isReadonlyAuth()) return [];
  return Object.values(readDraftStore())
    .filter((r) => r.entity === "settings" && !r.del && r.id.startsWith(prefix))
    .map((r) => r.id);
}

/** settings 行的本地草稿值（只读模式下 useSetting 读路径叠回）。 */
export function readonlyDraftValue(entity: string, id: string): unknown {
	if (!isReadonlyAuth()) return undefined;
	const row = readDraftStore()[`${entity}:${id}`];
	if (!row || row.del) return undefined;
	return row.data.value;
}

/**
 * 行集叠加本地草稿（渲染读路径单点）：delete 滤掉；update/create 按 id 合并
 * （create 或未知 id 且带 body 的行 append 到尾部——新建条目必须能上屏）。
 * 只读模式外原引用直过（零开销）。
 */
export function overlayReadonlyDrafts<T extends { id?: unknown }>(
	entity: string,
	rows: T[]
): T[] {
	if (!isReadonlyAuth()) return rows;
	const store = readDraftStore();
	const hits = new Map<string, DraftRow>();
	for (const row of Object.values(store)) if (row.entity === entity) hits.set(row.id, row);
	if (hits.size === 0) return rows;
	let out: T[] | null = null;
	const seen = new Set<string>();
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i]!;
		const id = typeof row.id === "string" ? row.id : null;
		const hit = id ? hits.get(id) : undefined;
		if (!hit) {
			out?.push(row);
			continue;
		}
		seen.add(id!);
		if (hit.del) {
			if (out === null) out = rows.slice(0, i);
			continue;
		}
		if (out === null) out = rows.slice(0, i);
		out.push({ ...row, ...(hit.data as object), id: row.id } as T);
	}
	// append 新建行（带 body 才是完整可渲染条目——半行不进列表）
	for (const hit of hits.values()) {
		if (hit.del || seen.has(hit.id)) continue;
		const data = hit.data as { body?: unknown };
		if (typeof data.body !== "string") continue;
		if (out === null) out = rows.slice();
		out.push({ ...(hit.data as object), id: hit.id } as T);
	}
	return out ?? rows;
}
