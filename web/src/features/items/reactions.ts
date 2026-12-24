// ─── 原生快捷反应（2026-11-14 collector_386a283d「对别人消息都快捷反应，
//     不应该放到回复里，要重构，对消息原生支持快捷反应。要原生支持！！！」）───
//
// 反应是**消息本身的属性**，不是回复条目：独立 `reactions` 实体，一行 =
// 一个人对一条消息的一个反应（realtime-app.json 的 reactions 段是权限
// 真身）。旧实现（给原消息 create 一条 body=emoji 的 reply 条目）已删除
// ——反应不再进对话/线程/已发送。
//
// 一人一条：行 id 确定性派生 `rx_<itemId>_<uid>`——同一 (消息, 人) 天然
// 只有一行，换表情 = update、点同一个 = delete；离线队列重放幂等，多端
// 同时点也不产生重复行。
//
// 可见性（服务端行级权限，2026-11-14 实机验收 scripts/verify-reactions.mjs）：
// 本人 uid ∪ 收件人 audience ∪ 消息主人 ownerUid ∪ audience=__team__ 哨兵
// （群发消息全员可见）；写只允许动自己那行（selfWriteUidFields:["uid"]）。
//
// 同步：`useReactionRows` 走 db.useQuery 常驻订阅（禁止轮询）；写走
// db.transact（离线入队，联网自动收敛）。
import { useCallback, useEffect, useMemo, useRef } from "react";
import { db, type Item } from "@/lib/realtime";
import { myUid } from "@/lib/platform-auth";
import { currentScopeTag } from "@/lib/account-scope";
import { isAndroidApp } from "@/lib/platform";
import { sendNotify } from "@/lib/notify";
import { NOTIFY_CLAIM_DELAY, useNotifyClaims } from "@/lib/notify-claim";
import { useT } from "@/i18n";
import { sharedSenderOf } from "./shared-in";
import { isOthersItem } from "./share";
import { markSharedRead } from "./share-read";

import { reactionMapOf, reactionOp, type ReactionMap, type ReactionRow } from "./reactions-core";

// 纯数据形态（行 id 派生/聚合/toggle op）在 reactions-core.ts——纯函数可
// 独立自测；这里 re-export，消费方（reaction-button/item-card/Main）import
// 面不变。
export { QUICK_REACTION, QUICK_REACTIONS, reactionMapOf, reactionRowId, reactionOp } from "./reactions-core";
export type {
	ReactionGroup,
	ReactionMap,
	ReactionOp,
	ReactionRow,
	ReactionSummary,
} from "./reactions-core";

/** 订阅窗口：反应行很小（emoji+uid），团队量级下 1000 行覆盖多年；
 *  更早的反应不在窗口内时卡片只是不显示（不影响消息与已读）。 */
const REACTION_WINDOW = 1000;

/** 订阅形状必须是模块级常量（useQuery 的 key 由查询 JSON 稳定性决定，
 *  每渲染新对象 = 反复重订）。 */
const REACTIONS_QUERY = {
	reactions: { $: { order: { field: "at", dir: "desc" }, limit: REACTION_WINDOW } },
} as const;

const EMPTY_ROWS: ReactionRow[] = [];

/** 全量反应行（服务端已按权限裁剪：本人/收件人/消息主人/团队群发）。
 *  挂 Main 一处，向下透传——卡片/预览不自建订阅。
 *  **null = 订阅首帧未到**（SDK/桥接的 data:null 语义）：发送者通知 watcher
 *  靠它区分「还没加载」与「加载完但没有反应」——前者不建基线（否则首帧
 *  会把存量反应全当新到达弹一遍静音通知）。 */
export function useReactionRows(): ReactionRow[] | null {
	const r = db.useQuery(REACTIONS_QUERY);
	if (r.data == null) return null;
	return (r.data as { reactions?: ReactionRow[] }).reactions ?? EMPTY_ROWS;
}


/**
 * 点表情 = 切换（原生反应语义）：
 *   我的当前表情 == 点的表情 → 取消（删行）
 *   我有别的表情          → 换表情（update，同一行）
 *   我没反应              → 添加（create，确定性行 id）
 * 乐观更新由 SDK/桥接层即时合并；离线写进既有队列，联网自动补发。
 */
export function toggleReaction(item: Item, emoji: string, mine: string | null): void {
	const me = myUid();
	if (!me) return;
	// 写语义（create/update/delete 与行 id 派生）在 reactions-core 的
	// reactionOp——纯函数，自测覆盖；这里只做身份判定与入队
	db.transact([reactionOp(item, me, emoji, mine, Date.now())]);
	// 加表情 = 已读（2026-11-15 collector_e5ed3349「加了表情，就是已读
	// 状态」）：对别人发来的消息做反应等同点开——已读回执必须落在**发送者
	// 的原件**上（收件人对别人的条目无写权），走既有 gw 旁路
	// /api/share-read（markSharedRead，乐观已读立即生效 + fire-and-forget
	// POST）；反应行本身是我的行（reactions 实体行级权限 selfWriteUidFields
	// 已覆盖），不需要另开旁路端点。取消反应也顺手重试回执（幂等、失败
	// 静默，作为上次离线失败的补报机会）。
	if (isOthersItem(item)) void markSharedRead(item);
}

