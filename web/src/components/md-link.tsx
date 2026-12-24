// ─── md 正文链接渲染件（2026-11-14 collector_5d8e5f4d「视频文件应该单独
//     渲染；点附件报错」）───
// 预览弹窗族（SharedPreview/SentPreview/回复左栏/通知正文）里的链接此前
// 是裸 <a>：点 img-pending:/blob: 附件 = webview 直接导航自定义协议必报
// 错；视频文件只有一行文字链。本组件按 href 前缀/后缀分流：
// - img-pending:（发送方上传队列标记）→ 附件行 + 「待同步」标注，点击给
//   可读提示（marker 的 blob 在发送方设备，本端无从打开——不崩不跳）；
// - blob:（本地一次性地址，重开必失效）→ 点击提示已失效；
// - 视频后缀（mp4/mov/webm/m4v/avi/mkv）→ 视频块：缩略画面（muted +
//   preload=metadata + #t=0.1 逼出首帧）+ 播放钮，点击进 MdVideoViewerHost
//   全屏播放（控件 + 原生全屏）；
// - 其它 http(s)（含 zip 等附件的 /files/ URL）→ 拦截 webview 内导航，
//   openExternal(relayUrl) 外部打开/下载——md 正文链接点了就该出去看。
// - mailto: → 复制地址（2026-11-14 collector_48f389f7 同 md-link-guard
//   委托层的定案——组件层覆盖后语义必须跟上，否则打开邮件应用退回旧行为）。
// ⚠️ data-md-link 标记（2026-11-20 collector_6d3b0613「点链接开两个一模
// 一样的 tab」）：本组件只 preventDefault 不止冒泡，挂了 useMdLinkGuard
// 容器委托的消费点（回复弹窗左栏/两预览译文/ViewerBody）一次点击会被
// 组件 + 委托各 openExternal 一次 = 双开两个 tab。修法 = 组件层单一权威：
// 渲染的 <a> 一律带 data-md-link，委托层见标记放行。
// - 反馈墙附件（2026-12-24 collector_7dbeeac2「附件我都预览不了！点击后还报错
//   了！」）：`wall-file-<uuid>` 是 unified-service 反馈流水线通知带进来的反馈墙
//   结构引用，只有反馈墙页面认得 → 附件标记（回形针 + 去向提示），点击开反馈
//   页（图片在原反馈对话里看）；去向由 NoticeReport 经 `wall-attach:` 载体
//   href 传入（lib/notice-attach.ts），没带去向的点击给可读提示。
// - 其余打不开的 href（相对路径 / 应用内 hash 路由 / 未知协议）：此前一律当
//   外链交给 opener → 报错；现与 blob: 同款给「无法打开」标注 + 可读提示——
//   外链只认绝对 http(s)/tel（isOpenableHref）。
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Paperclip } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@unified-service/ui/lib/utils";
import { relayUrl } from "@/lib/relay";
import { openExternal } from "@/features/items/actions";
import { logDiag } from "@/lib/diag";
import { useT } from "@/i18n";
import { isVideoUrl } from "@/lib/card-attachments";
import { openShareSwitch, switchCodeOf } from "@/lib/share-link";
import { UploadChip } from "@/components/upload-chip";
import { retryPendingImage, toastRetryOutcome } from "@/lib/image/pending-retry";
import { lookupBackfill } from "@/lib/image-backfill";
import { isOpenableHref, wallAttachTargetOf, wallFileTokenOf } from "@/lib/notice-attach";

/** 打不开的链接：点击不可外开，须给可读提示（任务红线「坏链接给可读提示
 *  而不是崩」）。relative = 相对路径 / hash 路由 / 未知协议（系统 opener
 *  只会拒收报错，2026-12-24 collector_7dbeeac2 的「点击后报错」即此类）。 */
function unopenableReason(href: string): "pending" | "dead" | "relative" | null {
	if (href.startsWith("img-pending:")) return "pending";
	if (href.startsWith("blob:")) return "dead";
	if (!isOpenableHref(href)) return "relative";
	return null;
}

