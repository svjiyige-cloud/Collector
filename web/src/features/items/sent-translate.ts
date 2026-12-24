// ─── 已发送侧译文补全（发送侧预译的补跑链路）───
// 背景（2026-10-30 collector_978006bf / collector_2a9721a0「已发送的这条消息
// 怎么看不到译文呢？他是英文环境啊，我是中文！」）：发送侧预译只在**发送那
// 一刻** fire-and-forget 触发（share.ts translateForRecipient / quick 与
// Editor 保存路径的 share-team-tr）——下面三种情况条目上就没有
// metadata.translations：①预译上线前发出的存量条目；②发送时成员表尚未拉到
// （拿不到收件人 lang，静默跳过）；③当时翻译失败。后果是收件人读不到译文、
// 发送者「已发送」卡片不亮译文标、预览里的「对方看到的译文」核对区整块缺席。
//
// 本模块 = 补齐入口（纯逻辑、无 React）：按收件人 lang 缺什么补什么——单发
// 补 metadata.translations[uid]、群发逐成员补（translateForShare 幂等，已有
// 译文的成员/中文成员/自己都跳过）。成员表本地优先（readMembersCache），没
// 缓存才拉一次；拿不到（离线/未登录/首用失败）返回 retry——调用方别记账，
// 下次事件再来。写入仍走 share.ts 的同一条链路（同语言预判 + 失败静默）。
import type { Item } from "@/lib/realtime";
import {
	TEAM,
	fetchMembers,
	isAgentShare,
	readMembersCache,
	translateForRecipient,
	translationsOf,
	TR_STRUCT_V,
	type MemberRow,
} from "./share";
import { translateForShare } from "./share-team-tr";

/** 单条补译结果：done/skip = 判断过了（可记账别再试）；retry = 成员表拿不到，
 *  这次没判断成——调用方留白，下次数据变化再来。 */
export type SentTrOutcome = "done" | "skip" | "retry";

/* 译文读键族已统一 share.ts translationsOf（新列优先旧键兜底，collector_
 * 3VyFsHpU 搬列）——trReady 幂等判据读的 map 与写入链路同源。 */

let membersInFlight: Promise<MemberRow[] | null> | null = null;

/** 成员表（拿不到返回 null——离线/未登录/首用失败）。同刻并发共用一个请求
 *  （watcher + 预览补译可能同时问）。2026-11-02 collector_4b13a236 起不再
 *  「有本地快照就永不去网络」：纯缓存读会让成员**后来才设置**常用语言的
 *  场景整个会话都用旧值（lang=null → 补译 skip → settled，永不重试）——
 *  改走 fetchMembers（内存 5min TTL：窗口内零网络，过期一次 HTTP），失败
 *  回落本地快照（离线行为不变）。 */
export function sentMembers(): Promise<MemberRow[] | null> {
	if (!membersInFlight) {
		membersInFlight = fetchMembers()
			.then((m) => (m.length > 0 ? m : null))
			.catch(() => {
				const cached = readMembersCache()?.members;
				return cached && cached.length > 0 ? cached : null;
			})
			.finally(() => {
				membersInFlight = null;
			});
	}
	return membersInFlight;
}

/** 这条已发送条目还缺谁的译文：单发看收件人、群发看全体成员
 *  （缺 = 还没有 text 的那份——幂等判据，补过的不再补）。不按「收件人
 *  lang 是不是 zh」排除（2026-11-02 collector_20e95cf2 同口径：外文内容发给
 *  zh 成员同样要译——真翻与否由 translateForRecipient 的内容语言预判决定）。 */
export function sentTranslationPending(item: Item, members: MemberRow[]): boolean {
	const to = item.shareToUid;
	if (!to || isAgentShare(to)) return false;
	const trs = translationsOf(item);
	if (to === TEAM) return members.some((m) => m.lang && !trReady(trs[m.account_id]));
	const m = members.find((x) => x.account_id === to);
	return !!m?.lang && !trReady(trs[to]);
}

/** 译文是否「已就绪」（当前代次）：幂等判据单点——旧代译文（无
 *  TR_STRUCT_V，2026-11-07 collector_a81ab210 段落挤行/截断时代产物）当
 *  缺失，补跑链路对存量自动重翻一遍。 */
function trReady(entry: { text?: string; v?: number } | undefined): boolean {
	return !!entry?.text && entry.v === TR_STRUCT_V;
}

/** 给一条已发送条目补齐收件人译文（幂等；失败静默——原文已送达，下一轮再
 *  试）。群发走 translateForShare 的逐成员链式写回（串行不互相覆盖）。
 *  ⚠️ 收件人 lang 未知（null）返回 retry 不烧 settled（2026-11-02
 *  collector_4b13a236「Agent 写入的条目不根据对方语言翻译」的根因之一：
 *  未设置常用语言的成员被当「判断过」永久跳过——对方设置语言后 5min 内
 *  成员表刷新、下轮自动补译；cooldown 防反复空转）。 */
export async function ensureSentTranslation(item: Item): Promise<SentTrOutcome> {
	const to = item.shareToUid;
	if (!to || isAgentShare(to)) return "skip";
	const members = await sentMembers();
	if (!members) return "retry";
	// 先看单发收件人（sentTranslationPending 对 lang=null 恒 false——语言
	// 未知要在 pending 判定前拦截成 retry，否则被当「判断过」永久跳过）
	if (to !== TEAM) {
		const m = members.find((x) => x.account_id === to);
		if (!m) return "skip";
		if (!m.lang) return "retry"; // 语言未知 ≠ 判断过——等成员表带来 lang 再翻
		if (trReady(translationsOf(item)[to])) return "skip";
		await translateForRecipient(item, m);
		return "done";
	}
	if (!sentTranslationPending(item, members)) return "skip";
	await translateForShare(item, TEAM);
	return "done";
}

// ─── Agent 代发行的「观看者翻译」（2026-11-09 collector_34ef273c「Agent
//     发给他的是英文，这没错。但有时候我也要看啊，我这边看的话，就不要
//     给我显示成英文了嘛」）───
// Agent 自动回复以我的身份建行（ownerUid=我、shareToUid=对方成员），内容
// 常为**收件人的语言**（英文/印尼语…）——收件人那边收件侧翻译照常；但我
// 自己回头看对话记录时看到的也是外文。这里给 agent 代发行补
// metadata.translations[我的 uid]（**我的语言**），对话记录（ShareThreadDialog）
// agent 行译文主显消费它。写入经 share-tr-write 发送者分支的 toUid===uid
// 放行（发送者写自己的译文格）；ensureSharedTranslation 幂等全套复用
// （metadata/本地缓存/AI/跨端写回/失败 TTL 重试）。
import { useEffect, useMemo } from "react";
import { isAgentSource } from "@/lib/cards";
import { isSentItem } from "./sent";
import { ensureSharedTranslation } from "./share-translate";

/** 挂 Main（与 useSentTranslate 同域）：agent 代发行的我的语言译文补全。
 *  5min 兜底一轮同 useSharedTranslate（失败类 skip TTL 过期后的重试面）。 */
export function useAgentSentTranslate(items: Item[]): void {
	const agents = useMemo(
		() => items.filter((it) => isAgentSource(it.source) && isSentItem(it)),
		[items],
	);
	useEffect(() => {
		if (!agents.length) return;
		const rerun = () => {
			for (const it of agents) void ensureSharedTranslation(it);
		};
		rerun();
		const timer = setInterval(rerun, 5 * 60_000);
		return () => clearInterval(timer);
	}, [agents]);
}
