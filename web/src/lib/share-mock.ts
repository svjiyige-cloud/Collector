// ─── 只读分享 API 的 dev mock（2026-11-20）───
// share-codes / share-login 服务端未上线前的联调垫片（远端会话并行实现中）。
// **只在 DEV 生效**，且需显式打开：localStorage `collector:share-mock` = "1"
// （或地址栏 ?mockShare=1，见 installShareMock）。关闭 = 删键，请求直通真实
// 端点。返回形状严格按契约 v1（lib/share-auth 的解析口径）。
//
// 登录票复用**当前登录态的真实平台票**（dev 里通常已登录）：这样数据面
// app-ticket/订阅链路真实可用，只读态看到的就是「你自己的库」——UI/草稿/
// 横幅全链路可真点实测；只读标记由客户端按「来自 share-login」置位，不
// 依赖 mock 票的 claims。
const FLAG = "collector:share-mock";
const CODES_KEY = "collector:mock-share-codes";
const AUTH_KEY = "collector:platform-auth";

interface MockCode {
	code: string;
	createdAt: number;
	expiresAt: number;
}

function readCodes(): MockCode[] {
	try {
		const a = JSON.parse(localStorage.getItem(CODES_KEY) ?? "[]") as unknown;
		return Array.isArray(a) ? (a as MockCode[]) : [];
	} catch {
		return [];
	}
}

function writeCodes(list: MockCode[]): void {
	try {
		localStorage.setItem(CODES_KEY, JSON.stringify(list));
	} catch {
		/* 尽力而为 */
	}
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function randomCode(): string {
	const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
	const b = crypto.getRandomValues(new Uint8Array(8));
	return Array.from(b, (x) => A[x % A.length]).join("");
}

/** 假平台票（refresh 用）：exp 必须是真 JWT 形状——jwtExpMs 从 claims 取
 *  过期时刻，返回 0 会让调用方每次 getValidToken 都触发刷新。 */
function fakePlatformToken(uid: string): string {
	const b64 = (o: unknown) =>
		btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
	const now = Math.floor(Date.now() / 1000);
	return `${b64({ alg: "none", typ: "JWT" })}.${b64({
		uid,
		exp: now + 12 * 3600,
		iat: now,
	})}.mock`;
}

function anyAuth(): { uid?: string; ownerUid?: string | null; ownerName?: string | null; name?: string | null; username?: string | null; avatarUrl?: string | null; platformToken?: string } | null {
	try {
		return JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null") as {
			uid?: string;
			ownerUid?: string | null;
			ownerName?: string | null;
			name?: string | null;
			username?: string | null;
			avatarUrl?: string | null;
			platformToken?: string;
		} | null;
	} catch {
		return null;
	}
}

/** 请求头里的 Bearer 票（app-ticket/me 按**请求票**回身份，而不是读当前
 *  localStorage——切号窗口里当前态还没落盘，读它会拿错 uid）。 */
