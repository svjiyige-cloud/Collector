// ─── 分享落地页（#/download，2026-10-26 collector_6d23f242「分享功能」）───
// 无需登录的公开下载页：语言跟随访客环境（i18n 检测链，无账号态即系统
// 语言；右上角可手动切换）、设备检测调整下载重心（Android/macOS/Windows；
// 2026-10-27 用户定案「iOS 不部署分发」——部署矩阵 = Windows/macOS/Android/
// Web，iPhone/iPad 主卡改为网页版入口，不再给安装包预告）、下载源国内外
// 双 CDN（geo 自动 + 手动切换，见 lib/landing.ts）。**刻意不 import 数据面
// 重链**（realtime/auth）——lazy chunk 只带纯 React + i18n。
// 版本信息来自同域 /updates/latest.json（与 updater 同源），拉不到就隐藏
//（增强非依赖）；macOS 稳定 DMG 缺产物时 HEAD 探活回落 manifest darwin。
import { CollectorLogo } from "@/components/collector-logo";
import { useEffect, useRef, useState } from "react";
import { AppWindow, Bot, ChevronDown, Globe, Laptop, Loader2, Mic, RefreshCw, Smartphone, Sparkles, Users, Zap } from "lucide-react";
import { setUILang, useLocale, useT } from "@/i18n";
import {
	SITE_URL,
	STABLE_ANDROID,
	STABLE_DMG,
	STABLE_WIN,
	detectCn,
	fetchManifest,
	fetchWinLatest,
	probeStable,
	probeUrl,
	stableUrl,
	winLatestUrl,
	type DlSource,
	type UpdateManifest,
} from "@/lib/landing";
import { isPrerelease } from "@/lib/semver";
import { normalizeCnPunct } from "@/lib/cn-punct";

/** 设备自适应的「重心」：决定主下载卡给谁（windows 2026-10-26 Windows 端） */
function detectDevice(): "android" | "ios" | "macos" | "windows" | "other" {
	const ua = navigator.userAgent;
	if (/android/i.test(ua)) return "android";
	// iPad 桌面 UA（Macintosh + 触点）也算 iOS
	if (/iphone|ipod|ipad/i.test(ua)) return "ios";
	if (/macintosh|mac os x/i.test(ua) && navigator.maxTouchPoints < 2) return "macos";
	if (/windows/i.test(ua)) return "windows";
	return "other";
}

/** 主下载按钮（下载点击是 a 跳转，无 CORS 顾虑；样式对齐 Button lg 档）。
 *  下载态（2026-10-26 collector_27aa48ff「点击的时候应该变成下载态」）：
 *  浏览器对 APK/DMG 静默下载不卸载页面，点击无任何视觉变化被用户报
 *  「没啥反应」——点击即切 spinner +「正在下载…」给出明确反馈。 */
function BigDlButton({ href, icon, label, sub }: { href: string; icon: React.ReactNode; label: string; sub: string }) {
	const { t } = useT();
	const [busy, setBusy] = useState(false);
	return (
		<a
			href={href}
			onClick={() => setBusy(true)}
			className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-primary px-6 text-base font-medium text-primary-foreground transition hover:opacity-90"
		>
			{busy ? <Loader2 className="size-5 shrink-0 animate-spin" /> : icon}
			<span className="flex flex-col items-start leading-tight">
				<span>{busy ? t("landing.dl.downloading") : label}</span>
				<span className="text-[11px] font-normal opacity-70">{sub}</span>
			</span>
		</a>
	);
}

