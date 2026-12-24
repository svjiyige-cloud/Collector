import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@unified-service/ui/components/tooltip";
import {
	buildFaviconUrl,
	extractDomain,
	faviconFilterClass,
	getRuntimeLogoOverridesVersion,
	runtimeOverrideUrl,
	subscribeRuntimeLogoOverrides,
} from "@unified-service/ui/lib/favicon";
import { ArrowUpRight, ExternalLink, Sparkles } from "lucide-react";
import type React from "react";
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { OverflowBadgeRow } from "./overflow-badge-row";
import { RepoBadge } from "./repo-badge";
import {
	SiteCardContentTags,
	SiteCardScopes,
} from "./site-card-badge-rows";
import {
	hintClearListeners,
	isRealPointerMove,
	SiteStatusBadge,
	watchDialogLifecycle,
} from "./site-card-parts";
import { isBlackFavicon } from "./site-logo";

export { SiteStatusBadge } from "./site-card-parts";

export interface SiteCardData {
	basicUrl?: string;
	id: string;
	name: string;
	sourceUrl: string;
	status?: string;
	statusMessage?: string;
}

interface SiteCardLabels {
	/** 徽标行展开态圈圈提示（收起） */
	collapseRepos?: string;
	mirrorHint?: (name: string) => string;
	/** 徽标行 +N 圈圈 hover 提示（溢出收纳展开用） */
	moreRepos?: (count: number) => string;
	officialBasic?: (name: string) => string;
	officialPro?: (name: string) => string;
	officialSite?: (name: string) => string;
	statusActive?: string;
	statusBanned?: string;
	statusDebug?: string;
	statusPaused?: string;
	statusRepairing?: string;
	visitRepo?: (label: string) => string;
}

interface SiteCardProps {
	actions?: React.ReactNode | HintFn;
	children?: React.ReactNode | HintFn;
	className?: string;
	/** 内容标签（站点内容分类徽章，2026-11-16）：区分「这个站主要卖什么」
	 *  （组件/区块/模板/图标/插画/动效/3D…），不点开网站即可辨别；调用方按
	 *  locale 选好语言数组传入。最多展示 4 个，其余折叠为 +N（title 列全量） */
	contentTags?: string[];
	/** 站内下载行仓库列表（老用户非镜像仓库；分行显示在 GitHub 徽标行下方），
	 *  逐仓库经 repoBadgeOverride 渲染下载徽标；undefined = 不渲染该行 */
	downloadRepos?: string[];
	faviconUrlBuilder?: (domain: string) => string;
	/** 隐藏状态徽章（locked 卡多为「正常」全绿，冗余；user-dashboard 其他站点区用） */
	hideStatusBadge?: boolean;
	/** 覆盖卡片本体 hover 时的默认胶囊提示（默认「前往 XX 镜像」）；如 CLI & MCP 站点引导 MCP 入口 */
	hoverHint?: string;
	/** cursor-pointer + spotlight + translate-y (user-dashboard clickable cards) */
	interactive?: boolean;
	invitedRepos?: Set<string>;
	/** i18n labels：覆盖内部 hover 提示（官方站/访问仓库/镜像）。调用方传 t()。 */
	labels?: SiteCardLabels;
	/** muted-dashed border for non-interactive active cards (user-dashboard locked sites) */
	muted?: boolean;
	/** 自定义标签插槽（scopes 徽章行下方独立行，2026-11-12 移位）：如用户自定义
	 *  tag 徽章——不进头部与状态徽章同排（调用方自管样式/截断 title） */
	nameExtra?: React.ReactNode;
	/** 自定义说明插槽（scopes 行下方与 nameExtra 同行）：muted 单行截断 */
	nameSubtitle?: React.ReactNode;
	/** 上新标识（右上角常驻小徽章，与 hover 胶囊同位互斥）：卡片 hover 时徽章淡出、
	 *  胶囊淡入且默认文案切换为 hint（上新库名，调用方拼好 i18n 文案）——
	 *  交叉位移动画过渡；undefined/空 = 不渲染（2026-11-07 super 推新库场景） */
	newBadge?: { hint: string; text: string };
	onClick?: () => void;
	onFaviconError?: () => void;
	/** 官网链接（Pro/Basic/单链接）被点击时触发；不拦截跳转（新标签照常打开） */
	onOfficialLinkClick?: () => void;
	/** 逐仓库下载徽标渲染（下载行专用）：返回 null 跳过该仓库 */
	repoBadgeOverride?: (
		repo: string,
		label: string,
		hintOn: (text: string) => HintHandlers
	) => React.ReactNode | null;
	/** 仓库稳定展示名（repoReleases.displayName 口径）：徽标/Hover 文案优先走它，
	 *  缺省回落仓库名 name 段——快照仓改名不影响用户侧文案（实际仓名进弹窗） */
	repoLabel?: (repo: string) => string | undefined;
	repos?: string[];
	/** GitHub 徽标行逐仓更新装饰（新用户「已加入的仓有更新」红点）：返回非 null =
	 *  亮红点 + hint 覆盖 hover 胶囊 + onSelect 拦截跳转（弹更新弹窗）；null = 默认行为。
	 *  undefined = 整行不启用（老用户走下载徽标行）。hasUpdate 可置 false 只保留交互
	 *  （「隐藏更新红点」设置：藏红点、弹窗行为保留，与下载徽标同口径）。
	 *  keepHref = 不拦截默认跳转（anchor 照常开新标签），onSelect 仅伴飞（如已看过
	 *  当前版本时的 toast 说明）；hint 可省略 → 回落默认「访问仓库」文案 */
	repoUpdate?: (
		repo: string,
		label: string
	) => {
		hasUpdate: boolean;
		hint?: string;
		keepHref?: boolean;
		onSelect: () => void;
	} | null;
	scopes?: string[];
	site: SiteCardData;
	/** 状态徽章右侧插槽（如订阅时长 badge；user-dashboard 购买型授权用） */
	statusExtra?: React.ReactNode;
}

