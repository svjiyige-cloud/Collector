/**
 * 站点 favicon URL 构建（admin / dash / 共享 SiteCard 复用）。
 *
 * 默认 Google s2（覆盖最全，且 `icons.duckduckgo.com` 常被 uBlock / AdGuard
 * 等广告拦截器拦截——admin 站点管理图标加载不出的根因正是它；Google s2
 * 不被拦）。`<img>` 跨域加载不受 CORS 限制，SPA 可直接打 Google，无需
 * 服务端代理；个别仍加载失败的，由 SiteLogo 的 onError → 首字母兜底。
 *
 * dash 另有 `/api/favicon` 服务端代理（SSRF 校验 + 30 天缓存 + fallback 链），
 * 内部也调 `faviconSources`。
 *
 * 特殊站覆盖（更优源 + 纯白 logo 反色等主题适配）双层来源：
 * 1. 代码内置默认：`@unified-service/config/logo-overrides`（MCP 产品 logo 同源取值）
 * 2. 运行时覆盖：InstantDB logoOverrides 表（admin 后台实时编辑，免构建）——
 *    客户端全局订阅（useLogoOverrideSync）注入本模块，命中即整体覆盖内置同名条目
 * 日常修正优先走 admin 后台；内置表只留长期稳定条目。
 */
import {
	LOGO_OVERRIDES,
	type LogoOverride,
} from "@unified-service/config/logo-overrides";

/** Google s2 支持的尺寸；按渲染像素 × 2（retina）取最近一档。 */
export type FaviconSize = 16 | 32 | 64 | 128 | 256;

/**
 * 运行时覆盖层（admin 后台实时编辑，免重新构建）：
 * InstantDB logoOverrides 表 → 客户端全局订阅（useLogoOverrideSync）→ setRuntimeLogoOverrides 注入。
 * 语义：命中 domain 即**整体**覆盖内置 LOGO_OVERRIDES 同名条目（filterClass 不继承，
 * 避免「内置 invert 但 runtime 换了彩色 logo 仍被反色」）；值为 null = 禁用该域
 * 一切覆盖（含内置），回退 Google s2。模块级同步缓存，favicon 链全部消费点零改动生效。
 */
let runtimeLogoOverrides: Record<string, LogoOverride | null> = {};

/** runtime 层序列化快照（订阅每轮重发同值时跳过 bump，防无谓重渲染） */
let runtimeLogoOverridesJson = "{}";
let runtimeLogoOverridesVersion = 0;
const runtimeLogoOverridesListeners = new Set<() => void>();

/** 订阅 runtime 覆盖层变化（useSyncExternalStore 订阅端） */
export function subscribeRuntimeLogoOverrides(cb: () => void): () => void {
	runtimeLogoOverridesListeners.add(cb);
	return () => {
		runtimeLogoOverridesListeners.delete(cb);
	};
}

/** runtime 层版本快照（useSyncExternalStore getSnapshot 端） */
export function getRuntimeLogoOverridesVersion(): number {
	return runtimeLogoOverridesVersion;
}

/** 订阅注入专用（packages/ui use-logo-overrides.ts）；传空对象 = 清回内置默认 */
export function setRuntimeLogoOverrides(
	map: Record<string, LogoOverride | null>
): void {
	const json = JSON.stringify(map);
	if (json === runtimeLogoOverridesJson) return;
	runtimeLogoOverridesJson = json;
	runtimeLogoOverrides = map;
	runtimeLogoOverridesVersion++;
	for (const cb of runtimeLogoOverridesListeners) cb();
}

/**
 * runtime 覆盖直连 favicon URL（仅 InstantDB 运行时层命中的域）：
 * admin 实时改的覆盖只有客户端订阅可见——dash 的 /api/favicon 代理在服务端
 * 读不到 runtime 层（模块态为空、官方库无凭据服务端查询），命中域必须绕开
 * 代理直连，否则「保存成功但永远无效」（libraries.dev 2026-11-06 实锤）。
 * 值为 null（显式禁用覆盖）时回 Google s2 直连（走代理会落回内置表，语义反了）；
 * runtime 层无条目返回 undefined——调用方走自己的默认源（代理 / 内置）。
 */
export function runtimeOverrideUrl(
	domain: string,
	size: FaviconSize = 256
): string | undefined {
	if (!(domain in runtimeLogoOverrides)) return;
	const override = runtimeLogoOverrides[domain];
	return (
		override?.url ??
		`https://www.google.com/s2/favicons?domain=${domain}&sz=${size}`
	);
}

/** domain → 生效覆盖（runtime 优先于内置；禁用/无条目 = undefined） */
function mergedOverride(domain: string): LogoOverride | undefined {
	if (domain in runtimeLogoOverrides)
		return runtimeLogoOverrides[domain] ?? undefined;
	return LOGO_OVERRIDES[domain];
}

/**
 * 从 sourceUrl（可能是 `https://pro.magicui.design`、`pro.magicui.design`
 * 或带 path 的 URL）提取干净 hostname：去 scheme、去 path、去前缀 `www.`。
 */
