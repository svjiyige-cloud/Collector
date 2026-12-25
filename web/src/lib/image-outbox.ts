/**
 * 图片上传离线优先（2026-09-25）：与 SDK mutation 队列对偶的文件通道。
 *
 * 上传失败的图 → blob 存 IndexedDB + 队列持久化；编辑器/body 以
 * `img-pending:<id>` 标记占位（灰块样式，见 EDITOR_IMG_CLASS）——条目本身
 * 照常经 SDK 队列落库（断网也不丢）。队列有活即处理：成功 → 把引用该标记
 * 的条目 body 替换为远程 URL；失败按项退避等下轮（调度见 image-outbox-tick）。
 *
 * ⚠️ 新活必须叫醒队列（2026-12-01 collector_834fa798 成员图片卡死根治）：
 * 本通道曾是纯事件驱动——只有 online / WS open / 启动才跑一轮，退避定时器
 * 又只由「见过活」的那一轮排。连接稳定的应用里（海外成员直连、不抖）入队
 * 之后**没有任何事件**再来叫它：图存进了队列却永远不传，直到哪次无关的
 * 重连或重启——收件端看到的就是「图片待同步」永久占位，发送端重开应用才
 * 突然补上。现入队 / 首传收场 / 记下 url 一律 kick（image-outbox-tick 接线，
 * 跨 quick 窗经 storage 事件）。
 *
 * 写路径纪律（2026-11-07 collector_735fb7b4 实锤修复）：回填一律「写前重读
 * 当前 body + 只送 body 字段」（image-backfill.applyMarkerToItem 单点），绝不
 * 用队列快照整行回写。
 */
