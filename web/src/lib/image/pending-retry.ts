/**
 * 待同步图片手动重试 + 远端自愈（2026-11-19 collector_b49c6573「如果没传
 * 成功，我这边一点指示都没有？也不支持手动重传？」）。
 *
 * marker（img-pending:<id>）的 blob 在**捕获它的设备**上，但「上传成功了、
 * body 回填卡壳」的形态（桥接 queryOnce 缺失时代的存量、40 轮放弃的孤儿）
 * 文件已经躺在对象存储里——存储路径是确定性的（`unified-collector/<id>.<ext>`，
 * 与 marker id 同源），任何一端按候选扩展名探一次就能把 body 修回来，不用
 * 等原设备。三层分流：
 * - 本机队列有该项 → wakeImageOutbox 立即重传（退避归零）；
 * - 判死（blob-missing/too-large）→ 说真话，别让用户等一个不会发生的事；
 * - 非本机 marker → 逐扩展名探 R2（过 relayUrl）→ miss 再探 COS 镜像
 *   （mirrorFileUrl 互推）→ 命中即 rememberBackfill + wake（下一轮 tick 的
 *   sweepBackfillMap 就地回填所有引用条目）。
 *
 * 探测用 fetch HEAD（/files/ 响应带 ACAO:*，curl 实证；HEAD 是 simple
 * method 无预检）：存在性判定不依赖图片解码——Image() 预载对 heic 这类
 * 浏览器不解码的格式会假阴性，还白拉全量字节。
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { relayUrl } from "@/lib/relay";
import { mirrorFileUrl } from "@/lib/file-mirror";
import {
	isPendingQueued,
	pendingDeadReason,
	pendingObjectUrl,
	wakeImageOutbox,
} from "@/lib/image-outbox";
import { lookupBackfill, rememberBackfill } from "@/lib/image-backfill";

/** 与写入侧 EXT_BY_TYPE（image-upload/attachment）的并集；截图 jpg/png 居多，
 *  排序即命中率优先级。附件（任意扩展名）探不到属预期——落到
 *  waiting-source 文案（文件在原设备）。 */
const EXT_CANDIDATES = ["png", "jpg", "jpeg", "webp", "gif", "heic", "bmp", "avif"] as const;

const R2_FILES_PREFIX = "https://api.realtimedb.pro/files/";

/** pending 图的**显示** URL：本机队列 blob 优先（pendingObjectUrl），队列
 *  miss 回退回填映射（2026-12-04 collector_939c70d5「点击放大又显示加载
 *  失败」）——收件端打开发送方的 pending 图，blob 在原设备、本机队列必
 *  miss，直接给空 src = 白屏失败；backfill-map（TTL 48h）已知的探测/回填
 *  URL 顶上。lightbox 取图走这里（collector_6a9220ee 同族收口）。 */
export async function pendingDisplayUrl(id: string): Promise<string> {
	return (await pendingObjectUrl(id)) || lookupBackfill(id) || "";
}

/** Lightbox 等放大面的 marker 显示源 hook（2026-12-04 collector_939c70d5）：
 *  非 marker src 过 relayUrl 直出；marker 解析在途先以 marker 占位（该帧
 *  的 img onerror 由调用方忽略），解析结果定夺——双 miss（队列+映射都没有）
 *  置 noSource 供调用方显式报失败，有效源到位后换 src 正常加载。 */
export function usePendingDisplayUrl(src: string): {
	displayUrl: string;
	noSource: boolean;
} {
	const [displayUrl, setDisplayUrl] = useState(() =>
		src.startsWith("img-pending:") ? src : relayUrl(src),
	);
	const [noSource, setNoSource] = useState(false);
	useEffect(() => {
		if (!src.startsWith("img-pending:")) {
			setDisplayUrl(relayUrl(src));
			return;
		}
		let alive = true;
		void pendingDisplayUrl(src.slice("img-pending:".length)).then((u) => {
			if (!alive) return;
			setDisplayUrl(u);
			if (!u) setNoSource(true);
		});
		return () => {
			alive = false;
		};
	}, [src]);
	return { displayUrl, noSource };
}

function urlExists(url: string, timeoutMs = 6_000): Promise<boolean> {
	const ctrl = new AbortController();
	const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
	return fetch(url, {
		method: "HEAD",
		cache: "no-store",
		referrerPolicy: "no-referrer",
		signal: ctrl.signal,
	})
		.then((res) => res.ok)
		.catch(() => false)
		.finally(() => window.clearTimeout(timer));
}

/** 按候选扩展名探对象存储：先 R2（中转用户过 relayUrl），miss 再过一遍 COS
 *  镜像域（互推同 key）。命中返回可落库的公 URL（R2 形态——与上传侧主选
 *  路径一致，渲染层自带镜像回退），miss 返回 null。 */
async function probeStoredFile(pid: string): Promise<string | null> {
	for (const ext of EXT_CANDIDATES) {
		const url = `${R2_FILES_PREFIX}unified-collector/${pid}.${ext}`;
		if (await urlExists(relayUrl(url))) return url;
	}
	for (const ext of EXT_CANDIDATES) {
		const mirror = mirrorFileUrl(`${R2_FILES_PREFIX}unified-collector/${pid}.${ext}`);
		if (mirror && (await urlExists(mirror))) {
			return `${R2_FILES_PREFIX}unified-collector/${pid}.${ext}`;
		}
	}
	return null;
}

export type PendingRetryOutcome =
	| "queued" // 本机队列在：已唤醒立即重传
	| "dead" // 本机判死（blob 丢失/超限）：重试无望
	| "healed" // 云端文件已存在：回填映射已记，下轮 tick 修复 body
	| "waiting-source"; // 云端无文件：blob 在原设备，等它上传

