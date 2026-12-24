// ─── 对话线程查看（2026-10-30 collector_10904915「我回复一个发送给我的
//     条目……应该要绑到同一个会话里，然后要能方便查看整个对话过程」）───
// 同一条分享往来（原始消息 + 后续每轮回复）在数据层早就是可用 metadata.replyOf
// 串起来的链，但此前没有任何地方把它当作「一段对话」呈现：收件方只看到一条条
// 互不相干的卡片，发件方也看不出回复针对哪条。本弹窗把整条链按时间铺开——
// 谁说的、什么时候、回复的是哪一条一目了然；底部「回复」直接续上这段对话。
// 数据入口 = share-thread.ts 的 threadEntriesOf（可见池派生，链中间缺失一环
// 也不会断成两截）；表单形态 = 查看类弹窗统一壳 ViewerDialog。
// 回复按钮：先关本弹窗再开回复弹窗（弹窗单显规矩，SharedPreview 同款做法）。
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Bot, Check, CheckCheck, ChevronDown, CornerUpLeft, EyeOff, MessagesSquare, MessageSquareReply } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { useImageViewer } from "@/components/editor-image-view";
import { ViewerBody, ViewerDialog } from "@/components/viewer-dialog";
import { CopyButton } from "@/components/card-blocks";
import { MetaInfoSpot } from "@/components/meta-spot";
import { localStampMin } from "@/lib/local-time";
import { registerFabViewer } from "@/lib/fab-viewer";
import { MemberAvatar } from "@/components/member-avatar";
import { loadAuth, myUid } from "@/lib/platform-auth";
import { modPrefix } from "@/lib/platform";
import { agentSourceName, isAgentSource } from "@/lib/cards";
import { NoticeIdInline } from "@/features/notice/notice-actions";
import { isOthersItem, translationDiffers } from "./share";
import { resolvePendingFromBody } from "@/components/md-image";
import { isSharedReadByMe, sharedDisplayOf, sharedSenderOf } from "./shared-in";
import { ensureSharedTranslation, sharedTranslationOf } from "./share-translate";
import {
	markSharedRead,
	readCountOf,
	readReceiptOf,
	shareReadStateOf,
	useOptimisticSharedRead,
	useTeamReadMembers,
} from "./share-read";
import { useSetting } from "@/lib/settings";
import { LEGACY_SHARED_SEEN } from "@/features/main/shared-banner";
import { ReadRosterSpot } from "./read-roster";
import { copyItem } from "./copy";
import { useHideSharedMany } from "./share-hidden";
import { openReplyShared } from "./ReplySharedButton";
import { openSharedAgent } from "./shared-agent";
import {
	replyTargetLabelOf,
	threadEntriesOf,
	threadIndex,
} from "./share-thread";
import type { Item } from "@/lib/realtime";

