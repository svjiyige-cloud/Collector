// ─── 发件侧（2026-10-28 collector_1b50cca5「我发送的条目应该定制化显示，
//     至少我要知道当时是发给谁的」）───
// 与收件侧（isSharedInItem →「发给我的」视图）对称：我发出去的条目退出
// 收集箱、进「已发送」消息视图（SentCard 消息卡 + SentPreview 查看为主的
// 预览，编辑是预览里的显式动作）。@agent 派活不算「已发送」（那是任务流：
// 条目留在工作面等 Agent 干完 resolve，agentDispatch 徽标/看板跟踪不受
// 影响）。发送动作（sendTo）与译文写入（translateForRecipient）在 share.ts。
import { TEAM, currentLang, isAgentShare, isOthersItem, readMembersCache, memberDisplayName, TR_STRUCT_V, translationsOf } from "./share";
import { myUid } from "@/lib/platform-auth";
import { isProjectItem } from "./projects";
import { replyRefOf } from "./share-thread";
import {
	cardTitle,
	cardExcerpt,
	cardTitleRest,
	firstAttachment,
	firstImage,
	titleZoneLink,
	isAgentSource,
	listExcerpt,
	cjkWidth,
} from "@/lib/cards";
import { cachedImgSize } from "@/lib/image-size-cache";
import { relayUrl } from "@/lib/relay";
import type { Item } from "@/lib/realtime";

/** 我发出去的条目：自己的行 + shareToUid 非空 + 非 agent 派活。收集箱
 *  pool/计数与「已发送」视图集共用此单点（isSharedInItem 同款落位）。
 *  参数放宽（卡片渲染层的 item 是 Partial 形态，字段缺省 = 非 sent）。
 *  ⚠️ 行引用 WeakMap 缓存（2026-11-08 collector_fe804c0c 保存卡顿 profile
 *  实锤）：全池过滤每行跑 isOthersItem（内联 myUid/isAdmin），保存瞬间多
 *  轮渲染 × 千行 = 主线程大头之一。SDK 不可变更新保证同引用行内容不变，
 *  世代键 = myUid（换号翻转归属语义，整代作废重建；uid 读已走 loadAuth
 *  缓存，每次判定的成本只剩 Map 查找）。 */
const sentFlagCache: { cur: WeakMap<object, boolean> } = { cur: new WeakMap() };
const recalledFlagCache: { cur: WeakMap<object, boolean> } = { cur: new WeakMap() };
let flagUid: string | null | undefined;

function flipGeneration(): void {
	// WeakMap 无 clear——换新实例，旧表自然 GC
	sentFlagCache.cur = new WeakMap();
	recalledFlagCache.cur = new WeakMap();
}

function flagUidOf(): string | null {
	const me = myUid();
	if (me !== flagUid) {
		flipGeneration();
		flagUid = me;
	}
	return me;
}

export function isSentItem(it: {
	ownerUid?: string | null;
	shareToUid?: string | null;
	metadata?: Record<string, unknown> | null;
}): boolean {
	flagUidOf();
	const cache = sentFlagCache.cur;
	if (cache.has(it)) return cache.get(it)!;
	// 公共项目条目不算「已发送」（2026-11-14 collector_12346555）：推到共享桶
	// 是收集动作不是消息发送——专属入口 = logo 菜单「公共项目」视图，发送
	// 消息卡的收件人/译文/已读体系对桶推送无语义。
	const v =
		!isOthersItem(it) &&
		it.shareToUid != null &&
		!isAgentShare(it.shareToUid) &&
		!isProjectItem(it);
	cache.set(it, v);
	return v;
}

/** 共享消息转派给 Agent 的副本（2026-11-08 collector_2e22e49b「这种发给
 *  agent 的消息不要进我的收集箱！」）：shared-agent 转发时写
 *  `metadata.sharedAgent`（见 features/items/shared-agent.tsx），
 *  shareToUid=agent:<别名>。它是「别人发来的消息 → 让 Agent 处理」的工作
 *  副本，不是我的收集内容——收集箱列表/计数不收（自己的 @agent 派活仍留
 *  工作面：isSentItem 的 agent 例外口径不动）。只是不收进收集箱，分类/
 *  归档/搜索视图照常可见。 */
