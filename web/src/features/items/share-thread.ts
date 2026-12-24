// ─── 分享对话链（2026-10-30 collector_10904915「我回复一个发送给我的条目，
//     应该要绑到同一个会话里，然后要能方便查看整个对话过程；在已发送条目
//     那边，至少要能看到我是针对哪个条目做的回复」）───
// 回复本身早已是普通条目（ReplySharedButton 一次性回复通道），链关系只藏在
// metadata.replyOf 里、展示层从未消费——同一来往的两条消息在「发给我的」和
// 「已发送」里互不相认。本模块把它读成一条线程：
// - **链根**（threadRootOf）= 沿 replyOf 一路向上不动的源消息；
// - **线程成员**（threadEntriesOf）= 可见池里链根相同的全部条目，按时间升序
//   = 整段对话过程；
// - **回复目标**（replyRefOf / replyTargetLabelOf）= 卡上「回复自 X」的一行。
// 全客户端派生、零服务端语义：行级权限保证每一方都能拿到自己可见的链上节点
//（我发的 + 发给我的），链中间某节点被撤回/删除时上溯就停在其 id 上——剩余
// 可见节点仍归同一根，线程不会因为中间缺了一环而断开成两截。
import { cardExcerpt, cardTitle } from "@/lib/cards";
import type { Item } from "@/lib/realtime";

/** 链上节点只需要 id + metadata（投影行/精简 item 都能参与上溯）。 */
export type ThreadNode = Pick<Item, "id" | "metadata">;

/** 回复指针（metadata.replyOf + 发送时写的标题快照）。 */
export interface ReplyRef {
	/** 被回复条目的 id（链上的父节点）。 */
	id: string;
	/** 发送时刻顺手存的摘要快照——原条目被撤回/删除后仍能显示「回复自 X」 */
	title: string;
}

/** 上溯深度上限（防脏数据环；正常对话几十轮也到不了）。 */
const MAX_DEPTH = 64;

function metaOf(item: Pick<Item, "metadata">): Record<string, unknown> | null {
	const m = item.metadata;
	return m && typeof m === "object" ? (m as Record<string, unknown>) : null;
}

/** 回复指针（无 replyOf = 不是回复消息）。 */
export function replyRefOf(item: Pick<Item, "metadata">): ReplyRef | null {
	const m = metaOf(item);
	const id = m?.replyOf;
	if (typeof id !== "string" || !id) return null;
	const title = typeof m?.replyTitle === "string" ? m.replyTitle : "";
	return { id, title };
}

/** 回复目标摘要快照的截断长度（卡片徽标一行放得下的量级）。 */
export const REPLY_TITLE_MAX = 80;

/** 生成回复指针快照（发送侧写入 metadata.replyTitle 用）：标题优先、摘要
 *  兜底，纯展示文案（卡片同管线剥了 markdown 标记），超长截断。 */
export function replyTitleSnapshotOf(item: Pick<Item, "title" | "body">): string {
	const text = cardTitle(item) || cardExcerpt(item);
	return text.length > REPLY_TITLE_MAX ? text.slice(0, REPLY_TITLE_MAX) : text;
}

/** 可见池 → id 索引（线程上溯/回查共用的唯一入口）。 */
export function threadIndex(pool: ThreadNode[]): Map<string, ThreadNode> {
	const byId = new Map<string, ThreadNode>();
	for (const it of pool) byId.set(it.id, it);
	return byId;
}

/** 链根 id：沿 replyOf 上溯到第一条不是回复的条目（父节点不可见时停在那个
 *  不可见的 id 上——同一段对话的两侧可见节点算出的根仍然一致）。 */
export function threadRootOf(item: ThreadNode, byId: Map<string, ThreadNode>): string {
	let cur: ThreadNode | undefined = item;
	let root = item.id;
	const seen = new Set<string>([item.id]);
	for (let i = 0; i < MAX_DEPTH && cur; i++) {
		const ref = replyRefOf(cur);
		if (!ref) break;
		if (seen.has(ref.id)) {
			// 脏数据成环：取环上字典序最小的 id 当根——环上各节点分别上溯
			// 时看到的环成员集合相同，这样算出的根一致（否则同一段对话被
			// 拆成几组，比不显示更糟）
			root = [...seen].sort()[0]!;
			break;
		}
		root = ref.id;
		seen.add(ref.id);
		cur = byId.get(ref.id);
	}
	return root;
}

/** 整段对话（含根消息本身），按时间升序——「查看整个对话过程」的数据源。
 *  同毫秒的并列用 id 兜底保证顺序稳定（响应式重渲染不抖动）。 */
