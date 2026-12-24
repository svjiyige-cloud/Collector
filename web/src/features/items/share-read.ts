/**
 * 分享已读回执（2026-10-30 collector_deb184d9「对方能看到是否已读（点开
 * 就是已读）」）——收/发两侧单点。
 *
 * 收件侧：markSharedRead（点开 SharedPreview 即触发——fire-and-forget 打
 * gw 旁路 `/api/share-read`；收件人对别人的条目无写权，worker 用 root 通道
 * 把 `metadata.readReceipt[<我的 uid>] = 时刻` 写回发送者条目）。本端已回执
 * 集合落 localStorage 防重发（多端各自首报一次，服务端 merge 幂等）。
 *
 * 发送侧：readReceiptOf / readCountOf / readAtOf——「已发送」卡片与预览的
 * 已读状态读取（metadata.live 推送自动跟随，对方点开我这边秒变已读）。
 * 2026-11-02 collector_e77a534f 群发三态：shareReadStateOf（分母 = 当前团队
 * 成员，全读/部分读/没人读 + 读者名单）+ useTeamReadMembers（成员表响应式
 * 快照——三态的分母来源，本地优先）。
 */
import { useEffect, useSyncExternalStore } from "react";
import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { gwToken, isReadonly } from "@/lib/platform-auth";
import { logDiag } from "@/lib/diag";
import { currentAppId } from "@/lib/app-scope";
import { TEAM, fetchMembers, isOthersItem, memberDisplayName, readMembersCache, type MemberRow } from "./share";
import type { Item } from "@/lib/realtime";

const SENT_KEY = "collector:share-read-sent";
const SENT_CAP = 500;

/** 本端回执账本（id → 上次回执时刻）。2026-11-02 collector_a656f14d 从
 * id 集合升级：已发送消息被发送者**编辑**后（contentUpdatedAt 刷新，键口径
 * 见 items/share-update.ts 单点）收件人再点开预览要重新上报回执——「已更
 * 新」徽标/横幅靠 readReceipt 刷新消，旧的「回执过就永不再报」会让编辑后
 * 的更新提示永远挂着不消。 */
function readSent(): Map<string, number> {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}");
		// 旧数组格式（无时刻信息）：按 ts=0 迁移——编辑过的条目会重报一次
		// （服务端幂等覆盖 readReceipt[uid]，无害）
		if (Array.isArray(v))
			return new Map(v.filter((x): x is string => typeof x === "string").map((x) => [x, 0]));
		if (v && typeof v === "object") {
			const out = new Map<string, number>();
			for (const [id, ts] of Object.entries(v as Record<string, unknown>)) {
				if (typeof ts === "number" && Number.isFinite(ts)) out.set(id, ts);
			}
			return out;
		}
	} catch {
		/* 坏值当空账本 */
	}
	return new Map();
}

function markSent(id: string) {
	try {
		const cur = readSent();
		cur.set(id, Date.now());
		const arr = [...cur.entries()];
		localStorage.setItem(
			SENT_KEY,
			JSON.stringify(Object.fromEntries(arr.slice(Math.max(0, arr.length - SENT_CAP))))
		);
	} catch {
		/* 隐私模式写失败——会多发一次回执，服务端幂等，无害 */
	}
}

// ── 本端乐观已读集合（2026-11-08 collector_10043d09「点了还是未读，UI 要
//    即时变化」）──
// markSharedRead 发起即标记（不等回执 POST 往返 + live 推送帧）；内存态、
// 进程内有效——重启后 live query 全量帧带服务端 readReceipt（POST 成功过
// 的都在），视觉无缝衔接，无需持久化。消费面 = isSharedReadByMe 第四参
//（卡片红点/组头未读计数/菜单徽标/收件横幅全走该单点），订阅口 = 下方
// useOptimisticSharedRead（useTeamReadMembers 同款 useSyncExternalStore
// mini-store；快照引用稳定，不变不触发重渲）。
const optReadSubs = new Set<() => void>();
// **持久化乐观集合（2026-11-16 collector_65ee6562「已读了又变未读」根治）**
// 旧实现纯内存：回执 POST 静默失败（断网/中转不可达——fire-and-forget 无
// 日志）时点开当刻已读、app 重启后乐观集合清零、服务端又没有 readReceipt
// → 红点翻回「变来变去」。持久化后本端「点开过」跨重启稳定；跨端一致性
// 靠 flushPendingSharedReads 补回执（开集合 − 成功账本 = 待补队列）。
const OPEN_KEY = "collector:share-read-opened";
const OPEN_CAP = 500;