export function isAgentForwardedItem(it: {
	shareToUid?: string | null;
	metadata?: Record<string, unknown> | null;
}): boolean {
	return isAgentShare(it.shareToUid) && !!it.metadata?.sharedAgent;
}

/** 撤回留档读取（2026-11-02 collector_f606093c「我发送的消息如果撤回了，
 *  要放到已撤回折叠分组，不要放到收集箱！」）：recallShares 撤回时写
 *  metadata.recalledAt（时刻）+ recalledTo（原收件人——「已撤回」分组的
 *  身份来源）；恢复发送（restoreShare）与收纳动作（归类/转待办）清两键。
 *  脏数据防御读出（at/to 非数字或缺失按无档处理——旧代码撤回的存量行
 *  在收集箱，不受影响）。 */
export function recalledOf(it: {
	metadata?: Record<string, unknown> | null;
}): { at: number; to: string } | null {
	const meta = it.metadata;
	if (!meta) return null;
	const at = meta.recalledAt;
	const to = meta.recalledTo;
	return typeof at === "number" && at > 0 && typeof to === "string" && to
		? { at, to }
		: null;
}

/** 撤回的发送条目（「已撤回」折叠分组候选 & 收集箱排除谓词，2026-11-02
 *  collector_f606093c 撤回落位）：自己的行 + 撤回留档在 + 原收件人是
 *  成员/团队（**非 agent 派活**——agent 条目的撤回是收回任务，保持原
 *  落位回收集箱，不进「已撤回」分组）。**故意不改 isSentItem**（撤回后
 *  shareToUid 已清，isSentItem=false 让 SentPreview 自动关、搜索全局池/
 *  多选「处理」等既有口径按普通条目对待——撤回语义单点收在本谓词）。 */
export function isRecalledSentItem(it: {
	ownerUid?: string | null;
	shareToUid?: string | null;
	metadata?: Record<string, unknown> | null;
}): boolean {
	flagUidOf(); // 同 isSentItem：行引用缓存 + uid 世代失效
	const cache = recalledFlagCache.cur;
	if (cache.has(it)) return cache.get(it)!;
	const v = (() => {
		if (isOthersItem(it)) return false;
		const rec = recalledOf(it);
		return rec != null && !isAgentShare(rec.to);
	})();
	cache.set(it, v);
	return v;
}

/** 发送时刻（sharedAt 留档优先——创建后再发送的场景 createdAt ≠ 发送
 *  时刻；旧端/存量无留档回落 createdAt，语义近似够用）。 */
export function sentAtOf(it: Pick<Item, "createdAt" | "metadata">): number {
	const at = (it.metadata as Record<string, unknown> | null)?.sharedAt;
	return typeof at === "number" && at > 0 ? at : (it.createdAt ?? 0);
}

/** 消息时间展示（本地时区，消息流惯例）：今天只显钟点，更早显 M月D日。
 *  单点共用——SentCard / 会话卡（ThreadCard）同一口径（2026-11-08
 *  collector_3ae5be5b 会话卡抽取，原 SentCard 局部 sentWhen 并归此处）。 */
export function messageStampOf(ms: number): string {
	const d = new Date(ms);
	const now = new Date();
	if (
		d.getFullYear() === now.getFullYear() &&
		d.getMonth() === now.getMonth() &&
		d.getDate() === now.getDate()
	) {
		return new Intl.DateTimeFormat(currentLang(), { hour: "2-digit", minute: "2-digit" }).format(d);
	}
	return new Intl.DateTimeFormat(currentLang(), { month: "numeric", day: "numeric" }).format(d);
}

/** 收件人档案（消息卡/预览/卡片徽标共用）：uid → 成员表快照（@选择器同款
 *  展示名口径）；__team__ → team 标记（文案由渲染层 i18n）；快照未拉到
 *  name 留空（渲染层兜底「团队成员」）。lang（2026-11-02 collector_4b13a236）
 *  = 收件人常用语言（成员表快照）——发送侧预译的目标语言，null = 对方
 *  未设置（无法预译，预览里据此给解释行而不是无声地什么都没有）。 */
