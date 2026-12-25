/**
 * 图片 outbox 调度（2026-12-01 collector_834fa798 成员图片卡死根治，从
 * image-outbox.ts 拆出——行数守卫；队列/重传/回填本体留在原处）。
 *
 * 什么时候跑一轮（tick）：
 * - 启动；online；WS open 后 1.5s（给订阅首包一点时间）；条目池首次非空；
 *   手动重试——既有事件面；
 * - **新活进队 / 首传收场 / 记下 url / 跨窗改了队列**（kick，2026-12-01）：
 *   旧实现纯事件驱动，连接稳定的应用里（海外成员直连不抖）入队后没有任何
 *   事件再来叫它——图躺在队列里永不传，直到无关的重连/重启。国内链路 ws
 *   几分钟一抖，「碰巧」被 open 事件叫醒，所以主人侧只在重连前的几分钟里
 *   看到占位；海外成员的连接一稳就是几小时 = 「他的图总是没传过来」。
 * - 一轮跑完仍有活 → 排下一轮：有就绪项 30s 一拍；全在等（单项上传失败
 *   退避 / 首传在途）则等最早那个可再试的时刻。离线/未连上不排（2026-09-28
 *   用户定案「离线不要老发请求」），恢复事件会叫醒并把失败退避清零。
 *
 * tick 内两趟的由来（同日根治，主人 Android 设备日志实锤「queryOnce 超时」
 * 连续 39 轮后放弃」）：旧实现每轮先补拉**已解决全集**（重账户几 MB 的大帧）
 * 再回填，中转链路被它占住 → 8s 超时 → 紧随其后的按 id 重读排在大帧后面
 * 也超时 → 回填永远不成功。现：先按渲染集处理（有 itemId 的项按 id 直查，
 * 根本不需要已解决全集）；只有「无 itemId 且渲染集里找不到引用」的项才
 * 值得补拉，补拉失败就不在半池上计轮次/判死。
 */
import { db, type Item } from "@/lib/realtime";
import { drainReplicaQueue } from "@/lib/file-mirror";
import { indexPending, lookupBackfill, sweepBackfillMap, withTimeout } from "@/lib/image-backfill";
// 账户数据域裁剪（2026-10-27 collector_92a8c438）：图片回填只处理本账户条目
import { loadAuth } from "@/lib/platform-auth";
import { EXT_BY_TYPE } from "@/lib/image-upload";
import { scopeItems } from "@/lib/item-scope";
import {
	UP_STALE_MS,
	flushImageOutbox,
	getBlob,
	isImageQueueKey,
	restoreImageTask,
	pendingQueue,
	setOutboxWake,
} from "@/lib/image-outbox";
import type { PendingIndex } from "@/lib/image-backfill";

/** 队列仍有活时的轮询节拍（已传等回填/等首传收场）。 */
const RETRY_MS = 30_000;
/** 跨窗叫醒的合并窗（quick 窗一次保存会连写队列两三次：入队 + 补绑 itemId）。 */
const CROSS_KICK_MS = 600;

/** 队列下一轮该多久后跑（null = 没有活）：有就绪项 = RETRY_MS；全都还在等
 *  （上传失败退避未到 / 首传在途）= 等最早那个可再试的时刻。 */
function outboxWaitMs(now = Date.now()): number | null {
	let wait = Infinity;
	let ready = false;
	for (const p of pendingQueue()) {
		if (p.dead) continue;
		if (p.retryAt != null && p.retryAt > now) {
			wait = Math.min(wait, p.retryAt - now);
			continue;
		}
		if (p.up && now - p.up.at < UP_STALE_MS) {
			wait = Math.min(wait, p.up.at + UP_STALE_MS - now);
			continue;
		}
		ready = true;
	}
	if (!ready && !Number.isFinite(wait)) return null;
	return ready ? RETRY_MS : Math.max(wait, 1_000);
}

/** 是否需要补拉已解决全集：有「无 itemId 且渲染集里找不到引用」的活项——
 *  条目可能在已解决/归档里。有 itemId 的项按 id 直查，不依赖补拉。 */
function needWidePool(idx: PendingIndex): boolean {
	return pendingQueue().some((p) => !p.dead && !p.itemId && !idx.has(p.id));
}

/** 本地文件和队列索引分开存储。只为当前账号自己的正文图片补回缺失的任务，
 *  并在上传前核实云端仍引用它，避免用旧快照复活已被删除或替换的图片。 */
