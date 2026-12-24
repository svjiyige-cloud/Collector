// ─── 消息查看弹窗共用壳（2026-10-29 collector_43ddd685「通知预览弹窗的消息
//     查看不太舒服，像我发送的消息预览弹窗靠齐。类似的都像那个靠齐」）───
// 形态标杆 = SentPreview/SharedPreview 的三段式查看壳：头部行（图标 + 标题
// text-base + meta 小字 + ✕）→ 正文可滚区（15px 正常前景色 md）→ 底部
// 动作条（border-t + 按钮位）。通知单条直达/通知中心/AI 备注弹窗（Badge
// 与 QuickSheet 触屏）/探索成果弹窗共用——查看类弹窗统一一个形态，与
// 「已发送/发给我的」预览一致。各弹窗特有动作（知道了/删除/复制/继续）
// 走 footer slot，不进壳。（总结 digest 是刻意全屏形态、有专项定案，不在
// 共用范围。）弹窗纪律一次收口：吞幽灵点击 + 禁外点误关 + portal 冒泡切断。
import { memo, Suspense, lazy, useCallback, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, X, type LucideIcon } from "lucide-react";
import {
	Dialog,
	DialogContent,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { reportTimes } from "@/lib/report-time";
import { useT } from "@/i18n";
import { guardDialogLeak } from "@/lib/ui-events";
import { takeOverScroll } from "@/lib/take-over-scroll";
import { attachImeDialogAnchor } from "@/lib/ime-dialog-anchor";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { useMdLinkGuard } from "@/components/md-link-guard";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import { MD_IMG_PROPS, collapsePendingImages } from "@/components/md-image";

// md 渲染 lazy 独立 chunk 不进主 bundle（SharedPreview/SentPreview 同配方）
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** 查看弹窗正文排版（SentPreview/SharedPreview 的 MD_CLS 同源同串）：15px
 *  正常前景色——查看场景正文是主角，不再用速览块的小号灰字。
 *  行内 code＝kbd 键帽（2026-10-29 collector_91a996cc 用户定案「系统通知
 *  行内代码块改用快捷键（kbd）样式」）：带边框键帽（卡片标题 TitleText
 *  同款形态），取代此前「与编辑 sheet 灰底一致」的口径（xM6R4DOd 撤覆写
 *  回 vendor 默认后用户复测仍报难看，本次用户给出明确样式方向）。fence
 *  代码块不是快捷键语义，pre 内 code 全部复原（vendor 默认灰底整块）。 */
const VIEWER_MD_CLS =
	"text-[15px] leading-relaxed [&_pre]:overflow-x-auto [&_pre]:whitespace-pre [&_pre]:[scrollbar-width:none] [&_pre::-webkit-scrollbar]:hidden " +
	"[&_code]:mx-px [&_code]:rounded [&_code]:border [&_code]:border-border [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[0.82em] [&_code]:text-foreground/90 " +
	"[&_pre_code]:mx-0 [&_pre_code]:rounded-none [&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-xs";

/** 彩底变体（2026-11-03 collector_f8682918「系统通知浅色模式下，行内
 *  代码块和代码块的配色在有色背景下难看」）：通知中心/已读回看的通知卡片
 *  壳是级别语义色淡彩底（TONE.bg = rose/amber/sky 7%），VIEWER_MD_CLS 的
 *  bg-muted 是固定冷灰——浅色模式下冷灰叠暖彩显灰浊（白底弹窗里没问题，
 *  用户认可弹窗现状，默认串不动）。彩底上改「背景色浮层」语言：行内
 *  code＝bg-background/80 白胶囊键帽（深色模式=深底胶囊，同成立），边框
 *  换 foreground/alpha（随主题黑白自适应，不吃固定灰）；fence 同方向
 *  bg-background/80 + 细边，浮层边缘干净。twMerge 按 variant 前缀判冲突，
 *  这里的覆写直接替换 VIEWER_MD_CLS 里的同名 utility。 */
const VIEWER_MD_TINT_CLS =
	"[&_code]:border-foreground/10 [&_code]:bg-background/80 " +
	"[&_pre]:border [&_pre]:border-foreground/[0.06] [&_pre]:bg-background/80";

/** 正文渲染件：md + 外链守卫，滚动容器由壳/调用方给。
 *  替代查看弹窗里的 NoteBody（text-sm 灰字速览口径）——读全文的弹窗统一
 *  翻译预览同款正文观感。加载态走 MdBodySkeleton 骨架（2026-11-01
 *  collector_0b029a86：纯文本 fallback→md 排版的样式/高度跳变即「漂移感」，
 *  全 md 弹窗族统一换骨架 + 内容淡入）。
 *  onTint＝落在有色背景上（通知中心的语义色通知卡片）：code/fence 换
 *  背景色浮层配色（VIEWER_MD_TINT_CLS，见其注释）。
 *  ⚠️ memo（2026-12-08 collector_831fa938「下一步指令/编辑 sheet 输入卡顿」
 *  profile 实锤）：props 全原始值（text/onTint），而 react-markdown 每次渲染
 *  都全量重解析正文——通知中心 30 张挂载卡 × 任意一次 Main 全树重渲（live
 *  帧/设置写/任何 Main state）= 一次 90ms 级 md 重解析风暴，打字中途撞上即
 *  掉帧。memo 后正文未变整棵跳过（collapsePendingImages + parse + reconcile
 *  全免）；正文引用方传的必须是稳定串（调用方都是 `it.body` 直传或等值串，
 *  满足）。 */
export const ViewerBody = memo(function ViewerBody({ text, onTint = false, report = false }: { text: string; onTint?: boolean; report?: boolean }) {
	const { locale } = useT();
	const mdLink = useMdLinkGuard();
	return (
		<div onClick={mdLink}>
			<Suspense fallback={<MdBodySkeleton />}>
				<div className="animate-section-in">
					<Markdown remarkTimePlugin={report ? reportTimes(locale) : undefined} className={cn(VIEWER_MD_CLS, onTint && VIEWER_MD_TINT_CLS)} {...MD_IMG_PROPS}>
						{collapsePendingImages(text)}
					</Markdown>
				</div>
			</Suspense>
		</div>
	);
});

/** 滚动手势接管（2026-11-14 collector_bc0156cc 用户实锤「系统通知弹窗
 *  移动端/触控板滚动不了」）——Chromium 合成器对 fixed 弹窗内滚动区的
 *  hit-test 失效：wheel/touch 手势全被派给 root scroller（真机 trace
 *  did_overscroll_root 全额 unused），弹窗 scroller 的 cc scroll node
 *  不参与命中——键盘滚动（焦点链，主线程路径）与 JS scrollTop 照常。
 *  黑盒消融（overflow-x/transform/overscroll/transition/Base UI
 *  DialogContent/定高/内容重置）在全新挂载下逐一排除均不治愈；唯一
 *  稳定治愈是「内容节点替换触发 paint 重建」——机理层修不动，DOM 层
 *  接管：wheel/touchmove 事件照常到达 DOM（trusted 输入实测），手动
 *  scrollTop 即恢复滚动。默认动作不吞（root 无溢出 = 默认滚动本就空
 *  操作），原生滚动条/键盘路径不受影响。⚠️ 2026-11-23 collector_64e6b47f
 *  补正：hit-test 失效是 **Chromium 系**的病，WebKit（macOS WKWebView/
 *  Safari）原生 wheel 滚动本来就通——那边再接管是双驱动打架（滚动重影），
 *  wheel 分支已按引擎分流（lib/take-over-scroll.ts 的 WHEEL_TAKEOVER）。
 *  2026-11-14 collector_020f78b8
 *  「能滚但生硬」：抬手惯性（动量衰减）在 lib/take-over-scroll.ts 补齐，
 *  本文件只保留壳。⚠️ 同源失效不止 hit-test：**IntersectionObserver 对
 *  本滚动区内的元素静止时交叉计算恒错**（哨兵物理在提前量内甚至视口内
 *  仍报 false，仅滚动进行中偶发正确——2026-11-16 notice.tsx 补页实测），
 *  弹窗内滚动区的可见性判定别依赖 IO，同步读 getBoundingClientRect 才
 *  可靠（见 notice.tsx 补页静止门注释）。 */
/** 三段式查看弹窗壳。open 由调用方持有（默认 true = 条件渲染模式，如
 *  notice 的 single/center；传 state 则常驻渲染保退出动画，如 AiNoteBadge）。
 *  关闭统一走 onClose（✕ / Esc / 蒙层都在壳内收口）。头部 ✕ 是弹窗第一个
 *  可聚焦元素——顺带接住 Base UI 打开弹窗的首焦（输入框不再被首焦
 *  拉起 IME，AiNoteBadge 原 sr-only 锚点因此退役）。 */
export function ViewerDialog({
	icon: Icon,
	iconCls,
	title,
	titleExtra,
	meta,
	open = true,
	onClose,
	children,
	footer,
	headerExtra,
	toolbar,
	anchorTop = false,
	className,
	dismissOnOutside = false,
	focusTitle = false,
	expandable = false,
}: {
	icon: LucideIcon;
	/** 图标着色（通知级别语义色等；缺省 muted）。 */
	iconCls?: string;
	title: ReactNode;
	/** 标题文字**紧右侧**的附加件（如通知中心的未读计数药丸）——与标题同行、
	 *  跟着标题文字走（标题 flex 收缩兜住，不挤占右侧余量）；零渲染缺省。
	 *  区别于 headerExtra（标题行尾部、靠 ✕ 侧）。 */
	titleExtra?: ReactNode;
	/** 标题右侧 meta 小字（时间/来源，text-xs muted）。 */
	meta?: ReactNode;
	open?: boolean;
	onClose: () => void;
	/** 正文（壳给可滚区）。 */
	children: ReactNode;
	/** 底部动作条内容（不传则无底条）。 */
	footer?: ReactNode;
	/** 标题行尾部附加件（✕ 左侧；2026-11-30 collector_3a8c0371 通知中心
	 *  「N 条新通知」入口用）。零渲染缺省；高度随行不变——不进正文流，
	 *  出现/消失不会推动正在阅读的内容。 */
	headerExtra?: ReactNode;
	/** 头部第二行工具条（2026-12-22 collector_c6d7c49c 通知中心级别筛选用）：
	 *  钉在标题行下、**不进滚动容器**——长列表滚到多深都一抬手可及。高度随
	 *  内容（调用方自管进出场：横条是 shrink-0 头部的一部分，它的出现/消失
	 *  会推正文，只该在「没有内容可被推走」的时机变——通知中心只在面板全空
	 *  时收起）。零渲染缺省。 */
	toolbar?: ReactNode;
	/** 可全屏展开（2026-11-09 collector_7d2dc52a「对话记录那边也要支持
	 *  扩展到全屏展示」）：头部出现全屏/小窗切换钮（✕ 左侧，SharedPreview
	 *  同款形态），展开态 = 近乎全屏——宽 96vw（移动端 w-screen 全幅）、
	 *  高内滚上限 92svh，四周留间距不占满（collector_c9b1f2e6「留点间距，
	 *  不要完全占满」口径）；收缩回适应内容小窗。宽高都是长度可插值，
	 *  切换走统一曲线（动效只碰可插值属性纪律）。 */
	focusTitle?: boolean;
	expandable?: boolean;
	/** 允许点弹窗外部（蒙层）关闭（2026-10-31 collector_5d1f40dd「系统通知
	 * 弹窗那边，允许点弹窗外部关闭」）。默认关（拖选文本/水滴手柄落弹窗外
	 * 不误关）。开启后的误关保护由 Base UI 兜住：本壳恒有 backdrop，外点
	 * 判定走 intentional 模式——**按下与松开都在弹窗外**的真点击才关；弹窗
	 * 内拖选文本松手在蒙层（按下在弹窗内）不会关。FAB 提层（registerFabViewer
	 * 把它抬到蒙层之上）点击 target 不是 backdrop，不触发关闭——「点 FAB
	 * 不关弹窗、叠快录 sheet」（collector_2b47b496）不受影响。 */
	dismissOnOutside?: boolean;
	/** 顶缘锚定（2026-10-31 collector_0d757178「收起时先上去后下去」）：
	 * 内容高度会在会话内大幅变化的弹窗（通知中心已读折叠展开/收起）用——
	 * 默认居中锚定下高度骤变会让上下缘同时反向大移（286px 级），Android
	 * WebView 分帧呈现即「先上去后下去」；顶缘钉在 8svh 后高度变化只剩
	 * 底缘单方向收放，几何稳定。固定高度内容（单条直达/备注/探索）保持居中。 */
	anchorTop?: boolean;
	className?: string;
}) {
	const { t } = useT();
	const heading = useRef<HTMLHeadingElement>(null);
	// 全屏展开态（expandable 消费方才渲染切换钮；状态收在壳内，调用方零负担）
	const [expanded, setExpanded] = useState(false);
	// 正文滚动区手势接管（见 takeOverScroll 头注释——合成器 hit-test 失效
	// 的兜底）。callback ref 形态：元素 attach 即挂监听 / 卸载即拆——
	// effect+[] 在 RFR/StrictMode 双挂载的时序裂缝里拿到过 null ref（实测
	// dataset 标记丢失、监听未挂），ref 回调跟 DOM 生命周期走零缝隙。
	const teardownRef = useRef<(() => void) | null>(null);
	// 键盘避让（2026-11-22 collector_5cdb9be2）：输入面被按下 → 钉住弹窗的
	// top/max-height（视口被键盘缩短也不重排不挪位），底栏随键盘上滑——机理
	// 见 lib/ime-dialog-anchor.ts；与滚动接管同走 callback ref，元素卸载即
	// 拆。⚠️ 必须 useCallback 定身份：每次渲染新建 callback ref 会让 React
	// 拆/挂一遍监听（长文弹窗父级 live 重渲频繁，钉住态会随之中断）。
	const anchorTeardownRef = useRef<(() => void) | null>(null);
	const bodyRef = useCallback((el: HTMLDivElement | null) => {
		teardownRef.current?.();
		teardownRef.current = null;
		anchorTeardownRef.current?.();
		anchorTeardownRef.current = null;
		if (el) {
			teardownRef.current = takeOverScroll(el, () => el.scrollHeight > el.clientHeight + 1);
			anchorTeardownRef.current = attachImeDialogAnchor(el);
		}
	}, []);
	return (
		<Dialog
			open={open}
			onOpenChange={(v) => {
				if (!v) {
					// 关闭吞幽灵点击（三层防线②，SentPreview 同款）
					swallowGhostClick();
					onClose();
				}
			}}
			// 禁外点关闭：拖选文本/水滴手柄落弹窗外不误关（关闭走 ✕ / Esc）；
			// dismissOnOutside 的弹窗（系统通知）放开蒙层点击关闭——intentional
			// 模式下拖选保护仍在（见 prop 注释）
			disablePointerDismissal={!dismissOnOutside}
		>
			{/* 适应内容（SentPreview 同形态）：高度随内容、超长才内滚
			    （max-h 85svh），宽度 min(92vw, 40rem) 居中卡；anchorTop 时
			    顶缘锚定（覆盖 top-1/2 -translate-y-1/2 的居中定位）。
			    max-w-none 必带（2026-11-09，同 SharedPreview collector_518b3d2e
			    「大屏展示主要是宽度！」）：vendor DialogContent 基类 max-w-md
			    （448px）会压死自定义宽度——此前整个查看壳族在桌面恒 448px 窄条；
			    sm:w 也要显式给（基类 sm:w-full 桌面整屏宽，不定就盖掉 40rem）。 */}
			<DialogContent
				showCloseButton={false}
				initialFocus={focusTitle ? heading : undefined}
				className={cn(
					// overflow-clip（非 hidden，2026-11-30 collector_10502b68「点 N 条新通知
					// badge 后卡片上移、footer 下多空行」）：footer 键盘避让底板是
					// pb-[80vh]+负 margin 相抵——负 margin 拉回布局，但 scrollHeight
					// 只算 padding 不算负 margin，DialogContent 恒虚高 ~80vh 成
					// 「暗滚动容器」；overflow:hidden 禁手势却**不禁编程滚动**，
					// 正文区 scrollIntoView 的滚动链（滚每一个可滚祖先）会把壳一起
					// 滚——内容整体上移、footer 与底缘间露出空隙。clip 连编程滚动
					// 一起禁掉（scrollTop 恒 0），滚动链到壳即止；裁剪渲染与 hidden
					// 同（圆角/底板照裁）。
					"flex max-h-[85svh] max-w-none w-[min(92vw,40rem)] flex-col gap-0 overflow-clip rounded-3xl border p-0 sm:w-[min(92vw,40rem)]",
					expandable &&
						"transition-[width,max-height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
					expanded && "max-h-[92svh] w-screen sm:w-[96vw]",
					anchorTop && "top-[8svh] translate-y-0",
					className
				)}
				{...guardDialogLeak}
			>
				{/* 头部：标题行（图标 + 标题 truncate + ✕）+ meta 小字独占一行
				    （2026-10-29 collector_77746e81 用户实锤「AI 条目点开标题都被
				    挤没了，『Agent 写入 · unified-collector · 3h ago』这些信息不会
				    放到下一行去？！」）——此前 meta 与标题同行且 shrink-0：meta
				    占满自身完整宽度，把 flex-1 的标题 truncate 到零。meta 移到
				    标题下的独立行后标题恒有整行宽度，meta 自身可换行不丢信息；
				    缩进对齐标题文字（图标 size-4 + gap-1.5 = 1.375rem）。 */}
				<div className="shrink-0 px-5 pt-4 pb-2">
					<div className="flex items-center gap-2.5">
						<DialogTitle ref={heading} tabIndex={focusTitle ? -1 : undefined} className="outline-none flex min-w-0 flex-1 items-center gap-1.5 text-base font-semibold">
							<Icon className={cn("size-4 shrink-0 text-muted-foreground", iconCls)} />
							<span className="min-w-0 truncate">{title}</span>
							{titleExtra}
						</DialogTitle>
						{/* 标题行附加件（headerExtra）：塞在标题与全屏/✕ 之间，
						    标题 flex-1 收缩兜住——出现/消失不改变头部行高 */}
						{headerExtra}
						{/* 全屏/小窗切换（expandable 消费方才渲染；SharedPreview
						    头部同款形态与文案 key，两端一个交互语言） */}
						{expandable && (
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={t(expanded ? "main.preview.compact" : "main.preview.expand")}
								title={t(expanded ? "main.preview.compact" : "main.preview.expand")}
								onClick={() => setExpanded((v) => !v)}
								className="shrink-0"
							>
								{expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
							</Button>
						)}
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t("common.close")}
							onClick={onClose}
							className="shrink-0"
						>
							<X className="size-4" />
						</Button>
					</div>
					{meta && (
						<div className="mt-0.5 pl-[1.375rem] text-xs font-normal break-words text-muted-foreground">
							{meta}
						</div>
					)}
					{toolbar && <div data-viewer-toolbar>{toolbar}</div>}
				</div>
				{/* 正文可滚区。overflow-x-clip（2026-11-09 collector_7d2dc52a
				    「不要支持弹窗内横向滚动」）：overflow-y-auto 单轴设置时另一轴
				    按规范算成 auto——正文里超宽内容（长串/宽表）会把弹窗顶出
				    横向滚动条；clip 掉（SharedPreview/SentPreview 的
				    collector_5fc4ed32 同款口径——超宽内容应由卡内横向滚动接住，
				    调用方负责；这里是弹窗级兜底） */}
				<div ref={bodyRef} data-ime-body className="thin-sb min-h-0 flex-1 overflow-y-auto overflow-x-clip px-5 pb-2">{children}</div>
				{/* 底部动作条（无动作不渲染）。外层是「自带底板」的层：pb-[80vh]
				    与负 margin 相抵、不占布局高度，原位时底板在弹窗外被裁掉；
				    键盘弹出时整层用 transform 抬到键盘顶（ime-dialog-anchor），
				    底板盖住被顶替的正文下缘——所以必须自带不透明底色。 */}
				{footer && (
					<div data-ime-footer className="relative z-10 -mb-[80vh] flex shrink-0 flex-col bg-popover pb-[80vh]">
						{/* 行内放不下即换行（2026-11-26 collector_a8a41d06「移动端按钮溢出
					    弹窗」）：Button 是 shrink-0 + nowrap，窄屏三枚按钮（通知中心的
					    清除断线通知 + 多选 + 全部知道了 ≈ 357px > 92vw−40px）在单行里
					    直接顶出弹窗。flex-wrap 让超出的一组整体折到下一行（仍右对齐）；
					    同行放得下时布局与此前逐像素一致 */}
					<div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3">{footer}</div>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