// ─── 发送者静音通知（2026-11-14 用户定案「可以通知，但不要响铃」）───
// 消息主人订阅自己消息上的 reactions（权限侧 ownerUid 命中），新行到达 →
// sendNotify(sound:false, vibrate:false)。幂等三层与收件通知同款：
// ①会话内 prevRef 跳变检测（首帧只记账不回溯）②localStorage 按数据域
// 记 `行 id`（换表情 = 同一行 id，不重复通知；取消再点也不轰炸）
// ③跨端领取板 claim（一台设备响了，其他端静默）。
const NOTIFY_LEDGER = "collector:reactionNotified";
const NOTIFY_CAP = 500;

function ledgerKeyOf(scope: string | null): string {
	return `${NOTIFY_LEDGER}:${scope ?? "anon"}`;
}

function readLedger(key: string): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? "[]");
		return Array.isArray(v) ? v : [];
	} catch {
		return [];
	}
}

/** 发送侧反应通知 watcher（挂 Main 主窗；enabled = shareNotify 开关）。
 *  rows = useReactionRows 结果（已含 ownerUid 判定所需的全部行）。 */
export function useReactionNotify(rows: ReactionRow[] | null, enabled: boolean): void {
	const { t } = useT();
	const tRef = useRef(t);
	tRef.current = t;
	const { claimed, claim } = useNotifyClaims();
	const claimedRef = useRef(claimed);
	claimedRef.current = claimed;
	const claimRef = useRef(claim);
	claimRef.current = claim;
	/** null = 尚未建立基线（首帧/切号/开关重开——只记账不回溯）。 */
	const prevRef = useRef<Set<string> | null>(null);
	const scopeRef = useRef<string | null>(null);
	useEffect(() => {
		// 开关关 / 订阅未加载 = 基线重置（重开后首帧只记账，不回溯存量）
		if (!enabled || rows == null) {
			prevRef.current = null;
			return;
		}
		const me = myUid();
		if (!me) {
			prevRef.current = null;
			return;
		}
		// 切号/切团队 = 基线重置（别把上一域的存量反应当新到达）
		const scope = currentScopeTag();
		if (scopeRef.current !== scope) {
			scopeRef.current = scope;
			prevRef.current = null;
		}
		// 别人的反应，且落在我的消息上（ownerUid 命中）
		const relevant = rows.filter((r) => r.ownerUid === me && r.uid !== me);
		const ids = new Set(relevant.map((r) => r.id));
		const prev = prevRef.current;
		prevRef.current = ids;
		if (prev === null) return; // 首帧：只记账（冷启动不补救历史反应）
		const fresh = relevant.filter((r) => !prev.has(r.id));
		if (fresh.length === 0) return;
		const key = ledgerKeyOf(scope);
		const seen = new Set(readLedger(key));
		const todo = fresh.filter((r) => {
			if (seen.has(r.id)) return false;
			seen.add(r.id);
			return true;
		});
		if (todo.length === 0) return;
		const arr = [...seen];
		try {
			localStorage.setItem(
				key,
				JSON.stringify(arr.slice(Math.max(0, arr.length - NOTIFY_CAP)))
			);
		} catch {
			/* 隐私模式：会话内 prevRef 仍去重，可接受 */
		}
		const fire = (r: ReactionRow) => {
			const name =
				sharedSenderOf(r.uid).name.trim() || tRef.current("main.sharedSenderFallback");
			void sendNotify(tRef.current("share.notifyReaction", { name, emoji: r.emoji }), r.emoji, {
				sound: false,
				vibrate: false,
			});
		};
		for (const r of todo) {
			const claimKey = `reaction:${r.id}`;
			if (isAndroidApp) {
				// 移动端延迟查领取板：桌面在场（已领）则静默，桌面缺席自己领
				window.setTimeout(() => {
					if (claimedRef.current(claimKey)) return;
					claimRef.current(claimKey);
					fire(r);
				}, NOTIFY_CLAIM_DELAY);
			} else {
				claimRef.current(claimKey);
				fire(r);
			}
		}
		// claimed/claim 是每渲染新闭包（内部读 ref 最新值）——不进 deps
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [rows, enabled]);
}

/** 稳定 toggle 回调（卡片/预览共用；memo 协议：Main 传一份稳定引用）。 */
export function useToggleReaction(): (
	item: Item,
	emoji: string,
	mine: string | null
) => void {
	return useCallback((item: Item, emoji: string, mine: string | null) => {
		toggleReaction(item, emoji, mine);
	}, []);
}

/** itemId → summary 的渲染表（引用随行集变化；卡片以 Map 引用判定 memo）。 */
export function useReactionMap(rows: ReactionRow[] | null): ReactionMap {
	return useMemo(() => reactionMapOf(rows ?? EMPTY_ROWS, myUid()), [rows]);
}