import { db, type Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import { uploadBlob } from "@/lib/image-upload";
import { finishUpload, setUploadProgress, markUploadDead } from "@/lib/upload-progress";
import {
	applyMarkerToItem,
	dropRef,
	indexPending,
	rememberBackfill,
	type PendingIndex,
} from "@/lib/image-backfill";
const DB_NAME = "collector-image-outbox";
const STORE = "blobs";
const QUEUE_KEY = "collector:image-outbox";
export function isImageQueueKey(key: string | null): boolean {
	return key === QUEUE_KEY || !!key?.startsWith(QUEUE_KEY + ":row:");
}
export interface PendingImage {
	id: string;
	ext: string;
	createdAt: number;
	/** 该 marker 落进的目标条目 id（保存路径物化时带上，2026-11-14
	 *  collector_5d8e5f4d）：回填升级为按 id 服务端直查——条目已归类/
	 *  订阅滞后/垫场快照不全都不再影响（池扫描仍作无 itemId 场景兜底）。 */
	itemId?: string;
	/** 已上传成功但回填未命中（条目当时还不可见）时暂存的远程地址——
	 *  下轮直接回填不重传文件。 */
	url?: string;
	/** 回填重试轮数（防条目真不存在时无限轮询）。 */
	tries?: number;
	/** blob 缺失重试轮数（IndexedDB 拿不到图数据——重试无望，计数放弃）。 */
	missing?: number;
	/** 编辑器中该图节点被移除的时间（nodeView destroy 打点；节点重建即清）。
	 *  只打标不删——关闭编辑器/setContent 也会 destroy，须与「条目池无
	 *  引用」联合判定才出队（见 flush 的 GONE_MS 分支）。 */
	goneAt?: number;
	/** 上传在途登记：{ by 窗口标识, at 续期时间 }——首传（编辑器/附件直传，
	 *  物化时登记）与 outbox 重传共用：未过期 = 这个 blob 正有人传，outbox
	 *  不并发重传（同图双份孤儿）。跨窗可见（队列在共享 localStorage）——
	 *  quick 窗首传、主窗 outbox 接手是常态；首传窗口死亡 = at 停更，
	 *  UP_STALE_MS 后 outbox 接管。 */
	up?: { by: string; at: number };
	/** 上传连续失败次数 / 该项下次可再试的时刻（按项指数退避 30s→10min）：
	 *  一项传不上去不再卡死身后的整条队列。 */
	fails?: number;
	retryAt?: number;
	/** 判死原因（不可恢复）：blob-missing = 本地文件数据丢失。判死后**保留
	 *  队列项**：marker 需要一个「说真话」的渲染态（「本地文件已丢失」），
	 *  判死即删项 = UI 无从得知，用户只看到占位永不消失（2026-11-16 实锤）。 */
	dead?: "blob-missing" | "too-large";
}
/** 本窗口标识（上传在途登记的持有者）。 */
const winId =
	typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
		? crypto.randomUUID()
		: `w${Math.random().toString(36).slice(2)}`;
/** 上传在途登记的判过期时限（见 PendingImage.up）：上传按进度节流续期。 */
export const UP_STALE_MS = 120_000;
const UP_TOUCH_MS = 20_000;
/** 编辑器图片节点被移除（删图/关闭编辑器/换文档）时打点。不能直接出队：
 *  关闭编辑器也 destroy；真正判死由 flush 联合「条目池无引用」决定。 */
export function noteMarkerGone(id: string): void {
	updatePending(id, (p) => {
		if (p.goneAt == null) p.goneAt = Date.now();
	});
}
/** 编辑器图片节点（重）创建——Cmd+Z 撤销/重开条目：清除 gone 标记。 */
export function noteMarkerBack(id: string): void {
	updatePending(id, (p) => {
		delete p.goneAt;
	});
}
/** img-pending blob URL 会话级缓存（node view / 卡片反复挂载不重复造 URL）。
 *  首页卡片也用它做 marker 的本地渲染：渲染层本地优先，同步后台做，
 *  上传成功后 body 回填 https 自动切换（挪到这里避免主 bundle 背 TipTap）。 */
const pendingUrls = new Map<string, string>();
/** 会话级直塞（blob 在手时免 IDB 往返）：降级路径 nodeView 零闪烁——缓存
 *  已热则 marker nodeView 挂载同步命中，灰块 DOM 建了但从未绘制（2026-10-25
 *  collector_0fbb0019；旧路径 IDB 异步取 blob = blob 图→灰块→图三跳可见）。 */
export function warmPendingUrl(id: string, blob: Blob): void {
	if (pendingUrls.has(id)) return;
	pendingUrls.set(id, URL.createObjectURL(blob));
}
export async function pendingObjectUrl(id: string): Promise<string | null> {
	const hit = pendingUrls.get(id);
	if (hit) return hit;
	await whenPendingBlobReady(id);
	const blob = await getBlob(id);
	if (!blob) return null;
	warmPendingUrl(id, blob);
	return pendingUrls.get(id)!;
}
function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, 1);
		req.onupgradeneeded = () => {
			req.result.createObjectStore(STORE);
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}
async function putBlob(id: string, blob: Blob): Promise<void> {
	const idb = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = idb.transaction(STORE, "readwrite");
		tx.objectStore(STORE).put(blob, id);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
	idb.close();
}
/** 导出给编辑器 node view：img-pending 渲染时取本地 blob。 */
export async function getBlob(id: string): Promise<Blob | null> {
	const idb = await openDb();
	const blob = await new Promise<Blob | null>((resolve, reject) => {
		const req = idb.transaction(STORE).objectStore(STORE).get(id);
		req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
		req.onerror = () => reject(req.error);
	});
	idb.close();
	return blob;
}
async function delBlob(id: string): Promise<void> {
	const idb = await openDb();
	await new Promise<void>((resolve) => {
		const tx = idb.transaction(STORE, "readwrite");
		tx.objectStore(STORE).delete(id);
		tx.oncomplete = () => resolve();
		tx.onerror = () => resolve();
	});
	idb.close();
}
import { localRows } from "./local-rows";
const pendingImages = localRows<PendingImage>(QUEUE_KEY, row=>row.id);
function readQueue(): PendingImage[] {
  try { return [...pendingImages.all().values()].map(row=>({...row})); } catch { return []; }
}
function writeQueue(q: PendingImage[]) {
  try {
    const disk = pendingImages.all();
    const keep = new Set(q.map(item=>item.id));
    for (const id of disk.keys()) if (!keep.has(id)) pendingImages.remove(id);
    for (const item of q) {
      const prev = disk.get(item.id);
      if (!prev || Object.keys(prev).length !== Object.keys(item).length ||
          (Object.keys(item) as (keyof PendingImage)[]).some(k=>item[k]!==prev[k])) pendingImages.put(item);
    }
  } catch (e) {
    logDiag("img-outbox", `队列写入失败：${String(e)}`, "error");
  }
}
/** 队列项就地改字段（读-改-写）。项不在（已出队/已回填）= 无事。 */
function updatePending(id: string, fn: (p: PendingImage) => void): boolean {
	const q = readQueue();
	const p = q.find((e) => e.id === id);
	if (!p) return false;
	fn(p);
	writeQueue(q);
	return true;
}

