/**
 * 回填写路径与记忆表（2026-11-16 从 image-outbox 拆出——行数守卫）：
 * marker → url 的回填**唯一写路径** + 短期映射自愈表 + 可见池扫描替换。
 *
 * 写路径纪律（2026-11-07 collector_735fb7b4 实锤修复）：回填一律「写前重读
 * **当前** body + 只送 body 字段」，绝不用队列快照整行回写——上传耗时数十秒，
 * 快照早已被别笔回填/用户编辑改旧，按快照回写会把先完成的替换翻回 marker，
 * 且回填命中即出队删 blob，翻回来的 marker 永久无人认领（「图片待同步」占位
 * 块在所有端永久残留）。update 是字段级 SET，整行回带旧 title/tags 在离线
 * 重放里会洗掉别端状态（编辑保存同款纪律）。
 *
 * 「当前 body」的两个来源（2026-12-01 collector_834fa798 成员图片卡死根治）：
 * 1. 服务端按 id 重读（queryOnce）——权威，首选；
 * 2. 本地可见池里的最新行——**只在服务端重读失败/该行尚未落服务端时兜底**。
 *    桥接后端的 queryOnce 是一次性订阅（首帧等待，上限 8s）：中转链路被大帧
 *    占住时每轮必超时，旧实现把「读不到」一律当「回填未命中」，重传成功也
 *    回填不了——40 轮放弃、blob 删除、占位全端永久残留（2026-12-01 设备日志
 *    实锤：同一张图连续 39 轮「queryOnce 超时」）。可见池由订阅帧 + 本地乐观
 *    补丁实时喂着，写前现取（不缓存上传前的旧引用），按它落笔的正确性与
 *    重读后落笔只差「别端刚编辑、帧未到」的毫秒级窗——由记忆表下一轮自愈。
 *
 * 记忆表（TTL 48h、容量封顶）再留一层自愈：回填成功即记 marker→url，tick
 * 扫描可见条目里仍带该 marker 的 body 就地再替换一次——竞态窗内被并发写
 * 翻回来的 marker，下一轮 tick 自动治愈。
 */
import { db, type Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";

const BACKFILL_MAP_KEY = "collector:img-backfill-map";
const BACKFILL_TTL = 48 * 3600_000;
const BACKFILL_CAP = 120;

/** 服务端重读的往返上限（桥接 queryOnce 首帧等待同量级）。 */
const READ_TIMEOUT_MS = 8_000;

interface BackfillEntry {
	url: string;
	at: number;
}

function readBackfillMap(): Record<string, BackfillEntry> {
	try {
		const raw = JSON.parse(
			localStorage.getItem(BACKFILL_MAP_KEY) ?? "{}"
		) as Record<string, BackfillEntry>;
		const now = Date.now();
		const live: Record<string, BackfillEntry> = {};
		for (const [id, e] of Object.entries(raw)) {
			if (e && typeof e.url === "string" && now - (e.at ?? 0) < BACKFILL_TTL) live[id] = e;
		}
		return live;
	} catch {
		return {};
	}
}

export function rememberBackfill(id: string, url: string): void {
	try {
		const map = readBackfillMap();
		map[id] = { url, at: Date.now() };
		const entries = Object.entries(map)
			.sort((a, b) => b[1].at - a[1].at)
			.slice(0, BACKFILL_CAP);
		localStorage.setItem(BACKFILL_MAP_KEY, JSON.stringify(Object.fromEntries(entries)));
	} catch {
		// 尽力而为（隐私模式写失败——主防线是写前重读，不依赖本表）
	}
}

/** 读侧查询（2026-12-03 collector_988a0e58）：marker 的回填 URL 是否已知
 *  （TTL 内）。渲染面（MdImg / 编辑器 nodeView / 附件 chip）在拿到
 *  img-pending: 标记时先查这里——命中就直接按正常图渲染，不等 body 回填
 *  收敛（回填在写路径异步跑：tick 调度 + 服务端重读 + live 推送，秒级时
 *  序差里用户看到的是「提示已修复却仍占位」；48h 映射还兜住竞态窗内被
 *  翻回的 marker 与别端已探测过的存量）。 */
export function lookupBackfill(id: string): string | null {
	const e = readBackfillMap()[id];
	return e ? e.url : null;
}

/** 超时兜底：queryOnce 在连接不可用/被大帧占住时可能长时间不返回。 */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
	let timer = 0;
	const timeout = new Promise<T>((_, reject) => {
		timer = window.setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms);
	});
	return Promise.race([p.finally(() => window.clearTimeout(timer)), timeout]);
}