async function restoreMissingTasks(idx: PendingIndex) {
	if (!idx.size || !navigator.onLine || db.getStatus() !== "open") return;
	const auth = loadAuth();
	if (!auth?.uid || auth.readonly) return;
	const queued = new Set(pendingQueue().map(p => p.id));
	for (const [id, refs] of idx) {
		if (queued.has(id) || lookupBackfill(id)) continue;
		const image = new RegExp(`!\\[[^\\]]*\\]\\(img-pending:${id}\\)`);
		const item = refs.find(it => it.ownerUid === auth.uid && image.test(it.body));
		if (!item) continue;
		try {
			const blob = await getBlob(id);
			const ext = blob && EXT_BY_TYPE[blob.type];
			if (!ext) continue;
			const { data } = await withTimeout(
				db.queryOnce({ items: { $: { where: { id: item.id } } } } as const),
				8_000, "queryOnce"
			);
			const row = (data as { items?: Item[] } | null)?.items?.[0];
			const current = loadAuth();
			if (row?.id === item.id && row.ownerUid === auth.uid && image.test(row.body) &&
				current?.uid === auth.uid && !current.readonly && !lookupBackfill(id)) {
				restoreImageTask(id, ext, item.id);
			}
		} catch {
			// 存储不可用或查询超时，保留本机原图，等下次唤醒再核对。
		}
	}
}

/** App 挂载启动：新活/网络恢复/连接建立触发重传；仍有活按退避自排下一轮。
 *  返回清理函数（卸载时摘事件、停定时器）。 */
export function startImageOutbox(getItems: () => Item[]): () => void {
	let retryTimer = 0;
	let ticking = false;
	/** 跑动中又被叫醒：记一笔，本轮收尾后立刻再跑（别把这次叫醒吞掉）。 */
	let requeue = false;
	/** 刚被叫醒（启动/online/open/新活）：各项的上传失败退避本轮清零。 */
	let woke = true;

	const arm = () => {
		window.clearTimeout(retryTimer);
		if (!navigator.onLine || db.getStatus() !== "open") return;
		const wait = outboxWaitMs();
		if (wait == null) return;
		retryTimer = window.setTimeout(() => void tick(), wait);
	};

	/** 补拉已解决全集并入池（2026-10-14 订阅分工：已处理改「展开才拉」，
	 *  渲染集不天然全量——标记可能在已解决条目里）。失败/超时返回 null：
	 *  调用方按「半池」口径处理，绝不在半池上判死。 */
	const fetchWide = async (base: Item[]): Promise<Item[] | null> => {
		try {
			const { data } = await withTimeout(
				db.queryOnce({
					items: { $: { where: { resolved: true } } },
				} as const),
				8_000,
				"queryOnce"
			);
			const rs = scopeItems(
				((data as Record<string, Item[]> | null)?.items ?? []).filter(
					(i) => typeof i.body === "string"
				)
			);
			if (rs.length === 0) return base;
			const byId = new Map(base.map((i) => [i.id, i]));
			for (const i of rs) if (!byId.has(i.id)) byId.set(i.id, i);
			return [...byId.values()];
		} catch {
			return null; // 离线/超时：本轮按渲染集处理
		}
	};

	const tick = async () => {
		if (ticking) {
			requeue = true;
			return;
		}
		ticking = true;
		const resetFail = woke;
		woke = false;
		try {
			let items = getItems();
			const idx = indexPending(items);
			let complete = true;
			if (needWidePool(idx)) {
				const wide = await fetchWide(items);
				if (wide) {
					items = wide;
					idx.clear();
					for (const [k, v] of indexPending(items)) idx.set(k, v);
				} else complete = false;
			}
			// 记忆表自愈先行：竞态窗内被翻回的 marker 先治愈，本轮 flush 的
			// 命中判定也在治愈后的正文上进行
			await sweepBackfillMap(
				idx,
				getItems,
				new Set(pendingQueue().map((p) => p.id))
			);
			await restoreMissingTasks(idx);
			await flushImageOutbox({ getItems, index: idx, complete, resetFail });
			// 双区镜像重试搭同一班车（online / 连接建立事件本就是网络恢复
			// 的信号，file-replica 队列同语义——2026-11-15 阶段 B）
			void drainReplicaQueue();
		} finally {
			ticking = false;
		}
		if (requeue) {
			requeue = false;
			void tick();
			return;
		}
		arm();
	};

	/** 立即跑一轮（事件面）：退避归零——网络恢复/新活不该等旧退避。 */
	const wake = () => {
		woke = true;
		window.clearTimeout(retryTimer);
		void tick();
	};
	// 跨窗叫醒（桌面 quick 窗保存的图进的是同一个 localStorage 队列；quick 窗
	// 不跑 outbox——它的入队/补绑经 storage 事件叫醒主窗）。同窗写入不触发
	// storage，本窗的新活走 image-outbox 的 kick 直调。
	let crossTimer = 0;
	const onStorage = (e: StorageEvent) => {
		if (!isImageQueueKey(e.key) || e.newValue == null) return;
		window.clearTimeout(crossTimer);
		crossTimer = window.setTimeout(() => {
			crossTimer = 0;
			wake();
		}, CROSS_KICK_MS);
	};

	void tick();
	setOutboxWake(wake);
	window.addEventListener("online", wake);
	window.addEventListener("storage", onStorage);
	const unStatus = db.onStatus((s) => {
		if (s === "open") setTimeout(wake, 1500); // 连上后给订阅首包一点时间
	});
	return () => {
		setOutboxWake(null);
		window.clearTimeout(retryTimer);
		window.clearTimeout(crossTimer);
		window.removeEventListener("online", wake);
		window.removeEventListener("storage", onStorage);
		unStatus();
	};
}
