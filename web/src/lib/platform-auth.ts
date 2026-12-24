import { tCurrent, resolveLocale, getStoredLocale, setUILang } from "@unified-service/i18n";
/**
 * 平台账户登录态（2026-10-25 多用户切换）——api.realtimedb.pro 平台栈。
 *
 * 邮箱验证码登录 → platformToken（12h）+ refreshToken（30d 滑动续期：每次
 * refresh 服务端重签新 30d 票并回写，2026-11-25「30 天掉登录」修正——30 天
 * 内有活动即永不过期；无状态重签不作废旧票，写回丢失可自愈不锁死账号）持
 * 久化；
 * appTicket = 平台票 → app 数据票（成员身份桥，owner|admin→数据面 admin、
 * collaborator→user，uid=账户 id）——SDK getTicket / rt-bridge 供票共用。
 *
 * 懒刷新：tokenExp - 5min 窗内（或 force）先 platformRefresh 换新 session；
 * 只有平台明确拒绝（refresh 401/403 = refreshToken 过期/禁用）才清态抛错由
 * gate 重新登录；网络类错误（Failed to fetch——断网/中转不可达/服务端 500
 * 无 CORS 头）保留登录态（refreshToken 30d 未被否决），旧票垫用或抛瞬时错
 * 走既有重试——2026-10-25 真机「冷启动掉回登录门」事故修正。
 * 端点全过 relayUrl（中转开 = IP/rtdb 前缀，直连 = 域名）。
 */
import {
	platformAcceptInvite,
	platformAppTicket,
	platformRefresh,
	platformSendCode,
	platformVerifyCode,
} from "@unified-service/realtimedb-sdk";
import { useEffect, useState } from "react";
import { ApiError, apiErrorFrom, errorCodeOf, errorStatusOf, readErrorBody } from "@/lib/api-error";
import { relayUrl } from "@/lib/relay";
import { impersonationOf } from "./impersonation";
import { bustTickMemos, tickMemo } from "@/lib/tick-memo";
import { logDiag } from "@/lib/diag";
import { patchAccountProfile, patchAccountToken, readAccounts, upsertAccount, type AccountEntry } from "@/lib/platform-accounts";
import { applyAccountScopeNow, broadcastAccountSwitch } from "@/lib/account-scope";
// 当前团队（= 平台 realtime app，2026-10-28 多租户）：app-ticket 与账号
// 邀请过滤全按它取；缺省默认团队 = 存量行为零差异。
import { currentAppId } from "@/lib/app-scope";

const KEY = "collector:platform-auth";
/** 直连平台端点（relayUrl 按中转开关改写）。VITE_PLATFORM_URL 覆盖仅供
 *  本地/staging 联调（指向 127.0.0.1:8790 等），生产构建不设即用正式域。 */
const PLATFORM =
	(import.meta.env.VITE_PLATFORM_URL as string | undefined)?.replace(/\/$/, "") ??
	"https://api.realtimedb.pro";

export interface PlatformAuth {
	email: string;
	/** 数据面角色（owner/admin → admin；collaborator → user）。 */
	role: string;
	/** 平台角色原文（owner/admin/collaborator——成员管理 gate 用）。 */
	platformRole: string;
	platformToken: string;
	refreshToken: string;
	/** platformToken 过期时刻（ms；提前 5min 刷新）。 */
	tokenExp: number;
	uid: string;
	/** 个人资料（2026-10-25 用户资料体系）：登录后/App 挂载时拉 /me 焐热，
	 *  PUT /me/profile 后刷新。username 英文、@提及生效；avatarUrl 替换
	 *  logo；lang 常用语言（zh|en，@发送自动翻译目标）；name 显示名。 */
	name?: string | null;
	username?: string | null;
	avatarUrl?: string | null;
	lang?: string | null;
	/** 首登资料设置完成时刻（2026-10-26 collector_b620918c）：null=未走过设置
	 *  弹窗——「完善资料」弹窗的判定源（与 username 是否有预设值无关）；
	 *  undefined=服务端新列未部署（键不存在），判定面不弹（部署顺序解耦）。 */
	profileSetupAt?: number | null;
	/** 新人指引完成时刻（账户级——成员对 settings 只读，onboarded 标记按账户
	 *  存，2026-10-26 collector_b620918c）；undefined 语义同上。 */
	onboardedAt?: number | null;
	/** 账户注册时刻（2026-11-30 更新弹窗新用户延迟闸门用，collector_5d9c83e4
	 *  「更新弹窗不要对刚注册的新人弹，12h 后再弹」；来自 /me account.created_at，
	 *  refreshProfile 焐热进 auth；undefined = 资料尚未拉到/服务端未返回该
	 *  字段——消费面不判定，维持旧行为，与上面两个字段的部署解耦口径一致）。 */
	registeredAt?: number | null;
	/** 资料已从服务端返回的信号（refreshProfile 成功时刻）：未拉到前不判定
	 *  首登弹窗（对齐 onboarding「settings 已返回才判定」纪律——区分「新账
	 *  户」与「没拉到」）。 */
	profileAt?: number;
	/** 只读分享身份（2026-11-20）：由授权码登录（POST /v1/auth/share-login）
	 *  建立——票带 ro 标记、exp ≤24h、不可 refresh。`uid` 是**合成本地 id**
	 *  （`ro~<ownerUid>`）：数据域隔离（account-scope）与本地草稿域都按它
	 *  分；真实库主在 ownerUid。role 记 user（admin 面收起），settings 行
	 *  读库主裸行（setting-scope 的 readonly 分支）。 */
	readonly?: boolean;
	/** 只读身份查看的库主（真实 uid；授权码登录响应/JWT claims 解析）。 */
	ownerUid?: string | null;
	/** 库主显示名（横幅/账户列表「<name>（只读）」）。 */
	ownerName?: string | null;
	/** 库主头像（授权码登录响应 owner.avatarUrl）。 */
	ownerAvatarUrl?: string | null;
}

