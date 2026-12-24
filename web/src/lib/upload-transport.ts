import { tCurrent } from "@unified-service/i18n";
/**
 * 带进度上传传输层（2026-11-15 collector_9ba4020f「大文件上传要能看到
 * 进度」）——XHR 家族：fetch 的请求体上传进度需要 streaming request
 * （duplex:"half"），WKWebView/Android WebView 兼容性不可靠；XHR 的
 * upload.onprogress 是各端 WebView 全数支持的标准通道。
 *
 * 两条目的地：
 * - COS：预签名 PUT（URL 由 /api/cos-sign 签发，q-* 全在 query、只签
 *   host——XHR 免额外鉴权头，Content-Type 不参与签名校验可照带）。
 * - R2（realtime 文件存储）：POST /v1/files multipart + X-App-Id +
 *   X-Realtime-Ticket——与 SDK compat.uploadFile / rt-bridge 完全同构
 *   （那是 fetch、无进度），此处只是同一协议的 XHR 重写。票获取：Tauri
 *   桥接走 Rust 当前在用票（rt_ticket，免一次换票往返），web 走
 *   appTicket（模块缓存 30s，批量串行上传不逐张开票往返）。
 */
import { currentApiUrl } from "@/lib/realtime";
import { currentAppId } from "@/lib/app-scope";
import { isDesktop } from "@/lib/platform";
import { appTicket } from "@/lib/platform-auth";

export type ProgressFn = (loaded: number, total: number) => void;

/** Cloudflare 单请求体上限按 **zone 计划**（不是 Workers 计划）：realtimedb.pro
 *  是 Free zone = 100MB（实测 110MB 上传在边缘即 413，响应是 CF 自己的 HTML
 *  且不带 CORS 头——浏览器只会报一句「Failed to fetch」，与断网不可区分）。
 *  2026-11-16 Edz 成员 323MB mp4 实锤：走 /v1/files 的重试与「重开应用再传」
 *  永远撞同一堵墙。留 1MB 余量给 multipart 边界/字段开销；超过它的文件必须
 *  绕开 Worker（COS 预签名 PUT 直传，见 image-upload.uploadBlob）。 */
export const WORKER_UPLOAD_MAX = 99 * 1024 * 1024;

/** 确定性超限（重试无望）。r2Upload 的兜底守卫——正常流量已在 uploadBlob
 *  按大小分流到 COS，这里只防未来新增调用点绕过选路。 */
export class OversizeUploadError extends Error {
	readonly size: number;

	constructor(size: number) {
		super(
			tCurrent("media.uploadSize", { size: Math.round(size / 1048576), limit: Math.round(WORKER_UPLOAD_MAX / 1048576) })
		);
		this.name = "OversizeUploadError";
		this.size = size;
	}
}

/** XHR 通用上传：PUT/POST 单体 body，进度走 upload.onprogress（浏览器自身
 *  ~50ms 一档节流）。resolve 响应体文本（消费方按需解析）。失败抛 Error
 *  （HTTP 非 2xx 带状态码与响应体前段）。 */
export function xhrUpload(
	method: "PUT" | "POST",
	url: string,
	body: Blob | FormData,
	opts?: {
		contentType?: string;
		headers?: Record<string, string>;
		onProgress?: ProgressFn;
		timeoutMs?: number;
	}
): Promise<string> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open(method, url);
		if (opts?.contentType && !(body instanceof FormData))
			xhr.setRequestHeader("Content-Type", opts.contentType);
		for (const [k, v] of Object.entries(opts?.headers ?? {}))
			xhr.setRequestHeader(k, v);
		if (opts?.timeoutMs) xhr.timeout = opts.timeoutMs;
		if (opts?.onProgress)
			xhr.upload.onprogress = (e) => {
				opts.onProgress?.(e.loaded, e.total);
			};
		xhr.onerror = () => reject(new Error(tCurrent("media.uploadNetwork")));
		xhr.ontimeout = () => reject(new Error(tCurrent("media.uploadTimeout")));
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) return resolve(xhr.responseText ?? "");
			reject(
				new Error(
					tCurrent("media.uploadFailed", { status: xhr.status, msg: String(xhr.responseText ?? "").slice(0, 160) })
				)
			);
		};
		xhr.send(body);
	});
}

// ── 票缓存（30s）：批量串行上传（多图连贴 / outbox flush 逐项）不逐张开
//    票往返——SDK 的 currentTicket 同语义，但 compat 门面没导出，自建通道
//    自己缓存。失败/401 由调用方抛错走 outbox 重试，缓存票短 TTL 自然过期。──
let cachedTicket: { t: string; at: number } | null = null;
const TICKET_TTL = 30_000;

export async function uploadTicket(): Promise<string> {
	if (cachedTicket && Date.now() - cachedTicket.at < TICKET_TTL)
		return cachedTicket.t;
	let t: string;
	if (isDesktop) {
		// 桥接路径：Rust rtstore 当前在用票（rt-bridge.uploadFile 同源）
		const { invoke } = await import("@tauri-apps/api/core");
		t = await invoke<string>("rt_ticket");
	} else {
		t = await appTicket();
	}
	cachedTicket = { t, at: Date.now() };
	return t;
}

/** R2 直传（multipart POST /v1/files，与 SDK 同构）带进度。返回公开 URL。 */
export async function r2Upload(
	path: string,
	blob: Blob,
	onProgress?: ProgressFn
): Promise<string> {
	// 兜底：超 CF zone 单请求上限的请求必然 413（且无 CORS），别白跑一趟
	// 上百 MB 流量——正常调用方已由 uploadBlob 分流到 COS。
	if (blob.size > WORKER_UPLOAD_MAX) throw new OversizeUploadError(blob.size);
	const form = new FormData();
	form.append("file", blob);
	form.append("path", path);
	const ticket = await uploadTicket();
	const text = await xhrUpload("POST", `${currentApiUrl()}/v1/files`, form, {
		headers: { "X-App-Id": currentAppId(), "X-Realtime-Ticket": ticket },
		onProgress,
	});
	const { url } = JSON.parse(text) as { id: string; path: string; url: string };
	return url;
}