function readOpened(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
	} catch {
		return [];
	}
}

let optReadSnap: ReadonlySet<string> = new Set(readOpened());
const EMPTY_OPT: ReadonlySet<string> = new Set();

function markOptimisticRead(id: string) {
	if (optReadSnap.has(id)) return;
	const next = new Set(optReadSnap);
	next.add(id);
	optReadSnap = next;
	try {
		// FIFO 截尾（与回执账本同量级；更早的开记录让位给服务端回执）
		localStorage.setItem(OPEN_KEY, JSON.stringify([...next].slice(-OPEN_CAP)));
	} catch {
		/* 隐私模式写失败——退回旧行为（会话内有效），无害 */
	}
	optReadSubs.forEach((f) => f());
}

/** 本端乐观已读集合（点开过即已读，不等服务端回执帧）。传给
 * isSharedReadByMe 作第四参——订阅变化自动重渲各未读面。 */
export function useOptimisticSharedRead(): ReadonlySet<string> {
	return useSyncExternalStore(
		(cb) => {
			optReadSubs.add(cb);
			return () => optReadSubs.delete(cb);
		},
		() => optReadSnap,
		() => EMPTY_OPT
	);
}

/**
 * 上报已读（点开「发给我的」预览时调；不抛错不阻塞——回执失败只影响
 * 发送方晚一点看到已读，本地未读水位照常烧）。只回执**别人的**条目。
 * 条目被编辑过（contentUpdatedAt > 本端上次回执时刻）时重报——回执时刻
 * 刷新即「看过最新版」，发送侧的「已更新」提示随之消（2026-11-02）。
 */
export async function markSharedRead(item: Pick<Item, "id" | "metadata">): Promise<void> {
	// 只读分享身份（2026-11-20）：回执是写库主条目 metadata 的云端写——
	// 只读态只在本机标乐观已读，不上报
	if (isReadonly()) {
		markOptimisticRead(item.id);
		return;
	}
	if (!isOthersItem(item as Item)) return; // 自己的条目不回执（服务端也会拦）
	// 点开即乐观已读（2026-11-08 collector_10043d09「点了发送来的条目还是
	// 未读，UI 要即时变化」）：回执 POST 走中转 + 服务端写回 + live 推送帧
	// 返回，端到端秒级——期间本端各未读面（卡片红点/组头计数/菜单徽标/横幅）
	// 全都还挂着未读。发起回执的瞬间就标进本端乐观集合（消息语义：点开过
	// 就是看过）；服务端回执帧到达后 readReceipt 自然接管（判定双通道合并，
	// 见 isSharedReadByMe）。POST 失败不回退——下次点开/开线程会重试回执，
	// 本端视觉不跟着网络抖动反复横跳。
	markOptimisticRead(item.id);
	const editedAtV = (item.metadata as Record<string, unknown> | null)?.contentUpdatedAt;
	const editedAt = typeof editedAtV === "number" && editedAtV > 0 ? editedAtV : 0;
	const last = readSent().get(item.id);
	if (last != null && last >= editedAt) return; // 回执过且其后未被编辑
	try {
		const ok = await postReceipt(item.id);
		if (ok) markSent(item.id);
		else logDiag("share-read", `回执上报失败（HTTP 非 ok）：${item.id}`, "error");
	} catch (e) {
		// 离线/网关不可达——持久化乐观集合保住本端已读；待补队列在下次
		// flushPendingSharedReads（联网/启动时）重试。留痕（collector_65ee6562
		// 排查实锤：fire-and-forget 静默失败是「已读翻回未读」的直接根因）
		logDiag("share-read", `回执上报未达：${e instanceof Error ? e.message : String(e)}（${item.id}）`, "error");
	}
}