/** 其他平台行（当前设备之外的平台，平铺小下载行） */
function DlRow({ href, icon, name, sub, label }: { href: string; icon: React.ReactNode; name: string; sub?: string; label: string }) {
	return (
		<div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
			<span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground/80">{icon}</span>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm font-medium">{name}</span>
				{sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
			</span>
			<a
				href={href}
				className="shrink-0 rounded-xl border px-4 py-2 text-sm font-medium transition hover:bg-muted"
			>
				{label}
			</a>
		</div>
	);
}

const FEATURES = [
	{ icon: <Zap className="size-4" />, t: "landing.f.quick.t", d: "landing.f.quick.d" },
	{ icon: <RefreshCw className="size-4" />, t: "landing.f.sync.t", d: "landing.f.sync.d" },
	{ icon: <Mic className="size-4" />, t: "landing.f.voice.t", d: "landing.f.voice.d" },
	{ icon: <Users className="size-4" />, t: "landing.f.team.t", d: "landing.f.team.d" },
	{ icon: <Bot className="size-4" />, t: "landing.f.agent.t", d: "landing.f.agent.d" },
	{ icon: <Sparkles className="size-4" />, t: "landing.f.ai.t", d: "landing.f.ai.d" },
] as const;

export function DownloadLanding() {
	const { t } = useT();
	const locale = useLocale();
	const device = useRef(detectDevice()).current;
	// 下载源：geo 自动定（手动切过后不再被 geo 覆盖）；探活/拉 manifest 并行
	const [src, setSrc] = useState<DlSource>("cn");
	const manualSrc = useRef(false);
	const [manifest, setManifest] = useState<UpdateManifest | null>(null);
	const [dmg, setDmg] = useState<"ok" | "missing" | "unknown">("unknown");
	// Windows 单独发布，固定入口的实际版本由 win.json 提供。
	const [winLatest, setWinLatest] = useState<"ok" | "missing" | "unknown">("unknown");
	const [winPtr, setWinPtr] = useState<{ version?: string } | null>(null);

	useEffect(() => {
		void fetchManifest().then((m) => setManifest(m?.version && !isPrerelease(m.version) ? m : null));
		void detectCn().then((cn) => {
			if (!manualSrc.current) setSrc(cn ? "cn" : "global");
		});
	}, []);
	useEffect(() => {
		void probeStable(STABLE_DMG, src).then(setDmg);
	}, [src]);
	useEffect(() => {
		// Windows CI 只发布 COS。海外镜像可能仍是旧安装包。
		void probeUrl(winLatestUrl(STABLE_WIN, "cn")).then(setWinLatest);
		void fetchWinLatest().then(setWinPtr);
	}, []);

	const darwinUrl = manifest?.platforms
		? Object.entries(manifest.platforms).find(([k]) => k.startsWith("darwin"))?.[1]?.url
		: undefined;
	const latestV = manifest?.version;
	const macHref = dmg === "missing" && darwinUrl ? darwinUrl : stableUrl(STABLE_DMG, src);
	const androidHref = stableUrl(STABLE_ANDROID, src);
	const useWinLatest = winLatest === "ok" && winPtr?.version && !isPrerelease(winPtr.version);
	const windowsHref = useWinLatest
		? winLatestUrl(STABLE_WIN, "cn")
		: stableUrl(STABLE_WIN, "cn");
	const winVerSuffix =
		useWinLatest && winPtr.version !== latestV ? ` · v${winPtr.version}` : "";
	const winSub = `${t("landing.dl.windowsSub")}${winVerSuffix}`;
	// 中文标点展示层归一（2026-12-05 collector_1fe3811b）：线上存量 manifest 的
	// notes 半角标点混中文（写侧 release.mjs 已单点归一，此处盖存量）
	const notes = normalizeCnPunct(
		(locale === "zh" ? manifest?.notes : (manifest?.notes_en ?? manifest?.notes)) ?? ""
	);
	const latestDate = manifest?.pub_date;
	const versionText = latestV ? t("landing.version", { v: latestV }) : "";

	return (
		<div className="min-h-svh bg-background text-foreground">
			<main className="mx-auto flex max-w-xl flex-col gap-10 px-6 pb-20 pt-14 sm:pt-20">
				{/* 语言切换（右上角常驻） */}
				<div className="absolute right-5 top-5 flex gap-1 text-xs">
					{(["zh", "en"] as const).map((l) => (
						<button
							key={l}
							type="button"
							lang={l}
							aria-pressed={locale === l}
							onClick={() => setUILang(l)}
							className={`rounded-full px-2.5 py-1 transition ${locale === l ? "bg-foreground font-medium text-background" : "text-muted-foreground hover:bg-muted"}`}
						>
							{l === "zh" ? t("settings.profile.langZh") : t("settings.profile.langEn")}
						</button>
					))}
				</div>

				{/* 标题区 */}
				<header className="flex flex-col items-center gap-4 text-center">
					{/* eslint-disable-next-line @next/next/no-img-element */}
					<CollectorLogo className="size-16" />
					<div>
						<h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Collector</h1>
						<p className="mt-2 text-pretty text-muted-foreground">{t("landing.tagline")}</p>
					</div>
				</header>

				{/* 主下载卡（设备自适应重心）。Android 态不套卡框（2026-10-26
				    collector_27aa48ff「主色按钮外边就不要套那个灰色的框框」）：
				    卡里只有一个主色大按钮，border+bg-card 是纯噪音——iOS 文字
				    说明卡与 macOS 桌面卡保留卡片形态 */}
				<section
					className={
						device === "android" || device === "windows" ? "" : "rounded-3xl border bg-card p-6"
					}
				>
					{device === "ios" ? (
						// 2026-10-27 用户定案「iOS 不部署分发」：iPhone/iPad 不给安装包
						// 预告，直接落到网页版（web 是四端部署矩阵之一）。
						<div className="flex flex-col items-center gap-3 py-3 text-center">
							<Globe className="size-8 text-muted-foreground" />
							<div>
								<p className="font-medium">{t("landing.web.title")}</p>
								<p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{t("landing.web.desc")}</p>
							</div>
							<a
								href={SITE_URL}
								className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-primary px-6 text-base font-medium text-primary-foreground transition hover:opacity-90"
							>
								<Globe className="size-5 shrink-0" />
								{t("landing.web.open")}
							</a>
						</div>
					) : device === "android" ? (
						<BigDlButton
							href={androidHref}
							icon={<Smartphone className="size-5 shrink-0" />}
							label={t("landing.dl.android")}
							sub={t("landing.dl.androidSub")}
						/>
					) : device === "windows" ? (
						<BigDlButton
							href={windowsHref}
							icon={<AppWindow className="size-5 shrink-0" />}
							label={t("landing.dl.windows")}
							sub={winSub}
						/>
					) : (
						// macOS 与其他桌面：主按钮给 macOS（桌面访客默认）
						<div className="flex flex-col items-center gap-2">
							<BigDlButton
								href={macHref}
								icon={<Laptop className="size-5 shrink-0" />}
								label={t("landing.dl.macos")}
								sub={t("landing.dl.macosSub")}
							/>
							{dmg === "ok" && darwinUrl && (
								<a href={darwinUrl} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
									{t("landing.dl.macosAlt")}
								</a>
							)}
						</div>
					)}
				</section>

				{/* 其他平台（主卡之外的平台下载入口，每行独立条件：四种设备态
				    都至少有一行——主卡是谁就不再重复谁） */}
				<section className="flex flex-col gap-3">
					<h2 className="text-sm font-medium text-muted-foreground">{t("landing.other")}</h2>
					{device !== "android" && (
						<DlRow
							href={androidHref}
							icon={<Smartphone className="size-5" />}
							name={t("landing.platform.android")}
							sub={t("landing.dl.androidSub")}
							label={t("landing.dl.get")}
						/>
					)}
					{(device === "android" || device === "ios" || device === "windows") && (
						<DlRow
							href={macHref}
							icon={<Laptop className="size-5" />}
							name={t("landing.platform.macos")}
							sub={t("landing.dl.macosSub")}
							label={t("landing.dl.get")}
						/>
					)}
					{device !== "windows" && (
						<DlRow
							href={windowsHref}
							icon={<AppWindow className="size-5" />}
							name={t("landing.platform.windows")}
							sub={winSub}
							label={t("landing.dl.get")}
						/>
					)}
				</section>

				{/* 特性 */}
				<section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					{FEATURES.map((f) => (
						<div key={f.t} className="flex gap-3 rounded-2xl border bg-card p-4">
							<span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
								{f.icon}
							</span>
							<span>
								<span className="block text-sm font-medium">{t(f.t)}</span>
								<span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{t(f.d)}</span>
							</span>
						</div>
					))}
				</section>

				{/* 版本 + 更新内容 + 源切换 */}
				<footer className="flex flex-col gap-3 text-sm text-muted-foreground">
					{manifest?.version && (
						<p>
							{versionText}
							{latestDate && <span className="ml-1.5 opacity-60">· {latestDate.slice(0, 10)}</span>}
						</p>
					)}
					{/* 折叠用自定义 Chevron（2026-10-27 用户「更新内容后面的折叠图标
					    换一下，现在不好看」）：原生 details 的三角 marker 各浏览器
					    形态不一，隐藏 marker 统一成随展开旋转的箭头 */}
					{notes && (
						<details className="group rounded-2xl border bg-card p-4">
							<summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
								{t("landing.notesTitle")}
								<ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
							</summary>
							<ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-xs leading-relaxed">
								{notes.split("\n").filter(Boolean).slice(0, 6).map((line, i) => (
									<li key={i}>{line.replace(/^[-*]\s*/, "").replace(/\*\*(.+?)\*\*/g, "$1")}</li>
								))}
							</ul>
						</details>
					)}
					<div className="flex items-center justify-between gap-3" title={t("landing.source.hint")}>
						<span className="text-xs">{t("landing.source")}</span>
						<span className="inline-flex rounded-full border p-0.5 text-xs">
							{(["cn", "global"] as const).map((s) => (
								<button
									key={s}
									type="button"
									onClick={() => {
										manualSrc.current = true;
										setSrc(s);
									}}
									className={`rounded-full px-3 py-1 transition ${src === s ? "bg-foreground font-medium text-background" : "text-muted-foreground hover:bg-muted"}`}
								>
									{t(s === "cn" ? "landing.source.cn" : "landing.source.global")}
								</button>
							))}
						</span>
					</div>
				</footer>
			</main>
		</div>
	);
}
