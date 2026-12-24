import { tCurrent } from "@unified-service/i18n";
// ─── 只读分享的平台 API（2026-11-20）：授权码签发 / 列表 / 撤销 / 登录 ───
// 契约 v1（与服务端会话共同遵守，不可单方改动）：
//   POST   {平台}/v1/share-codes {ttlHours: 1..168 默认 24} → {code, expiresAt}
//   GET    {平台}/v1/share-codes → {codes: [{code, createdAt, expiresAt}]}
//   DELETE {平台}/v1/share-codes/:code → 撤销
//   POST   {平台}/v1/auth/share-login {code}
//          → {platformToken, expiresAt, owner: {name, avatarUrl}}
// 只读票 claims 带 ro 标记、exp ≤24h、不可 refresh（过期重输码）。
// 端点全过 relayUrl（中转开关同平台面板口径）；登录后的数据票仍走既有
// appTicket 链路（票在服务端绑定 ro 权限，客户端不另造通道）。
import { platformAppTicket } from "@unified-service/realtimedb-sdk";
import { apiErrorFrom, readErrorBody } from "@/lib/api-error";
import { relayUrl } from "@/lib/relay";
import { currentAppId } from "@/lib/app-scope";
import { broadcastAccountSwitch } from "@/lib/account-scope";
import { stageTicket } from "@/lib/realtime";
import {
	adoptReadonlyAuth,
	getValidToken,
	platformBase,
	type PlatformAuth,
} from "@/lib/platform-auth";

/** 授权码记录（时间统一归一成 ms）。 */
export interface ShareCode {
	code: string;
	createdAt: number;
	expiresAt: number;
}

/** 只读身份的合成本地 uid：与真实库主区分——account-scope 数据域 /
 *  只读草稿域都按它隔离（`~` 不在 appId/uid 常规字符集里，且不含分隔符
 *  `/` `:`，停放键解析安全）。 */
export function readonlyUidOf(ownerUid: string): string {
	return `ro~${ownerUid}`;
}

/** 时间归一：ms 数字 / 秒数字 / ISO 字符串 → ms（解析不了返回 0）。 */
function msOf(v: unknown): number {
	if (typeof v === "number" && Number.isFinite(v))
		return v > 0 && v < 1e12 ? Math.round(v * 1000) : Math.round(v);
	if (typeof v === "string") {
		const t = Date.parse(v);
		return Number.isFinite(t) ? t : 0;
	}
	return 0;
}

function decodeClaims(token: string): {
	uid?: string;
	sub?: string;
	exp?: number;
	ro?: unknown;
} {
	try {
		return JSON.parse(
			atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))
		) as { uid?: string; sub?: string; exp?: number; ro?: unknown };
	} catch {
		return {};
	}
}

async function errorOf(res: Response): Promise<Error> {
	return apiErrorFrom(res.status, await readErrorBody(res));
}

// ── 库主侧（Bearer 平台票）──
async function ownerFetch(path: string, init?: RequestInit): Promise<Response> {
	const token = await getValidToken();
	return fetch(relayUrl(`${platformBase()}${path}`), {
		...init,
		headers: {
			...(init?.headers ?? {}),
			Authorization: `Bearer ${token}`,
		},
		signal: AbortSignal.timeout(15_000),
	});
}

/** 生成授权码（ttlHours 1..168，默认 24）。 */
export async function createShareCode(ttlHours = 24): Promise<ShareCode> {
	const ttl = Math.min(168, Math.max(1, Math.round(ttlHours)));
	const res = await ownerFetch("/v1/platform/share-codes", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ttlHours: ttl }),
	});
	if (!res.ok) throw await errorOf(res);
	const j = (await res.json()) as { code?: unknown; expiresAt?: unknown };
	if (typeof j.code !== "string" || !j.code)
		throw new Error(tCurrent("session.noCode"));
	return { code: j.code, createdAt: Date.now(), expiresAt: msOf(j.expiresAt) };
}