export function ShareThreadDialog({
	rootId,
	pool,
	anchorId = null,
	onClose,
}: {
	/** 链根 id（Main 从可见池算出；调用方也可以直接传任意一条的 id） */
	rootId: string;
	/** 可见全量池（未解决 + 已解决 + 归档）——线程成员从这里派生 */
	pool: Item[];
	/** 显式定位锚（2026-11-25 collector_b5414b59「点那个绿色的消息条，直接
	 *  进入整个对话并定位到对应的消息」）：「回复自 X」类引用入口点开时传
	 *  被引用那条的 id——打开直接顶格滚到它，往下读后续往来。锚不在链上
	 *  （被引用条撤回/删除）回落默认定位。 */
	anchorId?: string | null;
	onClose: () => void;
}) {
	const { t } = useT();
	// 查看类弹窗 FAB 提层注册（fab-viewer，SentPreview/SharedPreview 同款；
	// keep：点 FAB 开快录不关本弹窗，回来还在）
	useEffect(() => registerFabViewer("share-thread", onClose, { keep: true }), [onClose]);
	const entries = useMemo(() => threadEntriesOf(rootId, pool), [rootId, pool]);
	const byId = useMemo(() => threadIndex(pool), [pool]);
	// ── 打开定位（2026-11-25 collector_b5414b59 在 O91P63H2 基础上补显式
	//    锚）── 优先级：① 引用入口「回复自 X」带的显式锚（定位到 X——用户
	//    点那个徽标就是想看那条的上下文）；② 第一条**对方的、我未读**的消息
	//    （2026-11-20 collector_3632fe18「点进会话后，默认滑到未读的消息
	//    部分，不用自己滑」；未读口径 = 列表红点同源单点 isSharedReadByMe：
	//    无回执、晚于已读基线、不在本端乐观集合）；③ 全部已读 → 最后一条
	//    贴底（点开会话最常为看最新往来，IM 打开滚到底的习惯形态）。锚在
	//    **首次渲染期**用 useState 初始化锁定——本组件每次打开都重新挂载
	//    （Main 侧 key=链根 + 条件渲染），而下方 markSharedRead 的 effect
	//    会立刻把对方消息标进乐观集合，晚算就全是「已读」了。
	const [sharedSeen] = useSetting<number>("shareSeenAt", LEGACY_SHARED_SEEN);
	const optRead = useOptimisticSharedRead();
	// 锚定块位（block）也在首帧一并锁定：显式锚/未读锚 = "start"（顶格，
	// 往下读）；「全已读看最新」兜底 = "end"（**贴底**——2026-11-25
	// collector_b5414b59「你整这一半一半的算怎么回事」：此前最后一条也顶格，
	// 它是链尾、下方没有内容，555px 视口里 185px 消息 + 370px 空白 + footer
	// 难看；贴底是 IM 打开看最新的习惯形态，上方全是历史铺满，无空白）
	const [anchored] = useState<{ id: string | null; block: ScrollLogicalPosition }>(() => {
		// 显式定位锚（collector_b5414b59）：引用入口「回复自 X」点开直接滚到
		// 被引用那条（顶格、往下读后续）；锚不在链上（撤回/删除）回落默认
		if (anchorId != null && entries.some((it) => it.id === anchorId)) {
			return { id: anchorId, block: "start" };
		}
		const me0 = myUid();
		const firstUnread = entries.find(
			(it) => isOthersItem(it) && !isSharedReadByMe(it, me0, sharedSeen, optRead)
		);
		if (firstUnread) return { id: firstUnread.id, block: "start" };
		const last = entries[entries.length - 1];
		return { id: last?.id ?? null, block: "end" };
	});
	const anchoredId = anchored.id ?? null;
	// 滚动定位只做一次（打开时）：正文 md 是 lazy 骨架→真文（高度跳变），
	// 等 markdown chunk ready 再双 rAF 后滚；**实测双 rAF 仍可能早于真文
	// commit**（dev 实测骨架态顶格 scrollTop=874、真文渲染后内容高 3579、
	// 目标被推离视口 889px）——首滚后用 ResizeObserver 观察列表内容高度，
	// 一变就把同一目标重新顶格（md 真文/图片/译文上屏都会推走目标），
	// 1.2s 观察窗后断开（此后 live 新消息的高度变化不再拽动正在读的人）；
	// 观察窗内用户手动滚动（wheel/touchmove）即刻放弃校正。
	const listRef = useRef<HTMLDivElement | null>(null);
	const anchoredRef = useRef(false);
	useEffect(() => {
		if (anchoredRef.current || !anchoredId) return;
		const anchor = () => {
			if (anchoredRef.current) return;
			const list = listRef.current;
			const el = list?.querySelector<HTMLElement>(
				`[data-thread-entry="${CSS.escape(anchoredId)}"]`
			);
			if (!list || !el) return;
			anchoredRef.current = true;
			// scrollIntoView（通知中心已读折叠区同款先例）block 按锚定语义：
			// 显式锚/未读锚 "start" 顶格于滚动区上缘往下读；「全已读看最新」
			// 兜底 "end" 贴底（消灭链尾锚下方的整块空白，见 anchored 头注释）；
			// fixed 弹窗外无溢出，只滚弹窗内滚动区
			const toAnchor = () =>
				el.scrollIntoView({ block: anchored.block, behavior: "auto" });
			toAnchor();
			if (typeof ResizeObserver === "undefined") return;
			const stop = () => {
				ro.disconnect();
				list.removeEventListener("wheel", stop);
				list.removeEventListener("touchmove", stop);
				clearTimeout(timer);
			};
			const ro = new ResizeObserver(() => toAnchor());
			ro.observe(list);
			list.addEventListener("wheel", stop, { passive: true });
			list.addEventListener("touchmove", stop, { passive: true });
			const timer = setTimeout(stop, 1200);
		};
		void import("@unified-service/ui/components/markdown").then(
			() => requestAnimationFrame(() => requestAnimationFrame(anchor)),
			anchor
		);
	}, [anchoredId, anchored.block]);
	// 对话正文译文（2026-11-02 collector_20e95cf2「回复发给我怎么是英文」）：
	// 对方消息此前直渲 it.body，就算译文在（发送侧预译 metadata / 收件侧本地
	// 缓存）也看不到。打开即对对方消息补翻（幂等），译文完成事件 bump 重渲
	// 就地上屏——收藏/SentPreview 同款 collector:share-tr 通道。
	const [, bumpTr] = useReducer((x: number) => x + 1, 0);
	useEffect(() => {
		const onTr = () => bumpTr();
		window.addEventListener("collector:share-tr", onTr);
		return () => window.removeEventListener("collector:share-tr", onTr);
	}, []);
	// agent 代发行原文折叠的展开态（按条 id 键控——一次展开一条，
	// collector_34ef273c 观看者翻译的原文对照）
	const [origOpenId, setOrigOpenId] = useState<string | null>(null);
	useEffect(() => {
		// 对话里铺开全文 = 看过了：打开即对对方消息补翻（幂等）+ 已读回执
		//（2026-11-08 collector_10043d09 补口——线程里看完对方的回复，「发给
		// 我的」分组里那些回复条目还挂未读红点：线程正文直渲不看 SharedPreview，
		// 回执从没发过。markSharedRead 内部防重发账本 + 乐观标记，重复打开幂等）
		for (const it of entries) {
			if (isOthersItem(it)) {
				void ensureSharedTranslation(it, { retryFail: true });
				void markSharedRead(it);
			} else if (isAgentSource(it.source)) {
				// agent 代发行（我的行、内容常为对方语言）也要「我的语言」译文
				// （collector_34ef273c 观看者翻译——Main 的 useAgentSentTranslate
				// 后台兜底，打开对话即触发不等下一轮）
				void ensureSharedTranslation(it, { retryFail: true });
			}
		}
	}, [entries]);
	const { onContainerClick: onImgClick, viewer } = useImageViewer();
	// 整段会话批量隐藏（collector_41c44083「这个会话我想隐藏都隐藏不了」）：
	// 会话卡多选批量隐藏同语义——对话里全部对方消息收进「发给我的」底部已
	// 隐藏分组（toast 撤销兜底误点），发送者原件不动
	const hideMany = useHideSharedMany();
	// 每条消息的已读判定（2026-11-09 collector_f2658dd8「两条消息都要显示 ID
	// 和已读状态，分别显示」）：我方行 = 收件人读没读（三态名单，ThreadCard
	// 头部同款）；对方行 = 我的已读回执（打开本弹窗即回执，未读红点转瞬即
	// 灰——两条消息各自的已读各自显示，不再只挂在会话块上）
	const readMembers = useTeamReadMembers();
	const me = myUid();
	// 续话对象 = 最后一条对方消息（自己最后一句没有「回复」语义）
	const replyTarget = useMemo(
		() => [...entries].reverse().find((it) => isOthersItem(it)) ?? null,
		[entries]
	);
	return (
		<ViewerDialog
			icon={MessagesSquare}
			title={t("main.thread.title")}
			/* 会话 ID（2026-11-09 collector_f2658dd8「会话要有会话的 ID，这个
			   也要能 copy」）：链根条目 id 即会话身份（threadGroupsOf 的分组
			   锚），随消息数同行展示 + 一键复制（NoticeIdInline 通用件） */
			meta={
				entries.length > 0 ? (
					<span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
						{t("main.thread.count", { n: entries.length })}
						<NoticeIdInline id={entries[0]!.id} />
					</span>
				) : undefined
			}
			onClose={onClose}
			/* 点外部关闭（2026-11-14 collector_b37ea8ec「对话记录弹窗要支持
			   点击外部关闭」）：壳的 dismissOnOutside 走 intentional 模式——
			   按下与松开都在弹窗外才关，弹窗内拖选文本松手在外不误关。 */
			dismissOnOutside
			expandable
			footer={
				replyTarget ? (
					/* 底部操作按钮行（collector_41c44083「你会话底部的操作按钮行
					   还是要保留啊……就跟一般条目那样」）：SharedPreview 底部
					   图标行同款布局（collector_dd01b42c 左组复制+隐藏/右组
					   Agent+回复），对象语义——复制/发给 Agent/回复锚续话对象
					   （最后一条对方消息），隐藏作用于整段会话（全部对方消息） */
					<div className="flex w-full items-center gap-1">
						<CopyButton
							onCopy={(m) => copyItem(sharedDisplayOf(replyTarget), m)}
							title={t("card.copy.title", { mod: modPrefix })}
							className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
						/>
						<Button
							variant="ghost"
							size="icon-sm"
							className="text-muted-foreground"
							aria-label={t("main.sharedHide")}
							title={t("main.sharedHide")}
							onClick={() => {
								hideMany(entries.filter(isOthersItem).map((it) => it.id));
								onClose();
							}}
						>
							<EyeOff className="size-4" />
						</Button>
						<div className="mx-auto" />
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t("ed.share.agentAction")}
							title={t("ed.share.agentAction")}
							onClick={() => {
								onClose();
								openSharedAgent(replyTarget);
							}}
						>
							<Bot className="size-4" />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t("ed.share.reply")}
							title={t("ed.share.reply")}
							onClick={() => {
								// 先关自身再开回复弹窗（弹窗单显规矩，SharedPreview 同款）
								onClose();
								openReplyShared(replyTarget);
							}}
						>
							<MessageSquareReply className="size-4" />
						</Button>
					</div>
				) : undefined
			}
		>
			{entries.length === 0 ? (
				<p className="py-6 text-center text-sm text-muted-foreground">
					{t("main.thread.empty")}
				</p>
			) : (
				<div ref={listRef} onClick={onImgClick} className="flex flex-col gap-2.5 pb-2">
					{entries.map((it) => {
						const mine = !isOthersItem(it);
						// Agent 写/代发的消息（2026-11-08 collector_e3ec8d50）：条形
						// 与名字徽标之外再给**专属底色**——此前进线框与「我发的」完
						// 全同形，只靠一枚 10px 小标认不出来
						const agent = isAgentSource(it.source);
						// 对方消息显示译文优先（有真译文时整块替换，同「发给我的」
						// 卡片 sharedDisplayOf 口径）；自己的消息原样——**agent 代发
						// 行例外（2026-11-09 collector_34ef273c「Agent 发给他的是英文
						// ……我这边看的话，就不要给我显示成英文了嘛」）**：agent 替我
						// 写给对方的内容常为对方语言，我看对话时主显**我的语言**译文
						//（translations[我的 uid]，useAgentSentTranslate 后台补），
						// 原文折叠对照；无译文/假译文原样（watcher 补完 live 换译文）
						const agentTr =
							mine && agent ? sharedTranslationOf(it) : null;
						const agentTrOk =
							agentTr && translationDiffers(it, agentTr) ? agentTr : null;
						const shown = !mine
							? sharedDisplayOf(it)
							: agentTrOk
								? // 译文 marker 桥接同 sharedDisplayOf（2026-12-05
									// collector_9b8ed218）：agent 代发行的译文快照里的
									// img-pending: 用原 body 的同 uuid URL 就地替换
									{ ...it, title: "", body: resolvePendingFromBody(agentTrOk.text, it.body) }
								: it;
						const sender = sharedSenderOf(it.ownerUid);
						const name = mine
							? t("main.thread.me")
							: sender.name || t("main.sharedSenderFallback");
						// 头像（2026-10-31 collector_1cb54b4e「带上用户的头像」）：对方=
						// 成员头像（sharedSenderOf，团队 logo 兜底）；自己=平台资料头像
						//（loadAuth；未拉到回落首字母块，MemberAvatar 自带）
						const avatarUrl = mine ? (loadAuth()?.avatarUrl ?? null) : sender.avatarUrl;
						const replyTo = replyTargetLabelOf(it, byId);
						return (
							<div
								key={it.id}
								/* 打开定位未读的滚动锚（见上方 anchor effect） */
								data-thread-entry={it.id}
								className={cn(
									// thin-sb overflow-x-auto（2026-11-09 collector_7d2dc52a「支持
									// 卡片内横向滚动就成」）：超宽内容（长串 code span/标题长词）
									// 不再把弹窗顶出横向滚动条（壳层已 clip），就在这张消息卡
									// 内部横滚——pre 块自身已有内滚（VIEWER_MD_CLS），这里接住
									// 其余一切超宽源
									"thin-sb overflow-x-auto rounded-2xl border px-3.5 py-3",
									agent
										? "border-violet-500/30 bg-violet-500/[0.07]"
										: mine
											? "border-border/60 bg-muted/30"
											: "border-border/60 bg-card"
								)}
							>
								{/* 名字行（collector_f560e993「用户名都被右侧的日期时间
								    和 ID 覆盖了，把日期放到下边显示」）：此前头像+名字+
								    徽标+时间+ID 挤同一行，窄视口（手机）下右侧时间+ID
								    组占宽大，truncate 的名字被压到看不见——日期与 ID
								    拆到下方独立元信息行，本行只留身份（头像+名字+徽标）
								    + 已读态，名字重新有呼吸空间 */}
								<div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
									<MemberAvatar name={name} avatarUrl={avatarUrl} className="size-4.5 shrink-0" />
									<span className="min-w-0 truncate font-medium text-foreground/80">{name}</span>
									{/* Agent 自动回复/代发标识（2026-11-08 用户定案「是 agent 自动
									    回复的，原生、底层支持」+ collector_e3ec8d50 专属底色）：
									    source 带 agent: 前缀的条目绝不伪装成发送者手写——
									    shared-agent 回执 = 自动回复，其余来源 = 代发 */}
									{agent && (
										<span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-1.5 py-px text-[10px] text-violet-600 dark:text-violet-400">
											<Bot className="size-2.5" />
											{t(
												agentSourceName(it.source) === "shared-agent"
													? "main.agentAutoReply"
													: "main.agentSentBy"
											)}
										</span>
									)}
									{/* 已读（collector_f2658dd8「分别显示，不要放到会话回复块
									    的后边」）随身份行右端：
									    - 我方行 = 收件人三态（全读绿双勾/部分读灰双勾可
									      点开名单/没人读单勾）；对方行 = 我的回执（灰双勾已读
									      /红点未读） */}
									<span className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 pl-2">
										{mine ? (
											(() => {
												const rs = shareReadStateOf(it, readMembers, me);
												if (!rs || rs.status === "none")
													return (
														<Check
															className="size-3.5 shrink-0 text-muted-foreground/70"
															aria-label={t("main.sent.unread")}
														/>
													);
												const title =
													rs.status === "all"
														? t("main.sent.readStateAll", {
																n: rs.total,
																names: rs.readers.map((r) => r.name).join(", "),
															})
														: rs.status === "partial"
															? t("main.sent.readStatePart", {
																	read: rs.readers.length,
																	total: rs.total,
																})
															: t("main.sent.readN", { n: readCountOf(it) });
												return (
													<ReadRosterSpot state={rs} fallbackCount={readCountOf(it)}>
														<CheckCheck
															className={cn(
																"size-3.5 shrink-0",
																rs.status === "all"
																	? "text-emerald-600 dark:text-emerald-400"
																	: "text-muted-foreground/70",
															)}
															aria-label={title}
														/>
													</ReadRosterSpot>
												);
											})()
										) : me && readReceiptOf(it)[me] ? (
											<CheckCheck
												className="size-3.5 shrink-0 text-muted-foreground/70"
												aria-label={t("main.sent.read")}
											/>
										) : (
											<span
												className="size-1.5 shrink-0 rounded-full bg-destructive"
												aria-label={t("main.sent.unread")}
											/>
										)}
									</span>
								</div>
								{/* 元信息行（collector_f560e993 从名字行拆下）：日期时间 +
								    ID——ID 是 NoticeIdInline（mono 小字 + 一键复制，通知卡
								    同款；collector_f2658dd8 每条消息各自显示 ID 的口径不变，
								    只是换了行）。信息图标（collector_41c44083「信息图标那些
								    也可以放过去，就跟一般条目那样」）：MetaInfoSpot 弹层带
								    发送者/创建时间/来源 + id 一键复制——一般条目卡同款，
								    与显式 ID 行互补不冲突 */}
								<div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground/80">
									<span className="shrink-0 whitespace-nowrap tabular-nums">
										{it.createdAt ? localStampMin(new Date(it.createdAt)) : ""}
									</span>
									<span aria-hidden className="shrink-0">·</span>
									<NoticeIdInline id={it.id} />
									<MetaInfoSpot item={it} />
								</div>
								{replyTo && (
									<div className="mb-1.5 flex items-start gap-1 text-[11px] text-muted-foreground/80">
										<CornerUpLeft className="mt-px size-3 shrink-0" />
										<span className="min-w-0 break-words">
											<span className="opacity-70">{t("main.thread.replyTo")}</span>
											<span className="ml-1">{replyTo}</span>
										</span>
									</div>
								)}
								{shown.title?.trim() && (
									<div className="mb-1 text-sm font-semibold">{shown.title}</div>
								)}
								{shown.body ? <ViewerBody text={shown.body} /> : null}
								{/* agent 代发行的原文折叠（collector_34ef273c）：译文主显后
								    发出去的原文仍可对照（内容忠实性核对）；SharedPreview/
								    回复弹窗同款 grid-rows 0fr↔1fr 常挂载 + 无分隔线 */}
								{agentTrOk && (
									<div className="mt-2">
										<button
											type="button"
											onClick={() =>
												setOrigOpenId(origOpenId === it.id ? null : it.id)
											}
											className="flex w-full items-center justify-center gap-1.5 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
										>
											{origOpenId === it.id
												? t("main.preview.hideOriginal")
												: t("main.preview.showOriginal")}
											<ChevronDown
												className={cn(
													"size-3.5 transition-transform",
													origOpenId === it.id && "rotate-180",
												)}
											/>
										</button>
										<div
											className={cn(
												"grid transition-[grid-template-rows,opacity] duration-300 ease-out",
												origOpenId === it.id
													? "[grid-template-rows:1fr] opacity-100"
													: "opacity-0 [grid-template-rows:0fr]",
											)}
										>
											<div className="min-h-0 overflow-hidden">
												<div className="pb-1 text-muted-foreground">
													{it.body ? <ViewerBody text={it.body} onTint /> : null}
												</div>
											</div>
										</div>
									</div>
								)}
							</div>
						);
					})}
					{viewer}
				</div>
			)}
		</ViewerDialog>
	);
}