/** 回执 POST 原语（markSharedRead 与补发队列共用）：true = 服务端已落账。 */
async function postReceipt(id: string): Promise<boolean> {
	const base = GW_URL ? ticketEndpoint(GW_URL) : "";
	const url = base ? `${base}/api/share-read` : "/api/share-read";
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: `Bearer ${gwToken()}` },
		body: JSON.stringify({ id, appId: currentAppId() }),
		signal: AbortSignal.timeout(10_000),
	});
	return res.ok;
}

/** 补发待补回执（开集合 − 成功账本）：app 启动/联网恢复时由 Main 调。
 *  服务端幂等（readReceipt[uid] 覆盖写），重复补发无害；单轮限量防风暴。 */
export async function flushPendingSharedReads(): Promise<void> {
	if (isReadonly()) return; // 只读身份不补发云端回执（同上）
	const sent = readSent();
	const pending = [...optReadSnap].filter((id) => !sent.has(id)).slice(-15);
	for (const id of pending) {
		try {
			if (await postReceipt(id)) markSent(id);
		} catch {
			/* 仍不可达——下轮再补（集合持久化，不丢） */
		}
	}
}

// ── 发送侧读取 ──

type ReceiptMap = Record<string, number>;

function receiptMapOf(item: Pick<Item, "metadata">): ReceiptMap {
	const raw = (item.metadata as Record<string, unknown> | null)?.readReceipt;
	if (!raw || typeof raw !== "object") return {};
	const out: ReceiptMap = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
	}
	return out;
}

/** 已读回执全集（uid → 已读时刻 ms）。 */
export function readReceiptOf(item: Pick<Item, "metadata">): ReceiptMap {
	return receiptMapOf(item);
}

/** 单发已读时刻（shareToUid 对应收件人的回执；未读返回 null）。 */
export function readAtOf(item: Pick<Item, "metadata" | "shareToUid">): number | null {
	const to = item.shareToUid;
	if (!to) return null;
	return receiptMapOf(item)[to] ?? null;
}

/** 群发（__team__）已读人数。 */
export function readCountOf(item: Pick<Item, "metadata">): number {
	return Object.keys(receiptMapOf(item)).length;
}

// ── 群发已读三态（2026-11-02 collector_e77a534f「我发给整个团队的消息，
//    要知道谁看过了，谁没看过——全部已读绿双勾、部分已读灰双勾、没人读
//    不渲染；hover 能看到具体是谁读了谁没读」）──
//
// 分母 = **当前团队成员**（排除发送者自己与 hidden 调试成员）；已读集合 =
// 回执 ∩ 分母（已退团成员的残留回执不进名单——他们不再是「该读的人」，
// 摆出来只会困惑）。成员表快照从未拉到（首用断网）时无法算分母 → status
// "unknown" 降级（只知几人读过，渲染层显灰标 + 人数），快照到位后自动升级
// 成三态（readReceipt 与成员表都是响应式数据源）。

export interface ShareReader {
	uid: string;
	name: string;
	at: number;
}

export interface ShareReadState {
	/** none = 没人读过（不渲染）；partial = 部分已读（灰）；all = 全部已读
	 *  （绿）；unknown = 成员表缺失算不出分母（灰 + 人数降级）。 */
	status: "none" | "partial" | "all" | "unknown";
	/** 应读人数（分母；unknown 时为 0）。 */
	total: number;
	/** 已读名单（已读时刻倒序——谁先看的一目了然）。 */
	readers: ShareReader[];
	/** 未读名单（名字排序，名单稳定不闪跳）。 */
	pending: { uid: string; name: string }[];
}

function nameIn(members: MemberRow[] | null, uid: string): string {
	const m = members?.find((x) => x.account_id === uid);
	return m ? memberDisplayName(m) : uid.slice(0, 8);
}

