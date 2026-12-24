import { currentLocale } from "@unified-service/i18n";
// ─── 发给我的·只读预览（2026-10-25 collector_572a5f7d；2026-10-28
//     collector_530cb8ce 三连改）───
// 收件人点开共享条目 = 只读预览（不进编辑弹窗——收件只读语义一步到位；
// 入口 = Main 的 openItem 分流，Editor 收件只读态保留兜底）。
//
// 2026-10-28 改动（collector_530cb8ce）：
// ① 弹窗不再固定全屏——面板**适应内容**（max-h 内滚，短内容就是小卡）；
// ② 自动翻译升级：发送侧预译文（metadata.translations[myUid]）优先，收件
//    端本地 AI 翻译兜底（share-translate.ts——对方老版本客户端/语言判断
//    失手也能看到译文）；打开时无译文即时翻（loading 行）；
// ③ 译文**完整**显示，原文折叠（默认收起，点「查看原文」展开）——不再
//    译文/原文二选一切换。
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Bot, CircleArrowOutDownRight, Eye, EyeOff, Loader2, Maximize2, MessageSquareReply, Minimize2, Trash2, X } from "lucide-react";
import {
	Dialog,
	DialogContent,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { modPrefix } from "@/lib/platform";
import { useTakeOverBodyScroll } from "@/lib/take-over-scroll";
import { CopyButton } from "@/components/card-blocks";
import { copyItem } from "./copy";
import { useMdLinkGuard } from "@/components/md-link-guard";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { registerFabViewer } from "@/lib/fab-viewer";
import { translationDiffers, currentLang } from "./share";
import {
	ensureSharedTranslation,
	sharedTranslationOf,
	translationStateOf,
} from "./share-translate";
import { markSharedRead, readReceiptOf } from "./share-read";
import { shareProcOf } from "./share-proc";
import { ShareDiffBlock, diffBaseOf } from "./share-update";
import { myUid } from "@/lib/platform-auth";
import { useHideShared, useRemoveShared, useSharedHidden, useUnhideShared } from "./share-hidden";
import { sharedDisplayOf, sharedSenderOf } from "./shared-in";
import { langMatchesContent } from "./share-lang";
import { contentOf } from "./trivial-edit";
import { openReplyShared } from "./ReplySharedButton";
import { QuickReactionButton, ReactionChips, type ReactionSummary } from "./reaction-button";
import { openSharedAgent } from "./shared-agent";
import { replyRefOf, replyTargetLabelOf } from "./share-thread";
import { ReplyEntryButton, ThreadFullEntryButton } from "./thread-entry";
import { agentSourceName, isAgentSource } from "@/lib/cards";
import { MemberAvatar } from "@/components/member-avatar";
import { MetaInfoSpot } from "@/components/meta-spot";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import { MD_IMG_PROPS, collapsePendingImages, resolvePendingFromBody } from "@/components/md-image";
import { ThreadNav } from "./thread-nav";
import { FoldBody, FoldToggle } from "./preview-fold";
import type { Item } from "@/lib/realtime";

// 正文 markdown 渲染：lazy 独立 chunk 不进主 bundle（同 ai-note-block 配方；
// fallback 纯文本，chunk 到位后换排版）——译文分支直用；原文块/排版壳
// 2026-11-06 collector_8c679943 起抽独立单点 original-body.tsx（回复弹窗
// 左栏也要用，再挂本文件会与 openReplyShared 成环），旧引用方零改动
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

export { MD_CLS, OriginalBody } from "./original-body";
import { MD_CLS, OriginalBody } from "./original-body";

/** md 正文加载态：components/md-body-skeleton.tsx（collector_0b029a86，
 *  四处 md 弹窗族共用——本文件译文/原文两路也走它）。 */

export function SharedPreview({
	item,
	onClose,
	autoDiff = false,
	procReplied = false,
	threadCount = 0,
	threadIds,
	onThreadNav,
	reactions,
	onReact,
}: {
	item: Item;
	onClose: () => void;
	/** 原生反应聚合 + 切换（2026-11-14 collector_386a283d：反应是消息属性
	 *  不是回复；Main 从 reactions 订阅查好喂入，预览不自建订阅）。 */
	reactions?: ReactionSummary | null;
	onReact?: (item: Item, emoji: string, mine: string | null) => void;
	/** 从「消息已更新」横幅/系统通知直达时自动展开 diff（2026-11-02
	 *  collector_a656f14d：点横幅就是冲着变更来的，不让它再点一次）。 */
	autoDiff?: boolean;
	/** 线程上已有处理回执（我的回复/Agent 自动回复，2026-11-09
	 *  collector_34ef273c「Agent 都已经自动回复了，横幅状态还是处理中」）：
	 * Main 从可见池推导喂入——处理中横幅在回执到达后隐去（发送侧
	 * shareProcPhaseOf 同口径；此前收件侧只看留档 claimed，回执到了横幅
	 * 停滞不退）。 */
	procReplied?: boolean;
	/** 本条所在对话链的可见总条数（含本条，Main 从 threadPool 现算喂入；
	 *  2026-11-11 collector_5aee1568「有回复的点开就要显示对话记录」）：
	 *  链根行（本条不是回复，replyTo 为空）此前没有任何对话入口——
	 *  >1 时补「查看对话记录」按钮，从会话卡行等路径进预览的人也能
	 *  一键跳整段对话。 */
	threadCount?: number;
	/** 同对话内**对方发给我的**可见条目 id 序列（时间升序，2026-11-11
	 *  collector_bbd8103d「预览弹窗底部中间显示左右切换按钮，方便切换到
	 *  其他回复条目」）：>1 条时底部中间 ‹ n/N › 逐条切换（Main 从
	 *  threadPool 算好喂入，序列只含本侧视角的行——对话里我自己发的行
	 *  不进收件预览的切换序列）。 */
	threadIds?: string[];
	/** 切换回调（换预览 id，弹窗不关——内容 live 跟随，译文/已读态按
	 *  item.id 各自重置）。 */
	onThreadNav?: (id: string) => void;
}) {
	const { t } = useT();
	const itemRef = useRef(item);
	itemRef.current = item;
	// Agent 自动回复判定单点（2026-11-08 collector_003c773b）：内容主体是
	// agent 的处理报告（md，常为大型报告）——①点开默认大屏（下方 large
	// 初值）②不提供回复入口（回执性质，回复 agent 的自动消息没有对象——
	// 头部「Agent 自动回复」标识照常明示来源）
	const agent = isAgentSource(item.source);
	// 大屏态（2026-11-08 collector_003c773b「大型报告不能展开查看，空间
	// 局促，应增加消息可全屏展开能力」）：普通消息默认适应内容小窗
	// （collector_530cb8ce「不要固定全屏，适应内容即可」口径保留），头部
	// 切换钮可全屏展开；Agent 回复默认大屏起手（用户附加说明「点开后默认
	// 大屏查看」）。大屏 = 更宽（64rem）+ 更高的内滚上限（92svh）——高度
	// 仍随内容自适应，短回执不硬撑满屏空白
	const [large, setLarge] = useState(agent);
	// 正文滚动手势接管（2026-11-15 collector_49f35d58「发给我的那个页面
	// 滚动不了」）：Chromium 合成器对 fixed 弹窗内滚动区的 hit-test 失效
	// 是引擎层全体（见 take-over-scroll 头注释），ViewerDialog 壳已接兜底
	// 而本预览自建壳此前漏接——d87e38ab 起收件侧点卡一律进本预览。同款
	// callback ref 已收敛为 useTakeOverBodyScroll（2026-11-25）。
	const bodyRef = useTakeOverBodyScroll();
	// 查看类弹窗 FAB 提层注册（fab-viewer，collector_a68efd75）：挂载即开、
	// 卸载即关——onClose 是 Main 的内联 setSharedPreviewId(null)，语义恒定。
	// keep（2026-10-29 collector_dc44b35d，SentPreview 同款）：点 FAB 开快录
	// 不关本弹窗，sheet 关了回来预览还在；FAB 保持右下原位提层不变
	useEffect(() => registerFabViewer("shared-preview", onClose, { keep: true }), [onClose]);
	// 译文态（发送侧 metadata → 收件端本地缓存，share-translate 合并口径）；
	// 同一弹窗内条目内容 live 更新（原件共享语义）经 item 引用自然重取
	const [tr, setTr] = useState(() => sharedTranslationOf(item));
	const [trState, setTrState] = useState(() => translationStateOf(item));
	const [showOriginal, setShowOriginal] = useState(false);
	// 转圈行显示判据（2026-11-08 collector_33d4316d「有时候抖一下」）：同语言
	// 内容不需要翻译——ensureSharedTranslation 在 effect 里会同步判 skip，但
	// 首帧已经渲染过「正在翻译…」行，第二帧才消失 = 打开瞬间一次 ~20px 高度
	// 回落（垂直居中弹窗跟着上跳）。用同一条同步判据在首帧就短路，转圈只在
	// 真正要翻（异语言）时出现。
	const translating =
		!langMatchesContent(currentLang(), contentOf(item)) &&
		(trState === "pending" || trState === "none");
	useEffect(() => {
		// 打开/切换条目：无译文（未判 skip、不在途）即时触发收件端翻译
		setTr(sharedTranslationOf(item));
		setTrState(translationStateOf(item));
		// 大屏初值跟随条目形态（agent 回复默认大屏，普通消息回到小窗——
		// 同弹窗实例切换条目的罕见路径也保持口径）
		setLarge(isAgentSource(item.source));
		// 无条件调 ensure（幂等层自短路：译文在/pending/same-skip 全秒回），
		// retryFail 对失败类 skip 的 TTL 盲区当场重试——点开预览是最需要译文
		// 的时刻（2026-11-16 collector_d62555bc：401/502 失败后 10min 盲区里
		// state=skip 连重试入口都没有，collector_9fe25751 至今无译文）
		void ensureSharedTranslation(item, { retryFail: true });
		// 点开就是已读（2026-10-30 collector_deb184d9）：fire-and-forget 回执
		// 写回发送者条目（markSharedRead 内部幂等 + 失败静默下次重试）
		void markSharedRead(item);
	}, [item.id]);
	// 翻译完成事件（share-translate 派发）：同条刷新译文态
	useEffect(() => {
		const h = (e: Event) => {
			const d = (e as CustomEvent<{ id?: string }>).detail;
			if (d?.id !== item.id) return;
			const cur = itemRef.current;
			setTr(sharedTranslationOf(cur));
			setTrState(translationStateOf(cur));
		};
		window.addEventListener("collector:share-tr", h);
		return () => window.removeEventListener("collector:share-tr", h);
	}, [item.id]);
	// 假译文（译文≈原文，语言一致）不进译文分支——正文直接原文、无折叠
	// 入口（collector_02a6f664）；tr 存在时 trState=ready，loading 不会误显
	const differs = translationDiffers(item, tr);
	// 回复指针（2026-10-30 collector_10904915）：对方这条是对哪条消息的回复
	// ——收件侧同样要能看出（消息列表里各条互不相认正是本需求要治的），
	// 点击铺开整段对话
	const replyTo = replyRefOf(item) ? replyTargetLabelOf(item) : null;
	// 隐藏（2026-10-30 collector_jvgkrkik「别人发来的，不能删除，改成隐藏」）：
	// 把这条消息收进「发给我的」底部的已隐藏分组（跟账号跨端，发送者那边
	// 不动）；从已隐藏分组点开预览时按钮反向变成「恢复显示」。
	const hideShared = useHideShared();
	const removeShared = useRemoveShared();
	const unhideShared = useUnhideShared();
	const hidden = useSharedHidden().has(item.id);
	const mdLink = useMdLinkGuard();
	const sender = sharedSenderOf(item.ownerUid);
	const senderName = sender.name;
	const when = item.createdAt ? new Date(item.createdAt).toLocaleString(currentLocale()) : "";
	// 处理状态（2026-11-08 collector_5ebc340d）：已认领处理中（「交给 Agent
	// 处理」回执写回发送者原件，live 推送两端同步）——收件侧展示防重复派活
	// （这条已经接过手了）；「已处理」终态不提示（回复本身就在对话里）
	const procClaimed = shareProcOf(item);
	const procClaimedTime = procClaimed
		? new Intl.DateTimeFormat(currentLang(), {
				month: "numeric",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			}).format(new Date(procClaimed.at))
		: "";
	return (
		<Dialog
			open
			onOpenChange={(v) => {
				if (!v) {
					// 关闭吞幽灵点击（三层防线②，AiNoteBadge 弹窗同款）
					swallowGhostClick();
					onClose();
				}
			}}
			// 禁外点关闭（同 AiNoteBadge 弹窗 collector_dc58a9a7）：选文拖选
			// 水滴手柄的 pointerdown 落 dialog 外会误关——关闭走 ✕ / Esc
			disablePointerDismissal
		>
			{/* 适应内容（2026-10-28 collector_530cb8ce「不要固定全屏，适应内容
			    即可」）：不钉 h-svh 全屏——高度随内容、超长才内滚（max-h 85svh），
			    宽度 min(92vw, 40rem) 居中卡，两端同一形态。大屏态（2026-11-08
			    collector_003c773b）放宽到 64rem / 92svh——大型报告舒展读；
			    width/max-height 两端都是长度可平滑插值，切换走统一曲线（动效
			    只碰可插值属性纪律）；高度本身 auto 不参与过渡（内容不足上限时
			    弹窗仍贴内容，短回执不硬撑空白） */}
			<DialogContent
				showCloseButton={false}
				className={cn(
					// max-w-none 必带（2026-11-08 collector_518b3d2e「大屏展示
					// 主要是宽度！」）：vendor DialogContent 基类 max-w-md（448px）
					// 会压死下面所有自定义宽度——此前 40rem/64rem 全被截到 448px，
					// 大屏/小窗宽度一模一样、只有高度差一点，正是本单实锤
					"flex max-w-none flex-col gap-0 overflow-hidden rounded-3xl border p-0",
					"transition-[width,max-height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
					large
						// 大屏 = 近乎全屏（2026-11-09 collector_c9b1f2e6「要支持扩展
						// 到近乎全屏展示……最大限制到窗口大小，但留点间距，不要完全
						// 占满」）：此前 64rem 上限在大窗口上只到半屏、根本算不上
						// 「全屏展开」——放宽到 96vw × 92svh（vw/svh 恒以当前窗口为
						// 界，天然不会超出窗口），四周留可见间距不占满；移动端保持
						// 100vw 全幅（collector_003c773b 原口径）
						? "max-h-[92svh] w-screen sm:w-[96vw]"
						// 小窗在 sm 起必须显式给宽度：基类带 sm:w-full（桌面整屏宽），
						// 不定就压过这里的 40rem
						: "max-h-[85svh] w-[min(92vw,40rem)] sm:w-[min(92vw,40rem)]"
				)}
			>
				{/* 头部：发送者身份（2026-10-30 collector_deb184d9 对称 SentPreview
				    的「发给 X」——一眼知道谁发的，头像回落链 sharedSenderOf）+
				    ✕；时间另起一行（2026-10-30 collector_e8468358「像这样的时间
				    放到下一行显示，不然会把标题挤掉」——此前与标题同行 shrink-0，
				    把标题 truncate 到只剩省略号；ViewerDialog 的 meta 行同款：
				    缩进对齐标题文字） */}
				<div className="flex shrink-0 items-center gap-2.5 px-5 pt-4 pb-2">
					<MemberAvatar
						name={senderName || t("main.sharedSenderFallback")}
						avatarUrl={sender.avatarUrl}
						className="size-8 shrink-0 text-sm"
					/>
					<div className="min-w-0 flex-1">
						<DialogTitle className="flex min-w-0 items-center gap-1.5 text-base font-semibold">
							{/* 「发给我的」身份标识 = 带圈右下箭头（collector_ce231ffa
							    定方向 → collector_7d574c3a 加圆圈：裸箭头看着小、
							    与 Send 纸飞机不协调）：发出 = Send 朝右上 / 收到 =
							    CircleArrowOutDownRight 朝右下；与 logo 菜单入口图标
							    同源，Mailbox 退役 */}
							<CircleArrowOutDownRight className="size-4 shrink-0 text-muted-foreground" />
							<span className="min-w-0 truncate">
								{t("main.sharedFrom", { name: senderName || t("main.sharedSenderFallback") })}
								{/* Agent 代发/自动回复明示（2026-11-08）：agent 写
								    条目绝不伪装成发送者手写——文案按来源分（
								    collector_7e90104b「对方一看就要知道是 Agent
								    代发的」）：shared-agent 回执（「你发来的消息
								    已处理」）是自动回复；其余 agent: 来源（替
								    发送者带话/通知）是代发 */}
								{agent && (
									<span className="font-normal text-muted-foreground">
										{" · "}
										{t(
											agentSourceName(item.source) === "shared-agent"
												? "main.agentAutoReply"
												: "main.agentSentBy"
										)}
									</span>
								)}
							</span>
						</DialogTitle>
						{/* 时间行 + 元数据图标（2026-11-11 collector_bbd8103d「预览
						    弹窗也要显示元数据图标，方便 copy 条目 id」）：卡片 meta 行
						    同构——时间左、Info 图标右，点开 id 一键复制（发送者/创建
						    时间/来源同弹层；与 SentPreview 头部对称） */}
						<div className="mt-0.5 flex items-center gap-1.5 pl-[1.375rem] text-xs font-normal text-muted-foreground">
							{when && <span>{when}</span>}
							<MetaInfoSpot item={item} inSheet />
						</div>
					</div>
					{/* 大屏/小窗切换（2026-11-08 collector_003c773b「应增加消息
					    可全屏展开能力」）：大型报告空间局促时一键展开，短内容
					    回落小窗——所有收件消息都有，不只 agent 回复 */}
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={t(large ? "main.preview.compact" : "main.preview.expand")}
						title={t(large ? "main.preview.compact" : "main.preview.expand")}
						onClick={() => setLarge((v) => !v)}
						className="shrink-0"
					>
						{large ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
					</Button>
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
				{/* 正文：译文完整 + 原文折叠（2026-10-28 collector_530cb8ce——替换
				    原「译文⇄原文」二选一切换）；翻译中先看原文 + loading 行 */}
				{/* overflow-x-clip（2026-11-04 collector_5fc4ed32）：overflow-y-auto
				    单轴设置时另一轴按规范算成 auto——正文里超宽内容（长串/图）会把
				    弹窗顶出横向滚动条；clip 掉（内容侧 MD_CLS 已保证正常换行不丢
				    内容，这里只是兜底）。 */}
				<div ref={bodyRef} onClick={mdLink} className="thin-sb min-h-0 flex-1 overflow-y-auto overflow-x-clip px-5 pb-2">
					{/* 处理中提示条（2026-11-08 collector_5ebc340d 处理状态机）：这
					    条消息已被认领（交给 Agent 处理）——收件侧一眼可辨，防重复
					    派活；amber 调与回复自 X 行同形态。对方（发送者）那边同刻起
					    「已发送」视图亮「处理中」徽章。回执到达（我的回复/Agent
					    自动回复，procReplied）即隐去——「已处理」终态不提示（回复
					    本身就在对话里，collector_34ef273c 横幅停滞修复） */}
					{procClaimed?.status === "claimed" && !procReplied && (
						<div className="animate-section-in mb-3 flex w-full items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-left text-xs leading-relaxed text-amber-700 dark:text-amber-400">
							<Bot className="mt-0.5 size-3.5 shrink-0" />
							<span className="min-w-0 break-words">
								{procClaimedTime
									? t("main.proc.agentBannerAt", { time: procClaimedTime })
									: t("main.proc.agentBanner")}
							</span>
						</div>
					)}
					{/* 回复自 X / 查看整段对话（两入口同形态，单点拆出
					    thread-entry.tsx——点击由 Main 先关预览再开线程弹窗，
					    弹窗单显规矩；语义注释见该文件头） */}
					{replyTo && (
						<ReplyEntryButton
							itemId={item.id}
							target={replyTo}
							/* 锚到被引用那条（collector_b5414b59：点「回复自 X」直入
							   对话定位到 X） */
							anchorId={replyRefOf(item)?.id}
						/>
					)}
					{!replyTo && threadCount > 1 && (
						<ThreadFullEntryButton itemId={item.id} count={threadCount} />
					)}
					{tr && differs ? (
						<>
							<Suspense fallback={<MdBodySkeleton />}>
								{/* 骨架加载态 + 淡入（collector_0b029a86，同 OriginalBody） */}
								<div className="animate-section-in">
									<Markdown className={MD_CLS} {...MD_IMG_PROPS}>{collapsePendingImages(resolvePendingFromBody(tr.text, item.body))}</Markdown>
								</div>
							</Suspense>
							{/* 原文折叠区：默认收起（折叠或省略展示原文），点击展开。
							    不带分隔线（2026-10-28 collector_830e1c02）。
							    折叠动效/常挂载口径见 preview-fold（2026-10-29
							    collector_dc44b35d：高度过渡摊平突变 + lazy chunk
							    预热，首次展开无 fallback→排版二跳） */}
							<div className="mt-4">
								<FoldToggle open={showOriginal} onToggle={() => setShowOriginal((v) => !v)}>
									{showOriginal
										? t("main.preview.hideOriginal")
										: t("main.preview.showOriginal")}
								</FoldToggle>
								<FoldBody open={showOriginal}>
									<div className="pb-2">
										<OriginalBody item={item} muted />
									</div>
								</FoldBody>
							</div>
						</>
					) : (
						<>
							<OriginalBody item={item} />
							{translating && (
								<div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
									<Loader2 className="size-3.5 animate-spin" />
									{t("main.preview.translating")}
								</div>
							)}
						</>
					)}
					{/* 变更 diff 折叠区（2026-11-02 collector_a656f14d「点进去预览
					    的时候要能 diff 查看变更的部分」）：发送者编辑过这条消息
					    （shareHistory 版本快照 + contentUpdatedAt）→「查看变更」
					    展开红删绿增对比——**基准 = 我已读时看到的版本**（diffBaseOf
					    按 readReceipt 定位，diff 出的正是「这次更新改了什么」而非
					    从首发起的累计变更）；打开预览即回执刷新（markSharedRead 按
					    contentUpdatedAt 重报），「已更新」徽标/横幅随之消，diff
					    入口保留（核对用）。autoDiff = 更新横幅直达时自动展开 */}
					{(() => {
						const me = myUid();
						const base = diffBaseOf(item, (me && readReceiptOf(item)[me]) || null);
						return base ? (
							<ShareDiffBlock key={item.id} base={base} item={item} defaultOpen={autoDiff} />
						) : null;
					})()}
				</div>
				{/* 反应 chip 行（2026-11-15 collector_400c946b）：**移出消息体**
				    ——反应入口在底部动作栏（快捷表情钮），chip 只是既有反应的
				    展示，贴着动作栏上方常显；无反应时不占位（ReactionChips 自
				    返回 null）。不传 onToggle = 只读展示（唯一入口 = 底部快捷
				    钮，避免预览里又出一个选择器入口）。 */}
				<ReactionChips summary={reactions} className="shrink-0 px-5 pb-2" />
				{/* 底部动作**图标化 + 去关闭**（2026-10-30 collector_700c7d06
				    「底部按钮不需要关闭，其他按钮也要简化一下，尤其是中间那个，
				    太长了」）：三个文字钮（隐藏 /「转存为我的」/ 关闭）在窄屏
				    挤成一行、中间的转存文案最长——全部换图标钮（转存已退役，
				    2026-11-07 起该位换复制；SentPreview
				    底部同款形态：ghost + icon-sm + aria-label/title 保语义，
				    与头部 ✕、SentCard 动作钮同一套语言）；关闭钮撤除（头部 ✕
				    / Esc 已承担，纯重复）。**pr-20 让位已撤**（collector_b60fcf91
				    机制化）：FAB 遮挡由 fab-viewer 碰撞判定接管 */}
				{/* 底部按钮排布（2026-11-08 collector_dd01b42c 用户定案）：
				    左组 = 复制 + 隐藏（复制在隐藏左侧），右组 = 发给 Agent + 回复
				    （回复在最右，与发给 Agent 对调——看完全文后回复是主场景，
				    贴最右最顺手）。历史脉络：图标化 + 去关闭（collector_700c7d06）
				    → 转存位换复制（collector_c380334f）→ 本单重排。 */}
				<div className="flex shrink-0 items-center gap-1 border-t py-3 pl-5 pr-5">
					{/* 复制（左组首位，2026-11-08 collector_dd01b42c「把复制按钮
					    放到隐藏按钮左侧」）：内容按**当前显示**复制（有译文复制译文，
					    与卡片 copy 口径一致；⌘ 点击补 tags 同 copyItem 语义） */}
					<CopyButton
						onCopy={(m) => copyItem(sharedDisplayOf(item), m)}
						title={t("card.copy.title", { mod: modPrefix })}
						className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
					/>
					{/* 隐藏 / 恢复（2026-10-30 collector_jvgkrkik「改成隐藏吧」）：
					    隐藏 = 收进「发给我的」底部已隐藏分组（可再恢复），不删
					    数据、不影响发送者——所以是低调中性色，不再是删除态红警示 */}
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label={t(hidden ? "main.sharedUnhide" : "main.sharedHide")}
						title={t(hidden ? "main.sharedUnhide" : "main.sharedHide")}
						onClick={() => {
							if (hidden) unhideShared(item.id);
							else hideShared(item.id);
							onClose();
						}}
					>
						{hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
					</Button>
					{/* 会话内切换（2026-11-11 collector_bbd8103d「预览弹窗底部中间
					    显示左右切换按钮，方便切换到其他回复条目」）：同对话本侧
					    多条时 ‹ n/N › 居中切换；单条不渲染（mx-auto 空壳仍占位，
					    维持左组贴左/右组贴右的原布局，此前由隐藏钮 mr-auto 承担） */}
					<div className="mx-auto flex items-center">
						{threadIds && onThreadNav && (
							<ThreadNav ids={threadIds} currentId={item.id} onNav={onThreadNav} />
						)}
					</div>
					{/* 发给 Agent（2026-11-07 collector_89b1565d：转存退役——收到的
					    消息不再复制一份，直接交给 Agent 处理）。先关预览再开确认
					    弹窗（弹窗单显规矩），事件到 Main 的 SharedAgentHost */}
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={t("ed.share.agentAction")}
						title={t("ed.share.agentAction")}
						onClick={() => {
							onClose();
							openSharedAgent(item);
						}}
					>
						<Bot className="size-4" />
					</Button>
					{/* 快捷反应入口（2026-11-15 collector_400c946b「快捷反应表情
					    替换添加表情图标」）：原 SmilePlus「添加表情」入口退役——
					    点一下直接加 👍（我已反应则图标回显我那枚，点击取消），
					    不弹选择器；反应 chip 的展示在动作栏上方（不在消息体里
					    重复一份） */}
					{!agent && item.ownerUid && onReact && (
						<QuickReactionButton item={item} summary={reactions} onToggle={onReact} />
					)}
					{/* 回复（最右，2026-11-08 collector_dd01b42c「回复按钮放到最
					    右侧，和发给 Agent 按钮对调」；2026-10-30 collector_224a60c1
					    回复入口）：看完全文再回复的主场景入口——先关预览再开回复
					    弹窗（弹窗单显规矩），事件到 Main 的 ReplySharedHost。
					    Agent 自动回复不渲染（2026-11-08 collector_003c773b 用户
					    定案「不需要回复」——自动回执没有回复对象，卡片侧入口
					    在 ReplySharedButton 同步收口） */}
					{!agent && (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t("ed.share.reply")}
							title={t("ed.share.reply")}
							onClick={() => {
								onClose();
								openReplyShared(item);
							}}
						>
							<MessageSquareReply className="size-4" />
						</Button>
					)}
					{/* 直接删除（2026-11-07 collector_d3eef70a「发给我的消息也要
					    支持直接删除」；2026-11-08 collector_c1d7e4db 曾退役，
					    collector_6f769457 最终定案「删除功能是要的」恢复）：
					    比隐藏更干脆——从一切收件面消失、无恢复入口（发送者原件
					    不动）。destructive 操作走确认弹窗；先关预览再弹（弹窗
					    单显规矩），确认才删。复制/发给 Agent 已由 0b9073fb 重排
					    到中部，此处不重复 */}
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={t("main.sharedRemove")}
						title={t("main.sharedRemove")}
						className="hover:text-destructive"
						onClick={() => {
							onClose();
							void confirmDialog({
								title: t("main.sharedRemoveConfirmTitle"),
								description: t("main.sharedRemoveConfirmDesc"),
								confirmText: t("main.sharedRemoveConfirmYes"),
								destructive: true,
							}).then((ok) => {
								if (ok) removeShared(item.id);
							});
						}}
					>
						<Trash2 className="size-4" />
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