/** JWT exp → ms（三段式平台票；解析失败返回 0 = 永远走刷新）。 */
function jwtExpMs(s: string): number {
	try {
		const j = JSON.parse(atob(s.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
		return typeof j.exp === "number" ? j.exp * 1000 : 0;
	} catch {
		return 0;
	}
}

// ── loadAuth 的读缓存（2026-11-08 collector_fe804c0c 已发送视图保存卡顿
//    profile 实锤）── myUid/isAdmin 每次调用都 getItem+JSON.parse 整个
// auth 对象，而 isSentItem/isOthersItem 全量行判定每行调 2 次——保存瞬间
// 多轮渲染 × 全池千行 = 几十万次 parse（真机 CPU profile：isOthersItem
// 自耗 890ms = 全样本 21.9%）。同串零 parse 回缓存；串变（saveAuth 落盘 /
// 他窗 storage 写 / 任何直写）下次读自动重 parse——getItem 本身是内存读，
// 串比较即失效判据，零陈旧风险。缓存对象引用恒定（调用方只读/spread，
// 不就地改字段——saveAuth 全走浅拷贝落盘）。
let authRawCache: string | null = null;
let authValCache: PlatformAuth | null = null;

/** 同步任务内读点合并（2026-12-22 collector_482c726b 真机 profile：保存那一拍
 *  938ms 长任务里 localStorage.getItem 123ms——myUid/isAdmin/isOthersItem/
 *  inAccountScope 全池逐行调，解析早就缓存了，存储读取本身每次照读）。同一
 *  同步渲染/过滤链只读一次存储，微任务检查点即失效；同任务内的写入由
 *  saveAuth 显式 bust（lib/tick-memo.ts）。读缓存惰性建（防循环依赖下模块
 *  求值期的 TDZ）。 */
let authTickReader: (() => PlatformAuth | null) | null = null;

export function loadAuth(): PlatformAuth | null {
	return (authTickReader ??= tickMemo(loadAuthNow))();
}

function loadAuthNow(): PlatformAuth | null {
	// admin 代理会话优先（2026-11-08 调试入口，见 lib/impersonation.ts）：
	// 代理窗内以成员身份跑全链——无 refreshToken（短票，过期整窗重载回登录
	// 门），role 先按成员映射、app-ticket 换票时票面会校准
	const imp = impersonationOf();
	if (imp) {
		return {
			email: imp.email,
			role: "user",
			platformRole: "collaborator",
			platformToken: imp.token,
			refreshToken: "",
			tokenExp: imp.until,
			uid: imp.uid,
		};
	}
	const raw = localStorage.getItem(KEY);
	if (raw === authRawCache) return authValCache;
	if (!raw) {
		authRawCache = null;
		authValCache = null;
		return null;
	}
	try {
		const a = JSON.parse(raw) as PlatformAuth;
		// 只读身份没有 refreshToken（不可 refresh，过期重输码）——校验放行
		authValCache =
			a.platformToken && a.uid && (a.refreshToken || a.readonly === true) ? a : null;
		authRawCache = raw;
		return authValCache;
	} catch {
		// 坏值也缓存（null 结果按当前串）——反复 parse 坏值同样是在热路径上
		authRawCache = raw;
		authValCache = null;
		return null;
	}
}

/** auth 变化信号（saveAuth 尾部派发；useAuthState 订阅——资料保存/登录/
 *  退出后 UI 即时跟随，2026-10-25 用户资料体系）。 */
/** 登录态变化事件（本窗；多窗另有 storage 广播）——rt-bridge 监听它做
 * 登出断流（rt_drop_ticket，2026-10-27 串账户收口）。 */
export const AUTH_EVENT = "collector:auth-changed";

function saveAuth(a: PlatformAuth | null): void {
	try {
		if (a) localStorage.setItem(KEY, JSON.stringify(a));
		else localStorage.removeItem(KEY);
	} catch {
		/* 隐私模式：会话内登录仍可用（内存值由调用方持有） */
	}
	bustTickMemos(); // 同任务内的写：立刻作废 loadAuth 等读点的 tick memo
	window.dispatchEvent(new Event(AUTH_EVENT));
}

export function signOut(): void {
	saveAuth(null);
	clearTicketCache();
	// 切号广播（2026-10-27 collector_569ad38e）：其他窗口（桌面 quick/浮窗）
	// 就地 reload 回登录态——不清数据缓存（account-scope 的 scope-uid 保持
	// 上一个数据属主，同号重登原样恢复本地数据；换号登录由 boot 守卫把旧
	// 账号缓存整体停放、还原新账号缓存——隔离不丢数据）
	broadcastAccountSwitch();
}

/** auth 变化订阅（App 壳层用——2026-10-26 collector_f09eac3b「点退出什么
 *  都没发生」根因修复：authed state 此前只在登录成功置 true 从不回落）：
 *  AUTH_EVENT（本窗 saveAuth）+ storage（多窗）双路，返回退订函数。 */
export function subscribeAuth(cb: () => void): () => void {
	window.addEventListener(AUTH_EVENT, cb);
	window.addEventListener("storage", cb);
	return () => {
		window.removeEventListener(AUTH_EVENT, cb);
		window.removeEventListener("storage", cb);
	};
}

/** 清 SDK 的 ws 票缓存（换号防泄漏——2026-10-25 dev 实锤：A 的票被 B 的
 *  会话复用连成 A 的身份，行级权限全失效观感。login 与 signOut 都清）。 */
export function clearTicketCache(): void {
	if (typeof localStorage === "undefined") return;
	for (let i = localStorage.length - 1; i >= 0; i--) {
		const k = localStorage.key(i);
		if (k?.startsWith("realtime_ticket:")) localStorage.removeItem(k);
	}
}

/** 我的账户 id（@发送归属 ownerUid / 收件过滤 shareToUid 比对用）。 */
export function myUid(): string | null {
	return loadAuth()?.uid ?? null;
}

/** 是否数据面 admin（owner/admin：全权 + 设置可写 + 成员管理）。
 *  只读分享身份一律 false（哪怕票面角色是 admin——它的「写」只落本机草稿）。 */
export function isAdmin(): boolean {
	const a = loadAuth();
	return a?.role === "admin" && a.readonly !== true;
}

/** 是否只读分享身份（授权码登录建立；写拦截/横幅/设置分区的总开关）。 */
export function isReadonly(): boolean {
	return loadAuth()?.readonly === true;
}

/** 运维邮箱（超级管理员）——2026-10-26 collector_b128c974 用户定案：
 *  更新包管理等敏感运维操作**只对这一个账户**显示和生效，其余一律隐藏禁止。
 *  与数据面 admin 是两回事：admin 是团队角色（可写设置/管成员），超管是
 *  运维身份（发版产物、审计、全局配置）。 */
export const OPERATOR_EMAIL: string = "operator@example.invalid";

/** 是否超级管理员（运维邮箱账户）——敏感操作的唯一前端闸门。
 *  worker 侧同口径见 web/worker/platform-auth.ts 的 superAdminAuthorized
 *  （平台票 claims 的 email 比对），两处刻意重复定义常量防循环依赖。 */
export function isSuperAdmin(): boolean {
	const email = loadAuth()?.email;
	return !!email && email.trim().toLowerCase() === OPERATOR_EMAIL;
}

// ⚠️ 尾斜杠陷阱（2026-10-25 用户实锤「没挂梯发送验证码失败得很快」）：裸
// origin 无尾斜杠时 relayUrl 的 startsWith("https://…pro/") 不命中 → 改写
// miss 原样直连（没梯瞬败）。补斜杠命中改写，去尾再交给 SDK 拼（双斜杠脏）
export const platformBase = () => {
	const u = relayUrl(PLATFORM + "/");
	return u.endsWith("/") ? u.slice(0, -1) : u;
};
const base = platformBase;

/** 登录第一步：发验证码（恒 ok 防枚举——未注册邮箱也 200）。baseUrl 覆盖
 *  供登录门的一次性端点容错（中转不可达换直连，不动全局开关）。
 *  lang（2026-10-25 collector_125c7118）＝收件人语言，服务端据此选中/英
 *  验证码邮件；未登录时取浏览器语言（「当时的语言环境」）。 */
export function sendCode(
	email: string,
	baseUrl?: string,
	lang: string = uiLang()
): Promise<void> {
	return platformSendCode(email.trim().toLowerCase(), baseUrl ?? base(), lang);
}

/** 邮件、邀请与界面使用同一语言。 */
export function uiLang(): string {
	return resolveLocale(loadAuth()?.lang, getStoredLocale());
}

import { INVITE_KEY, pendingInvite } from "./platform-invite";
// 邀请链接读写拆到 ./platform-invite（行数守卫）；re-export 保持调用方 import 不变。
export { captureInviteLink, pendingInvite } from "./platform-invite";
export type { PendingInvite } from "./platform-invite";

/** 兑现暂存邀请。成功/明确失败（码错·过期·邮箱不符）都清暂存；网络类失败
 *  保留，下次登录或重新点链接再试。返回是否已加入。 */
export async function acceptPendingInvite(
	platformToken: string,
	baseUrl?: string
): Promise<boolean> {
	const inv = pendingInvite();
	if (!inv) return false;
	try {
		await platformAcceptInvite(platformToken, inv.id, inv.code, baseUrl ?? base());
		localStorage.removeItem(INVITE_KEY);
		logDiag("platform-invite", `已接受邀请 ${inv.id}`);
		return true;
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		// 明确失败（邀请码错/过期/邮箱不符/不存在/非 pending）= 服务端给了稳定
		// code（2026-10-25 错误码契约）；旧服务端/网络错误没有 code，按老口径
		// 用状态码文本判（网络类失败保留暂存，下次登录再试）
		const code = errorCodeOf(e);
		const definite =
			code?.startsWith("INVITE_") === true || /accept 失败 4\d\d/.test(msg);
		if (definite) {
			localStorage.removeItem(INVITE_KEY);
			logDiag("platform-invite", `接受失败已放弃：${msg.slice(0, 120)}`);
		} else {
			logDiag("platform-invite", `接受失败（网络，保留重试）：${msg.slice(0, 120)}`, "warn");
		}
		return false;
	}
}

/** 拉 /me 的待接受邀请，自动接受发给本邮箱的**全部**邀请（邮件承诺的「登录
 *  即自动加入」）。2026-10-28 多租户：不再只认当前团队——新团队邀请靠它落地
 *  （只认当前 app 时，被邀进新团队的用户永远不会自动入队）。返回本次加入的、
 *  **非当前团队**的 appId（调用方据此提示「去设置切换」；不擅自换团队）。 */
async function autoJoinInvites(platformToken: string, baseUrl: string): Promise<string[]> {
	try {
		// 与登录同一端点（登录门可能临时切到中转/直连兜底，别各走各的）
		const res = await fetch(`${baseUrl}/v1/platform/me`, {
			headers: { Authorization: `Bearer ${platformToken}` },
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) return [];
		const j = (await res.json()) as {
			invites?: Array<{ app_id: string; code: string; id: string }>;
		};
		const joinedOther: string[] = [];
		for (const inv of j.invites ?? []) {
			try {
				await platformAcceptInvite(platformToken, inv.id, inv.code, baseUrl);
				logDiag("platform-invite", `登录自动接受邀请 ${inv.id}（${inv.app_id}）`);
				// 非当前团队的加入只记账，不切团队（数据域换空间要走
				// app-scope.setCurrentApp 的完整执行序）
				if (inv.app_id !== currentAppId() && !joinedOther.includes(inv.app_id))
					joinedOther.push(inv.app_id);
			} catch (e) {
				logDiag("platform-invite", `自动接受失败：${String(e).slice(0, 120)}`);
			}
		}
		return joinedOther;
	} catch {
		return [];
	}
}

/**
 * 登录第二步：验码 → 持久化登录态 + 预热数据票（接力 SDK 首连，全程少一
 * 往返）。返回 { auth, ticket, ticketError }——ticket 在非成员（app-ticket
 * 403 NOT_A_MEMBER）时为 null，gate 据此提示「还不是成员」；ticketError 为
 * 原始错误（登录门按错误码分流：非成员 vs 网络/会话异常）。401 = 验证码错
 * 或邮箱未注册未开自助注册。
 *
 * `joinedOtherApps` = 本次自动接受邀请加入的**非当前团队**（2026-10-28 多租
 * 户）：登录门据此提示「去设置→团队切换」，或当前团队进不去时切到能进的
 * 那个（否则被邀进新团队的用户会被锁在门外）。
 */
export async function login(
	email: string,
	code: string,
	baseUrl?: string
): Promise<{
	auth: PlatformAuth;
	ticket: string | null;
	ticketError: unknown;
	joinedOtherApps: string[];
}> {
	const u = baseUrl ?? base();
	const s = await platformVerifyCode(email.trim().toLowerCase(), code.trim(), u);
	const auth: PlatformAuth = {
		email: s.account.email,
		uid: s.account.id,
		role: "",
		platformRole: "",
		platformToken: s.platformToken,
		refreshToken: s.refreshToken,
		tokenExp: jwtExpMs(s.platformToken),
	};
	// 受邀用户（2026-10-25）：先兑现邀请（链接暂存的 + /me 里发给本邮箱的
	// 待接受邀请），再换数据票——否则首次 app-ticket 必然 403 卡在「还不是
	// 成员」。失败不拦登录（真非成员仍走下面的 403 提示）。
	await acceptPendingInvite(s.platformToken, u);
	const joinedOtherApps = await autoJoinInvites(s.platformToken, u);
	let ticket: string | null = null;
	let ticketError: unknown = null;
	try {
		ticket = await platformAppTicket(s.platformToken, currentAppId(), u);
		const j = JSON.parse(atob(ticket.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
		auth.role = typeof j.role === "string" ? j.role : "";
	} catch (e) {
		// 非成员（403 NOT_A_MEMBER）：登录成功但进不了本 app——gate 呈现「不是成员」；
		// 其他错误（网络/票失效）也交给 gate 按 code 分流，别一律当非成员
		ticketError = e;
		logDiag("platform-login", `app-ticket 失败：${String(e).slice(0, 120)}`);
	}
	// 换号必清旧票缓存（防上一账号的 ws 票被复用——见 clearTicketCache 注释）
	clearTicketCache();
	saveAuth(auth);
	// 落账户簿（2026-10-26 切换账户）：这份 refreshToken 就是日后免验证码
	// 切回的凭据（滑动续期——每次刷新会经 patchAccountToken/upsert 换新）
	upsertAccount(auth);
	// 个人资料焐热（2026-10-25 用户资料体系）：失败不拦登录（回落默认品牌）
	void refreshProfile().catch(() => {});
	return { auth, ticket, ticketError, joinedOtherApps };
}

/** GET /v1/platform/me 的 account 资料（当前账户焐热/簿内别账户快照焐热共用；
 *  非 ok 抛错——与 refreshProfile 旧行为一致）。 */
async function meAccount(
	token: string,
): Promise<{
	name?: string | null;
	username?: string | null;
	avatar_url?: string | null;
	lang?: string | null;
	profile_setup_at?: number | null;
	onboarded_at?: number | null;
	created_at?: number | null;
} | null> {
	const res = await fetch(relayUrl(`${PLATFORM}/v1/platform/me`), {
		headers: { Authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) throw new Error(`me ${res.status}`);
	const { account } = (await res.json()) as { account?: Awaited<ReturnType<typeof meAccount>> };
	return account ?? null;
}

// Ignore stale language reads that started before or during a preference write.
let languageRevision = 0;
let savingLanguageFor: string | undefined;

/** 拉个人资料（GET /v1/platform/me → account 三字段入 auth；品牌/翻译/设置
 *  共用）。fire-and-forget 语义，失败静默。 */
export async function refreshProfile(): Promise<void> {
	const revision = languageRevision;
	const a = loadAuth();
	if (!a) return;
	// 只读身份（2026-11-20）：/me 会按库主票返回库主资料——覆盖本地只读
	// 身份字段（uid 合成/id、显示名（只读））会当场破功，直接跳过。
	if (a.readonly) return;
	const token = await getValidToken();
	const account = await meAccount(token);
	if (!account) return;
	// 写前重读（2026-11-01 collector_db15e6bb）：meAccount 网络窗内并发的
	// saveAuth（appTicket 的票面角色回写等）不能被本次的旧基线 a 覆盖——以
	// 最新 localStorage 为基线叠资料字段；登出（cur 空）/换号（uid 变）放弃
	// 本次焐热（不复活旧会话）。
	const cur = loadAuth();
	if (!cur || cur.uid !== a.uid) return;
	const next: PlatformAuth = {
		...cur,
		name: account.name ?? null,
		username: account.username ?? null,
		avatarUrl: account.avatar_url ?? null,
		lang: revision !== languageRevision || savingLanguageFor === cur.uid || cur.lang !== a.lang
			? cur.lang : account.lang ?? null,
		// ⚠️ undefined（键不存在）= 服务端新列未部署——保留 undefined 与「显式
		// null=新服务端确认未设置」区分（2026-10-26）：首登弹窗/onboarding 判定
		// 对 undefined 不判定（维持旧行为），部署顺序解耦（前端先上不误弹）
		profileSetupAt: "profile_setup_at" in account ? account.profile_setup_at ?? null : undefined,
		onboardedAt: "onboarded_at" in account ? account.onboarded_at ?? null : undefined,
		// 注册时刻（2026-11-30 collector_5d9c83e4）：服务端 /me 已返回 created_at，
		// 前端此前不消费——更新弹窗新用户延迟闸门的判据源
		registeredAt: "created_at" in account ? account.created_at ?? null : undefined,
		profileAt: Date.now(),
	};
	saveAuth(next);
	upsertAccount(next); // 账户簿资料快照随焐热刷新（切换弹窗里头像/名字新鲜）
}

/** 后台焐热账户簿里**其他账户**的资料快照（2026-10-30 collector_57458d68
 *  「切换账号弹窗显示旧用户名缓存」）：簿快照只在某账户本机登录/焐热/切换
 *  时刷新，主账号会话里别账户在别处（别的设备/网页）改的 username/显示名/
 *  头像永远进不来——切换弹窗打开时逐账户 refreshToken 换临时平台票拉 /me，
 *  就地补进簿（patchAccountProfile：排序/活跃时刻不动）。值有变化才派
 *  AUTH_EVENT（弹窗 useAccounts 订阅着它，列表即时跟随；消费方均幂等重读，
 *  rt-bridge 的登出断流有 loadAuth 空值守卫不受扰）。5min 冷却（profileAt）
 *  + in-flight 互斥防连开弹窗打转；全程静默失败——快照垫用，点击切换时
 *  switchAccount 自会同步强刷（collector_15dec082）。 */
let accountsWarming: Promise<void> | null = null;
export function refreshAccountProfiles(): Promise<void> {
	if (!accountsWarming) {
		accountsWarming = (async () => {
			const me = loadAuth();
			const now = Date.now();
			const targets = readAccounts().filter(
				(a) =>
					!a.readonly &&
					a.uid !== me?.uid &&
					!(a.profileAt && now - a.profileAt < 5 * 60_000),
			);
			let changed = false;
			await Promise.all(
				targets.map(async (entry) => {
					try {
						const s = await platformRefresh(entry.refreshToken, base());
						// 滑动续期（2026-11-25）：服务端 refresh 重签 30d——簿里的
						// token 换新，免验证码切回与下次焐热都用这份；判空兼容旧服务端
						if (s.refreshToken && s.refreshToken !== entry.refreshToken)
							patchAccountToken(entry.uid, s.refreshToken);
						const account = await meAccount(s.platformToken);
						if (!account) return;
						if (
							patchAccountProfile(entry.uid, {
								name: account.name ?? null,
								username: account.username ?? null,
								avatarUrl: account.avatar_url ?? null,
							})
						)
							changed = true;
					} catch {
						/* 网络/会话失败：快照垫用，下次开弹窗再试（点切换仍有 expired 分流） */
					}
				}),
			);
			if (changed) window.dispatchEvent(new Event(AUTH_EVENT));
		})().finally(() => {
			accountsWarming = null;
		});
	}
	return accountsWarming;
}

/** Local auth is already the cross-window profile store. Optimistically change
 * only its language and restore that field on rejection, retaining token refreshes. */
export async function saveLanguage(lang: "zh" | "en" | null): Promise<void> {
	const before = loadAuth();
	const stored = getStoredLocale();
	if (!before || before.readonly) {
		setUILang(lang);
		return;
	}
	const revision = ++languageRevision;
	savingLanguageFor = before.uid;
	saveAuth({ ...before, lang });
	setUILang(lang);
	try {
		await updateProfile({ lang });
	} catch (e) {
		const now = loadAuth();
		if (revision === languageRevision && now?.uid === before.uid && now.lang === lang && getStoredLocale() === lang) {
			saveAuth({ ...now, lang: before.lang });
			setUILang(stored);
		}
		throw e;
	} finally {
		if (revision === languageRevision) {
			languageRevision++;
			savingLanguageFor = undefined;
		}
	}
}

/** 更新个人资料（PUT /v1/platform/me/profile）→ 成功即焐热本地。username
 *  冲突抛「该用户名已被占用」。setupDone（首登资料弹窗完成标记）与
 *  onboardedAt（新人指引完成，账户级——成员 settings 只读）随资料面同端点
 *  写入（2026-10-26 collector_b620918c）。 */
export async function updateProfile(patch: {
	name?: string | null;
	username?: string | null;
	avatarUrl?: string | null;
	lang?: string | null;
	setupDone?: boolean;
	onboardedAt?: number;
}): Promise<void> {
	// 只读身份绝不写库主的平台资料（那会直接改到对方云端）
	if (isReadonly()) throw new Error(tCurrent("session.readOnly"));
	const token = await getValidToken();
	const res = await fetch(relayUrl(`${PLATFORM}/v1/platform/me/profile`), {
		method: "PUT",
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify(patch),
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) {
		// 结构化错误（2026-10-25 错误码契约）：code 稳定 + message 原文（回退）
		throw apiErrorFrom(res.status, await readErrorBody(res));
	}
	// A successful PUT confirms the new value. A failed follow-up read must
	// not undo a confirmed language change.
	if ("lang" in patch && Object.keys(patch).length === 1) {
		const current = loadAuth();
		if (current?.platformToken === token && current.lang === patch.lang) {
			upsertAccount(current);
		}
		return;
	}
	await refreshProfile();
}

/** 刷新中的互斥（并发 getTicket 只触发一次 refresh）。 */
let refreshing: Promise<string> | null = null;

/** 有效平台票（5min 窗内/force 先 refresh；平台明确拒绝 401/403 才清态抛错，
 *  网络类错误保留登录态——旧票未过期垫用，真过期抛瞬时错走既有重试）。 */
export async function getValidToken(force = false): Promise<string> {
	const a = loadAuth();
	if (!a) throw new ApiError(tCurrent("session.signIn"), { code: "NOT_SIGNED_IN" });
	// 只读分享身份（2026-11-20）：授权票**不可 refresh**——有效期内原样用，
	// 到期明确抛「重新输入授权码」（UI 横幅据此提示，不走刷新失败清态）。
	if (a.readonly) {
		if (Date.now() < (a.tokenExp || 0)) return a.platformToken;
		throw new ApiError(tCurrent("session.expired"), { code: "READONLY_EXPIRED" });
	}
	if (!force && Date.now() < a.tokenExp - 5 * 60_000) return a.platformToken;
	if (!refreshing) {
		refreshing = platformRefresh(a.refreshToken, base())
			.then((s) => {
				// 写前重读（2026-11-01 collector_db15e6bb）：刷新的网络窗内可能有
				// 并发 saveAuth（票面角色回写/资料焐热）——以最新态为基线防丢更新；
				// 登出（cur 空）/换号（uid 变）不回写（防复活已退出的旧会话）。
				const cur = loadAuth();
				if (cur && cur.uid === a.uid)
					saveAuth({
						...cur,
						platformToken: s.platformToken,
						tokenExp: jwtExpMs(s.platformToken),
						// 滑动续期回写（2026-11-25 服务端起 refresh 重签 30d）：
						// 判空兼容未部署的旧服务端（旧服务端原样返回同值，回写无害）
						...(s.refreshToken ? { refreshToken: s.refreshToken } : {}),
					});
				logDiag("platform-refresh", "平台票已刷新");
				return s.platformToken;
			})
			.finally(() => {
				refreshing = null;
			});
	}
	try {
		return await refreshing;
	} catch (e) {
		// ⚠️ 区分错误类型（2026-10-25 真机实锤）：SDK 对 HTTP 非 ok 抛
		// `refresh 失败 <status>: …`，网络层（断网/中转不可达/服务端异常无
		// CORS 头——gw 500 即此表象）抛 TypeError。只有平台明确拒绝 401/403
		// （refreshToken 过期/禁用）才是登录态失效；其余一律保留登录态，
		// 别把 30 天会话葬送在一次网络抖动上。
		const msg = e instanceof Error ? e.message : String(e);
		// code 优先（2026-10-25 错误码契约）：AUTH_REFRESH_INVALID / 账号禁用 =
		// 平台明确拒绝；旧服务端没 code，回落「refresh 失败 40x」文本判定
		const code = errorCodeOf(e);
		if (code === "AUTH_REFRESH_INVALID" || code === "AUTH_ACCOUNT_DISABLED" || /^refresh 失败 40[13]/.test(msg)) {
			signOut();
			logDiag("platform-refresh", `失败已清登录态：${msg.slice(0, 120)}`);
			throw new Error(tCurrent("err.AUTH_REQUIRED"));
		}
		// 网络类：refreshToken 未被否决。旧 platformToken 未过 12h（5min 提前
		// 刷新窗内它仍有效）先垫用，调用方无感继续；真过期抛瞬时错，下次调用
		// （重连/重试）再试刷新——网络恢复后自然续上。
		logDiag("platform-refresh", `网络错误保留登录态：${msg.slice(0, 120)}`, "warn");
		if (Date.now() < a.tokenExp) return a.platformToken;
		throw new Error(tCurrent("session.refresh", { msg: msg.slice(0, 80) }));
	}
}

/** 票面角色回写（2026-11-01 collector_7fc3cf72「App 端看不到 Agent 写入条目」
 *  根治）：app-ticket claims（{app, role, uid, …}，服务端 routes-auth 签发）是
 *  数据面角色的**权威源**，而 auth.role 只是 localStorage 记账值——会被
 *  refreshAppRole 的 NOT_A_MEMBER 误判（中转抖动/RegistryDO 瞬时空响应）清空
 *  且此前无自愈路径，role≠admin 时 item-scope 按成员口径把 ownerUid=null 行
 *  （MCP/Agent 代写＋存量迁移，active 占 65%）全部滤掉，直到重新登录才恢复。
 *  每次供票成功就地校准：票面 role ≠ 记账值即回写（saveAuth 派发 AUTH_EVENT，
 *  use-items 的 scopeItems memo 随后继帧重算时读到新值）。竞态守卫：票不是
 *  当前团队的（切团队竞态）不写；uid 对不上（换号/登出竞态）不写；值相同
 *  不写防 AUTH_EVENT 空转。解码失败静默（不拦供票）。 */
function syncRoleFromTicket(ticket: string, appId: string): void {
	try {
		const j = JSON.parse(
			atob(ticket.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
		) as { app?: unknown; role?: unknown; uid?: unknown };
		if (j.app !== appId || appId !== currentAppId()) return;
		const role = typeof j.role === "string" ? j.role : "";
		const cur = loadAuth();
		if (!cur || cur.role === role || j.uid !== cur.uid) return;
		saveAuth({ ...cur, role });
		logDiag("platform-role", `票面角色回写：${role || "(空)"}`);
	} catch {
		/* 票解码失败不拦供票 */
	}
}

/** Boot 自愈·缓存票路径（2026-11-01 collector_db15e6bb 续）：SDK 的 ws 票
 *  持久缓存（`realtime_ticket:<appId>:<url>`，TTL 内冷启动直接复用）会让
 *  boot **完全跳过** appTicket——上条的票面回写在缓存命中时永远不触发，
 *  被误清的 role 持续脏到缓存票过期。数据层 init（realtime.ts 的 initDb，
 *  全端全窗必经）先从缓存票就地校准一次，零网络、赶在订阅首帧前生效；
 *  无缓存/过期/解码失败静默跳过（fresh 取票路径的 sync 兜底）。 */
export function healRoleFromCachedTicket(appId: string = currentAppId()): void {
	try {
		const prefix = `realtime_ticket:${appId}:`;
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i);
			if (!k?.startsWith(prefix)) continue;
			const t = JSON.parse(localStorage.getItem(k) ?? "null") as
				| { ticket?: string; exp?: number }
				| null;
			if (t?.ticket && typeof t.exp === "number" && t.exp > Date.now()) {
				syncRoleFromTicket(t.ticket, appId);
				return;
			}
		}
	} catch {
		/* 缓存票读不出：静默（fresh 取票路径兜底） */
	}
}

/** app 数据票（SDK getTicket / rt-bridge 供票共用；401 竞态强刷重试一次）。
 *  供票是 boot/重连的必经路（WS 连接前置）——两条成功路径都顺手回写票面
 *  角色，被误清的 role 在 init 帧落地前就地自愈（时序：appTicket 回写 →
 *  init 帧到达 → scopeItems memo 重算读新 role → 列表恢复）。 */
export async function appTicket(): Promise<string> {
	const appId = currentAppId();
	const call = (t: string) => platformAppTicket(t, appId, base());
	const sync = (t: string) => {
		syncRoleFromTicket(t, appId);
		return t;
	};
	const first = await getValidToken().then(call).catch(() => null);
	if (first) return sync(first);
	return getValidToken(true).then(call).then(sync);
}

/** 角色随 app 变（成员身份是 per-app 的：同一账号在 A 团队是 owner、在 B
 *  团队可能只是 collaborator 或根本不是成员）。切团队后重取目标 app 的票把
 *  `auth.role`（数据面角色）刷成新团队的——2026-10-28 多租户。appId 显式
 *  传入（切换当场 `collector:app` 可能还没写）。非成员 → 角色清空（admin 面
 *  全部收起，等用户自己决定去留）；网络类失败保留旧值（离线不拦切换）。 */
export async function refreshAppRole(appId: string = currentAppId()): Promise<void> {
	const a = loadAuth();
	if (!a) return;
	try {
		const ticket = await platformAppTicket(await getValidToken(), appId, base());
		const j = JSON.parse(
			atob(ticket.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
		);
		const role = typeof j.role === "string" ? j.role : "";
		const cur = loadAuth(); // 期间可能已登出/换号
		if (!cur || cur.uid !== a.uid || cur.role === role) return;
		saveAuth({ ...cur, role });
		logDiag("platform-role", `团队 ${appId} 角色：${role || "非成员"}`);
	} catch (e) {
		if (errorCodeOf(e) === "NOT_A_MEMBER") {
			const cur = loadAuth();
			if (cur && cur.uid === a.uid) saveAuth({ ...cur, role: "" });
			logDiag("platform-role", `团队 ${appId} 非成员——角色已清空`, "warn");
			return;
		}
		logDiag("platform-role", `角色刷新失败（保留原值）：${String(e).slice(0, 100)}`, "warn");
	}
}

/** gw worker 旁路 API（classify/ask/cos-sign/voice-fix/asr 等）的 Bearer
 *  凭据：平台票（worker 侧验签，2026-10-25 起）；旧密码通道由 worker 兼容
 *  接收（存量包过渡）。dev 兜底 "dev"（gw-server.mjs 无鉴权）。
 *  ⚠️ 裸读不保证新鲜（2026-10-27 collector_89e5ad21「桌面 ASR 连接失败」
 *  根因：桌面数据面走 rt-bridge，连接稳定时可以整天不触发 appTicket→
 *  getValidToken 的懒刷新，12h 平台票过期后所有 gw 消费者拿死票被服务端
 *  403/401）——撞见过期前 60min 的存量票顺手后台强刷一张（fire-and-forget，
 *  不改本次同步返回，下一次调用即见新票；refreshing 互斥 + 10min 冷却防
 *  网络故障期打转）；需要「当次可用」凭据的（WS 子协议无法重试换票）走
 *  gwFreshToken。 */
let gwBgRefreshAt = 0;
export function gwToken(): string {
	if (import.meta.env.DEV) return "dev";
	const a = loadAuth();
	if (a && Date.now() > a.tokenExp - 60 * 60_000 && Date.now() - gwBgRefreshAt > 10 * 60_000) {
		gwBgRefreshAt = Date.now();
		void getValidToken(true).catch(() => {});
	}
	return a?.platformToken ?? "";
}

/** gw 凭据的「当次可用」版：临期/过期先经 getValidToken 刷新（refreshToken
 *  30d 滑动续期），刷新失败/未登录回落存量票（行为同 gwToken——服务端照旧
 *  拒，调用方错误信息不变形）。 */
export async function gwFreshToken(): Promise<string> {
	if (import.meta.env.DEV) return "dev";
	try {
		return await getValidToken();
	} catch {
		return loadAuth()?.platformToken ?? "";
	}
}

/** 免验证码切到账户簿里的另一账户（2026-10-26 collector_f09eac3b）。事务
 *  性：refresh 拿新 session 后**先验 app-ticket 再落态**——非成员/失败不
 *  saveAuth，当前登录与数据连接不动；成功才清旧 ws 票缓存 + 落态 + 落簿。
 *  返回 ticket 由调用方 stageTicket 接力首连（与 login 同模式，本模块不
 *  依赖 realtime 防环）。 */
export type SwitchResult =
	| { ok: true; auth: PlatformAuth; ticket: string }
	| { ok: false; kind: "expired" | "notMember" | "error" };

export async function switchAccount(email: string): Promise<SwitchResult> {
	const entry: AccountEntry | undefined = readAccounts().find(
		(a) => a.email === email.trim().toLowerCase(),
	);
	if (!entry) return { ok: false, kind: "error" };
	let s: Awaited<ReturnType<typeof platformRefresh>>;
	try {
		// 双端点容错与登录门同款（中转不可达换直连兜底）
		try {
			s = await platformRefresh(entry.refreshToken, base());
		} catch {
			s = await platformRefresh(entry.refreshToken, "https://api.realtimedb.pro");
		}
	} catch (e) {
		// 只有平台明确拒绝（refreshToken 过期/禁用）才是该账户会话失效；
		// 网络类错误算瞬时失败（当前登录不动，重试即可）
		const code = errorCodeOf(e);
		const msg = e instanceof Error ? e.message : String(e);
		if (code === "AUTH_REFRESH_INVALID" || code === "AUTH_ACCOUNT_DISABLED" || /^refresh 失败 40[13]/.test(msg))
			return { ok: false, kind: "expired" };
		logDiag("platform-switch", `refresh 失败（网络）：${msg.slice(0, 120)}`, "warn");
		return { ok: false, kind: "error" };
	}
	const auth: PlatformAuth = {
		email: entry.email,
		uid: entry.uid,
		role: "",
		platformRole: "",
		platformToken: s.platformToken,
		refreshToken: s.refreshToken, // 滑动续期：重签的 30d 新票落 auth（下方 upsertAccount 同步落簿）
		tokenExp: jwtExpMs(s.platformToken),
		name: entry.name,
		username: entry.username,
		avatarUrl: entry.avatarUrl,
	};
	let ticket: string;
	try {
		ticket = await platformAppTicket(auth.platformToken, currentAppId(), base());
		const j = JSON.parse(
			atob(ticket.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
		);
		auth.role = typeof j.role === "string" ? j.role : "";
	} catch (e) {
		// 目标账户不是本 app 成员（或票异常）：不落态、不打扰当前会话
		if (errorCodeOf(e) === "NOT_A_MEMBER") return { ok: false, kind: "notMember" };
		logDiag("platform-switch", `app-ticket 失败：${String(e).slice(0, 120)}`);
		return { ok: false, kind: "error" };
	}
	clearTicketCache();
	saveAuth(auth);
	// 当场换数据域（2026-10-27 collector_3bc70d53）：写完 auth 到 reload 之间
	// ~800ms 本窗仍活着——不立即换，这段时间的快照/队列写会落进新账号的域。
	// 随后的 reload 走幂等快路径（scope 已对齐，零搬动）。
	applyAccountScopeNow();
	upsertAccount(auth); // 先落簿（簿快照资料兜底；下方焐热成功会覆盖成新值）
	// 资料焐热**等完再返回**（2026-10-30 collector_15dec082「切过去还显示旧
	// 用户名」）：上方 auth 的资料字段来自账户簿快照——那是目标账户上次在本
	// 机活跃时的旧值（在别处改的 username/显示名不会反映），而调用方拿到结
	// 果就 reload，fire-and-forget 的焐热 fetch 被页面卸载打断，切过去首屏
	// 落在旧资料上。这里同步等 /me 把 auth 资料刷成平台最新（saveAuth 落地 +
	// 簿快照随之刷新），reload 后首屏即新名。3s 超时兜底：断网不拦切换（簿
	// 快照垫用），挂载时的 refreshProfile 兜底链不变。
	await Promise.race([
		refreshProfile().catch(() => {}),
		new Promise<void>((r) => setTimeout(r, 3000)),
	]);
	logDiag("platform-switch", `已切换账户 ${auth.email}`);
	return { ok: true, auth, ticket };
}

// ── 只读分享身份（2026-11-20 账户只读分享）──
/** 落只读身份（授权码登录 / 深链确认共用）：清旧票缓存 → 落态 → **当场**
 *  换数据域（与 switchAccount 同款——写完 auth 到 reload 之间的写会落进新
 *  域）→ 记账户簿（并列可切换）。调用方负责 stageTicket + reload。 */
export function adoptReadonlyAuth(auth: PlatformAuth): void {
	clearTicketCache();
	saveAuth(auth);
	applyAccountScopeNow();
	upsertAccount(auth);
}

/** 切换到账户簿里的只读身份（随时切回）：授权票不可 refresh——过期/服务端
 *  拒绝一律按 expired 返回（UI 提示重新输入授权码）；切前先换一张 app-ticket
 *  验真，失败不落态、当前会话不动（与 switchAccount 事务性同款）。 */
export async function switchToReadonly(uid: string): Promise<SwitchResult> {
	const entry: AccountEntry | undefined = readAccounts().find(
		(a) => a.uid === uid && a.readonly === true
	);
	if (!entry?.token) return { ok: false, kind: "error" };
	if (!entry.expiresAt || Date.now() >= entry.expiresAt)
		return { ok: false, kind: "expired" };
	const auth: PlatformAuth = {
		email: entry.email,
		uid: entry.uid,
		role: "user",
		platformRole: "readonly",
		platformToken: entry.token,
		refreshToken: "",
		tokenExp: entry.expiresAt,
		name: entry.name ?? entry.ownerName ?? null,
		username: null,
		avatarUrl: entry.avatarUrl ?? null,
		readonly: true,
		ownerUid: entry.ownerUid ?? null,
		ownerName: entry.ownerName ?? null,
		ownerAvatarUrl: entry.avatarUrl ?? null,
	};
	let ticket: string;
	try {
		ticket = await platformAppTicket(auth.platformToken, currentAppId(), base());
	} catch (e) {
		const st = errorStatusOf(e);
		const expired =
			st === 401 ||
			st === 403 ||
			errorCodeOf(e) === "AUTH_REQUIRED" ||
			errorCodeOf(e) === "READONLY_EXPIRED";
		logDiag(
			"platform-switch",
			`只读 app-ticket 失败${expired ? "（授权已过期/被拒）" : "（网络）"}：${String(e).slice(0, 120)}`,
			"warn",
		);
		return { ok: false, kind: expired ? "expired" : "error" };
	}
	adoptReadonlyAuth(auth);
	logDiag("platform-switch", `已切到只读身份 ${auth.ownerName ?? auth.uid}`);
	return { ok: true, auth, ticket };
}

// token.txt 文件名沿用（Kotlin 侧 getToken 读该文件，内容无关）；内容从
// 访问密码升级为 platform-auth JSON。

/** 主窗登录后同步登录态给浮层（AndroidApp 时）。**带上当前团队 app id**
 *  （2026-10-28 多租户）：浮层是独立 origin，localStorage 不共享，团队切换
 *  只能经这条原生通道跟随（字段 `appId` 混在 auth JSON 里传，Kotlin 侧零改动
 *  ——它只当字符串搬）。 */
export async function exportAuthToNative(): Promise<void> {
	const raw = localStorage.getItem(KEY);
	if (!raw) return;
	let content = raw;
	try {
		content = JSON.stringify({ ...(JSON.parse(raw) as object), appId: currentAppId() });
	} catch {
		/* 坏 JSON 原样搬（浮层读不出会回落默认团队） */
	}
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("write_cache_flag", { name: "token.txt", content }).catch(() => {});
}

/** 浮层入口 seed：读原生登录态（无 = 从未在主窗登录过）。 */
export function nativeAuth(): PlatformAuth | null {
	const w = window as unknown as { CollectorBridge?: { getToken?: () => string | null } };
	const raw = w.CollectorBridge?.getToken?.();
	if (!raw) return null;
	try {
		const a = JSON.parse(raw) as PlatformAuth;
		return a.platformToken && a.uid ? a : null;
	} catch {
		return null;
	}
}

/** 浮层 seed 用：主窗当前团队（原生通道带过来的 appId；无 = 默认团队）。 */
export function nativeAppId(): string | null {
	const w = window as unknown as { CollectorBridge?: { getToken?: () => string | null } };
	const raw = w.CollectorBridge?.getToken?.();
	if (!raw) return null;
	try {
		const a = JSON.parse(raw) as { appId?: string };
		return a.appId ?? null;
	} catch {
		return null;
	}
}

/** 订阅式登录态/个人资料（2026-10-25 用户资料体系）：saveAuth 变化即重读
 *  （登录/退出/资料保存/refreshProfile 焐热）——品牌个性化 TopBar 与设置
 *  的个人资料块共用；多窗同步走 storage 事件（同一 localStorage）。 */
export function useAuthState(): PlatformAuth | null {
	const [auth, setAuth] = useState(loadAuth);
	useEffect(() => {
		const h = () => setAuth(loadAuth());
		window.addEventListener(AUTH_EVENT, h);
		const s = () => h();
		window.addEventListener("storage", s);
		return () => {
			window.removeEventListener(AUTH_EVENT, h);
			window.removeEventListener("storage", s);
		};
	}, []);
	return auth;
}