/** 回填结果三态：written = 已落笔；absent = 该条目当前正文已无此 marker
 *  （已被替换/用户删图/条目已删）——不写；unreachable = 服务端读不到、本地
 *  也没有——本轮无从判断，不计「条目不可见」轮次（防读路径故障被误判成
 *  条目已删而放弃）。 */
export type MarkerApply = "written" | "absent" | "unreachable";

/** 把 marker 替换成 url 写回单条条目（回填唯一写路径）。写前重读当前
 *  body（服务端优先，失败落本地可见池）；marker 已不在当前 body → 不写
 *  （已被替换/已被用户删图，两种都不该再动）。
 *  getItems：可见池的**现取**入口（每次写前调用，不持有上传前的旧引用）；
 *  缺省（附件直传即时回填等只有快照的调用方）= 仅服务端重读。 */
/** 本模块最近给哪些条目落过回填笔（itemId → 落笔时刻）：web SDK 路径的
 *  transact 入队即 resolve、`pendingMutations` 不可用——同条目下一张图的
 *  服务端重读可能还看不到上一笔（已发出未落库），这段时间本地正文才是新的。 */
const recentWrites = new Map<string, number>();
const RECENT_WRITE_MS = 20_000;

export async function applyMarkerToItem(
	itemId: string,
	marker: string,
	url: string,
	getItems?: () => Item[]
): Promise<MarkerApply> {
	// 可见池里的行**现取**（不持有上传前的旧引用）。⚠️ 池里非 live 订阅的行
	// （已解决/归档的垫场快照行）可能比服务端旧——所以它不能用来判「marker
	// 已不在」（省一趟往返的旧优化会误判），只在下面两种情形采信
	const liveRow = getItems
		? getItems().find((i) => i.id === itemId && typeof i.body === "string")
		: undefined;
	const liveHas = typeof liveRow?.body === "string" && liveRow.body.includes(marker);
	const write = async (body: string): Promise<MarkerApply> => {
		const next = body.split(marker).join(url);
		const sent = db.transact(db.tx.items[itemId].update({ body: next }));
		// 桥接路径 transact 在 ack（或入 WAL）后 resolve：等它落定，同条目下一张
		// 图的服务端重读才看得到这笔替换（否则按服务端旧正文落笔会把本笔翻回
		// marker）；web SDK 入队即 resolve 等不出 ack，兜下面的短期本地优先窗
		await withTimeout(Promise.resolve(sent), 4_500, "backfill-write").catch(() => {});
		// 池内行就地刷新：同轮后续 marker 的命中判定跟上最新正文
		if (liveRow) liveRow.body = next;
		recentWrites.set(itemId, Date.now());
		if (recentWrites.size > 50) recentWrites.delete(recentWrites.keys().next().value as string);
		return "written";
	};
	// 本地正文可能比服务端新：写队列非空（桥接在途），或本模块刚给这条目落过笔
	const localAhead =
		((db as { pendingMutations?: () => number }).pendingMutations?.() ?? 0) > 0 ||
		Date.now() - (recentWrites.get(itemId) ?? 0) < RECENT_WRITE_MS;
	try {
		const { data } = await withTimeout(
			db.queryOnce({ items: { $: { where: { id: itemId } } } } as const),
			READ_TIMEOUT_MS,
			"queryOnce"
		);
		const body = (data as Record<string, Item[]> | null)?.items?.[0]?.body;
		if (typeof body !== "string") {
			// 服务端暂无此行：新建写还在途（本地池已有带 marker 的行）才按本地
			// 正文落笔——写队列 FIFO 保证 create 先于本笔；其余一律当条目不在
			if (localAhead && liveRow && liveHas) return write(liveRow.body);
			return "absent";
		}
		if (!body.includes(marker)) return "absent";
		// 服务端正文里还留着**本地已替换掉**的别的 marker（同条目多图，先完成的
		// 那笔回填还在途没落库）——服务端这份对这条目已经过时，按本地正文落笔
		// 才不会把先完成的替换翻回 marker（2026-11-07 同条目多图互翻同族）
		const staleOnServer =
			localAhead &&
			liveRow != null &&
			(body.match(/img-pending:[0-9a-f-]{36}/g) ?? []).some((m) => !liveRow.body.includes(m));
		return write(staleOnServer ? liveRow.body : body);
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		// 服务端重读失败（超时/断连/桥接缺失）：本地池有带 marker 的最新正文
		// 就按它落笔——中转被大帧占住时「读不到」是常态，不能因此永不回填
		if (liveRow && liveHas) {
			logDiag(
				"img-backfill",
				`服务端重读失败，按本地最新正文回填（${itemId}）：${msg}`,
				"warn"
			);
			return write(liveRow.body);
		}
		// ⚠️ 必须留痕（2026-11-19 collector_b49c6573 排查实锤）：此前静默吞
		// 错，桥接后端 queryOnce 缺失的 TypeError 在这里隐形——上层日志只打
		// 「等条目可见后回填」，把写路径故障误导向可见性问题，排查绕大弯。
		logDiag("img-backfill", `写前重读失败（${itemId}）：${msg}`);
		return "unreachable";
	}
}