/** 有效授权码列表（服务端只回未撤销/未过期的）。 */
export async function listShareCodes(): Promise<ShareCode[]> {
	const res = await ownerFetch("/v1/platform/share-codes");
	if (!res.ok) throw await errorOf(res);
	const j = (await res.json()) as { codes?: unknown };
	const arr = Array.isArray(j.codes) ? (j.codes as unknown[]) : [];
	return arr
		.map((x) => {
			const r = (x ?? {}) as {
				code?: unknown;
				createdAt?: unknown;
				expiresAt?: unknown;
			};
			return {
				code: typeof r.code === "string" ? r.code : "",
				createdAt: msOf(r.createdAt),
				expiresAt: msOf(r.expiresAt),
			};
		})
		.filter((c) => c.code);
}

/** 撤销某个授权码。 */
export async function revokeShareCode(code: string): Promise<void> {
	const res = await ownerFetch(`/v1/platform/share-codes/${encodeURIComponent(code)}`, {
		method: "DELETE",
	});
	if (!res.ok) throw await errorOf(res);
}

// ── 收件侧：授权码登录 ──
export interface ShareLoginResult {
	auth: PlatformAuth;
	/** 目标团队的数据票（调用方 stageTicket 接力首连）。 */
	ticket: string;
	ownerName: string;
	expiresAt: number;
}

/**
 * 用授权码换只读身份：POST share-login → 解析库主 uid/过期时刻 → 换一张
 * app-ticket 验真（不可用直接报错，不落态）。成功返回 auth/ticket，
 * 调用方 `adoptReadonlyAuth` + stageTicket + reload（与登录/切换同收尾）。
 */
export async function shareLogin(code: string): Promise<ShareLoginResult> {
	const trimmed = code.trim();
	if (!trimmed) throw new Error(tCurrent("session.enterCode"));
	const res = await fetch(relayUrl(`${platformBase()}/v1/platform/auth/share-login`), {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ code: trimmed }),
		signal: AbortSignal.timeout(15_000),
	});
	if (!res.ok) throw await errorOf(res);
	const j = (await res.json()) as {
		platformToken?: unknown;
		expiresAt?: unknown;
		owner?: { name?: unknown; avatarUrl?: unknown; uid?: unknown };
	};
	const platformToken =
		typeof j.platformToken === "string" ? j.platformToken : "";
	if (!platformToken) throw new Error(tCurrent("session.noTicket"));
	const claims = decodeClaims(platformToken);
	const ownerUid =
		(typeof claims.uid === "string" && claims.uid) ||
		(typeof claims.sub === "string" && claims.sub) ||
		(typeof j.owner?.uid === "string" && j.owner.uid) ||
		"";
	if (!ownerUid) throw new Error(tCurrent("session.noOwner"));
	const ownerName =
		(typeof j.owner?.name === "string" && j.owner.name.trim()) || tCurrent("share.someone");
	const avatarUrl =
		typeof j.owner?.avatarUrl === "string" ? j.owner.avatarUrl : null;
	const expiresAt =
		msOf(j.expiresAt) ||
		(typeof claims.exp === "number" ? claims.exp * 1000 : 0) ||
		Date.now() + 24 * 3600_000;
	const auth: PlatformAuth = {
		email: `ro+${ownerUid}@share`,
		uid: readonlyUidOf(ownerUid),
		role: "user",
		platformRole: "readonly",
		platformToken,
		refreshToken: "",
		tokenExp: expiresAt,
		name: tCurrent("session.owner", { name: ownerName }),
		username: null,
		avatarUrl,
		profileAt: Date.now(),
		readonly: true,
		ownerUid,
		ownerName,
		ownerAvatarUrl: avatarUrl,
	};
	let ticket: string;
	try {
		ticket = await platformAppTicket(platformToken, currentAppId(), platformBase());
	} catch (e) {
		// 票换不到 = 该码当前不可读（被撤销/过期/团队不符）——不落态，报人话
		const msg = e instanceof Error ? e.message : String(e);
		throw new Error(tCurrent("session.invalid", { msg: msg.slice(0, 120) }));
	}
	return { auth, ticket, ownerName, expiresAt };
}

/** 落只读身份并重建数据连接（授权码登录/深链确认共用收尾）：
 *  adopt（清旧票缓存 → 落态 → 当场换数据域 → 记账户簿）→ 接力数据票 →
 *  广播其他窗口 → 整页 reload（与切号同语义，成员/权限身份变了）。 */
export function commitShareLogin(r: ShareLoginResult): void {
	adoptReadonlyAuth(r.auth);
	stageTicket(r.ticket);
	broadcastAccountSwitch();
	window.location.reload();
}
