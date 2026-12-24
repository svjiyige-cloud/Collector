/**
 * 「发给我的」收件域单点（2026-10-30 从 shared-banner.tsx / SharedCard.tsx
 * 并归——collector_deb184d9 改一般卡片后 item-card 也要消费，判定/档案
 * 下沉到 items/ 域供 components 与 features/main 两层共用）。
 */
import { useMemo } from "react";
import { isOthersItem, memberDisplayName, readMembersCache, TEAM, translationDiffers, type MemberRow } from "./share";
import { readReceiptOf } from "./share-read";
import { useSharedHidden, useSharedRemoved } from "./share-hidden";
import { sharedTranslationOf } from "./share-translate";
import { isProjectItem } from "./projects";
import { currentTeamProfile } from "@/lib/platform-teams";
import { myUid } from "@/lib/platform-auth";
import { normalizeCnPunct } from "@/lib/cn-punct";
import { resolvePendingFromBody } from "@/components/md-image";
import type { Item } from "@/lib/realtime";

/** 单条收件判定（2026-10-28 collector_530cb8ce「发给我的不要直接进收集箱」）：
 *  别人 @ 我的条目（单发 shareToUid=我 或群发 __team__；ownerUid 非我——
 *  自己发的团队条目不算「发给我的」，isOthersItem 既有口径）。收集箱
 *  pool/计数与收件集共用此单点。公共项目条目（2026-11-14 collector_12346555）
 *  不算收件——推到共享桶的行有自己的视图（logo 菜单「公共项目」），
 *  横幅/通知/翻译 watcher 等一切收件面随本谓词同口径排除。 */
export function isSharedInItem(it: Item): boolean {
	const me = myUid();
	if (!me) return false;
	return isOthersItem(it) && !isProjectItem(it) && (it.shareToUid === me || it.shareToUid === TEAM);
}

/** 收件侧逐条已读判定（2026-11-05 collector_da60c1a4「发给我的未读要能
 *  逐条看到」）：已读 = ①点开过（服务端回执 readReceipt[我的 uid]——live
 *  推送跨端同步，A 端点开 B 端即时变已读）或 ②createdAt 不晚于已读基线
 *  （settings 行 shareSeenAt——历史上「进视图烧水位」时代批量看过的存量，
 *  升级逐条模型时无缝衔接：基线之前恒已读，不产生假未读轰炸）。
 *  ⚠️ 2026-11-05 起基线**不再随进视图推进**（原「进视图烧水位 = 全部已读」
 *  退役——它会让未读在用户点开单条前整批蒸发，逐条已读/未读标识失去意义）；
 *  未读的消退只剩「点开预览回执」一条路（消息应用语义：没点开的一直挂着）。
 *  2026-11-08 collector_10043d09「点了还是未读，UI 要即时变化」加第三通道
 *  ③本端乐观集合（markSharedRead 发起即标记——回执 POST 往返 + live 推送
 *  帧到达前的窗口期，点开过的条目在本端各未读面立即转已读；回执帧到达后
 *  由通道①接管，重启后全量帧自带 readReceipt）。 */
export function isSharedReadByMe(
	it: Pick<Item, "id" | "createdAt" | "metadata">,
	meUid: string | null,
	baseline: number,
	optimistic?: ReadonlySet<string>
): boolean {
	if (optimistic?.has(it.id)) return true;
	if (meUid && readReceiptOf(it)[meUid] != null) return true;
	return (it.createdAt ?? 0) <= baseline;
}

/** 可见收件集（2026-10-30 collector_jvgkrkik 收件侧隐藏）：收件集滤掉
 *  我隐过的——「发给我的」主列表 pool、横幅未读、系统通知、翻译 watcher、
 *  搜索全局池五处同口径（隐藏的消息不再出现在任何收件提示面；发送者那边
 *  不动）。「已隐藏」分组的反向集合见下方 useSharedHiddenItems。
 *  直接删除（2026-11-07 collector_d3eef70a）：removed 同滤——删除的比隐藏
 *  更彻底，任何收件面都不再出现。 */
export function useSharedVisibleItems(items: Item[]): Item[] {
	const hidden = useSharedHidden();
	const removed = useSharedRemoved();
	return useMemo(
		() =>
			items.filter((it) => isSharedInItem(it) && !hidden.has(it.id) && !removed.has(it.id)),
		[items, hidden, removed]
	);
}

/** 已隐藏收件集（「已隐藏」分组的数据源——默认折叠、展开可恢复）。
 *  只在这里收窄，别的提示面一律用 useSharedVisibleItems。直接删除的
 *  （removed）不进本集合——「已隐藏」是收纳不是删除，两者互斥。 */
export function useSharedHiddenItems(items: Item[]): Item[] {
	const hidden = useSharedHidden();
	const removed = useSharedRemoved();
	return useMemo(
		() => items.filter((it) => isSharedInItem(it) && hidden.has(it.id) && !removed.has(it.id)),
		[items, hidden, removed]
	);
}

/**
 * 发送者档案（成员表本地快照）：名字 + 头像；未命中回退空名（渲染层兜
 * 「团队成员」——行级可见性保证 ownerUid 是团队成员，快照未拉到属常态）。
 * 头像回落链（2026-10-30 collector_e66c268c 修正）：发送者个人头像 →
 * **发送者是 owner 时团队 logo**（owner 即团队代表——YE7cNZTc「不要纯色
 * 团字」的场景是 team 主自己的条目，保留）→ 首字母块（MemberAvatar 兜底）。
 * 普通成员没头像绝不挂团队 logo：团队 logo 标识的是团队不是这个人（example-member
 * 发的条目显示团队头像被误读成团队行为，实锤），与 @ 建议/成员管理的
 * 「人」标识口径一致——无头像成员在那些地方就是首字母块。
 */
