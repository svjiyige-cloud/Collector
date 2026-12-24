/**
 * 分享落地页基础设施（2026-10-26 collector_6d23f242「分享功能」）。
 *
 * 落地页 = 站内 hash 路由 `#/download`（无需登录的公开页，features/download/
 * DownloadLanding.tsx；app 内 WebView 的 origin 不是站点域，链接必须用显式
 * 常量拼）。下载源双 CDN（发版脚本 desktop/scripts/lib/upload.mjs 的稳定
 * 入口 `downloads/latest/`，两端同 key 镜像、永远指向最新版）：国内走腾讯
 * 云 COS（南京直连），国外走 R2（api.realtimedb.pro 文件桶）——地理判定由
 * worker-site 的 `/api/geo`（CF request.cf.country）给出，拉不到按浏览器
 * 语言兜底（zh 系 → 国内源）。
 */
/** 站点公开 URL（worker-site 静态站） */
export const SITE_URL = "https://collector.instantdb.pro";
/** 分享落地页（hash 路由，与 #/quick 同款分流） */
export const LANDING_URL = `${SITE_URL}/#/download`;

// 双 CDN 稳定下载入口（与 upload.mjs 的 DOWNLOADS_PREFIX 对应——改名要两处同步）
const COS_BASE =
	"https://image-bed-1315938829.cos.ap-nanjing.myqcloud.com/unified-collector";
const COS_DL = `${COS_BASE}/downloads/latest`;
const R2_BASE = "https://api.realtimedb.pro/files/unified-collector";
const R2_DL = `${R2_BASE}/downloads/latest`;

/** 稳定入口产物名（与 release.mjs 的 stableName 对应） */
export const STABLE_ANDROID = "collector-android.apk";
export const STABLE_DMG = "Collector.dmg";
/** Windows 安装包稳定入口（NSIS 安装器，与 release-windows.mjs 的
 *  stableName 对应） */
export const STABLE_WIN = "Collector-setup.exe";
/** Windows 固定下载入口目录（2026-11-02 collector_6e7d1a87「Windows 下载
 *  not found」）：downloads/latest/ 只随正式版推进（Windows 全是 beta 发版
 *  稳定入口从未推进），manifest 的 windows 条目又被后续 mac 发版按版本门控
 *  丢弃、版本化目录只保留最近 2 版——Windows 发版间隔长于 mac 轮换时
 *  落地页三条链接全塌。此固定入口每次 Windows 发版（beta 也）覆盖推进，
 *  不在 updates/<v>/ 清理口径内永不被清，是落地页 Windows 卡的权威回源。 */
export const WIN_LATEST_DIR = "downloads/win-latest";
/** win-latest 目录里的版本指针（release-windows.mjs 写，落地页显示版本用） */
export type WinLatestPtr = { version?: string; at?: string; file?: string };

/** 下载源（落地页可手动切换） */
export type DlSource = "cn" | "global";

/** 双源稳定下载 URL（cn = 腾讯云 COS，global = R2） */
export function stableUrl(file: string, src: DlSource): string {
	return `${src === "cn" ? COS_DL : R2_DL}/${file}`;
}

/** Windows 固定入口产物 URL（双源；见 WIN_LATEST_DIR 注释） */
export function winLatestUrl(file: string, src: DlSource): string {
	return `${src === "cn" ? COS_BASE : R2_BASE}/${WIN_LATEST_DIR}/${file}`;
}

/** 探活结果（HEAD）：ok = 有产物；missing = 404；unknown = 请求没成
 *  （R2 域 CORS 不通时 reject——当作可用，点了才知道） */
export type ProbeState = "ok" | "missing" | "unknown";

/** 任意下载 URL 探活（HEAD） */
export async function probeUrl(url: string): Promise<ProbeState> {
	try {
		const r = await fetch(url, {
			method: "HEAD",
			cache: "no-store",
		});
		return r.ok ? "ok" : "missing";
	} catch {
		return "unknown";
	}
}

/**
 * 稳定入口探活（HEAD）：发版只有 APK 没有 DMG 的版本稳定 dmg 会 404
 *（release.mjs 对缺失 DMG 只打日志不阻断），落地页据此回落 manifest 的
 * darwin 产物（tar.gz）。
 */
export async function probeStable(
	file: string,
	src: DlSource
): Promise<ProbeState> {
	return probeUrl(stableUrl(file, src));
}

/**
 * 地理判定（下载源自动选择）：`/api/geo` 由 worker-site 按 CF
 * request.cf.country === "CN" 应答；拉不到（dev 无路由 / 中转路径）按
 * 浏览器语言兜底。
 */
export async function detectCn(): Promise<boolean> {
	try {
		const r = await fetch("/api/geo", { cache: "no-store" });
		if (r.ok) return Boolean((await r.json())?.cn);
	} catch {
		// dev 或网关未部署该路由
	}
	return /^zh\b/i.test(navigator.language);
}

/** 复制分享链接（设置页脚「分享 Collector」行；toast 反馈由调用方做 i18n） */
export async function copyShareLink(): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(LANDING_URL);
		return true;
	} catch {
		return false;
	}
}

/** manifest 形状（同域 /updates/latest.json，与 updater 同源公开可读） */
export type UpdateManifest = {
	version?: string;
	notes?: string;
	notes_en?: string;
	pub_date?: string;
	platforms?: Record<string, { url?: string } | undefined>;
};

/** 拉最新 manifest（失败静默 null——落地页版本信息是增强不是依赖） */
export async function fetchManifest(): Promise<UpdateManifest | null> {
	try {
		const r = await fetch("/updates/latest.json", { cache: "no-store" });
		if (!r.ok) return null;
		return (await r.json()) as UpdateManifest;
	} catch {
		return null;
	}
}

/** Windows 固定入口的版本指针（`downloads/win-latest/win.json`，直连 COS
 *  公 URL；失败静默 null——落地页回落只按探活给直链） */
export async function fetchWinLatest(): Promise<WinLatestPtr | null> {
	try {
		const r = await fetch(`${COS_BASE}/${WIN_LATEST_DIR}/win.json`, { cache: "no-store" });
		if (!r.ok) return null;
		return (await r.json()) as WinLatestPtr;
	} catch {
		return null;
	}
}
