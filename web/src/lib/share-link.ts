// ─── 只读分享的链接形态（2026-11-20）：深链解析 + 站内链接口径 ───
// 契约：`#/switch?code=XXX`（服务端会话共同遵守）。域名沿用现有落地页
// 口径（lib/landing 的 SITE_URL），不另起域名。
// 零业务依赖：md 链接渲染件 / 外链守卫 / App 壳都可以直接引。
import { SITE_URL } from "@/lib/landing";

/** 站内打开切换流程的事件（App 壳监听；detail = { code }）。 */
export const SHARE_SWITCH_EVENT = "collector:share-switch";
/** 授权码登录弹窗打开事件（只读横幅的「重新输入」按钮 → TopBar 宿主）。 */
export const SHARE_LOGIN_OPEN_EVENT = "collector:share-login-open";

const PENDING_KEY = "collector:share-pending-code";
/** 暂存码有效期：深链到确认之间可能隔着登录/重载，30 分钟足够。 */
const PENDING_TTL = 30 * 60_000;

function codeFromHash(hash: string | null | undefined): string | null {
	if (!hash) return null;
	const m = /#\/switch\?([^#]*)/.exec(hash);
	if (!m) return null;
	try {
		const code = new URLSearchParams(m[1]).get("code")?.trim();
		return code || null;
	} catch {
		return null;
	}
}

/** 从任意链接/地址栏 hash 解析切换授权码（`host/#/switch?code=…`、
 *  `#/switch?code=…` 都认；无 = null）。 */
export function switchCodeOf(input: string | null | undefined): string | null {
	if (!input) return null;
	const direct = codeFromHash(input);
	if (direct) return direct;
	try {
		// 绝对 URL：只认 hash 部分（域名不锁死——站群域/中转域都可发，
		// 码本身由服务端验真）
		return codeFromHash(new URL(input, SITE_URL).hash);
	} catch {
		return null;
	}
}

/** 本机可发给对方的切换链接（一键复制用）。 */
export function switchLinkOf(code: string): string {
	return `${SITE_URL}/#/switch?code=${encodeURIComponent(code)}`;
}

/** 暂存待处理的授权码（深链/站内点击共用；确认或取消后清）。 */
export function stashSwitchCode(code: string): void {
	try {
		localStorage.setItem(PENDING_KEY, JSON.stringify({ code, at: Date.now() }));
	} catch {
		/* 隐私模式：本次事件驱动仍可用 */
	}
}

export function pendingSwitchCode(): string | null {
	try {
		const raw = localStorage.getItem(PENDING_KEY);
		if (!raw) return null;
		const v = JSON.parse(raw) as { code?: unknown; at?: unknown };
		if (typeof v.code !== "string" || !v.code) return null;
		const at = typeof v.at === "number" ? v.at : 0;
		if (at && Date.now() - at > PENDING_TTL) {
			localStorage.removeItem(PENDING_KEY);
			return null;
		}
		return v.code;
	} catch {
		return null;
	}
}

export function clearPendingSwitchCode(): void {
	try {
		localStorage.removeItem(PENDING_KEY);
	} catch {
		/* 尽力而为 */
	}
}

/** 抓地址栏 `#/switch?code=`（App 挂载/ hashchange 调用）：暂存 + 清理 hash
 *  （防重载反复弹确认；其他 hash 路由 #/quick /#/overlay /#invite 不动）。 */
export function captureSwitchLink(): boolean {
	const code = codeFromHash(typeof location !== "undefined" ? location.hash : "");
	if (!code) return false;
	stashSwitchCode(code);
	try {
		history.replaceState(null, "", `${location.pathname}${location.search}`);
	} catch {
		/* 非浏览器环境 */
	}
	return true;
}

/** 站内点击切换链接：暂存 + 广播事件让 App 壳弹确认（原生/桌面不离开应用）。 */
export function openShareSwitch(code: string): void {
	stashSwitchCode(code);
	window.dispatchEvent(new CustomEvent(SHARE_SWITCH_EVENT, { detail: { code } }));
}

/** 只读横幅的「重新输入授权码」入口。 */
export function openShareLogin(): void {
	window.dispatchEvent(new Event(SHARE_LOGIN_OPEN_EVENT));
}
