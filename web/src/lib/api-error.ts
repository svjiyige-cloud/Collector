/**
 * 服务端错误码解析（2026-10-25 i18n 分片 E collector_a9bec836）。
 *
 * 服务端错误响应统一 `{ code, message, error }`（两处出口：平台栈
 * unified-service/apps/realtimedb/src/platform/errors.ts 与 gw worker
 * web/worker/errors.ts；code 为跨仓库稳定契约）。本模块只做**纯解析**——
 * code → 文案的映射在 i18n 字典（locales/{zh,en}/errors.ts），UI 层用
 * `useApiErrorText()` / `apiErrorText(locale, e)` 取最终展示文案。
 *
 * 三类错误来源都要兼容（见各自分支注释）：
 *  1. 直连 fetch 的调用方 → 抛 ApiError（带 code/status；`apiErrorFrom` 构造）
 *  2. SDK（realtimedb-sdk）抛 `new Error("verify 失败 401: {…body…}")`
 *     ——code/status 从 message 里正则取（不依赖 SDK 升级）
 *  3. 网络层 TypeError（Failed to fetch / Load failed）→ 无 code，UI 回落
 *     `err.NETWORK`
 *
 * ⚠️ 本模块不得 import i18n（i18n 依赖 platform-auth，platform-auth 依赖
 * 本模块——引回来就是环）。文案解析一律由调用方传 locale。
 */

/** 错误码白名单形态（UPPER_SNAKE；与服务端 errBody 的 code 同规则）。 */
const CODE_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
/** SDK 错误消息里的三键 JSON 片段（`"code":"AUTH_REQUIRED"`）。 */
const CODE_IN_MSG_RE = /"code"\s*:\s*"([A-Z][A-Z0-9_]{2,63})"/;
/** SDK 错误消息前缀形态：`verify 失败 401: …` / `HTTP 401: …`。 */
const STATUS_IN_MSG_RE = /(?:失败|HTTP)\s*(\d{3})\b/;

/** 带稳定 code / HTTP status 的 API 错误（直连 fetch 调用方抛它）。 */
export class ApiError extends Error {
	readonly code: string | null;
	readonly status: number | null;
	constructor(
		message: string,
		opts?: { code?: string | null; status?: number | null }
	) {
		super(message);
		this.name = "ApiError";
		this.code = opts?.code ?? null;
		this.status = opts?.status ?? null;
	}
}

/** 由非 2xx 响应体构造 ApiError（body 缺 code 时 code=null，只留文案）。 */
export function apiErrorFrom(
	status: number,
	body: unknown,
	fallback?: string
): ApiError {
	const b = (body ?? {}) as { code?: unknown; message?: unknown; error?: unknown };
	const code =
		typeof b.code === "string" && CODE_RE.test(b.code) ? b.code : null;
	const msg =
		(typeof b.message === "string" && b.message) ||
		(typeof b.error === "string" && b.error) ||
		fallback ||
		`HTTP ${status}`;
	return new ApiError(msg, { code, status });
}

/** 读错误响应体（非 JSON / 空体不抛，返回 null）——`apiErrorFrom` 的搭档。 */
export async function readErrorBody(res: Response): Promise<unknown> {
	return res.json().catch(() => null);
}

/** 错误码：ApiError.code 优先，其次 SDK message 里嵌的 body。 */
export function errorCodeOf(e: unknown): string | null {
	if (e && typeof e === "object") {
		const c = (e as { code?: unknown }).code;
		if (typeof c === "string" && CODE_RE.test(c)) return c;
	}
	const msg = messageOf(e);
	return msg ? (CODE_IN_MSG_RE.exec(msg)?.[1] ?? null) : null;
}

/** HTTP 状态：ApiError.status 优先，其次 SDK message 的「失败 401:」形态。 */
export function errorStatusOf(e: unknown): number | null {
	if (e && typeof e === "object") {
		const s = (e as { status?: unknown }).status;
		if (typeof s === "number" && s >= 100 && s <= 599) return s;
	}
	const msg = messageOf(e);
	const n = msg ? Number(STATUS_IN_MSG_RE.exec(msg)?.[1] ?? NaN) : NaN;
	return Number.isFinite(n) ? n : null;
}

/** 网络类错误（断网 / 中转不可达 / 服务端 5xx 无 CORS 头被浏览器吞成 TypeError）。 */
export function isNetworkError(e: unknown): boolean {
	return /failed to fetch|load failed|networkerror|network request failed|fetch failed|internet connection appears to be offline/i.test(
		messageOf(e)
	);
}

/**
 * 原始文案（映射不到 code 时的兜底，**不空白**）：
 * 剥掉 SDK 的「<op> 失败 401:」前缀与 JSON 外壳，取 message/error 字段；
 * 解析不出来就原样返回（非 JSON 的 HTML 错误页截 300 字）。
 */
export function rawErrorMessage(e: unknown): string {
	const msg = messageOf(e);
	if (!msg) return "";
	// 「verify 失败 401: {…}」→ 取冒号后的部分
	const m = /^[\s\S]*?失败\s+\d{3}\s*:\s*([\s\S]*)$/.exec(msg);
	const tail = (m?.[1] ?? msg).trim();
	if (tail.startsWith("{")) {
		try {
			const j = JSON.parse(tail) as { message?: unknown; error?: unknown };
			const t =
				(typeof j.message === "string" && j.message) ||
				(typeof j.error === "string" && j.error) ||
				"";
			if (t) return t;
		} catch {
			/* 非 JSON（HTML 错误页等）：落到原文 */
		}
	}
	return tail.slice(0, 300);
}

/** Error.message / 字符串归一。 */
function messageOf(e: unknown): string {
	if (e instanceof Error) return e.message;
	return typeof e === "string" ? e : "";
}