/** 手动重试结果（2026-12-03 collector_988a0e58「提示已在云端了也还是占位」
 *  根治）：healed 附带探测到的公 URL——调用方（md-image 占位块 / 编辑器
 *  nodeView / md-link 附件 chip）拿它**就地换显示**，不等 body 回填 +
 *  live 推送（那是异步的，用户眼里的弹窗不会自己刷新——toast 说「链接已
 *  修复」而占位纹丝不动，关掉弹窗才见图，正是这条时序差的实锤）。 */
export interface PendingRetryResult {
	outcome: PendingRetryOutcome;
	/** outcome === "healed" 时必带：可落库的 R2 形态公 URL。 */
	url?: string;
}

/** 手动重试入口（pending 占位/附件 chip 点击）。纯逻辑无 UI——文案映射在
 *  调用方（md-image / md-link），toast 口径统一。 */
export async function retryPendingImage(pid: string): Promise<PendingRetryResult> {
	if (pendingDeadReason(pid)) return { outcome: "dead" };
	if (isPendingQueued(pid)) {
		wakeImageOutbox();
		return { outcome: "queued" };
	}
	const url = await probeStoredFile(pid);
	if (!url) {
		// 手动 miss 也记账（2026-12-04 collector_939c70d5）：用户刚探过不在
		// 云端，挂载自动探测短期内别再白探一遍——miss 记忆对两通道共用。
		markProbeMiss(pid);
		return { outcome: "waiting-source" };
	}
	// 命中：记回填映射（TTL 48h）+ 唤醒 outbox——下一轮 tick 的
	// sweepBackfillMap 会在全部引用条目上把 marker 换成 url（写前重读
	// 单点，applyMarkerToItem），body 修好后 live 推送全端收敛。
	rememberBackfill(pid, url);
	wakeImageOutbox();
	return { outcome: "healed", url };
}

/* ── 打开即自动探测（2026-12-04 collector_939c70d5「点开的时候，不会试着
 *    获取一下图片？」）─── 手动重试是下限；详情打开时对「非本机 marker」
 *    先探一次：文件已在云端的（发送方回填卡壳 / 译文快照残留 marker）当场
 *    治愈，真没传完的保持占位等原设备。防抖两层：同 pid in-flight 去重；
 *    miss 记短 TTL（10min，localStorage）防反复打开弹窗反复白探（HEAD 虽
 *    小，8 候选 × 2 后端的 miss 全跑也是骚扰）。手动重试不受 miss 记忆
 *    限制（用户主动点的不拦），但手动 miss 同样记账。 */

const MISS_KEY = "collector:img-probe-miss";
const MISS_TTL = 10 * 60_000;

const inflightProbe = new Map<string, Promise<string | null>>();

function readMissMap(): Record<string, number> {
	try {
		return JSON.parse(localStorage.getItem(MISS_KEY) ?? "{}") as Record<string, number>;
	} catch {
		return {};
	}
}

function markProbeMiss(id: string): void {
	try {
		const map = readMissMap();
		map[id] = Date.now();
		// 容量封顶（与 backfill-map 同纪律）：按时间留最新 120 个
		const live = Object.fromEntries(
			Object.entries(map)
				.filter(([, at]) => Date.now() - at < MISS_TTL)
				.sort((a, b) => b[1] - a[1])
				.slice(0, 120),
		);
		localStorage.setItem(MISS_KEY, JSON.stringify(live));
	} catch {
		// 尽力而为（隐私模式写失败——最坏多探一轮，无 correctness 影响）
	}
}

/** 自动探测前置（同步预判，UI 免闪态）：null = 值得探；"miss" / "queued" /
 *  "dead" = 跳过原因（miss 记忆窗内 / 本机队列正在传 / 已判死）。 */
export function probeSkipReason(pid: string): string | null {
	if (pendingDeadReason(pid)) return "dead";
	if (isPendingQueued(pid)) return "queued";
	if (Date.now() - (readMissMap()[pid] ?? 0) < MISS_TTL) return "miss";
	return null;
}

/** 打开详情时的自动探测（md-image 挂载接线）：命中返回公 URL（调用方
 *  setHealed 当场换图，与手动重试同收尾——rememberBackfill + wake 让
 *  sweep 把 body 也修掉），miss / 跳过返回 null。 */
export function autoProbePending(pid: string): Promise<string | null> {
	if (probeSkipReason(pid)) return Promise.resolve(null);
	const running = inflightProbe.get(pid);
	if (running) return running;
	const p = probeStoredFile(pid)
		.then((url) => {
			if (url) {
				rememberBackfill(pid, url);
				wakeImageOutbox();
			} else {
				markProbeMiss(pid);
			}
			return url;
		})
		.catch(() => null)
		.finally(() => {
			inflightProbe.delete(pid);
		});
	inflightProbe.set(pid, p);
	return p;
}

/** 结果 → toast（md-image 占位块与 md-link 附件 chip 共用；文案按「文件」
 *  口径写，图片/附件两用）。t = i18n 的翻译函数（只取 key 翻译，不引
 *  i18n 模块——本文件在 lazy 的 Markdown 依赖链上，别把 i18n 拖重）。 */
export function toastRetryOutcome(
	t: (key: string) => string,
	r: PendingRetryResult
): void {
	if (r.outcome === "queued") {
		toast.info(t("main.preview.imgRetryQueued"));
	} else if (r.outcome === "dead") {
		toast.error(t("main.preview.imgDeadHint"));
	} else if (r.outcome === "healed") {
		toast.success(t("main.preview.imgRetryHealed"));
	} else {
		toast.info(t("main.preview.imgRetryWaiting"), { duration: 6_000 });
	}
}
