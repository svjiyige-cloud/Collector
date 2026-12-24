// ─── 已发送·只读预览（2026-10-28 collector_1b50cca5「点开以查看为主，而
//     不是编辑」）───
// 发件侧点开 = 查看弹窗（信息组织：发给谁 + 什么时候发的 + 内容原文 +
// 「对方看到的译文」折叠核对——本组翻译主题的发送侧视角）；编辑/撤回是
// 弹窗里的**显式动作**（查看为主，不默认进编辑器）。与收件侧 SharedPreview
// 同壳（适应内容、非全屏；md 渲染 lazy chunk），区别：
// - 主显示 = 原文（发送者看自己写的东西）；译文是「对方视角」核对位，
//   默认折叠、带语言名标注
// - 动作 = 编辑（进编辑弹窗）/ 撤回发送（shareToUid 置 null 回收集箱）；
//   Agent 写的条目没有编辑入口（2026-11-08 collector_4157c11b）；
//   不放删除（破坏性动作不进查看弹窗——卡片右键/多选已有）
import { Suspense, lazy, useEffect, useState } from "react";
import { CornerUpLeft, Eye, EyeOff, Languages, Loader2, Pencil, SendHorizonal, Undo2, Users, X } from "lucide-react";
import {
	Dialog,
	DialogContent,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { AgentBadge } from "@/components/agent-badge";
import { useMdLinkGuard } from "@/components/md-link-guard";
import { CopyButton } from "@/components/card-blocks";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { modPrefix } from "@/lib/platform";
import { useTakeOverBodyScroll } from "@/lib/take-over-scroll";
import { isAgentSource } from "@/lib/cards";
import { currentTeamProfile } from "@/lib/platform-teams";
import { recallShare, langNameOf, currentLang, translationDiffers } from "./share";
import { sharedTranslationOf } from "./share-translate";
import { ensureSentTranslation } from "./sent-translate";
import { useSentReadMeta } from "./sent-read-meta";
import { copyItem } from "./copy";
import { registerFabViewer } from "@/lib/fab-viewer";
import { sentAtOf, sentRecipientOf, sentTranslationOf } from "./sent";
import { useHideSent, useUnhideSent, useSentHidden } from "./sent-hidden";
import { ShareDiffBlock, diffBaseOf } from "./share-update";
import { openShareThread, replyRefOf, replyTargetLabelOf } from "./share-thread";
import { MD_CLS, OriginalBody } from "./SharedPreview";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import { MD_IMG_PROPS, collapsePendingImages, resolvePendingFromBody } from "@/components/md-image";
import { MemberAvatar } from "@/components/member-avatar";
import { MetaInfoSpot } from "@/components/meta-spot";
import { ThreadNav } from "./thread-nav";
import { FoldBody, FoldToggle } from "./preview-fold";
import { QuickReactionButton, ReactionChips, type ReactionSummary } from "./reaction-button";
import type { Item } from "@/lib/realtime";

// 正文 markdown 渲染：lazy 独立 chunk（SharedPreview 同配方）
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);
// 排版壳共用 SharedPreview 的 MD_CLS（2026-11-04 collector_5fc4ed32 起两壳
// 同源——防撑宽三件同享，此前两份重复定义）

// 按需补译的会话内记账（模块级，切条目/重开预览不重复烧 AI；刷新页面重置
// ——失败的下次还能再试一次）。实际补跑在 items/sent-translate.ts（与 Main 的
// useSentTranslate 后台 watcher 同一入口：成员表本地优先、拿不到返回 retry
// 不记账——此前直接读成员表缓存，缓存未就绪就白记一次、本会话再也不补）。
const trTried = new Set<string>();