function bearerOf(input: RequestInfo | URL, init?: RequestInit): string {
	try {
		const h = new Headers(
			init?.headers ?? (input instanceof Request ? input.headers : undefined),
		);
		return (h.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
	} catch {
		return "";
	}
}

/** 从票里取 uid（假票/真 JWT 都认）；取不到回落当前登录态。 */
function uidOfToken(token: string): string {
	try {
		const j = JSON.parse(
			atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
		) as { uid?: string; sub?: string };
		if (typeof j.uid === "string" && j.uid) return j.uid;
		if (typeof j.sub === "string" && j.sub) return j.sub;
	} catch {
		/* 非 JWT：回落 */
	}
	const a = anyAuth();
	return a?.ownerUid || a?.uid || "devowner";
}

/** 假 app-ticket（dev 无服务端联调时数据面照样「有票」——WS 必然拒绝，但
 *  快照垫场渲染/切换流程全链路可点；claims 按平台票形状含 uid/app/role/exp）。 */
function fakeTicket(uid: string): string {
	const b64 = (o: unknown) =>
		btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
	let app = "unified-collector";
	try {
		const v = localStorage.getItem("collector:app")?.trim();
		if (v) app = v;
	} catch {
		/* 默认团队 */
	}
	const now = Math.floor(Date.now() / 1000);
	return `${b64({ alg: "none", typ: "JWT" })}.${b64({
		uid,
		app,
		role: "admin",
		iat: now,
		exp: now + 3600,
	})}.mock`;
}

/** 装 mock（幂等）：拦 fetch 里命中分享 API 的请求；FLAG 关着就原样放行。 */
export function installShareMock(): void {
	if (typeof window === "undefined") return;
	const w = window as unknown as { __collectorShareMock?: boolean };
	try {
		if (new URLSearchParams(location.search).has("mockShare"))
			localStorage.setItem(FLAG, "1");
	} catch {
		/* 非浏览器 */
	}
	if (w.__collectorShareMock) return;
	w.__collectorShareMock = true;
	const orig = window.fetch.bind(window);
	window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		let url: URL;
		try {
			url = new URL(
				typeof input === "string"
					? input
					: input instanceof URL
						? input.href
						: input.url,
				location.origin,
			);
		} catch {
			return orig(input, init);
		}
		const path = url.pathname;
		const isShareCodes = /\/v1\/share-codes(\/|$)/.test(path);
		const isShareLogin = /\/v1\/auth\/share-login$/.test(path);
		// dev 无真实联调：app-ticket / me 也回假数据（数据面「有票」、资料不弹
		// 首登设置）——只影响带 mock 属性的假登录身份
		const isAppTicket = /\/v1\/platform\/auth\/app-ticket$/.test(path);
		const isMe = /\/v1\/platform\/me$/.test(path);
		const isRefresh = /\/v1\/platform\/auth\/refresh$/.test(path);
		if (
			(!isShareCodes && !isShareLogin && !isAppTicket && !isMe && !isRefresh) ||
			localStorage.getItem(FLAG) !== "1"
		)
			return orig(input, init);

		const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

		if (isRefresh && method === "POST") {
			let rt = "";
			try {
				rt = String(
					(JSON.parse(String(init?.body ?? "{}")) as { refreshToken?: unknown }).refreshToken ?? "",
				);
			} catch {
				/* 空 refresh */
			}
			if (!rt) return json({ code: "AUTH_REFRESH_INVALID", message: "invalid refresh" }, 401);
			const a = anyAuth();
			const uid = a?.ownerUid || a?.uid || "devowner";
			return json({ platformToken: fakePlatformToken(uid), refreshToken: rt });
		}

		if (isAppTicket || isMe) {
			const token = bearerOf(input, init);
			if (!token)
				return json({ code: "AUTH_REQUIRED", message: "mock 需要登录票" }, 401);
			const uid = uidOfToken(token);
			const a = anyAuth();
			if (isAppTicket) return json({ ticket: fakeTicket(uid) });
			return json({
				account: {
					name: a?.name || a?.username || uid,
					username: a?.username ?? null,
					avatar_url: a?.avatarUrl ?? null,
					lang: null,
					profile_setup_at: Date.now(),
					onboarded_at: Date.now(),
				},
			});
		}

		if (isShareLogin && method === "POST") {
			let code = "";
			try {
				code = String(
					(JSON.parse(String(init?.body ?? "{}")) as { code?: unknown }).code ?? "",
				);
			} catch {
				/* 坏请求按空码处理 */
			}
			const hit = readCodes().find(
				(c) => c.code === code && c.expiresAt > Date.now(),
			);
			if (!hit) return json({ code: "SHARE_CODE_INVALID", message: "授权码无效或已过期" }, 400);
			const a = anyAuth();
			if (!a?.uid || !a.platformToken)
				return json({ code: "AUTH_REQUIRED", message: "mock 需要先登录一个账户" }, 401);
			const ownerUid = a.ownerUid || a.uid;
			return json({
				platformToken: a.platformToken,
				expiresAt: hit.expiresAt,
				owner: {
					name: a.ownerName || a.name || a.username || ownerUid,
					avatarUrl: a.avatarUrl ?? null,
					uid: ownerUid,
				},
			});
		}

		if (isShareCodes && method === "POST") {
			let ttl = 24;
			try {
				const b = JSON.parse(String(init?.body ?? "{}")) as { ttlHours?: unknown };
				if (typeof b.ttlHours === "number") ttl = b.ttlHours;
			} catch {
				/* 默认 24h */
			}
			ttl = Math.min(168, Math.max(1, Math.round(ttl)));
			const now = Date.now();
			const c: MockCode = { code: randomCode(), createdAt: now, expiresAt: now + ttl * 3600_000 };
			writeCodes([c, ...readCodes()]);
			return json({ code: c.code, expiresAt: c.expiresAt });
		}

		if (isShareCodes && method === "GET") {
			const live = readCodes().filter((c) => c.expiresAt > Date.now());
			writeCodes(live);
			return json({ codes: live });
		}

		if (isShareCodes && method === "DELETE") {
			const code = decodeURIComponent(path.split("/").pop() ?? "");
			writeCodes(readCodes().filter((c) => c.code !== code));
			return json({ ok: true });
		}

		return json({ code: "MOCK_NOT_IMPLEMENTED", message: `${method} ${path}` }, 404);
	};
	console.info("[share-mock] 只读分享 API mock 已启用（collector:share-mock=1）");
}

// 模块体即安装（main.tsx 在 App 之前静态 import 本模块）：必须**早于
// realtime 的 initDb**——否则首张 app-ticket 打到真端点失败会触发强制
// refresh，假登录身份会被 401 清态（dev mock 联调的真实竞态）。
// 生产构建里 import.meta.env.DEV 为 false，本函数无副作用可被整模块摇掉。
if (import.meta.env.DEV) installShareMock();