/** 反馈墙附件标记（md-link 与 NoticeReport 载体链接共用）：回形针 + 链接文字
 *  + 去向提示。有去向 → 点击开反馈页；没有 → 可读提示（图片只在反馈墙，
 *  这条内容没带反馈入口）。 */
export function WallAttachChip({ label, target }: { label: string; target: string | null }) {
	const { t } = useT();
	// 标记上的提示要短（放得下）；没带去向时点一下再给完整说明
	const hint = target ? t("main.attach.wallHint") : t("main.attach.wallNoneHint");
	const note = target ? hint : t("main.attach.wallNoTarget");
	return (
		<button
			type="button"
			data-wall-attach={target ? "link" : "none"}
			title={target || undefined}
			aria-label={`${label || t("media.attachment")} · ${note}`}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				if (target) {
					openExternal(target);
					return;
				}
				toastInfo(note);
			}}
			className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-background/70 px-2 py-0.5 align-baseline text-xs no-underline! transition-colors hover:bg-muted"
		>
			<Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
			<span className="shrink-0">{label || t("media.attachment")}</span>
			<span className="truncate text-[11px] text-muted-foreground">· {hint}</span>
		</button>
	);
}

/** markdown 链接（挂 vendor Markdown 的 a prop；props 形状 = react-markdown a）。 */
export function MdLink({
	href,
	children,
}: {
	href?: string;
	children?: React.ReactNode;
}) {
	const { t } = useT();
	// 待同步附件的手动重试忙态（顶层 hook——bad 分支内 useState 是条件
	// hook，同一链接位 href 前缀变化（http → img-pending）会 hook 数量错位）
	const [retryBusy, setRetryBusy] = useState(false);
	// 回填映射已知的 URL（2026-12-03 collector_988a0e58 同族根治）：marker 的
	// 远程地址已知（别端探测过 / 手动重试刚 healed）→ 当普通链接渲染，不等
	// body 回填 + live 推送把 href 换过来
	const markerId = href?.startsWith("img-pending:") ? href.slice("img-pending:".length) : null;
	const [healed, setHealed] = useState<string | null>(() =>
		markerId ? lookupBackfill(markerId) : null
	);
	useEffect(() => {
		setHealed(markerId ? lookupBackfill(markerId) : null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [markerId]);
	if (!href) return <a data-md-link="">{children}</a>;
	// marker 的回填 URL 已知 → 当普通链接渲染（此时 href 非空，类型收窄成立）
	const hrefEff = markerId && healed ? healed : href;
	// 只读分享切换链接（2026-11-20）：`#/switch?code=…` 形态**应用内**确认，
	// 绝不 openExternal（桌面开系统浏览器就断了切换流程）
	const shareCode = switchCodeOf(href);
	if (shareCode) {
		return (
			<a
				href={href}
				data-md-link=""
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					openShareSwitch(shareCode);
				}}
			>
				{children}
			</a>
		);
	}
	// 反馈墙附件：载体链接（带去向）/ 裸结构引用（没带去向）→ 附件标记，
	// 绝不交给系统 opener（相对路径必报错——本条的起因）
	const attach = wallAttachTargetOf(href) ?? (wallFileTokenOf(href) ? { target: null } : null);
	if (attach) return <WallAttachChip label={textOf(children).trim()} target={attach.target} />;
	const bad = unopenableReason(hrefEff);
	if (bad) {
		// 待同步附件点击 = 手动重试（2026-11-19 collector_b49c6573）：本机队列
		// 唤醒重传 / 云端已有文件就地修复 / 都没有给诚实文案——与 md-image
		// 的 pending 占位同一通道（pending-retry）。healed 当场 setHealed 转
		// 正常链接渲染（collector_988a0e58——不等异步回填收敛）。
		return (
			<a
				href={href}
				data-md-link=""
				title={href}
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					if (bad !== "pending" || retryBusy || !markerId) {
						toastInfo(t(bad === "relative" ? "main.attach.unopenableHint" : "main.attach.deadHint"));
						return;
					}
					setRetryBusy(true);
					void retryPendingImage(markerId)
						.then((r) => {
							if (r.outcome === "healed" && r.url) setHealed(r.url);
							toastRetryOutcome(t, r);
						})
						.finally(() => setRetryBusy(false));
				}}
				className={cn("no-underline! opacity-70", bad === "pending" ? "cursor-pointer" : "cursor-help")}
			>
				{children}
				{bad === "pending" ? (
					<UploadChip marker={href} fallbackTag={t("main.attach.pendingTag")} className="ml-1 not-italic" />
				) : (
					<span className="ml-1 rounded bg-muted px-1 py-px text-[10px] not-italic">
						{t(bad === "relative" ? "main.attach.unopenableTag" : "main.attach.deadTag")}
					</span>
				)}
			</a>
		);
	}
	// 邮箱链接点击 = **复制地址**（2026-11-14 collector_48f389f7 同 md-link-guard
	// 委托层定案：mailto: 走系统分发会弹邮件 App，用户要的只是把地址拿到手；
	// mailto:?subject=… 之类的参数剥掉）
	if (/^mailto:/i.test(href)) {
		const addr = decodeURIComponent(href.slice(7).split("?")[0] ?? "").trim();
		return (
			<a
				href={href}
				data-md-link=""
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					if (!addr) return;
					navigator.clipboard
						.writeText(addr)
						.then(() => toast.success(t("common.emailCopied", { email: addr })))
						.catch(() => toast.error(addr));
				}}
			>
				{children}
			</a>
		);
	}
	if (isVideoUrl(hrefEff)) {
		return <MdVideoThumb src={hrefEff} label={textOf(children)} />;
	}
	return (
		<a
			href={hrefEff}
			data-md-link=""
			onClick={(e) => {
				// 全局外链守卫已在捕获层接管（lib/ext-link-guard.ts，2026-12-05
				// collector_f2e0de8e）——见 defaultPrevented 即让位，防双开
				if (e.defaultPrevented) return;
				// 拦 webview 内导航（裸 <a> 点击会把 app 内容整页换走）；修饰键
				// 留给浏览器默认行为（新标签等，web 端体验——委托层见 data-md-link
				// 同样放行，浏览器默认语义全程保留）
				if (e.metaKey || e.ctrlKey) return;
				e.preventDefault();
				openExternal(relayUrl(hrefEff));
			}}
		>
			{children}
		</a>
	);
}

