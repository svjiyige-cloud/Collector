/**
 * 邀请链接解析与暂存（2026-10-27 从 platform-auth.ts 拆出，行数守卫）。
 * 只做 URL/本地存储的纯读写，不依赖登录态——platform-auth 与 App 都直接引用。
 */

// ── 邀请链接（2026-10-25 collector_f8cbf71b）──
// 邮件里的接受链接 = 应用入口 + #invite=<id>&code=<code>。落地时先把参数
// 暂存并抹掉地址栏痕迹（刷新不重放），登录门走完在 login() 内兑现；已登录
// 用户点开则 App 挂载时直接兑现。此外登录后还会拉 /me 的待接受邀请兜底
//（没点链接、直接装客户端登录的受邀者也能自动加入——与成员管理页文案一致）。
export const INVITE_KEY = "collector:pending-invite";

export interface PendingInvite {
	at: number;
	code: string;
	id: string;
}

/** 抓取 URL（hash 或 query）里的邀请参数并暂存；返回本次抓到的邀请。 */
export function captureInviteLink(): PendingInvite | null {
	if (typeof window === "undefined") return null;
	const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
	const fromQuery = new URLSearchParams(window.location.search);
	const id = fromHash.get("invite") ?? fromQuery.get("invite");
	const code = fromHash.get("code") ?? fromQuery.get("code");
	if (!(id && code)) return null;
	const inv: PendingInvite = { id, code, at: Date.now() };
	try {
		localStorage.setItem(INVITE_KEY, JSON.stringify(inv));
	} catch {
		/* 隐私模式：仅本次会话内存可用（后续按 /me 兜底） */
	}
	try {
		const u = new URL(window.location.href);
		u.searchParams.delete("invite");
		u.searchParams.delete("code");
		// hash 里还有别的路由（Android 浮层 #/overlay）时不能整段清
		if (fromHash.has("invite")) u.hash = "";
		history.replaceState(null, "", u.pathname + u.search + u.hash);
	} catch {
		/* 忽略 */
	}
	return inv;
}

/** 暂存的待接受邀请（无 = null）。 */
export function pendingInvite(): PendingInvite | null {
	try {
		const raw = localStorage.getItem(INVITE_KEY);
		if (!raw) return null;
		const inv = JSON.parse(raw) as PendingInvite;
		return inv.id && inv.code ? inv : null;
	} catch {
		return null;
	}
}