/** 待同步标记索引：可见池里每个 marker → 引用它的条目（每轮 tick 建一次，
 *  回填/自愈扫描/出队预检共用——免得逐 marker 全池扫，重账户 3k+ 条 × 上百
 *  marker 每轮几十万次串匹配）。body 不含 `img-pending:` 的条目一次判断跳过。 */
const MARKER_RE = /img-pending:([0-9a-f-]{36})/g;

export type PendingIndex = Map<string, Item[]>;

export function indexPending(items: Item[]): PendingIndex {
	const idx: PendingIndex = new Map();
	for (const it of items) {
		if (typeof it.body !== "string" || !it.body.includes("img-pending:")) continue;
		const seen = new Set<string>();
		for (const m of it.body.matchAll(MARKER_RE)) {
			if (seen.has(m[1])) continue;
			seen.add(m[1]);
			(idx.get(m[1]) ?? idx.set(m[1], []).get(m[1])!).push(it);
		}
	}
	return idx;
}

/** 某条目回填成功后把它从该 marker 的引用表摘掉（同轮后续的出队预检跟上）。 */
export function dropRef(idx: PendingIndex, markerId: string, item: Item): void {
	const refs = idx.get(markerId);
	if (!refs) return;
	const next = refs.filter((x) => x !== item);
	if (next.length > 0) idx.set(markerId, next);
	else idx.delete(markerId);
}

/** 记忆表自愈扫描：可见条目里仍带着「已回填过」marker 的 body 再替换一次。
 *  不删表项——条目暂时不可见≠marker 已消（与回填「等条目可见」同语义），
 *  TTL 自然过期兜底。 */
export async function sweepBackfillMap(
	idx: PendingIndex,
	getItems?: () => Item[],
	/** 仍在 outbox 队列里的 marker——交给同轮的 flush 处理（它回填后会出队并
	 *  留痕；这里抢先替换会让 flush 只看到「marker 已不在」）。 */
	skip?: Set<string>
): Promise<void> {
	for (const [id, e] of Object.entries(readBackfillMap())) {
		if (skip?.has(id)) continue;
		const marker = `img-pending:${id}`;
		for (const it of idx.get(id) ?? []) {
			if ((await applyMarkerToItem(it.id, marker, e.url, getItems)) === "written")
				dropRef(idx, id, it);
		}
	}
}
