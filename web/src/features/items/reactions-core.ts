// ─── 原生快捷反应的纯数据形态（2026-11-14 collector_386a283d）───
// 与运行时（db 订阅/写队列/通知）解耦的纯函数集中在这里：行 id 派生、
// 聚合表。这样纯逻辑可被 scripts/reactions-selftest.mjs 直接 bundle 自测，
// 不必为 reactions.ts 的浏览器依赖垫一堆 stub。
// 运行时与 UI 见 reactions.ts（re-export 本文件全部导出，消费方 import 不变）。

/** 快捷响应表情（用户原话举例「比如 ok」——ok 手势在列）。😭 为 2026-11-30
 *  collector_e396efbe 用户点名补入（挨着 😂 的哭系分组）；选择器
 *  PopoverContent w-auto 自适应行宽，再多就成表情面板了（那是编辑器的事）。 */
export const QUICK_REACTIONS = ["👍", "👌", "🙏", "😂", "😭", "❤️", "🎉", "✌️"] as const;

/** 一键快捷反应（2026-11-15 collector_e5ed3349 用户定案「点击直接添加
 *  表情」）：卡片/预览上的表情钮不再弹选择器，点一下就把这枚加为我的
 *  反应（再点取消）。挑通用性最强的 👍——不识字义、跨文化中性。 */
export const QUICK_REACTION = QUICK_REACTIONS[0];

/** reactions 行（服务端形状；at 为毫秒时间戳）。 */
export interface ReactionRow {
	id: string;
	itemId: string;
	uid: string;
	emoji: string;
	at?: number;
	/** 消息主人 uid（发送者视线的归属：发送者要能看见别人对自己消息的反应）。 */
	ownerUid?: string | null;
	/** 收件人 uid 或 `__team__` 哨兵（群发消息的反应全员可见）。 */
	audience?: string | null;
}

/** 一条消息上的反应聚合（卡片 chip 行/预览 chip 行共用）。 */
export interface ReactionGroup {
	emoji: string;
	count: number;
	/** 我在这枚表情上（点击 = 取消）。 */
	mine: boolean;
	/** 反应者 uid（tooltip 名单）。 */
	uids: string[];
}

export interface ReactionSummary {
	/** 按首枚反应时间升序（与聊天软件的 chip 顺序直觉一致）。 */
	groups: ReactionGroup[];
	/** 我选的表情（一人一条）；null = 我没反应。 */
	mine: string | null;
}

export type ReactionMap = ReadonlyMap<string, ReactionSummary>;

/** 反应行 id：同一 (消息, 人) 恒同一行——一人一条 + 离线重放幂等。 */
export function reactionRowId(itemId: string, uid: string): string {
	return `rx_${itemId}_${uid}`;
}

/** toggle 产生的写 op（判别联合，结构对齐 SDK TxOp；核心模块不 import
 *  运行时常量，保持零依赖可自测）。 */
export type ReactionOp =
	| { op: "create"; entity: "reactions"; id: string; data: Record<string, unknown> }
	| { op: "update"; entity: "reactions"; id: string; data: Record<string, unknown> }
	| { op: "delete"; entity: "reactions"; id: string };

/**
 * 点表情的写语义（纯函数，运行时只负责 db.transact）：
 *   mine == emoji → delete（取消）
 *   mine 有值     → update（换表情，同一行）
 *   无 mine       → create（确定性行 id）
 * me 为空（未登录）返回 null（不写）。at 由调用方给（测试可控）。
 */
export function reactionOp(
	item: { id: string; ownerUid?: string | null; shareToUid?: string | null },
	me: string,
	emoji: string,
	mine: string | null,
	at: number
): ReactionOp {
	const id = reactionRowId(item.id, me);
	if (mine === emoji) return { op: "delete", entity: "reactions", id };
	if (mine) return { op: "update", entity: "reactions", id, data: { emoji, at } };
	return {
		op: "create",
		entity: "reactions",
		id,
		data: {
			itemId: item.id,
			uid: me,
			emoji,
			at,
			// 消息主人 + 收件面（__team__ 群发哨兵 / 单发收件人 uid）：发送者
			// 经 ownerUid 看见反应，收件人之间按 audience 收口
			ownerUid: item.ownerUid ?? null,
			audience: item.shareToUid ?? null,
		},
	};
}

/** 行集 → itemId 索引的聚合表。me 用于判定 mine。 */
export function reactionMapOf(rows: readonly ReactionRow[], me: string | null): ReactionMap {
	const byItem = new Map<string, ReactionRow[]>();
	for (const r of rows) {
		if (!r || typeof r.itemId !== "string" || !r.itemId) continue;
		if (typeof r.uid !== "string" || !r.uid) continue;
		if (typeof r.emoji !== "string" || !r.emoji) continue;
		const list = byItem.get(r.itemId);
		if (list) list.push(r);
		else byItem.set(r.itemId, [r]);
	}
	const out = new Map<string, ReactionSummary>();
	for (const [itemId, list] of byItem) {
		// 防存量脏行：同一 uid 只留最新一条（行 id 机制下一人一条，这里兜
		// 旧版/手工写入的重复行）
		const byUid = new Map<string, ReactionRow>();
		for (const r of list) {
			const prev = byUid.get(r.uid);
			if (!prev || (r.at ?? 0) >= (prev.at ?? 0)) byUid.set(r.uid, r);
		}
		const uniq = [...byUid.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
		const groups = new Map<string, ReactionGroup>();
		let mine: string | null = null;
		for (const r of uniq) {
			let g = groups.get(r.emoji);
			if (!g) {
				g = { emoji: r.emoji, count: 0, mine: false, uids: [] };
				groups.set(r.emoji, g);
			}
			g.count++;
			g.uids.push(r.uid);
			if (me && r.uid === me) {
				g.mine = true;
				mine = r.emoji;
			}
		}
		out.set(itemId, { groups: [...groups.values()], mine });
	}
	return out;
}