export function extractDomain(sourceUrlOrDomain: string): string {
	const raw = (sourceUrlOrDomain ?? "").trim();
	if (!raw) return "";
	const withScheme = /^https?:\/\//.test(raw) ? raw : `https://${raw}`;
	try {
		return new URL(withScheme).hostname.replace(/^www\./, "");
	} catch {
		return (raw.replace(/^https?:\/\//, "").split("/")[0] ?? "").replace(
			/^www\./,
			""
		);
	}
}

/**
 * 规范化 url 用于 `<a href>`：缺协议时补 `https://`，已有协议保留。
 *
 * 跟 {@link extractDomain} 的协议补全同源，但保留完整 url（含 path）而非只取 hostname——
 * 否则无协议的 "reui.io" 会被浏览器当相对路径，拼到当前域名下（如 dash.collectui.pro/reui.io）。
 * 展示名/favicon 走 extractDomain 内部补协议故不受影响，只有 href 需显式补。
 */
export function normalizeUrl(url: string): string {
	const trimmed = (url ?? "").trim();
	if (!trimmed) return trimmed;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return `https://${trimmed}`;
}

/**
 * 站点 favicon 候选源列表（有序：override 优先，失败回退 Google）。
 * 服务端代理遍历此列表做 fallback；客户端 `<img>` 只取 `buildFaviconUrl`（首选源）。
 * override 取 mergedOverride（runtime 优先于内置，见 setRuntimeLogoOverrides）。
 */
export function faviconSources(
	domain: string,
	size: FaviconSize = 64
): string[] {
	if (!domain) return [];
	const google = `https://www.google.com/s2/favicons?domain=${domain}&sz=${size}`;
	const override = mergedOverride(domain)?.url;
	return override ? [override, google] : [google];
}

/**
 * 站点 favicon URL（取首选源）。`domain` 应为干净 hostname（用 `extractDomain` 提取）。
 * `size` 按渲染像素选；空 domain 返回空串，由调用方触发首字母 fallback。
 */
export function buildFaviconUrl(
	domain: string,
	size: FaviconSize = 64
): string {
	return faviconSources(domain, size)[0] ?? "";
}

/** 从 favicon img `src` 反推 domain：代理 / Google s2 取 `domain=` query param，直接 URL 取 hostname。 */
function domainFromSrc(src?: string): string | undefined {
	if (!src) return;
	const q = src.match(/[?&]domain=([^&]+)/);
	if (q) return decodeURIComponent(q[1]!).replace(/^www\./, "");
	return extractDomain(src) || undefined;
}

/**
 * 特殊站 logo 的主题适配 filter className（如纯白 logo 的 `invert dark:invert-0`：
 * 浅色反黑可见、暗色还原白；单色自适应 mark 的 `[color-scheme:light] dark:invert`——
 * 钉死 SVG 内部色板为浅色恒渲原始黑，浅色零滤镜原样、暗色反白。勿靠 SVG 内嵌
 * prefers-color-scheme：<img> 里跟系统色板不跟页面 .dark class，Safari 干脆不应用）。
 * ⚠️ filterClass 字面量只在 Tailwind 扫描路径内才生成 CSS——packages/config 不在各 app
 * 的 @source 里，本注释里的字面量（invert dark:invert-0 / [color-scheme:light] dark:invert）
 * 是**保生成的载体**，删改前先确认消费 app 的 CSS 里已有对应类。
 * 数据取 mergedOverride（runtime 优先于内置，见 setRuntimeLogoOverrides）；非命中站返回空串（无副作用）。
 * 优先用调用方已有的 `domain`，否则从 `src` 反推——覆盖只传 `src`（如 `/api/favicon` 代理 URL）的消费点。
 */
export function faviconFilterClass(src?: string, domain?: string): string {
	// 调用方传的 domain 可能带 www 前缀（如 `new URL(sourceUrl).hostname`），与
	// domainFromSrc / LOGO_OVERRIDES 的裸域口径不一致会导致精确匹配失效
	// （aura 白 logo 漏加 invert，浅色下隐形），故这里统一归一化去 www。
	const d = ((domain || domainFromSrc(src)) ?? "").replace(/^www\./, "");
	return mergedOverride(d)?.filterClass ?? "";
}

/** `invert` / `dark:invert` / `dark:invert-0` … 的主题两档（浅色档 ""、暗色档 "dark:"） */
const INVERT_TOKEN = /^(dark:)?invert(-0)?$/;

/**
 * 反相表面上的同款滤镜：把 invert 的浅/暗两档**整体取反**（其余 token 原样保留）。
 *
 * 用于底色明暗与页面相反的容器——如选中态 `bg-primary` 的 chip：暗色页里是近白底、
 * 浅色页里是近黑底。普通 `dark:invert` 的 logo 反色后恰好与这种底同色，直接吞掉
 * （镜像维护日志站点筛选 chip 选中 threeui → 白 logo 落白底，2026-10-22 实报）。
 * 无任何 invert token（彩色 logo / 无滤镜）时原样返回，不会给本色 logo 强加反色。
 */
export function flipFilterInvert(filterClass: string): string {
	const tokens = filterClass.split(/\s+/).filter(Boolean);
	const theme = { light: false, dark: false };
	const kept: string[] = [];
	let hasInvert = false;
	for (const t of tokens) {
		const m = t.match(INVERT_TOKEN);
		if (!m) {
			kept.push(t);
			continue;
		}
		hasInvert = true;
		theme[m[1] ? "dark" : "light"] = m[2] !== "-0";
	}
	if (!hasInvert) return filterClass;
	// 基础档 `invert` 是**无条件**生效的，暗色要单独抵消（`dark:invert-0`）——
	// 这正是 aura 那条 `invert dark:invert-0` 的由来，翻转时必须成对生成，缺一则
	// 暗色页仍被反成白（白 logo 落白底）
	if (!theme.light) {
		kept.push("invert");
		if (theme.dark) kept.push("dark:invert-0");
	} else if (!theme.dark) {
		kept.push("dark:invert");
	}
	return kept.join(" ");
}