/** blob 写入 IndexedDB 的进行中 promise（按队列 id）。应用关闭会中断 IDB
 *  事务——队列项（localStorage 同步写）活下来但 blob 不在，后续重传恒
 *  失败且无法修复（2026-11-16 成员「提前关应用 → 重开不补传」的另一半
 *  根因）。首传前 await 它，把「数据落稳」排到长传窗口之前。 */
const persisting = new Map<string, Promise<void>>();

/** 等该队列项的 blob 落盘（无登记 = 已落盘或不存在，立即 resolve）。 */
export function whenPendingBlobReady(id: string): Promise<void> {
	return persisting.get(id) ?? Promise.resolve();
}

// ── 叫醒（2026-12-01 collector_834fa798：新活进队必须触发一轮，见文件头）──
let wakeHook: (() => void) | null = null;
let kickTimer = 0;
/** 入队后略等一拍再跑：保存事务先把条目落进本地池/发出去，首传也常在
 *  这几百毫秒内收场（直接交接 url，不必 outbox 再传一遍）。 */
const KICK_DELAY_MS = 600;

function kick(): void {
	if (!wakeHook) return;
	// 离线/未连上不排（2026-09-28 用户定案「离线不要老发请求」）——online /
	// WS open 事件会叫醒
	if (!navigator.onLine || db.getStatus() !== "open") return;
	window.clearTimeout(kickTimer);
	kickTimer = window.setTimeout(() => {
		kickTimer = 0;
		wakeHook?.();
	}, KICK_DELAY_MS);
}

/** 上传通道接线（image-outbox-tick 启停时调；quick 窗/浮层无 outbox 恒 null）。 */
export function setOutboxWake(hook: (() => void) | null): void {
	window.clearTimeout(kickTimer);
	kickTimer = 0;
	wakeHook = hook;
}

/** 外部立即唤醒（Main 条目池首次非空 / 手动重试）。 */
export function wakeImageOutbox(): void {
	setOutboxWake(wakeHook);
	wakeHook?.();
}

/** 当前队列快照（调度层 image-outbox-tick 算下一轮用）。 */
export const pendingQueue = readQueue;

/** 上传失败入队（占位标记 src 由此生成；编辑器/body 引用这个标记）。
 *  itemId：保存路径物化时的目标条目 id（回填按 id 直查，见 PendingImage）。
 *  持久化写盘异步进行、句柄登记在 `persisting`——首传前调用方应
 *  `await whenPendingBlobReady(id)`（见 attachment 链路）。 */