/** children 文本提取（视频块的文件名标注）。 */
function textOf(n: React.ReactNode): string {
	if (typeof n === "string") return n;
	if (Array.isArray(n)) return n.map(textOf).join("");
	if (typeof n === "number") return String(n);
	return "";
}

/** 轻提示（sonner 单例；md-link 在 lazy 的 Markdown chunk 依赖链上，
 *  不亏主包）。 */
function toastInfo(msg: string) {
	toast.info(msg);
}

/** 视频缩略块（导出：卡片媒体位共用，item-card「视频在卡片上直接渲染」）：
 *  卡片/预览里像图片一样有画面（muted + preload=metadata 只拉元数据与
 *  首帧，不下载全片；#t=0.1 media fragment 逼 WebView 渲染首帧），中央
 *  播放钮暗示点击播放。 */
export function MdVideoThumb({ src, label }: { src: string; label: string }) {
	return (
		<span
			role="button"
			tabIndex={0}
			title={label || src}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				window.dispatchEvent(
					new CustomEvent(MD_VIDEO_VIEW_EVENT, { detail: { src, name: label } })
				);
			}}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					window.dispatchEvent(
						new CustomEvent(MD_VIDEO_VIEW_EVENT, { detail: { src, name: label } })
					);
				}
			}}
			className="relative my-1.5 block w-fit max-w-full cursor-pointer overflow-hidden rounded-md border border-border bg-black"
		>
			{/* h-auto 由视频首帧比例撑起；max-w 限制在正文宽度内 */}
			<video
				src={`${relayUrl(src)}#t=0.1`}
				muted
				preload="metadata"
				playsInline
				// 缩略不响应指针（点击统一走容器），防 video 控件半路劫持
				className="pointer-events-none block h-auto max-h-96 w-auto max-w-full align-middle opacity-90"
			/>
			<span className="absolute inset-0 flex items-center justify-center">
				<span className="flex size-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
					<svg viewBox="0 0 24 24" className="ml-0.5 size-6 fill-current" aria-hidden>
						<path d="M8 5.14v13.72c0 .8.87 1.3 1.55.9l10.4-6.86a1.05 1.05 0 0 0 0-1.8L9.55 4.24A1.05 1.05 0 0 0 8 5.14Z" />
					</svg>
				</span>
			</span>
			{label && (
				<span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pb-1 pt-3 text-xs text-white/90">
					{label}
				</span>
			)}
		</span>
	);
}