export function threadEntriesOf(rootId: string, pool: Item[]): Item[] {
	const byId = threadIndex(pool);
	const entries = pool.filter((it) => threadRootOf(it, byId) === rootId);
	entries.sort(
		(a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
	return entries;
}

/** 一组可见条目里的一个会话（2026-11-08 collector_3ae5be5b「同一个会话
 *  多个回复的，全部组合到一起显示，以会话为单位」）。 */
export interface ThreadBundle {
	/** 链根 id（会话身份——卡片 key/动画基线的稳定锚，新回复到达不变）。 */
	rootId: string;
	/** 会话在本池里的可见条目，按时间升序（对话自然顺序）。 */
	items: Item[];
}

/** 可见条目按会话分组（列表视图「以会话为单位」的派生单点）：
 *  - 分组键 = 链根（threadRootOf 同口径——中间一环不可见也归同一组）；
 *  - 组序 = 组内最新一条在本池出现的位置（池子本身是「最新在前」，
 *    首见即定序，不重排既有排序语义）；
 *  - 组内按时间升序（回复卡里从上到下读成一段对话）。
 *  `pool` 是链上溯可用的全量池（可见池可能不含父节点——上溯停在不可见
 *  id 上仍能保证同段对话算出同一个根，见 threadRootOf）。 */
export function threadGroupsOf(items: Item[], pool: Item[] = items): ThreadBundle[] {
	const byId = threadIndex(pool);
	for (const it of items) if (!byId.has(it.id)) byId.set(it.id, it);
	const byRoot = new Map<string, Item[]>();
	for (const it of items) {
		const root = threadRootOf(it, byId);
		let list = byRoot.get(root);
		if (!list) byRoot.set(root, (list = []));
		list.push(it);
	}
	return [...byRoot.entries()].map(([rootId, list]) => {
		list.sort(
			(a, b) =>
				(a.createdAt ?? 0) - (b.createdAt ?? 0) ||
				(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
		);
		return { rootId, items: list };
	});
}

/** 会话卡头部文案素材（2026-11-08 collector_3ae5be5b）：链根可见就用根
 *  条目的标题，不可见就回落最早一条回复里发送时存的「回复自 X」快照。 */
export function threadLabelOf(items: Item[], pool: Item[] = []): string | null {
	if (items.length === 0) return null;
	const byId = threadIndex(pool);
	// 先看链根是否在本会话内（同组里最早且不是回复的那条）
	const first = items[0];
	if (first && !replyRefOf(first)) {
		const text = cardTitle(first) || cardExcerpt(first);
		if (text) return text.slice(0, REPLY_TITLE_MAX);
	}
	for (const it of items) {
		const label = replyTargetLabelOf(it, byId);
		if (label) return label;
	}
	return null;
}

/** 池内节点若是完整条目（有 title/body）就按卡片同款口径出摘要；投影行
 *  （只有 id/metadata）返回空串——调用方回落快照。 */
function liveTitleOf(node: ThreadNode): string {
	const n = node as unknown as { title?: string | null; body?: string | null };
	if (typeof n.title !== "string" && typeof n.body !== "string") return "";
	const src: Pick<Item, "title" | "body"> = { title: n.title ?? "", body: n.body ?? "" };
	return cardTitle(src) || cardExcerpt(src);
}

/** 回复目标的展示摘要：链上原文优先（对方改过标题也能跟上），原文不可见
 *  （撤回/删除/被隐藏）时回落发送时存的快照；两者都没有返回 null（UI 不
 *  显示「回复自」行——纯 id 对用户没有意义）。 */
export function replyTargetLabelOf(
	item: Pick<Item, "metadata">,
	byId?: Map<string, ThreadNode>
): string | null {
	const ref = replyRefOf(item);
	if (!ref) return null;
	const target = byId?.get(ref.id);
	const text = (target ? liveTitleOf(target) : "") || ref.title;
	return text ? text.slice(0, REPLY_TITLE_MAX) : null;
}

/** 线程查看事件：卡片徽标/预览按钮只派发 id，宿主（Main）负责从可见池算出
 *  链根并渲染 ShareThreadDialog——卡片组件不需要拿到全量池。
 *  anchorId（2026-11-25 collector_b5414b59「点绿色的消息条，直接进入整个
 *  对话并定位到对应的消息」）：**显式定位锚**——「回复自 X」类引用入口点开
 *  时传被引用那条的 id，弹窗打开直接滚到它（顶格，往下读后续）；缺省不锚
 *  = 弹窗内默认定位逻辑（第一条未读 → 最后一条）。id 仍承担链根推导（锚
 *  条与当前条同链，从哪个节点上溯都是同一个根）。 */
export const OPEN_THREAD_EVENT = "collector-open-thread";

export function openShareThread(id: string, anchorId?: string) {
	window.dispatchEvent(
		new CustomEvent(OPEN_THREAD_EVENT, {
			detail: { id, anchorId: typeof anchorId === "string" && anchorId ? anchorId : null },
		})
	);
}