export function sharedSenderOf(ownerUid: string | null | undefined): {
	name: string;
	avatarUrl: string | null;
	member?: MemberRow;
} {
	if (ownerUid) {
		const m = readMembersCache()?.members.find((x) => x.account_id === ownerUid);
		// 展示名口径（与「发给 X」对称——2026-10-28 collector_352e5a51 认人
		// 语境 name 优先，成员管理列表才用 username）
		if (m) {
			const fallback = m.role === "owner" ? (currentTeamProfile()?.logo ?? null) : null;
			return { name: memberDisplayName(m), avatarUrl: m.avatar_url ?? fallback, member: m };
		}
	}
	// 快照未拉到：身份未知，null 走首字母兜底（缓存到位经 teams/members
	// 事件 bump 重渲换真头像）——不猜团队 logo 冒充人的标识
	return { name: "", avatarUrl: null };
}

/**
 * 收件展示态（2026-10-30 collector_deb184d9「改换一般卡片样式」）：有真译文
 * 时喂伪 item——译文（title+body 合翻的整块）作 body、title 清空，一般卡片
 * 的标题/摘要口径（fallbackTitle 首行作题、剩余作摘要）自然落在译文上
 * （U2P0AVBK「翻译完成立即替换那边的原文显示」在一般卡片形态下的延续）；
 * 假译文（语言一致，translationDiffers=false）与无译文原样返回（引用稳定，
 * ItemCardSelective memo 友好——仅真译文场景换新引用触发该卡重渲）。
 */
// 展示层标点归一的引用缓存（2026-11-07 collector_838e5ae7）：sharedDisplayOf
// 每次渲染都被各卡片调用，归一产物必须引用稳定（ItemCard memo 友好）——
// 按 item 对象引用缓存（live query 帧间数据不变引用不变，命中恒定）
const punctCache = new WeakMap<Item, Item>();

export function sharedDisplayOf(item: Item): Item {
	const tr = sharedTranslationOf(item);
	if (tr && translationDiffers(item, tr)) {
		// 译文快照 marker 桥接（2026-12-05 collector_9b8ed218「回复弹窗图片一直在
		// shimmer」）：翻译在发送时快照正文，发送方图上传回填只改 body 字段——
		// 译文 text 里的 img-pending: marker 永无人认领。sharedDisplayOf 是收件侧
		// 「译文优先」展示态的单点（卡片/线程弹窗/发 Agent 预览/复制），在此桥接
		// 一处全体受益：原 body 有同 uuid URL 就地替换，纯展示不写库（卡片渲染
		// 与原始输入解耦红线）；原 body 也是 marker（发送方没传完）原样返回，
		// 占位照常走重试/自动探测链路。
		return { ...item, title: "", body: resolvePendingFromBody(tr.text, item.body) };
	}
	// 中文标点归一（2026-11-07 collector_838e5ae7「像这个条目，中文里边夹杂
	// 英文标点」）：成员输入习惯（英文逗号/句号夹中文）无法约束写侧——收件
	// 侧展示归一（卡片/预览/线程/发给 Agent 弹窗的单点），**只改显示不改存储**
	//（卡片渲染与原始输入解耦：存储保持发送者原文，发送者那边看到自己的
	// 原样输入）
	const hit = punctCache.get(item);
	if (hit) return hit;
	const title = normalizeCnPunct(item.title ?? "");
	const body = normalizeCnPunct(item.body ?? "");
	if (title === (item.title ?? "") && body === (item.body ?? "")) {
		punctCache.set(item, item); // 无需归一：缓存原引用（多数消息零开销）
		return item;
	}
	const next = { ...item, title, body };
	punctCache.set(item, next);
	return next;
}

// ── 「发给我的」视图的发送者分组（2026-10-30 collector_ea44b5b5「发给我的
//    也按用户分组吧，可折叠」）：与发件侧 sentGroupsOf 对称——组 = 一个
//    发送者发来的全部条目；群发（__team__）条目 ownerUid 也是发送者本人，
//    天然归进该发送者的组，无需像发件侧那样单列团队组 ──

export interface SharedGroup {
	/** 分组键 = 发送者 ownerUid（isSharedInItem 保证非空）。 */
	key: string;
	/** 发送者展示名（成员表快照未拉到为空——渲染层兜「团队成员」）。 */
	name: string;
	avatarUrl: string | null;
	items: Item[];
}

/** 按发送者分组：组按组内最新到达时刻倒序（最近的对话在上，与已发送视图
 *  惯例一致）；组内条目按 createdAt 倒序。 */
export function sharedGroupsOf(items: Item[]): SharedGroup[] {
	const byKey = new Map<string, Item[]>();
	for (const it of items) {
		const k = it.ownerUid ?? "";
		let list = byKey.get(k);
		if (!list) byKey.set(k, (list = []));
		list.push(it);
	}
	const groups: SharedGroup[] = [...byKey.entries()].map(([key, list]) => {
		list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
		return { key, ...sharedSenderOf(key), items: list };
	});
	groups.sort((a, b) => (b.items[0]?.createdAt ?? 0) - (a.items[0]?.createdAt ?? 0));
	return groups;
}
