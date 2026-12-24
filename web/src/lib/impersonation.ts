// ─── admin 代理会话（2026-11-08 用户定案调试入口：admin 以成员身份直登
//     一个 Collector 实例亲自操作）───
// 本模块必须在 main.tsx 的**首个 import**（ESM 执行顺序 = 靠前模块先跑，
// 抢在任何依赖 localStorage 的模块加载前完成沙箱化）。
//
// 形态：admin 经「请求 → 成员点横幅同意（30 分钟）」拿到成员的短期平台票，
// 开新窗口 `#imp=<platformToken>` —— 本窗口：
//  1. localStorage 整体替换为 sessionStorage（窗口/tab 天然隔离：主窗登录态、
//     SDK 票缓存 realtime_ticket:*、本地偏好全部不受污染；代理窗自身刷新
//     sessionStorage 保留、代理态延续）。SDK/偏好层无感——读写还是
//     localStorage API，落点已是本窗沙箱。
//  2. 代理票 JWT 自解码（uid/email/exp）存沙箱 `collector:imp`；
//     loadAuth 读到它即以成员身份跑全链（换 app 票 → WS → 数据面 uid）。
//  3. 票期 ≤ 授权窗（30 分钟）；过期自动清、UI 显示剩余时间与退出。
//
// 判定「本窗是代理窗」：URL hash `#imp=`（首次）或沙箱内已有 imp 键（刷新）
// ——主窗（无 hash 且沙箱里无 imp）永不进入代理态。桌面多窗 WKWebView 的
// sessionStorage 隔离性由开窗 label 前缀 imp- 双保险（Rust 侧 open_imp_window）。
const IMP_KEY = "collector:imp";

export interface Impersonation {
	token: string;
	uid: string;
	email: string;
	until: number;
}

/** JWT payload 自解码（不验签——消费端服务端验；解析失败 null）。 */
function jwtPayload(s: string): Record<string, unknown> | null {
	try {
		const p = s.split(".")[1];
		if (!p) return null;
		return JSON.parse(atob(p.replaceAll("-", "+").replaceAll("_", "/")));
	} catch {
		return null;
	}
}

// ── 读点缓存（2026-12-08 collector_831fa938 输入卡顿 profile 实锤）──
// impersonationOf 排在 loadAuth 缓存**之前**（loadAuth 开头即调），而
// myUid/isAdmin 每行每渲都会走到 loadAuth——13s 采样 11.9 万次裸
// getItem+JSON.parse（「下一步指令」/编辑 sheet 打字期间的全树重渲被它
// 顶起 long task）。同串零 parse（loadAuth 的 authRawCache 同款）：串变
// （exitImpersonation removeItem / hash 注入写入）下次读自动重 parse；
// until 过期判定留在缓存外逐调求值（缓存的是对象，不是「有效」结论）。
let impRawCache: string | null = null;
let impValCache: Impersonation | null = null;

/** 本窗是否代理窗（hash 注入或沙箱内已有未过期 imp）。 */
function impFromHashOrSandbox(): Impersonation | null {
	const m = typeof location !== "undefined" ? location.hash.match(/^#imp=(.+)$/) : null;
	const raw = (() => {
		try {
			return sessionStorage.getItem(IMP_KEY);
		} catch {
			return null;
		}
	})();
	if (!m?.[1] && raw === impRawCache) return impValCache;
	let imp: Impersonation | null = raw ? (JSON.parse(raw) as Impersonation) : null;
	if (m?.[1]) {
		const p = jwtPayload(m[1]);
		if (p && typeof p.uid === "string" && typeof p.email === "string" && typeof p.exp === "number") {
			imp = { token: m[1], uid: p.uid, email: p.email, until: p.exp * 1000 };
			try {
				sessionStorage.setItem(IMP_KEY, JSON.stringify(imp));
			} catch {
				/* 隐私模式：内存态仍可用（本窗变量兜底见下） */
			}
		}
	}
	// 写回缓存（hash 分支可能刚 setItem：raw 串已变，以最新串为准）
	impRawCache = raw;
	impValCache = imp;
	return imp && imp.until > Date.now() ? imp : null;
}

/** 启动注入 + 沙箱化（main.tsx 首个 import 的模块顶执行，见文件头）。 */
const bootImp = impFromHashOrSandbox();
if (bootImp) {
	// 清 hash（防分享/刷新把票暴露在地址栏）
	try {
		history.replaceState(null, "", location.pathname + location.search);
	} catch {
		/* 某些嵌入环境禁 replaceState：hash 留着无功能影响 */
	}
	// localStorage → sessionStorage 沙箱（defineProperty 覆写 getter；后续所有
	// 模块拿到的 localStorage 即本窗沙箱）
	try {
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			get: () => sessionStorage,
		});
	} catch {
		/* 覆写失败（极端环境）：代理仍可用（imp 键在 sessionStorage、读链兜底） */
	}
}

/** 当前代理会话（未在代理窗/已过期 → null）。 */
export function impersonationOf(): Impersonation | null {
	const imp = impFromHashOrSandbox();
	return imp;
}

/** 退出代理（清沙箱 imp 键并整页重载回登录门）。 */
export function exitImpersonation(): void {
	try {
		sessionStorage.removeItem(IMP_KEY);
	} catch {
		/* ignore */
	}
	location.reload();
}