/* ─── 视频全屏播放宿主（挂 Main；MdImageViewerHost 同款全局事件模式）───
 * 任何 MdVideoThumb/卡片视频缩略点击 → 全屏遮罩 + <video controls>。
 * Esc 只关播放层（capture 拦截，底下弹窗不连坐）；进场轻放大淡入、退场
 * 淡出（UI 动画化纪律）。requestFullscreen 走容器（video 原生全屏钮在
 * WebView 里可用性不稳，自己给入口）。 */
export const MD_VIDEO_VIEW_EVENT = "collector:md-video-view";

interface VideoViewReq {
	src: string;
	name?: string;
}

export function MdVideoViewerHost() {
	const { t } = useT();
	const [req, setReq] = useState<VideoViewReq | null>(null);
	const [closing, setClosing] = useState(false);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		const h = (e: Event) => {
			const d = (e as CustomEvent<VideoViewReq>).detail;
			if (!d?.src) return;
			setFailed(false);
			setClosing(false);
			setReq(d);
			logDiag("video-view", `打开播放 ${d.src.slice(0, 80)}`);
		};
		window.addEventListener(MD_VIDEO_VIEW_EVENT, h);
		return () => window.removeEventListener(MD_VIDEO_VIEW_EVENT, h);
	}, []);
	useEffect(() => {
		if (!req) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				close();
			}
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [req]);
	if (req === null || typeof document === "undefined") return null;
	return createPortal(
		<div
			className={cn(
				"fixed inset-0 z-[10000] flex flex-col bg-black/92 backdrop-blur-sm transition-opacity duration-200",
				closing ? "pointer-events-none opacity-0" : "video-layer-in opacity-100"
			)}
			onClick={close}
		>
			<div
				className="flex items-center gap-2 px-4 py-3 text-sm text-white/85"
				onClick={(e) => e.stopPropagation()}
			>
				<span className="min-w-0 flex-1 truncate">{req.name || decodeURIComponent(req.src.split("/").pop() ?? "")}</span>
				<button
					type="button"
					className="rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/10 hover:text-white"
					onClick={() => {
						const el = document.getElementById("md-video-layer");
						if (el?.requestFullscreen) void el.requestFullscreen().catch(() => {});
					}}
				>
					{t("main.attach.fullscreen")}
				</button>
				<button
					type="button"
					aria-label={t("common.close")}
					className="rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/10 hover:text-white"
					onClick={close}
				>
					✕
				</button>
			</div>
			<div
				id="md-video-layer"
				className="flex min-h-0 flex-1 items-center justify-center p-2"
				onClick={close}
			>
				{failed ? (
					<div className="px-6 text-center text-sm text-white/70">{t("main.attach.videoFail")}</div>
				) : (
					<video
						key={req.src}
						src={relayUrl(req.src)}
						controls
						autoPlay
						playsInline
						onClick={(e) => e.stopPropagation()}
						onError={() => setFailed(true)}
						className="max-h-full max-w-full rounded-md"
					/>
				)}
			</div>
		</div>,
		document.body,
	);

	function close() {
		setClosing(true);
		window.setTimeout(() => setReq(null), 200);
	}
}