export function enqueuePendingImage(blob: Blob, ext: string, itemId?: string, id: string = crypto.randomUUID()): string {
	// 持久化失败必须可观测（曾 fire-and-forget 静默吞：队列在、blob 不在，
	// 重传恒「blob 不在 IndexedDB」且无从排查起）
	const write = putBlob(id, blob)
		.catch((e) =>
			logDiag(
				"img-outbox",
				`blob 持久化失败（该图将无法重传）：${e instanceof Error ? e.message : String(e)}`,
				"error"
			)
		)
		.finally(() => persisting.delete(id));
	persisting.set(id, write);
	const q = readQueue();
	q.push({ id, ext, createdAt: Date.now(), ...(itemId ? { itemId } : {}) });
	writeQueue(q);
	kick();
	return `img-pending:${id}`;
}

/** 把队列里的 marker 绑到目标条目（保存路径补绑，2026-12-01）：离线插入 /
 *  上传失败降级 / 附件的图是**插入时**就入队的——那时还没有条目 id，入队项
 *  没有 itemId，回填只能靠池扫描（条目已归类/不在渲染集就空转「等条目
 *  可见」）。保存时把正文里的 marker 一次性绑上，回填即按 id 直查。 */
export function bindPendingItem(ids: string[], itemId: string): void {
	if (!itemId || ids.length === 0) return;
	const q = readQueue();
	let changed = false;
	for (const p of q)
		if (!p.itemId && ids.includes(p.id)) {
			p.itemId = itemId;
			changed = true;
		}
	if (changed) {
		writeQueue(q);
		kick(); // 图可能早就传好躺在队列里等回填：绑定后立刻跑一轮
	}
}

// ── 上传在途登记（首传 ⇄ outbox 互斥，见 PendingImage.up）──
/** 登记「我来传这个 blob」（首传启动 / 物化时首传在飞 / outbox 重传前）。 */
export function claimPendingUpload(id: string): void {
	updatePending(id, (p) => {
		p.up = { by: winId, at: Date.now() };
	});
}

/** 进度续期（首传 onProgress 调，节流）：有进度 = 首传活着。 */
export function touchPendingUpload(id: string): void {
	const p = readQueue().find((e) => e.id === id);
	if (!p?.up || p.up.by !== winId || Date.now() - p.up.at < UP_TOUCH_MS) return;
	claimPendingUpload(id);
}

/** 首传失败收场：撤登记并叫醒，outbox 接手按退避重传。 */
export function releasePendingUpload(id: string): void {
	updatePending(id, (p) => {
		delete p.up;
	});
	kick();
}

/** 单项立即回填（2026-10-25 附件直传成功路径）：在给定条目集里把引用该
 *  marker 的 body 换成 url，命中即出队（blob 删）。 */
export async function applyPendingUrl(id: string, url: string, items: Item[]): Promise<void> {
	rememberBackfill(id, url);
	const marker = `img-pending:${id}`;
	for (const it of indexPending(items).get(id) ?? []) {
		if ((await applyMarkerToItem(it.id, marker, url)) === "written") {
			removePendingImages([id]);
			return;
		}
	}
}

/** 首传/直传成功登记（2026-10-25 附件链路；2026-12-01 图片链路同接）：把
 *  URL 记进队列项，后续 flush 不再重传同一份；body 里还有 marker 时按它
 *  回填，已被编辑器就地换成 URL 的（条目保存晚于替换）走耐心出队。图片
 *  链路「在线成功不入队」的语义在这里不适用——占位必须一开始就入队
 *  （物化/附件的 marker 没有别的兜底）。收场即叫醒：url 已在手，马上回填。 */
export function markPendingUploaded(id: string, url: string): void {
	rememberBackfill(id, url);
	updatePending(id, (p) => {
		p.url = url;
		p.tries = 0;
		delete p.up;
	});
	kick();
}

/** 队列里该项登记的扩展名（跨窗移交时还原上传路径后缀；未知返回 undefined）。 */
export function pendingExt(id: string): string | undefined {
	return readQueue().find((e) => e.id === id)?.ext;
}