/**
 * 发送侧已读三态（SentCard 已读标 / SentPreview 头部同口径）。单发与群发
 * 都收：单发分母 = 收件人本人（读者已读即 all，无 partial 态）。
 */
export function shareReadStateOf(
	item: Pick<Item, "metadata" | "shareToUid">,
	members: MemberRow[] | null,
	meUid: string | null
): ShareReadState {
	const receipts = receiptMapOf(item);
	const to = item.shareToUid;
	if (to !== TEAM) {
		const at = to ? (receipts[to] ?? null) : null;
		return {
			status: at != null ? "all" : "none",
			total: to ? 1 : 0,
			readers: at != null && to ? [{ uid: to, name: nameIn(members, to), at }] : [],
			pending: at == null && to ? [{ uid: to, name: nameIn(members, to) }] : [],
		};
	}
	if (!members) {
		const n = Object.keys(receipts).length;
		return { status: n > 0 ? "unknown" : "none", total: 0, readers: [], pending: [] };
	}
	const audience = members.filter((m) => m.account_id !== meUid && !m.hidden);
	const readers: ShareReader[] = [];
	const pending: { uid: string; name: string }[] = [];
	for (const m of audience) {
		const at = receipts[m.account_id];
		if (typeof at === "number" && at > 0)
			readers.push({ uid: m.account_id, name: memberDisplayName(m), at });
		else pending.push({ uid: m.account_id, name: memberDisplayName(m) });
	}
	readers.sort((a, b) => b.at - a.at);
	pending.sort((a, b) => a.name.localeCompare(b.name));
	return {
		status: readers.length === 0 ? "none" : pending.length === 0 ? "all" : "partial",
		total: audience.length,
		readers,
		pending,
	};
}

// ── 成员表响应式快照（三态的分母来源；share.ts 成员体系的渲染层订阅口）──
// useSyncExternalStore mini-store：首帧同步 readMembersCache（本地优先，
// 离线/冷启动也有分母），挂载即后台 fetchMembers 保鲜（其自带 5min 内存
// TTL 门——多卡订阅不会打网络）；快照引用稳定，未变不触发重渲。返回 null
// = 本地与网络都没有（shareReadStateOf 走 unknown 降级）。
const memberSubs = new Set<() => void>();
let membersSnap: MemberRow[] | null = readMembersCache()?.members ?? null;
let membersFetching = false;
// 失败重试（2026-11-06 collector_3aafd028「重装后已读变未读」根因：数据面
// 回执完好，但重装首开网络/中转未就绪时 fetchMembers 失败后**此前永不重试**
// ——本地快照也被卸载清空 → 群发已读三态全程 unknown 灰双勾（用户读作
// 「已读变未读」）且本进程内不恢复。退避重试（15s/60s/180s 三拍），成功
// 清零；有订阅者才重试（无消费面不空转）。
let memberRetry = 0;
const MEMBER_RETRY_MS = [15_000, 60_000, 180_000] as const;
let memberRetryTimer: ReturnType<typeof setTimeout> | null = null;

function refreshMembers() {
	if (membersFetching) return;
	membersFetching = true;
	void fetchMembers()
		.then((ms) => {
			membersSnap = ms;
			memberRetry = 0;
			memberSubs.forEach((f) => f());
		})
		.catch(() => {
			if (memberRetry < MEMBER_RETRY_MS.length && memberSubs.size > 0) {
				const delay = MEMBER_RETRY_MS[memberRetry++]!;
				if (memberRetryTimer) clearTimeout(memberRetryTimer);
				memberRetryTimer = setTimeout(() => {
					memberRetryTimer = null;
					refreshMembers();
				}, delay);
			}
		})
		.finally(() => {
			membersFetching = false;
		});
}

/** 团队成员表（发送侧已读三态的分母）。null = 从未拉到过。 */
export function useTeamReadMembers(): MemberRow[] | null {
	useEffect(refreshMembers, []);
	return useSyncExternalStore(
		(cb) => {
			memberSubs.add(cb);
			return () => memberSubs.delete(cb);
		},
		() => membersSnap,
		() => null
	);
}
