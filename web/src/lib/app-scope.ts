// ─── 当前团队（= 平台 realtime app）抽象（2026-10-28 多租户契约）───
//
// 契约：docs/claude/multi-tenant.md。团队 = 平台 realtime app（独立 DataDO /
// SQLite 物理隔离）；默认团队 `unified-collector` 永久保留、存量数据/邀请/
// MCP/PAT 的现状基线。本模块是**前端唯一**的「当前用哪个 app」出口——
// platform-auth 的 app-ticket、SDK / rt-bridge 建连、成员 API 全读这里。
//
// 切换执行序（铁律，任何入口同序）：
//   1. 暂停写入口（account-scope 的 freeze——本窗随后的快照/镜像写全部停笔）
//   2. 清跨 app **不可重放**的缓存：SDK 写队列 / rt-cache·SWR / 票缓存（弃）
//   3. 写 `collector:app`
//   4. 广播其他窗（桌面 quick 等）+ 全页 reload
//   5. reload 后的 boot（account-scope.applyAccountScopeNow）按 `app+uid`
//      双维度换 live 键空间：旧团队缓存整体停放、目标团队缓存同步还原。
//
// ⚠️ 契约第 3 步（park/restore）刻意**后移到 reload 之后**：reload 是干净态
// 的天然分界，boot 守卫在 main.tsx 首位 import 即执行（任何业务模块读数据
// 之前）——park 用显式 tag 完成，与「当场 park」等价，但少一处（切换当场的
// 内存态 + 随后的 boot）双写路径，杜绝两处口径漂移。第 2 步仍留在当场：
// 队列/票/SWR 一旦被 reload 后的 SDK 读到就会跨 app 重放。
//
// ⚠️ 本模块**不得静态 import platform-auth**（它会拉起 relay→settings→
// realtime 环；app-scope 反过来被它们消费）。角色刷新用动态 import。
// account-scope 是零依赖模块，静态 import 安全。
import {
	clearAppSwitchCaches,
	currentScopeTag,
	freezeForAppSwitch,
	broadcastAccountSwitch,
} from "@/lib/account-scope";

/** 默认团队（存量数据/邀请/MCP/PAT 的现状基线，永久保留）。 */
export const DEFAULT_APP_ID = "unified-collector";
const APP_KEY = "collector:app";
/** app id 形状（与 gw worker 的 `POST /api/ticket` 同口径；不对就回默认，
 *  坏值绝不进请求路径）。 */
const APP_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** 当前团队 app id（localStorage `collector:app`，缺省默认团队）。 */
export function currentAppId(): string {
	try {
		const v = localStorage.getItem(APP_KEY)?.trim();
		return v && APP_ID_RE.test(v) ? v : DEFAULT_APP_ID;
	} catch {
		return DEFAULT_APP_ID;
	}
}

/** 是否停留在默认团队（默认路径零差异的判据；诊断/文案用）。 */
export function isDefaultApp(): boolean {
	return currentAppId() === DEFAULT_APP_ID;
}

/** 团队名能否当 app id（建团队表单与服务端同口径的本地前置校验）。 */
export function validAppId(id: string): boolean {
	return APP_ID_RE.test(id.trim());
}

/** 角色随 app 变（成员身份是 per-app 的）：切换后重取目标 app 的票刷新
 *  `auth.role`——离线/非成员都不拦切换（数据层会给出真实错误），超时即放行。
 *  动态 import 防循环（见文件头）。 */
async function refreshRoleForApp(appId: string): Promise<void> {
	try {
		const m = await import("@/lib/platform-auth");
		await Promise.race([
			m.refreshAppRole(appId),
			new Promise<void>((r) => setTimeout(r, 2500)),
		]);
	} catch {
		/* 非成员/离线/超时：保留旧角色，切换照常进行 */
	}
}

/**
 * 切到目标团队：执行序见文件头。返回是否真的切了（同团队 = no-op）。
 * 本函数**不 reject**（切换失败也要把用户放回可用状态；app id 非法直接
 * 返回 false）。调用方（团队面板）负责确认弹窗与失败提示。
 */
export async function setCurrentApp(next: string): Promise<boolean> {
	const app = next.trim();
	if (!APP_ID_RE.test(app) || app === currentAppId()) return false;
	// 1. 暂停写入口（本窗此后一切账号数据写停笔，直到 reload 重建）
	freezeForAppSwitch();
	// 2. 清跨 app 不可重放的缓存（写队列弃、票弃、SWR 整库弃）
	clearAppSwitchCaches();
	// 3. 角色随 app 变（best-effort；在写 collector:app 前用显式 appId 取票，
	//    避免读到尚未切换的 currentAppId）
	await refreshRoleForApp(app);
	// 4. 写 app id → 5. 广播其他窗 + 全页 reload（数据域换空间在 boot 完成）
	try {
		localStorage.setItem(APP_KEY, app);
	} catch {
		/* 隐私模式：写不进就切不了——恢复写入口并放弃 */
		return false;
	}
	broadcastAccountSwitch();
	location.reload();
	return true;
}

/** 当前数据域 tag（`<appId>/<uid>`；未登录 null）——本模块只透出，实际
 *  口径在 account-scope（idbKey / 停放区都吃它）。 */
export { currentScopeTag };

// ─── 切团队后的落地提示（跨 reload 的一次性记事）───
// 登录门可能替用户自动切入他唯一有权限的团队（被邀进新团队、本团队还不是
// 成员——否则他进不了主界面也无处去设置里换）。切换会 reload 打断 toast，
// 所以把要说的话先落盘，由 App 挂载时弹出。
const SWITCH_NOTE_KEY = "collector:app-switch-note";

/** 记下「切到了这些团队」（App 挂载时取走并提示）。 */
export function writeSwitchNotice(appIds: string[]): void {
	try {
		localStorage.setItem(SWITCH_NOTE_KEY, JSON.stringify(appIds));
	} catch {
		/* 隐私模式：不提示也不影响切换 */
	}
}

/** 取走并清除切换提示（无 = null）。 */
export function takeSwitchNotice(): string[] | null {
	try {
		const raw = localStorage.getItem(SWITCH_NOTE_KEY);
		if (!raw) return null;
		localStorage.removeItem(SWITCH_NOTE_KEY);
		const ids = JSON.parse(raw) as unknown;
		return Array.isArray(ids) && ids.every((x) => typeof x === "string")
			? (ids as string[])
			: null;
	} catch {
		return null;
	}
}