export function sentRecipientOf(item: { shareToUid?: string | null }): {
	team: boolean;
	name: string;
	avatarUrl: string | null;
	lang: string | null;
} {
	const to = item.shareToUid;
	if (to === TEAM) return { team: true, name: "", avatarUrl: null, lang: null };
	if (to) {
		const m = readMembersCache()?.members.find((x) => x.account_id === to);
		if (m)
			return {
				team: false,
				name: memberDisplayName(m),
				avatarUrl: m.avatar_url ?? null,
				lang: m.lang ?? null,
			};
	}
	return { team: false, name: "", avatarUrl: null, lang: null };
}

/** 收件人看到的译文（发送侧预译）：单发 = translations[shareToUid]
 *  （translateForRecipient 写入，新列优先 metadata 旧键兜底——collector_
 *  3VyFsHpU 搬列）；群发无发送侧预译（openShareMenu 团队项不预译，收件端
 *  各自本地兜底），返回 null。发送者预览里核对「对方看到的是什么样」用。
 *  只认当前结构代次（TR_STRUCT_V，2026-11-07 collector_a81ab210）：旧代译文
 *  当缺失——SentPreview 打开时 ensureSentTranslation 补跑重翻。 */
export function sentTranslationOf(item: Item): { lang: string; text: string } | null {
	const to = item.shareToUid;
	if (!to || to === TEAM || isAgentShare(to)) return null;
	const tr = translationsOf(item)[to];
	return typeof tr?.text === "string" && tr.text && tr.v === TR_STRUCT_V
		? { lang: tr.lang ?? "", text: tr.text }
		: null;
}

// ── 已发送视图的收件人分组（2026-10-28 collector_d4dcb084「按发送目标分组，
//    发给团队的排在前边」）：组 = 一个收件人的全部发送记录；组头带收件人
//    档案（头像/展示名），卡片不再重复身份信息 ──

export interface SentGroup {
	/** 分组键 = shareToUid（__team__ / 成员 uid；空串 = 无 shareToUid 的
	 *  混入行——搜索全局池兜底场景，归「团队成员」组）。 */
	key: string;
	team: boolean;
	/** 收件人展示名（快照未拉到为空——渲染层兜底「团队成员」）。 */
	name: string;
	avatarUrl: string | null;
	items: Item[];
}

/** 按收件人分组：群发（__team__）恒在最前，成员组按组内最新发送时刻倒序
 *  （最近的对话在上，消息应用惯例）；组内条目按发送时刻倒序。 */
export function sentGroupsOf(items: Item[]): SentGroup[] {
	const byKey = new Map<string, Item[]>();
	for (const it of items) {
		const k = it.shareToUid ?? "";
		let list = byKey.get(k);
		if (!list) byKey.set(k, (list = []));
		list.push(it);
	}
	const groups: SentGroup[] = [...byKey.entries()].map(([key, list]) => {
		const rc = sentRecipientOf({ shareToUid: key || null });
		list.sort((a, b) => sentAtOf(b) - sentAtOf(a));
		return { key, team: rc.team, name: rc.name, avatarUrl: rc.avatarUrl, items: list };
	});
	groups.sort((a, b) => {
		if (a.team !== b.team) return a.team ? -1 : 1;
		return sentAtOf(b.items[0]!) - sentAtOf(a.items[0]!);
	});
	return groups;
}

/** 消息卡有无「回复自 X / N 条回复」行（估算高度用，SentCard 渲染同口径）：
 *  回复指针在 item 自身（replyRefOf），被回复计数由调用方喂（Main 的
 *  replyCounts 反查）——两者都空才无行。 */
export function sentHasReplyRow(
	item: Pick<Item, "metadata">,
	replyCount = 0
): boolean {
	return replyRefOf(item) != null || replyCount > 0;
}