/** 跨窗移交的接收端（2026-09-27「真本地优先」）：浮层与主窗 IndexedDB 不同
 *  origin 互相隔离——浮层保存的 pending 图 blob 显式带过来，主窗入库+入队后
 *  卡片立即本地渲染，上传由主窗 outbox 接管（detached 浮层的重传被节流，
 *  真机「网络通了 shimmer 还在」实锤）。itemId（2026-11-19）：cross-save 包里
 *  就有条目 id——回填「按 id 直查兜底」对这个路径同样生效，别漏带。 */
export async function adoptPendingImage(
	id: string,
	blob: Blob,
	ext: string,
	itemId?: string
): Promise<void> {
	await putBlob(id, blob);
	const q = readQueue();
	if (!q.some((p) => p.id === id)) {
		q.push({ id, ext, createdAt: Date.now(), ...(itemId ? { itemId } : {}) });
		writeQueue(q);
	}
	kick();
}

/** 跨窗移交的发送端清理：浮层删掉本地 blob+队列（防双传孤儿）。删除排队等
 *  blob 落盘完成——put 与 delete 并发时 delete 先执行，put 落盘成无主 blob。 */
export function removePendingImages(ids: string[]): void {
	const set = new Set(ids);
	writeQueue(readQueue().filter((p) => !set.has(p.id)));
	for (const id of ids)
		void whenPendingBlobReady(id).then(() => delBlob(id));
}

/** 正文和 IDB 仍在，队列记录却丢失。只恢复索引，不重写原文件。 */
export function restoreImageTask(id: string, ext: string, itemId: string) {
	if (!isPendingQueued(id)) pendingImages.put({ id, ext, itemId, createdAt: Date.now() });
}

export const pendingImageCount = () => readQueue().length;

/** 该 marker id 是否还在本机上传队列（渲染层区分「本机图丢失」vs「远端
 *  待同步」：别人的消息里 marker 的 blob 在发送方设备，本机队列没有它——
 *  卡片上该说「待同步」而非吓人的「数据缺失」）。 */
export function isPendingQueued(id: string): boolean {
	return readQueue().some((p) => p.id === id);
}

/** 队列项判死原因（渲染层兜底）：进度表是会话级的，重启后为空，队列里的
 *  dead 标记还在——chip/点击提示据此说「本地文件已丢失」，不再让用户空等。 */
export function pendingDeadReason(
	id: string
): "blob-missing" | "too-large" | undefined {
	return readQueue().find((p) => p.id === id)?.dead;
}

async function uploadStored(p: PendingImage): Promise<string> {
	// 先等写完（首传路径同样 await，这里覆盖「入队后立刻被 flush 抢到」
	// 的时序）——不然大文件会读到「blob 不在 IndexedDB」的假丢失。
	await whenPendingBlobReady(p.id);
	const blob = await getBlob(p.id);
	if (!blob) throw new Error("blob 不在 IndexedDB（可能被清）");
	// 2026-11-15：走 uploadBlob 单点（与首传同一条选路——此前重传恒走
	// R2，cosImage 开的用户离线保存的图会落到与在线上传不同的后端）+
	// 进度登记（key = marker id，pending 占位/卡片按它显示重传进度）
	const key = p.id;
	claimPendingUpload(key); // 别的窗口的 outbox 别并发重传同一项
	const url = await uploadBlob(`${p.id}.${p.ext}`, blob, (loaded, total) => {
		setUploadProgress(key, loaded, total);
		touchPendingUpload(key);
	});
	finishUpload(key, true);
	return url;
}

/** gone 标记安全窗：覆盖 Cmd+Z 撤销（节点销毁→重建）与编辑器重开的常规
 *  操作节奏；过窗且条目池仍无引用才判「用户删了」。 */
const GONE_MS = 60_000;

let flushing = false;