type HintHandlers = {
	/** 事件可选：调用方（repoBadgeOverride 等）常把 handler 直接展开到元素上，
	 *  少数封装点会自行调用而不传事件——不传时按真实 hover 处理（向后兼容） */
	onMouseEnter: (e?: React.MouseEvent) => void;
	onMouseLeave: (e?: React.MouseEvent) => void;
};
const noopHint = (): HintHandlers => ({
	onMouseEnter: () => {},
	onMouseLeave: () => {},
});
type HintFn = (hintOn: (text: string) => HintHandlers) => React.ReactNode;

export function SiteCard({
	site,
	actions,
	scopes,
	repos,
	children,
	className,
	contentTags,
	invitedRepos,
	onClick,
	onOfficialLinkClick,
	onFaviconError,
	repoBadgeOverride,
	repoLabel,
	repoUpdate,
	downloadRepos,
	interactive = false,
	muted = false,
	newBadge,
	faviconUrlBuilder,
	hoverHint,
	labels,
	statusExtra,
	hideStatusBadge,
	nameExtra,
	nameSubtitle,
}: SiteCardProps) {
	const ref = useRef<HTMLDivElement>(null);
	const [imgError, setImgError] = useState(false);
	const [imgLoaded, setImgLoaded] = useState(false);
	const faviconImgRef = useRef<HTMLImageElement | null>(null);
	// img 缓存命中时 React 合成 onLoad 可能被错过（SiteLogo 同款兜底）：卡片
	// 被瀑布流重排跨列卸载重挂后，已看过的 favicon 从缓存同步解码，若不
	// 补设 loaded 会重播 shimmer 占位 + 300ms 二次淡入（2026-11-04 用户报
	// 「图标闪一下」）。useLayoutEffect 在 paint 前补设，shimmer 不闪帧。
	useLayoutEffect(() => {
		const el = faviconImgRef.current;
		if (el?.complete && el.naturalWidth > 0) setImgLoaded(true);
	}, []);
	const faviconDomain = extractDomain(site.sourceUrl);
	// runtime 覆盖层是模块态（无响应性）：订阅版本变化强制重渲染，admin 实时改
	// 覆盖后本卡 favicon/主题适配即时切换（否则要等任意下一次重渲染才生效）。
	// getServerSnapshot 必填（SSR pass 下 React 要求第三个参数，缺失即抛
	// "Missing getServerSnapshot" → 整树回退客户端渲染，控制台报错）：模块态
	// 版本 getter 无副作用，服务端直接复用同款即可（SSR 期间恒初始值 0）
	useSyncExternalStore(
		subscribeRuntimeLogoOverrides,
		getRuntimeLogoOverridesVersion,
		getRuntimeLogoOverridesVersion
	);
	// runtime 覆盖绕开 builder 直连（代理服务端读不到 runtime 层，见 runtimeOverrideUrl）
	const faviconSrc = faviconUrlBuilder
		? (runtimeOverrideUrl(faviconDomain) ?? faviconUrlBuilder(faviconDomain))
		: buildFaviconUrl(faviconDomain, 128);
	const initial = site.name.charAt(0).toUpperCase();
	const isActive = !site.status || site.status === "active";
	// debug 站：边框按可用（授权用户在用），状态徽章/tooltip 走非 active 分支
	const isDebug = site.status === "debug";
	const [hint, setHint] = useState<string | null>(null);
	const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	// 弹窗开/关（任意 Dialog/Sheet）→ 收起胶囊：遮罩下 hover 事件不可信，关闭后
	// 也不允许「前往 XX 镜像」残留在静止指针下（2026-10-21 用户报钥匙弹窗）
	useEffect(() => {
		watchDialogLifecycle();
		const clear = () => {
			if (hintTimer.current) clearTimeout(hintTimer.current);
			hintTimer.current = null;
			setHint(null);
		};
		hintClearListeners.add(clear);
		return () => {
			hintClearListeners.delete(clear);
		};
	}, []);
	// 默认胶囊文案：有上新标识时替换为上新信息（hover 即知上新了哪些库），
	// 否则回落「前往 XX 镜像」；hoverHint 是调用方显式覆盖，仍最高优先
	const mirrorHint =
		hoverHint ??
		newBadge?.hint ??
		labels?.mirrorHint?.(site.name) ??
		`前往 ${site.name} 镜像`;
	// 防抖：onMouseEnter 延迟 150ms 才显示（快速划过 <150ms 不触发）；离开立即切换/消失。
	// 无紧邻真实 mousemove 的 enter/leave（弹窗遮罩挂载/卸载引起的伪 hover）直接忽略，
	// 否则弹窗一关，静止指针下的卡片会重新 enter 并把「前往 XX 镜像」胶囊挂住。
	const scheduleHint = (text: string | null, e?: React.MouseEvent) => {
		if (hintTimer.current) clearTimeout(hintTimer.current);
		hintTimer.current = null;
		if (!isRealPointerMove(e)) return;
		hintTimer.current = setTimeout(() => setHint(text), 150);
	};
	const showHintNow = (text: string | null) => {
		if (hintTimer.current) {
			clearTimeout(hintTimer.current);
			hintTimer.current = null;
		}
		setHint(text);
	};
	const hintOn = interactive
		? (text: string): HintHandlers => ({
				onMouseEnter: (e) => scheduleHint(text, e),
				onMouseLeave: (e) => scheduleHint(mirrorHint, e),
			})
		: noopHint;

	const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
		const el = ref.current;
		if (!el) return;
		const rect = el.getBoundingClientRect();
		el.style.setProperty("--spot-x", `${e.clientX - rect.left}px`);
		el.style.setProperty("--spot-y", `${e.clientY - rect.top}px`);
	};

	// Border logic: non-active → colored dashed; muted active → muted-dashed; else → hoverable solid
	// debug 与 active 同边框（授权用户正常使用中，不显 amber 警示）
	const borderClass =
		isActive || isDebug
			? muted
				? "border-muted-foreground/20 border-dashed bg-muted/30"
				: "border-border bg-card hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-lg"
			: site.status === "repairing"
				? "border-blue-500/20 border-dashed bg-blue-500/[0.02]"
				: site.status === "banned"
					? "border-red-500/20 border-dashed bg-red-500/[0.02]"
					: "border-amber-500/20 border-dashed bg-amber-500/[0.02]";

	const showSpotlight = interactive || !muted;

	const card = (
		<div
			className={`group relative flex break-inside-avoid rounded-xl border transition-all duration-300 ${interactive ? "cursor-pointer" : ""} ${borderClass} ${className ?? ""}`}
			onClick={() => {
				// dialog 打开时（含 portal 内按钮点击）忽略，避免穿透到卡片跳镜像
				if (document.querySelector('[data-slot="dialog-content"]')) return;
				onClick?.();
			}}
			onMouseEnter={(e) => interactive && scheduleHint(mirrorHint, e)}
			onMouseLeave={() => showHintNow(null)}
			onMouseMove={handleMouseMove}
			ref={ref}
		>
			{showSpotlight && (
				<>
					<div
						className="pointer-events-none absolute inset-0 rounded-xl opacity-0 transition-opacity duration-500 group-hover:opacity-100 dark:hidden"
						style={{
							background:
								"radial-gradient(400px circle at var(--spot-x, 50%) var(--spot-y, 50%), rgba(0, 0, 0, 0.04), transparent 40%)",
						}}
					/>
					<div
						className="pointer-events-none absolute inset-0 hidden rounded-xl opacity-0 transition-opacity duration-500 group-hover:opacity-100 dark:block"
						style={{
							background:
								"radial-gradient(400px circle at var(--spot-x, 50%) var(--spot-y, 50%), rgba(255, 255, 255, 0.07), transparent 40%)",
						}}
					/>
				</>
			)}
			{interactive && (
				<div
					className={`pointer-events-none absolute top-0 right-4 z-50 flex h-fit max-w-[60%] -translate-y-1/2 items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 font-medium text-[10px] text-primary-foreground shadow-md ring-1 ring-white/25 ring-inset transition-all group-has-[.grant-expiry-badge:hover]:opacity-0! ${hint ? "translate-x-0 opacity-100 duration-200 ease-out" : "translate-x-1 opacity-0 duration-300"}`}
				>
					<ArrowUpRight aria-hidden className="size-2.5 shrink-0" />
					<span className="truncate">{hint}</span>
				</div>
			)}
			{newBadge && (
				// 上新徽章：与 hover 胶囊同位互斥——hint 出现（卡片 hover 150ms 防抖后）
				// 徽章向左淡出、胶囊从右淡入（transition-all 位移 + 透明度交叉切换）
				<div
					className={`pointer-events-none absolute top-0 right-4 z-50 flex h-fit -translate-y-1/2 items-center gap-1 rounded-full bg-emerald-500 px-2.5 py-0.5 font-medium text-[10px] text-white shadow-md ring-1 ring-white/25 ring-inset transition-all duration-200 ease-out ${hint ? "-translate-x-1 opacity-0" : "translate-x-0 opacity-100"}`}
				>
					<Sparkles aria-hidden className="size-2.5 shrink-0" />
					{newBadge.text}
				</div>
			)}
			<div className="relative flex w-full flex-col gap-3 p-4">
				<div className="flex items-center gap-3">
					{imgError ? (
						<div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 font-semibold text-primary text-sm">
							{initial}
						</div>
					) : (
						<div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg">
							{!imgLoaded && (
								<div aria-hidden className="ui-shimmer absolute inset-0" />
							)}
							<img
								alt=""
								className={`relative h-full w-full object-contain transition-opacity duration-300 ${imgLoaded ? "opacity-100" : "opacity-0"} ${faviconFilterClass(faviconSrc, faviconDomain)} ${
									isBlackFavicon(site.id) ? "dark:invert" : ""
								}`}
								decoding="async"
								fetchPriority="low"
								height={32}
								loading="lazy"
								onError={() => {
									setImgError(true);
									onFaviconError?.();
								}}
								onLoad={() => setImgLoaded(true)}
								ref={faviconImgRef}
								src={faviconSrc}
								width={32}
							/>
						</div>
					)}
					<div className="min-w-0 flex-1">
						{/* flex-wrap：移动端标题与徽章放不下时换行，标题完整显示不截断 */}
						<div className="flex flex-wrap items-center gap-1.5">
							<span className="min-w-0 break-all font-medium text-base">
								{site.name}
							</span>
							{!hideStatusBadge && (
								<SiteStatusBadge
									labels={{
										banned: labels?.statusBanned,
										repairing: labels?.statusRepairing,
										paused: labels?.statusPaused,
										debug: labels?.statusDebug,
										active: labels?.statusActive,
									}}
									status={site.status}
								/>
							)}
							{statusExtra}
						</div>
						{site.basicUrl ? (
							<div className="mt-2 flex flex-col gap-1 text-xs">
								{/* Pro/Free 双链接（2026-11-01 用户定稿）：不看 tooltip 也要一眼可分——
								    Pro 标签常驻 primary 描边字色（付费重点）、hover 只轻染不加实底
								    填充（反白填充有闪烁感，同日用户反馈弃用）；Free 常驻 muted、
								    hover 轻染提亮 */}
								<div className="group/pro inline-flex w-fit min-w-0 max-w-full items-center gap-1">
									<span className="shrink-0 rounded border border-primary/40 bg-primary/5 px-1 py-px font-medium text-[10px] text-primary leading-tight transition-colors hover:bg-primary/15 group-hover/pro:bg-primary/15">
										Pro
									</span>
									<span className="text-muted-foreground/40">:</span>
									<a
										className="inline-flex min-w-0 items-center gap-0.5 truncate text-muted-foreground/60 transition-colors hover:text-primary group-hover/pro:text-primary"
										href={site.sourceUrl}
										onClick={(e) => {
											e.stopPropagation();
											onOfficialLinkClick?.();
										}}
										{...hintOn(
											labels?.officialPro?.(site.name) ??
												`${site.name} 官方 Pro 站`
										)}
										rel="noopener noreferrer"
										target="_blank"
									>
										<span className="truncate">{site.sourceUrl}</span>
										<ExternalLink className="h-2.5 w-2.5 shrink-0" />
									</a>
								</div>
								<div className="group/basic inline-flex w-fit min-w-0 max-w-full items-center gap-1">
									<span className="shrink-0 rounded border border-border/50 bg-muted/30 px-1 py-px text-[10px] text-muted-foreground leading-tight transition-colors hover:bg-muted/60 group-hover/basic:bg-muted/60">
										Free
									</span>
									<span className="text-muted-foreground/40">:</span>
									<a
										className="inline-flex min-w-0 items-center gap-0.5 truncate text-muted-foreground/60 transition-colors hover:text-foreground group-hover/basic:text-foreground"
										href={site.basicUrl}
										onClick={(e) => {
											e.stopPropagation();
											onOfficialLinkClick?.();
										}}
										{...hintOn(
											labels?.officialBasic?.(site.name) ??
												`${site.name} 官方 Free 站`
										)}
										rel="noopener noreferrer"
										target="_blank"
									>
										<span className="truncate">{site.basicUrl}</span>
										<ExternalLink className="h-2.5 w-2.5 shrink-0" />
									</a>
								</div>
							</div>
						) : (
							<a
								className="mt-2 inline-flex max-w-full items-center gap-0.5 truncate text-muted-foreground/60 text-xs transition-colors hover:text-primary"
								href={site.sourceUrl}
								onClick={(e) => {
									e.stopPropagation();
									onOfficialLinkClick?.();
								}}
								{...hintOn(
									labels?.officialSite?.(site.name) ?? `${site.name} 官方站`
								)}
								rel="noopener noreferrer"
								target="_blank"
							>
								{/* 长官网 URL 小屏截断（同 basicUrl 分支：裸文本节点会撑破 min-w-0 容器致横向滚动） */}
								<span className="truncate">{site.sourceUrl}</span>
								<ExternalLink className="h-2.5 w-2.5 shrink-0" />
							</a>
						)}
					</div>
					{actions && (
						<div className="shrink-0">
							{typeof actions === "function" ? actions(hintOn) : actions}
						</div>
					)}
				</div>

				<SiteCardContentTags tags={contentTags} />
				<SiteCardScopes scopes={scopes} />

				{/* 自定义标签/说明行（2026-11-12 collector_5daa4d61 用户定稿）：不进
				    头部——tag 不与状态徽章同排、说明不放标题下，统一落 scopes 徽章行
				    下方（与 scopes/repos 行同缩进）；两者可独立存在，scopes 行隐藏时
				    位置不变 */}
				{(nameExtra || nameSubtitle) && (
					<div className="flex min-w-0 flex-wrap items-center gap-1.5 pl-[52px]">
						{nameExtra}
						{nameSubtitle}
					</div>
				)}

				{repos && repos.length > 0 && (
					<OverflowBadgeRow
						className="pl-[52px]"
						collapseTitle={labels?.collapseRepos}
						moreTitle={labels?.moreRepos}
					>
						{repos.map((repo) => {
							const label = repoLabel?.(repo) ?? repo.split("/")[1] ?? repo;
							// 按仓库名比对（忽略 owner 前缀）：源迁移期新旧前缀并存，
							// 数据层单一真相、渲染层前缀不敏感（dash 侧传入的 Set 已是 name 集合）。
							// 老用户 legacy 分支已删（2026-09-25）：当时是 inviteState 数据不全的
							// 保守处理，现已按 GitHub 实况全量回填，全员统一按数据判定
							const invited =
								invitedRepos?.has(repo.split("/").pop() ?? repo) ?? false;
							// 有更新时红点亮 + 点击拦截跳转（弹更新弹窗），hover 换更新提示；
							// keepHref（已看过当前版本）：不拦截默认跳转，onSelect 仅伴飞 toast
							const upd = repoUpdate?.(repo, label) ?? null;
							return (
								<RepoBadge
									aria-label={repo}
									hasUpdate={upd?.hasUpdate}
									invited={invited}
									key={repo}
									onClick={
										upd
											? (e) => {
													if (!upd.keepHref) e.preventDefault();
													e.stopPropagation();
													upd.onSelect();
												}
											: (e) => e.stopPropagation()
									}
									{...hintOn(
										upd?.hint ??
											labels?.visitRepo?.(label) ??
											`访问 ${label} 仓库`
									)}
									label={label}
									repo={repo}
								/>
							);
						})}
					</OverflowBadgeRow>
				)}

				{downloadRepos && downloadRepos.length > 0 && (
					// 站内下载行（与 GitHub 徽标行分行显示）：逐仓库经 repoBadgeOverride
					// 渲染下载徽标（老用户由 dash 侧传入；返回 null 的仓库跳过）
					<OverflowBadgeRow
						className="pl-[52px]"
						collapseTitle={labels?.collapseRepos}
						moreTitle={labels?.moreRepos}
					>
						{downloadRepos.map((repo) => {
							const label = repoLabel?.(repo) ?? repo.split("/")[1] ?? repo;
							const override = repoBadgeOverride?.(repo, label, hintOn);
							return override ? <span key={repo}>{override}</span> : null;
						})}
					</OverflowBadgeRow>
				)}

				{typeof children === "function" ? children(hintOn) : children}
			</div>
		</div>
	);

	if (!isActive && site.statusMessage) {
		return (
			<Tooltip>
				<TooltipTrigger render={card} />
				<TooltipContent
					className="max-w-[280px] whitespace-pre-line text-left text-xs leading-relaxed"
					side="top"
				>
					{site.statusMessage}
				</TooltipContent>
			</Tooltip>
		);
	}
	return card;
}