/** 已发送消息卡高度粗估（2026-11-02 collector_613b4da6「我发送的页卡片改
 *  瀑布流排布」——组内 SentCard 从单列限宽列表改收集箱同款 Masonry）。
 *  消息卡形态与一般条目卡（estimateCardHeight）不同，不能直接复用：
 *  - p-4 紧凑 padding（32px）而非 py-5（40px）；
 *  - CardSummary 只渲染标题/首图/列表摘要/两行摘要——**无** fence 预览块、
 *    无命令块、无 due badge（shareToUid 恒非空）、无 AI 排版槽；
 *  - 底部恒有元信息行（时间 + 动作钮 26px + mt-2.5）；
 *  - 可选回复行（sentHasReplyRow）；
 *  - 可选徽标/标签行（2026-11-02 collector_008e1336）：发送徽标（badgeRow
 *    形参，2026-11-06 collector_15d27bc7 已隐藏分组按收件人分组后身份进
 *    组头、不再传——现无调用方传真，形参留作通用能力）或条目 tags 任一
 *    存在即一行（渲染同口径——SentBadge 领首 +
 *    tags chips 同排）。
 *  量级对即可（JS 分列贪心 + 实测轮兜底）；列宽基准与收集箱同容器同断点
 *  （主容器 max-w-5xl、useColumnCount 1/2/3 列），图高按 360 列宽比例封顶
 *  176（max-h-44）同 estimateCardHeight 口径，无缓存给 96 量级（图加载后
 *  rememberImgSize 广播 collector:imgsize → Masonry 自愈轮按真实列底重分）。 */
export function estimateSentCardHeight(
	item: Pick<Item, "title" | "body" | "tags"> &
		Partial<Pick<Item, "metadata" | "source">>,
	replyRow = false,
	/** 徽标/标签行里的发送徽标——主列表/已撤回/已隐藏（2026-11-06 起
	 *  collector_15d27bc7 分组后）都不挂徽标，行是否出现只看 tags。 */
	badgeRow = false
): number {
	let h = 32 + 36; // p-4 上下 + 底部元信息行（mt-2.5 + 26px 动作行）
	const src = { title: item.title ?? "", body: item.body ?? "" };
	if (cardTitle(src)) h += 24; // 15px 标题行
	// 附件行（2026-11-14 collector_56721fae：CardSummary 补纸夹行，估算同口径）
	if (firstAttachment(src.body)) h += 20;
	// 链接行（2026-11-04 collector_a8a797e7 消息卡对齐一般卡片渲染裸链接；
	// 2026-11-14 collector_56721fae 起走 titleZoneLink 标题区闸门——与
	// CardSummary 渲染同口径）：命中即计一行（text-xs ≈16px + mt-0.5）
	if (titleZoneLink(src)) h += 20;
	const img = firstImage(src.body);
	if (img) {
		const size = cachedImgSize(relayUrl(img));
		h += (size ? Math.min((size[1] / size[0]) * 360, 176) + 16 : 96) + 8; // +mt-2
	}
	const lx = listExcerpt(src);
	if (lx) h += lx.items.length * 22 + 4; // 列表摘要（前 3 项，task 行同认）
	else {
		const len = cjkWidth(cardExcerpt(src) || cardTitleRest(src));
		h += Math.min(2, Math.ceil(len / 44)) * 20 + 2; // line-clamp-2 摘要/剩余
	}
	if (replyRow) h += 32; // 「回复自 X / N 条回复」行（mt-2 + 24）
	// 徽标/标签行（collector_008e1336）：badge 或 tags 任一存在即计一行
	// （mt-2 + 20px；多 tag wrap 由实测轮自愈，量级对即可）。Agent 代发胶囊
	// （2026-11-08 collector_e3ec8d50）常驻本行——agent 写/代发的发送物同样
	// 计一行，估值与 SentCard 渲染一致。
	if (badgeRow || (item.tags ?? []).length > 0 || isAgentSource(item.source)) h += 28;
	return h;
}

/** 会话卡粗估（ThreadCard，2026-11-08 collector_3ae5be5b）：卡片 padding
 *  + 会话头 + 每条消息（时间行 + 正文）。与单卡估算的差 = 去掉每条的
 *  p-4 padding 与底部动作行、加上条目时间行——量级对即可，Masonry 实测
 *  轮兜底修正。`estimateOne` 按视图传（已发送 = estimateSentCardHeight，
 *  发给我的 = 一般卡 estimateCardHeight）。 */
export function estimateThreadCardHeight(
	items: Pick<Item, "title" | "body" | "tags">[],
	estimateOne: (it: Pick<Item, "title" | "body" | "tags">) => number = estimateSentCardHeight
): number {
	let h = 32 + 46; // p-4 上下 + 会话头 chip 行（mt-2 间距 8 + 24）
	for (const it of items) h += Math.max(40, estimateOne(it) - 46) + 10;
	return h;
}