export interface FlushOpts {
	/** 可见池的现取入口（写前重读的本地兜底用，见 image-backfill）。 */
	getItems: () => Item[];
	/** 可见池的待同步标记索引（indexPending(items)，本轮内就地维护）。 */
	index: PendingIndex;
	/** true = 条目池已完整（渲染集 ∪ 已解决全集，或本就不需要补拉）：才计
	 *  「条目不可见」轮次、才做「图已删除」出队——半池上的「无引用」不可信。 */
	complete: boolean;
	/** 刚被叫醒（online / open / 新活）：各项的上传失败退避清零立刻再试。 */
	resetFail: boolean;
}

/** 重传一轮：成功且**回填命中**才出队——回填 0 条（条目还不可见）时不出队
 *  不删图，存 url 等下轮直接回填。已上传未回填的、单项上传失败的都**不阻塞
 *  后队**（2026-09-27 真机实锤：头部孤儿按 40 轮耐心等放弃，FIFO 把后面新图
 *  全部饿死）：逐项推进；整条链路断了（离线/连接断）才中断本轮。
 *  返回 true = 有「无 itemId 且渲染集无引用」的项——调用方该补拉已解决
 *  全集再跑一轮（complete），别让它们在半池上被空转/误判（2026-12-01）。 */
export async function flushImageOutbox(opts: FlushOpts): Promise<void> {
	if (flushing) return;
	flushing = true;
	const { index: idx } = opts;
	try {
		const q = readQueue();
		// ⚠️ 空集守卫（2026-10-25 图片丢失事故）：池空 = 数据未就绪（首挂载/live
		// 首包未达/断网）——「无引用」不可信，绝不判死。曾在此判「图已删除」
		// 连删三条仍在 IndexedDB 的 blob（登录后首挂载 flush 撞上空订阅）。
		if (q.length > 0 && opts.getItems().length === 0) return;
		const done = new Set<string>(); // 出队（回填成功 / 孤儿放弃）
		// 字段补丁（url/tries…）：写回时叠到**当时**的队列项上——flush 期间别处
		// （保存路径补绑 itemId / 编辑器 gone 打点 / 别的窗口）改过的字段不被
		// 整项覆盖丢掉。undefined = 显式清除。
		type Patch = Partial<Omit<PendingImage, "up">> & { up?: undefined };
		const updates = new Map<string, Patch>();
		for (const p of q) {
			// 已判死（blob 丢/确定性超限）不再重试；项保留给渲染层说真话，
			// 也不删 blob（本来就没有）。人工重新拖入文件是唯一出路。
			if (p.dead) continue;
			const now = Date.now();
			if (p.up && now - p.up.at < UP_STALE_MS) continue; // 有人正在传
			if (!opts.resetFail && p.retryAt != null && p.retryAt > now) continue; // 退避未到
			try {
				const gone = p.goneAt != null && now - p.goneAt > GONE_MS;
				// 用户删图主动出队（2026-09-30 用户需求「手动删了就从队列移除」）：
				// 编辑器节点移除超安全窗 + 条目池无引用——双条件防误删（关闭
				// 编辑器也 destroy，但条目引用在则走下面的回填路径出队）。
				// 无 itemId 的项在这里就能判（省一次上传）；有 itemId 的要等
				// 下面按 id 直查也确认「正文已无 marker」才出队。
				if (opts.complete && gone && !p.itemId && !idx.has(p.id)) {
					logDiag("img-retry", `图已删除，出队（编辑器移除且条目无引用）`);
					done.add(p.id);
					continue;
				}
				const url = p.url ?? (await uploadStored(p));
				rememberBackfill(p.id, url); // 上传成功即记映射（自愈表比出队活得久）
				const marker = `img-pending:${p.id}`;
				let n = 0;
				for (const it of idx.get(p.id) ?? []) {
					if ((await applyMarkerToItem(it.id, marker, url, opts.getItems)) === "written") {
						dropRef(idx, p.id, it);
						n++;
					}
				}
				// 池里没有 + 有目标条目 id：按 id 直查兜底（2026-11-14
				// collector_5d8e5f4d）——条目已归类/订阅滞后/垫场快照不全时池里
				// 看不到它；服务端读不到时落本地池最新正文（见 image-backfill）
				const byId =
					n === 0 && p.itemId
						? await applyMarkerToItem(p.itemId, marker, url, opts.getItems)
						: null;
				if (byId === "written") n = 1;
				if (n > 0) {
					logDiag("img-retry", `重传成功 → ${url.slice(0, 80)}（回填 ${n} 条）`);
					done.add(p.id);
					continue;
				}
				// 条目正文里已无此 marker（按 id 直查确认：被替换过 / 条目已删）=
				// 这张图的事了了。刚入队的先给一拍余量（新建写可能还没落服务端）
				if (byId === "absent" && Date.now() - p.createdAt > GONE_MS) {
					done.add(p.id);
					continue;
				}
				const next: Patch = { url, tries: p.tries ?? 0, fails: 0, up: undefined, retryAt: undefined };
				updates.set(p.id, next);
				if (opts.complete && gone && !idx.has(p.id) && (!p.itemId || byId === "absent")) {
					logDiag("img-retry", `图已删除，出队（编辑器移除且条目无引用）`);
					done.add(p.id);
					continue;
				}
				// 读路径故障（服务端读不到、本地池也没有）：不计数——否则读路径
				// 一坏 40 轮就把好图当「条目已删」放弃
				if (byId === "unreachable" || !opts.complete) continue;
				next.tries = (p.tries ?? 0) + 1;
				// ~40 轮（30s 一轮 ≈ 20 分钟）仍不可见：条目大概率已删，
				// 放弃（孤儿文件可接受，同条目删除不级联删文件的老取舍）
				if (next.tries >= 40) {
					logDiag("img-retry", `放弃回填：条目持续不可见（${url.slice(0, 60)}）`);
					updates.delete(p.id);
					done.add(p.id);
				} else logDiag("img-retry", `已上传，等条目可见后回填（第 ${next.tries} 轮）`);
			} catch (e) {
				const msg = e instanceof Error ? e.message : String(e);
				if (msg.includes("blob 不在")) {
					// blob 缺失是本地数据问题：重试无望但**不 break**（不该饿死后队的
					// 网络重传）；计数到阈值判死并保留队列项（判死即删项 = UI 无从
					// 得知，占位永远挂着，见 PendingImage.dead）
					const missing = (p.missing ?? 0) + 1;
					if (missing >= 8) {
						logDiag(
							"img-retry",
							`blob 缺失 ${missing} 轮：本地文件数据丢失，标记不可恢复`,
							"error"
						);
						updates.set(p.id, { missing, dead: "blob-missing" });
						markUploadDead(p.id, "blob-missing");
					} else updates.set(p.id, { missing });
					continue;
				}
				logDiag("img-retry", `暂缓：${msg}`);
				finishUpload(p.id, false); // 进度收尾（pending 占位可渲染「失败将重试」）
				// 这一项按指数退避再来（30s→10min），不挡后队
				const fails = (p.fails ?? 0) + 1;
				updates.set(p.id, {
					fails,
					retryAt: Date.now() + Math.min(30_000 * 2 ** Math.min(fails - 1, 5), 600_000),
					up: undefined,
				});
				// 整条链路断了（离线/连接已断）：后面每一项都会同样失败，本轮到此
				if (!navigator.onLine || db.getStatus() !== "open") break;
			}
		}
		// 写回：重读合并 flush 期间并发入队（收养通道可能在跑），防覆盖丢图
		const cur = readQueue();
		writeQueue(
			cur.filter((p) => !done.has(p.id)).map((p) => {
				const u = updates.get(p.id);
				return u ? { ...p, ...u } : p;
			})
		);
		for (const id of done) void delBlob(id);
	} finally {
		flushing = false;
	}
}
