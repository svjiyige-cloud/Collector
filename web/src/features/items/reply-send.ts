// ─── 回复发送（ReplySharedButton 拆分，2026-11-23 行数守卫；逻辑零变化）───
// 「发给我的」一次性回复的发送路径：单笔 create 原子带 shareToUid（2026-10-31
// 乱序根治——此前 create + sendTo 两笔独立事务在桥接路径存在到达乱序：update
// 先到、行不存在 → 服务端按 upsert 校验缺 title/body/createdAt 直接拒
// (validation)，shareToUid 随被拒写永久丢失——hong 三条回复变孤儿 + 当日移动端
// rt-write-failed 报错同根）。回复正文是刚输入的文本+图（无 dueAt/todo/提醒
// 分类可脱），dropPersonalOnShare 在此场景为空操作，create 直接带 shareToUid +
// sharedAt 即与 sendTo 语义等价；发送侧预译与 @发送 对称（对方 lang 非中文时
// 后台译文挂条目）。
// 返回健康判定（2026-11-23 collector_b1e57fcf 回复静默丢失事故）：transact
// resolve（桥接 = ack 或 WAL 落袋；SDK = 入队即 resolve）后查数据层——
// open 且无积压 ≈ 已上网；否则写只在本队列里（联网自动补发、重启不丢），
// 调用方据此分流 toast 与草稿清除，不再一律「已发送」假成功。
// ── 送达确认闭环（2026-11-24 collector_b82a5923「回复怎么总是失败」）──：
// healthy=false 的排队窗口（桥接半开连接/WAL 积压，实测回复在 WAL 压 68s
// 才落库）里旧版只出「已保存待发」toast、无成功信号跟上，用户读成「总是
// 失败」。watchReplyDelivery：队列清空（写已上网）后 queryOnce 权威确认行
// 在服务端，确认即补发「已回复」；被拒/丢失（确认无行）不补假成功（拒绝
// 另有 rt-write-failed 错误 toast 兜底）。2026-11-28 collector_94a97f76 起
// 排队 toast（「已保存待发」）全面退役——排队静默，本送达确认的「已回复」
// 成为排队场景唯一成功反馈（调用方 sentToastShown 防与当场成功重复）。
import { db, isAndroidApp, isDesktop, newItemId, type Item } from "@/lib/realtime";
import { myUid } from "@/lib/platform-auth";
import { translateForRecipient } from "./share";
import { replyTitleSnapshotOf } from "./share-thread";

/** 回复条目的 source（人写渠道白名单内 quick-前缀、desktop、web——按端
 *  取，isAgentSource 的 Bot 徽标判定不误伤；两者均为布尔常量）。 */
const replySource = () => (isAndroidApp ? "quick-droid" : isDesktop ? "desktop" : "web");

export interface ReplyOutcome {
	/** 回复条目 id（送达确认 watcher 的对账对象）。 */
	id: string;
	/** 发送时数据层健康（true = 已上网送达；false = 已入本地待发队列）。 */
	healthy: boolean;
}

export async function sendReply(
	item: Item,
	text: string,
	images: string[],
	to: string,
	lang?: string | null,
	/** 回复条目 id（调用方先定好再物化图片：进 outbox 的图绑上它，回填按 id
	 *  直查——2026-12-01 collector_834fa798，回复路径此前漏带）；缺省现生成 */
	id: string = newItemId()
): Promise<ReplyOutcome> {
	const body = [text.trim(), ...images.map((u) => `![](${u})`)]
		.filter(Boolean)
		.join("\n\n");
	// 会话链（2026-10-30 collector_10904915）：replyOf 指回被回复条目（线程
	// 上溯/聚合的链指针，share-thread.ts 单点消费），replyTitle 存摘要快照
	// ——原条目被撤回/删除后卡片仍能显示「回复自 X」，不至于变成一条无主回复；
	// sharedAt 与建行同刻（「已发送」视图时间轴，sendTo 原语义）
	const metadata = {
		replyOf: item.id,
		replyTitle: replyTitleSnapshotOf(item),
		sharedAt: Date.now(),
	};
	const mine = {
		id,
		title: "",
		body,
		tags: null,
		source: replySource(),
		metadata,
		shareToUid: to,
	} as Item;
	await db.transact([
		{
			op: "create" as const,
			entity: "items" as const,
			id,
			data: {
				title: "",
				body,
				tags: null,
				source: replySource(),
				createdAt: Date.now(),
				archived: false,
				resolved: false,
				...(myUid() ? { ownerUid: myUid()! } : {}),
				shareToUid: to,
				metadata,
			},
		},
	]);
	// 健康判定（桥接路径精确：open + 队列空 = 已上网；pendingMutations 是
	// 桥接面方法，web 直连 SDK 无此方法 = 恒 0，维持「已发送」现状语义）
	const healthy =
		db.getStatus() === "open" &&
		((db as { pendingMutations?: () => number }).pendingMutations?.() ?? 0) === 0;
	// 发送侧预译不按「收件人是不是 zh」剪枝（2026-11-02 collector_20e95cf2
	// 「回复发给我怎么是英文」：外文成员回复中文用户，正文是外文——旧
	// `lang !== "zh"` 剪枝把这族全拦了）。是否翻由 translateForRecipient 内的
	// 内容语言预判决定（中文内容 + zh 收件人不跑 AI）。
	if (lang) void translateForRecipient(mine, { account_id: to, lang });
	return { id, healthy };
}

/** watchReplyDelivery 的可注入依赖（隔离实测/桩驱动用；缺省取本模块的 db）。 */
export interface ReplyWatchDeps {
	onQueueChange(cb: (n: number) => void): () => void;
	queryOnce(q: unknown): Promise<{ data: Record<string, unknown[]> | null }>;
}

/**
 * 回复送达确认（见文件头「送达确认闭环」）：队列清空 → queryOnce 权威确认
 * 该行已在服务端 → onDelivered（调用方补发「已回复」toast）。确认失败/超时/
 * 行不在（被拒、丢失）静默收场——排队 toast 的承诺（自动补发）仍然成立，
 * 不补假成功。仅桥接路径有效（web 直连 SDK 无 onQueueChange——queued 分支
 * 本就到不了它）；timeout 兜底防永久挂账。
 */
export function watchReplyDelivery(
	id: string,
	onDelivered: () => void,
	timeoutMs = 120_000,
	deps?: Partial<ReplyWatchDeps>
): void {
	const d = deps ?? (db as unknown as Partial<ReplyWatchDeps>);
	if (typeof d.onQueueChange !== "function" || typeof d.queryOnce !== "function") return;
	let done = false;
	let unlisten: (() => void) | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const finish = (ok: boolean) => {
		if (done) return;
		done = true;
		unlisten?.();
		if (timer !== undefined) clearTimeout(timer);
		if (ok) onDelivered();
	};
	timer = setTimeout(() => finish(false), timeoutMs);
	unlisten = d.onQueueChange((n: number) => {
		if (done || n > 0) return;
		// 队列清空 = WAL 已 drain（本回复含在内）上网——权威确认行存在才报成功
		void d
			.queryOnce!({ items: { $: { where: { id: { $in: [id] } } } } })
			.then((r) => {
				const rows = (r.data as { items?: unknown[] } | null)?.items;
				finish(Array.isArray(rows) && rows.some((x) => (x as { id?: unknown }).id === id));
			})
			.catch(() => finish(false));
	});
}