export function SentPreview({
	item,
	onEdit,
	onClose,
	replyCount = 0,
	threadIds,
	onThreadNav,
	reactions,
	onReact,
}: {
	item: Item;
	/** 编辑动作（查看为主的例外通道）：Main 关预览 + 开编辑弹窗。 */
	onEdit: (item: Item) => void;
	onClose: () => void;
	/** 原生反应聚合 + 切换（2026-11-14 collector_386a283d：发件侧看得见
	 *  对方/团队的反应；反应是消息属性，不进对话记录）。 */
	reactions?: ReactionSummary | null;
	onReact?: (item: Item, emoji: string, mine: string | null) => void;
	/** 被回复条数（2026-10-30 collector_10904915）：原始消息上有回复时给出
	 *  「N 条回复」入口，直达整段对话。 */
	replyCount?: number;
	/** 同对话内**我发出的**可见条目 id 序列（时间升序，2026-11-11
	 *  collector_bbd8103d「预览弹窗底部中间显示左右切换按钮，方便切换到
	 *  其他回复条目」）：>1 条时底部中间 ‹ n/N › 逐条切换（Main 从
	 *  threadPool 算好喂入，序列只含本侧视角的行——对方发来的行不进
	 *  发件预览的切换序列）。 */
	threadIds?: string[];
	/** 切换回调（换预览 id，弹窗不关——内容 live 跟随）。 */
	onThreadNav?: (id: string) => void;
}) {
	const { t } = useT();
	// 正文滚动手势接管（2026-11-15 collector_49f35d58「我发送的页面也滚动
	// 不了」）：与 SharedPreview 同批补——自建壳的 overflow-y-auto 正文区
	// 同样吃 Chromium 合成器 fixed 弹窗 hit-test 失效（take-over-scroll 头
	// 注释），同款 callback ref 已收敛为 useTakeOverBodyScroll。
	const bodyRef = useTakeOverBodyScroll();
	// 查看类弹窗 FAB 提层注册（fab-viewer，collector_a68efd75）：挂载即开、
	// 卸载即关——onClose 是 Main 的内联 setSentPreviewId(null)，语义恒定。
	// keep（2026-10-29 collector_dc44b35d「fab 唤起后，预览弹窗就会隐藏，
	// 应该保留的」）：点 FAB 开快录**不关本弹窗**——sheet（z-70）关了回来
	// 预览还在，边看边记；FAB 保持右下原位提层不变
	useEffect(() => registerFabViewer("sent-preview", onClose, { keep: true }), [onClose]);
	const rc = sentRecipientOf(item);
	// 团队档案（2026-10-29 collector_2cafd643「团队头像不生效」）：发给团队
	// 时头部身份位用当前团队的 logo/展示名（teams-cache，设置面板/挂载焐热
	// 双路保鲜）；未拉到回落原默认形态（灰 Users 图标 + 泛称文案）
	const teamProfile = rc.team ? currentTeamProfile() : null;
	const name = rc.team
		? teamProfile?.name || t("ed.share.team")
		: rc.name || t("main.sharedSenderFallback");
	const tr = sentTranslationOf(item);
	// 发送侧译文按需补齐（2026-10-30 collector_978006bf / collector_2a9721a0「已
	// 发送的这条消息怎么看不到译文呢？他是英文环境啊，我是中文！」）：预译只在
	// 发送动作里 fire-and-forget 触发，存量条目/当时成员 lang 未就绪/翻译失败就
	// 没有译文落库——打开预览即补一次（ensureSentTranslation 内含同语言预判与
	// 失败静默，成员表没拉到返回 retry 时撤销记账，下轮还能再试）；同一条目同
	// 一会话只试一次，防止反复烧 AI。补译期间显示「正在生成」占位，避免用户以
	// 为什么都没有。
	const [trLoading, setTrLoading] = useState(false);
	useEffect(() => {
		if (tr || item.shareToUid === "__team__" || !item.shareToUid) {
			setTrLoading(false);
			return;
		}
		if (trTried.has(item.id)) return;
		trTried.add(item.id);
		setTrLoading(true);
		void ensureSentTranslation(item).then((outcome) => {
			if (outcome === "retry") trTried.delete(item.id);
			setTrLoading(false);
		});
	}, [item, tr]);
	// 回复指针（2026-10-30 collector_10904915）：目标摘要走发送时快照
	const replyTo = replyRefOf(item) ? replyTargetLabelOf(item) : null;
	// Agent 代发行「观看者译文」主显（2026-11-09 collector_f2658dd8「Agent
	// 回复对我这边的显示咋还是英文」）：agent 替我写给对方的内容常为对方
	// 语言——对话记录弹窗（collector_34ef273c）与已发送卡片已译文主显，发
	// 件侧预览同口径：有我的语言译文时主显译文、原文折叠对照（译文写回
	// metadata 后 item 引用更新 live 翻转）
	const agentSentRow = isAgentSource(item.source);
	const agentTr = agentSentRow ? sharedTranslationOf(item) : null;
	const agentTrOk = agentTr && translationDiffers(item, agentTr) ? agentTr : null;
	const [origOpen, setOrigOpen] = useState(false);
	// 已读状态（2026-10-30 collector_deb184d9）：收件人点开「发给我的」预览
	// 即回执（metadata.readReceipt live 推送）——单发显已读时刻，群发显人数
	// （N/M + 名单 title，与 SentCard 已读标同口径；三态染色）。展示派生拆
	// sent-read-meta.ts（2026-11-21 行数守卫 550 超限，同日省日期口径的
	// 完整沿革注释也在那边）
	const { readState, readRoster, readAtFull, readLabel, readAt, readN } = useSentReadMeta(item);
	// 处理状态不放预览（2026-11-09 collector_0199bba6）：卡片 tag 行徽章已
	// 覆盖，预览不重复推导（procDone prop 同步退役）
	const [showTr, setShowTr] = useState(false);
	const mdLink = useMdLinkGuard();
	// 隐藏（2026-11-02 collector_9ba0f8ac「预览弹窗底部也要支持隐藏」）：
	// SentCard 隐藏钮同款动作（sentHidden 集合，纯视线收纳——不撤回、对方
	// 不受影响）；从「已隐藏」分组点开预览时按钮反向成「恢复显示」
	// （SharedPreview 同款 hidden 反向，可立即反悔）
	const hideSent = useHideSent();
	const unhideSent = useUnhideSent();
	const hidden = useSentHidden().has(item.id);
	// 头部时间（SharedPreview 同款 toLocaleString——读者本地时区）
	const when = sentAtOf(item)
		? new Intl.DateTimeFormat(currentLang(), {
				month: "numeric",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			}).format(new Date(sentAtOf(item)))
		: "";
	return (
		<Dialog
			open
			onOpenChange={(v) => {
				if (!v) {
					// 关闭吞幽灵点击（三层防线②，SharedPreview 同款）
					swallowGhostClick();
					onClose();
				}
			}}
			// 禁外点关闭（同 SharedPreview collector_dc58a9a7）：关闭走 ✕ / Esc
			disablePointerDismissal
		>
			{/* 适应内容（SharedPreview 同形态）：不钉全屏——高度随内容、超长才
			    内滚（max-h 85svh），宽度 min(92vw, 40rem) 居中卡 */}
			<DialogContent
				showCloseButton={false}
				// max-w-none / sm:w-* 必带（2026-11-08 collector_518b3d2e 宽度
				// 封顶根治）：vendor 基类 max-w-md（448px）+ sm:w-full 会压死这里的
				// 40rem——桌面端此前恒 448px
				className="flex max-h-[85svh] w-[min(92vw,40rem)] max-w-none flex-col gap-0 overflow-hidden rounded-3xl border p-0 sm:w-[min(92vw,40rem)]"
			>
				{/* 头部：收件人（发给谁——本条需求第一句）+ ✕；时间/已读另起
				    一行（2026-10-30 collector_e8468358 同款修正——此前时间与
				    已读状态挤在标题行，标题被 truncate 成省略号；meta 行缩进
				    对齐标题文字，ViewerDialog 配方） */}
				<div className="flex shrink-0 items-center gap-2.5 px-5 pt-4 pb-2">
					{rc.team ? (
						// 团队收件人头像（collector_2cafd643）：档案（logo/名）走
						// MemberAvatar 同款（logo 圆头像 / 团队名首字母块，设置面板
						// 团队列表同口径）；未拉到回落灰 Users（原默认形态）
						teamProfile ? (
							<MemberAvatar
								name={teamProfile.name}
								avatarUrl={teamProfile.logo}
								className="size-8 text-sm"
							/>
						) : (
							<span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
								<Users className="size-4" />
							</span>
						)
					) : (
						<MemberAvatar name={name} avatarUrl={rc.avatarUrl} className="size-8 text-sm" />
					)}
					<div className="min-w-0 flex-1">
						<DialogTitle className="flex min-w-0 items-center gap-1.5 text-base font-semibold">
							<SendHorizonal className="size-4 shrink-0 text-muted-foreground" />
							<span className="min-w-0 truncate">
								{t("main.sent.to", { name })}
							</span>
							{/* Agent 代发明示（2026-11-08 collector_e3ec8d50 起
							    header 常驻文字胶囊；2026-11-21 collector_d06e457c
							    「头部搞坏了，位置不够」精简移位）：胶囊 ~85px 在窄屏
							    标题行把「发给 X」truncate 挤坏、连带 meta 行 ⓘ 换行
							    ——文字胶囊退役，精简成 violet 图标；2026-11-21
							    collector_3a7c8bed「图标放标题那边，不要放已读文本
							    后面」：图标组紧跟标题文字（标题缩略吸收挤压），
							    不再挂 meta 行尾部 ml-auto（窄屏会被挤掉行） */}
							<span className="flex shrink-0 items-center gap-1.5">
								{isAgentSource(item.source) && (
									<AgentBadge source={item.source} compact />
								)}
								<MetaInfoSpot item={item} inSheet />
							</span>
						</DialogTitle>
						{/* meta 行 nowrap（2026-11-21 collector_d06e457c）：flex-wrap 在
						    360px 窄屏必然把右侧图标组挤掉行（内容区 ~183px <
						    时间+已读+图标组 ~213px）——去掉 wrap，已读 min-w-0 truncate
						    弹性吸收极窄（完整时刻在 title），时间 shrink-0 常驻。
						    图标组已上移标题行（collector_3a7c8bed），本行只留时间+已读 */}
						<div className="mt-0.5 flex min-w-0 items-center gap-x-2 pl-[1.375rem] text-xs font-normal">
							{when && <span className="shrink-0 text-muted-foreground">{when}</span>}
							{/* 处理状态不放预览（2026-11-09 collector_0199bba6 用户
							    定案「已处理标志就不要放到预览弹窗了，我在卡片上能看
							    到。你放这个已处理，会把已读时间挤到下边去」）：卡片
							    tag 行的徽章（SentCard，collector_81f6e81f 定案位置）
							    已覆盖 claimed/done 两态，预览头部 meta 行只留时间 +
							    已读，不再重复 */}
							{/* 已读状态（2026-10-30）：emerald 已读 / muted 未读；
							    2026-11-02 collector_e77a534f 全读绿 / 部分读灰 / 未读
							    muted，title 带 N/M 名单（SentCard 已读标同口径） */}
							<span
								title={readRoster ?? readAtFull ?? undefined}
								className={cn(
									"min-w-0 truncate",
									readState.status === "all"
										? "text-emerald-600 dark:text-emerald-400"
										: readAt != null || readN > 0
											? "text-muted-foreground"
											: "text-muted-foreground/70"
								)}
							>
								{readLabel}
							</span>
						</div>
					</div>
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
				{/* 正文：原文主显（发送者看自己写的东西）。overflow-x-clip 同
				    SharedPreview（2026-11-04 collector_5fc4ed32——防弹窗横向滚动条） */}
				<div ref={bodyRef} onClick={mdLink} className="thin-sb min-h-0 flex-1 overflow-y-auto overflow-x-clip px-5 pb-2">
					{/* 回复自 X + 查看整段对话（2026-10-30 collector_10904915）：
					    这条是回复哪条的——点开铺开整条链（Main 先关预览再开
					    线程弹窗，弹窗单显规矩）；反过来被回复的原始消息显
					    「N 条回复」同样点进对话。锚定（2026-11-25
					    collector_b5414b59）：「回复自」形态锚 = 被引用那条
					    （点徽标想看的就是那条的上下文）；「N 条回复」形态
					    锚 = 自己这条（从这往下读回复） */}
					{(replyTo || replyCount > 0) && (
						<button
							type="button"
							onClick={() =>
								openShareThread(item.id, replyTo ? replyRefOf(item)?.id : item.id)
							}
							className="mb-3 flex w-full items-start gap-1.5 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-left text-xs leading-relaxed text-muted-foreground transition-colors hover:bg-muted"
						>
							<CornerUpLeft className="mt-0.5 size-3.5 shrink-0" />
							<span className="min-w-0 break-words">
								{replyTo ? (
									<>
										<span className="opacity-70">{t("main.thread.replyTo")}</span>
										<span className="ml-1 text-foreground/80">{replyTo}</span>
									</>
								) : (
									t("main.thread.replies", { n: replyCount })
								)}
							</span>
						</button>
					)}
					{agentTrOk ? (
						<>
							{/* 译文主显（伪 item：标题置空走正文口径），淡入同 md 漂移治理 */}
							<div className="animate-section-in">
								<OriginalBody item={{ ...item, title: "", body: agentTrOk.text }} />
							</div>
							{/* 原文折叠对照（SharedPreview/对话记录同款，动效口径见 preview-fold） */}
							<div className="mt-2">
								<FoldToggle open={origOpen} onToggle={() => setOrigOpen((v) => !v)} dense>
									{origOpen ? t("main.preview.hideOriginal") : t("main.preview.showOriginal")}
								</FoldToggle>
								<FoldBody open={origOpen}>
									<div className="pb-1 text-muted-foreground">
										<OriginalBody item={item} muted />
									</div>
								</FoldBody>
							</div>
						</>
					) : (
						<OriginalBody item={item} />
					)}
					{/* 变更 diff（2026-11-02 collector_a656f14d，发送方视角）：改过
					    的消息可核对「上次改动」——基准 = shareHistory 最后一个快照
					    （上次编辑前）；收件人那边看到的 diff 是按其已读版本算的
					    （SharedPreview），两边语义各归各 */}
					{(() => {
						const base = diffBaseOf(item, null);
						return base ? <ShareDiffBlock key={item.id} base={base} item={item} /> : null;
					})()}
					{/* 对方看到的译文（本组翻译主题的发送侧核对位）：默认折叠——
					    要核对才展开，不喧宾夺主。不带分隔线（2026-10-28
					    collector_830e1c02「译文上边不要带分隔线」）。展开走
					    grid-rows 0fr↔1fr 高度过渡（SharedCard 配方，2026-10-29
					    collector_dc44b35d「首次展开有抖动感」）：条件渲染时内容
					    瞬间挂载、弹窗高度突变整体跳位（居中钉住上下同扩）——
					    过渡把跳变摊成平滑生长；内容**常挂载**顺带预热 lazy 的
					    Markdown chunk，首次展开不再有 fallback→排版的高度二跳 */}
					{/* 补译进行中占位（见上方 effect）：没有它用户看到的是「什么都没有」 */}
					{!tr && trLoading && (
						<div className="mt-4 flex items-center justify-center gap-1.5 py-2 text-xs text-muted-foreground">
							<Loader2 className="size-3.5 animate-spin" />
							{t("main.sent.trGenerating")}
						</div>
					)}
					{/* 收件人未设置常用语言（2026-11-02 collector_4b13a236「Agent
					    写入的条目不根据对方语言翻译」的真相位）：发送侧无从预译
					    ——不是漏了，是不知道该译成什么；对方 App 内会按其设备语言
					    自动翻译（收件侧本地兜底）。只在成员表确认到本人且 lang 为
					    空时显示（快照没拉到/团队发不误报）——无声地什么都没有正是
					    「似乎不会翻译」误会的来源。 */}
					{!tr && !trLoading && !rc.team && rc.name && !rc.lang && (
						<div className="mt-4 flex items-start justify-center gap-1.5 px-2 py-2 text-center text-xs leading-relaxed text-muted-foreground">
							<Languages className="mt-0.5 size-3.5 shrink-0" />
							<span>{t("main.sent.trNoLang")}</span>
						</div>
					)}
					{tr && (
						<div className="mt-4">
							<FoldToggle
								open={showTr}
								onToggle={() => setShowTr((v) => !v)}
								icon={<Languages className="size-3.5" />}
							>
								{t("main.sent.theirTr", { lang: langNameOf(tr.lang) })}
							</FoldToggle>
							<FoldBody open={showTr}>
								<div className="rounded-2xl bg-muted/50 p-4 pb-2">
									<Suspense fallback={<MdBodySkeleton />}>
										{/* 骨架加载态 + 淡入（2026-11-01 collector_0b029a86
										    「首次打开弹窗加载 md 有漂移感」——同 OriginalBody） */}
										<div className="animate-section-in">
											<Markdown className={MD_CLS} {...MD_IMG_PROPS}>{collapsePendingImages(resolvePendingFromBody(tr.text, item.body))}</Markdown>
										</div>
									</Suspense>
								</div>
							</FoldBody>
						</div>
					)}
				</div>
				{/* 底部动作（查看为主，动作显式）**图标化**（2026-10-29
				    collector_2747f535「撤回发送按钮被挤溢出屏幕了，可以用图标
				    按钮嘛」）：文字按钮 ×4 在窄屏总宽超出（弹窗 92vw + pr-20
				    让位 FAB 后仅剩 ~230px，四个文字钮 ~270px）——justify-end 溢
				    出向左，最左的「撤回发送」被裁出屏。全部改图标钮（与头部 ✕、
				    SentCard 动作钮 Copy/MetaInfoSpot 形态语言一致；aria-label +
				    title 保留语义），任何视口都放得下。2026-10-30 collector_20476c75 起底部只剩三钮（撤回/编辑/复制）——底部右侧的关闭 ✕ 按用户要求撤掉（头部 ✕ / Esc 已承担关闭，纯重复）。复制复用
				    CopyButton（绿勾反馈，2026-10-29 collector_e5c3080b 加的动
				    作）顺带升级反馈。**右侧 pr-20 让位已撤**（2026-10-29
				    collector_b60fcf91 机制化）：FAB 遮挡改由 fab-viewer 几何
				    碰撞判定接管——弹窗长到盖住右下 FAB 区时 FAB 自动挪到右缘
				    中点，弹窗自己不必再为 FAB 让出内边距（短弹窗压根不撞），
				    动作栏恢复常规对称边距。collector_830e1c02 的让位是逐个弹窗
				    打补丁的最后一例，机制统一后退役 */}
				{/* 底部动作分区（2026-11-02 collector_9ba0f8ac「撤回、隐藏放左侧，
				    编辑、复制放右侧」）：左组 = 消息操作（撤回/隐藏），右组 = 内容
				    操作（编辑/复制）；全部图标钮（collector_2747f535 窄屏放得下
				    口径），aria-label + title 保留语义。⚠️ 2026-11-08
				    collector_c1d7e4db 曾把撤回一并退役，同日 collector_80f3b47d
				    用户纠正恢复撤回；collector_6f769457 最终定案删除亦恢复
				    （条目侧，消息侧保持撤回+隐藏） */}
				{/* 反应 chip 行（2026-11-15 collector_400c946b 与收件预览对称）：
				    只读展示既有反应，唯一入口 = 底部快捷表情钮（不弹选择器） */}
				<ReactionChips summary={reactions} className="shrink-0 px-5 pb-2" />
				<div className="flex shrink-0 items-center gap-2 border-t py-3 pl-5 pr-5">
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={t("ed.share.recall")}
						title={t("ed.share.recall")}
						onClick={() => {
							// 撤回需确认（2026-10-30 collector_20476c75）：confirmDialog
							// 内置于 recallShare；确认通过才撤回 + 关预览，取消弹窗留着
							void recallShare(item).then((ok) => {
								if (ok) onClose();
							});
						}}
						>
							<Undo2 className="size-4" />
					</Button>
					{/* 隐藏（collector_9ba0f8ac 左组第二钮）：SentCard 隐藏钮同款
					    动作（sentHidden 集合，纯视线收纳——不撤回、对方不受影响，
					    卡片收进「已发送」底部「已隐藏」折叠分组）；已隐藏分组点开
					    预览时反向成「恢复显示」。**隐藏即关弹窗**（2026-11-06
					    collector_d3c928be 用户定案「点隐藏的同时也要隐藏预览弹窗」
					    ——推翻此前「不关弹窗可反悔」形态：条目已收进折叠分组，
					    预览开着挡视线；反悔去「已隐藏」分组恢复）；恢复显示分支
					    不关（从已隐藏分组点开预览恢复后留着看内容） */}
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={t(hidden ? "main.sentUnhide" : "main.sentHide")}
						title={t(hidden ? "main.sentUnhide" : "main.sentHide")}
						onClick={() => {
							if (hidden) unhideSent(item.id);
							else {
								hideSent(item.id);
								onClose();
							}
						}}
						>
							{hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
					</Button>
					{/* 会话内切换（2026-11-11 collector_bbd8103d「预览弹窗底部中间
					    显示左右切换按钮，方便切换到其他回复条目」）：同对话我发出
					    的多条时 ‹ n/N › 居中切换；单条不渲染（mx-auto 空壳仍占位，
					    维持左组贴左/右组贴右的原布局——此前由编辑钮 ml-auto 承担） */}
					<div className="mx-auto flex items-center">
						{threadIds && onThreadNav && (
							<ThreadNav ids={threadIds} currentId={item.id} onNav={onThreadNav} />
						)}
					</div>
					{/* 编辑（右组首位）：内容操作。Agent 写的条目不提供编辑入口
					    （2026-11-08 collector_4157c11b） */}
					{!isAgentSource(item.source) && (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t("main.sent.edit")}
							title={t("main.sent.edit")}
							onClick={() => onEdit(item)}
							>
								<Pencil className="size-4" />
						</Button>
					)}
					{/* 快捷反应入口（2026-11-15 collector_400c946b 与收件预览对称）：
					    点一下直接加 👍（我已反应则回显我那枚，点击取消），不弹
					    选择器——发送者也能在自己的消息上 toggle（群发场景对方/
					    团队可见） */}
					{onReact && <QuickReactionButton item={item} summary={reactions} onToggle={onReact} />}
					{/* 复制当前条目（collector_e5c3080b 加；collector_9ba0f8ac 从
					    左组挪右组跟编辑作伴——都是对自己内容的操作）：CopyButton
					    绿勾反馈 + ⌘/Ctrl 带标签语义，与消息卡同口径；className
					    对齐 Button icon-sm（size-8 + size-4 图标）各钮齐高。右组
					    贴右由中段 mx-auto 占位承担（编辑钮 ml-auto 已退役） */}
					<CopyButton
						onCopy={(m) => copyItem(item, m)}
						label={t("common.copy")}
						title={t("card.copy.title", { mod: modPrefix })}
						iconClass="size-4"
						className="size-8 justify-center rounded-lg transition-colors hover:bg-muted"
					/>
				</div>
			</DialogContent>
		</Dialog>
	);
}
