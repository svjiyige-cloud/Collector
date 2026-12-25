// ─── 会话卡（2026-11-08 collector_3ae5be5b「collector_71ea1208 和
//     collector_a56b306b 都是回复自同一个消息的，可以组合起来显示。还有，
//     那种同一个会话多个回复的，全部组合到一起显示。以会话为单位」）───
// 「发给我的」/「已发送」两个协作视图里，同一段对话的多条消息此前各占一张
// 卡（每张都挂「回复自 X」，同一来往被拆成一叠互不相认的卡）——现在按
// share-thread.ts 的链根分组（threadGroupsOf），一组渲染成这一张会话卡：
// 头部 = 会话身份（回复自 X / 链根标题）+ 消息计数（点开完整对话记录，
// 复用既有 ShareThreadDialog）+ 回复直达钮（2026-11-20 collector_6dfd37db
// 「可以直接点击进行回复」——最后一条对方消息一键续话，不进会话弹窗）；
// 卡内**未读聚焦**（2026-11-20 collector_6dfd37db「显示最新的未读消息，
// 不用打开整个会话去查看」）：只铺开第一条未读起的消息（全已读 = 最后
// 一条最新往来），之前的已读前缀折叠进「已读 N 条」展开区；每条（含
// 展开区）点开 = 打开那一条的预览（编辑/撤回/隐藏/删除等动作都在预览
// 里，操作面不缩水）。
// 单条会话（没有同根兄弟）仍走原消息卡，不需要合并。
import { memo, useMemo, useState } from "react";
import { Bot, CheckCheck, ChevronDown, CornerUpLeft, MessageSquareReply, MessagesSquare } from "lucide-react";
import { Checkbox } from "@unified-service/ui/components/checkbox";
import { CardSummary } from "@/components/card-summary";
import { MetaInfoSpot } from "@/components/meta-spot";
import { isTouch } from "@/lib/platform";
import { agentSourceName, isAgentSource } from "@/lib/cards";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";
import { myUid } from "@/lib/platform-auth";
import { isOthersItem, currentLang } from "./share";
import { readCountOf, shareReadStateOf, useTeamReadMembers } from "./share-read";
import { openReplyShared } from "./ReplySharedButton";
import { ReadRosterSpot } from "./read-roster";
import { messageStampOf } from "./sent";
import { threadLabelOf } from "./share-thread";
import type { ShareProcPhase } from "./share-proc";
import { ProcBadge } from "./ProcBadge";
import type { Item } from "@/lib/realtime";

function ThreadCardImpl({
	items,
	displayOf,
	onThread,
	onOpen,
	selected,
	selecting,
	onToggle,
	unreadOf,
	onImageClick,
	onImageLongPress,
	onUrlClick,
	proc,
}: {
	/** 会话内的可见条目，按时间升序（threadGroupsOf 产物）。 */
	items: Item[];
	/** 行内展示形态（收件侧用 sharedDisplayOf：译文优先 + 标点归一）。 */
	displayOf?: (it: Item) => Item;
	/** 打开完整对话记录（ShareThreadDialog）——头部点击。 */
	onThread?: (item: Item) => void;
	/** 打开单条消息的预览（已发送 = SentPreview / 发给我的 = SharedPreview）。 */
	onOpen: (item: Item) => void;
	/** 多选：整段会话当一张卡勾选（批量隐藏/撤回把这一组一起选走）。 */
	selected?: boolean;
	selecting?: boolean;
	onToggle?: () => void;
	/** 未读判断（收件侧逐条已读模型）：行首红点提示哪条还没点开。 */
	unreadOf?: (it: Item) => boolean;
	/** 处理状态（2026-11-09 collector_7388d950「交给 Agent 处理的当时卡片上
	 *  就要带徽标，处理完了再换成另一个」）：发给我的会话卡——会话里任一条
	 *  被交给 Agent（shareProc 落档）= 处理中；我的/Agent 的回复挂链（Main
	 *  procRepliedRoots 按链根推导）= 已处理。Main 组装时算好喂入。 */
	proc?: { phase: ShareProcPhase; claimedAt?: number };
	onImageClick?: (e: React.MouseEvent) => void;
	onImageLongPress?: (x: number, y: number, src: string) => void;
	onUrlClick?: (url: string, mod?: boolean) => void;
}) {
	const { t } = useT();
	const label = threadLabelOf(items);
	const display = displayOf ?? ((it: Item) => it);
	const root = items[0]!;
	// 会话已读外显（2026-11-09 collector_0363e30e「会话卡片咋看不了对方是否
	// 已读，得点开才能看到」）：口径 = 会话内**我方最后一条**消息的已读态
	//（SentCard 三态同款——全读绿双勾/部分读灰/没人读不渲染；ReadRosterSpot
	// 点开逐行名单）。收件侧（发给我的）items 全是对方行 → lastMine 不存在
	// → 已读标天然不渲染（已读是收件方回执，别人发来的没有这个语义）；
	// agent 代发行也算我方（Agent 替我发出去他读没读同样有意义）
	const members = useTeamReadMembers();
	const lastMine = useMemo(
		() => [...items].reverse().find((it) => !isOthersItem(it)),
		[items],
	);
	const readState = lastMine ? shareReadStateOf(lastMine, members, myUid()) : null;
	const nameSep = currentLang() === "en" ? ", " : "、";
	const readTitle =
		!readState || readState.status === "none"
			? null
			: lastMine!.shareToUid !== "__team__"
				? readState.readers[0]
					? t("main.sent.readAt", { time: messageStampOf(readState.readers[0].at) })
					: null
				: readState.status === "unknown"
					? t("main.sent.readN", { n: readCountOf(lastMine!) })
					: readState.status === "all"
						? t("main.sent.readStateAll", {
								n: readState.total,
								names: readState.readers.map((r) => r.name).join(nameSep),
							})
						: t("main.sent.readStatePart", {
								read: readState.readers.length,
								total: readState.total,
							});
	// ── 未读聚焦（2026-11-20 collector_6dfd37db「显示最新的未读消息，不用
	//    打开整个会话去查看」）：铺开起点 = 第一条未读（unreadOf 是调用方
	//    传入的逐条已读模型——与 ShareThreadDialog 打开定位同口径）；全
	//    已读 = 最后一条（最新往来）。之前的已读前缀折叠进可展开区——卡
	//    片永远紧凑，扫一眼就知道对话到哪了。──
	const firstUnreadIdx = useMemo(() => {
		if (!unreadOf) return -1;
		return items.findIndex((it) => unreadOf(it));
	}, [items, unreadOf]);
	const startIdx =
		firstUnreadIdx >= 0 ? firstUnreadIdx : Math.max(0, items.length - 1);
	const headCount = startIdx;
	const [foldOpen, setFoldOpen] = useState(false);
	// 回复直达（2026-11-20 collector_6dfd37db「可以直接点击进行回复」）：
	// 续话对象 = 最后一条对方消息（ShareThreadDialog footer 同语义），头部
	// 一键开回复弹窗——不先进会话再点回复
	const replyTarget = useMemo(
		() => [...items].reverse().find((it) => isOthersItem(it)) ?? null,
		[items],
	);
	/** 单条消息行（折叠前缀与铺开段共用：时间行 + 摘要 + 未读红点，点击开
	 *  预览——展开区操作面不缩水）。i 为全局索引（分隔线只画非首行）。 */
	const renderRow = (it: Item, i: number) => {
		const unread = unreadOf?.(it) ?? false;
		return (
			<div
				key={it.id}
				role="button"
				tabIndex={0}
				// 行级锚：到期横幅/通知「定位条目」按 [data-item-id] 找节点
				//（inbox-banners 的 scrollToId）——回复条目在会话卡里也要能被
				// 单独定位（卡片根只锚最早一条）
				data-item-id={it.id}
				onClick={() => onOpen(it)}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						onOpen(it);
					}
				}}
				className={cn(
					"cursor-pointer rounded-xl transition-[background-color] hover:bg-muted/40 motion-reduce:transition-none",
					// 触屏不挂 focus ring（2026-11-09 collector_8b49a054
					// 「条目点击后按系统返回键，四周出现灰色边框」）：
					// Android 返回键关预览后焦点归还本行，程序性焦点
					// 触发 :focus-visible → 灰框残留；触摸设备无键盘
					// 焦点语义，出现的只可能是这种伪残留——桌面键盘
					// 导航（Tab 聚焦）照常保留 ring
					!isTouch &&
						"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
					i > 0 && "mt-1.5 border-t border-border/50 pt-1.5"
				)}
			>
				<div className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground/80">
					<span className="shrink-0 tabular-nums">
						{it.createdAt ? messageStampOf(it.createdAt) : ""}
					</span>
					{unread && (
						<span
							className="size-1.5 shrink-0 rounded-full bg-destructive"
							aria-label={t("main.sharedUnread")}
						/>
					)}
					{/* Agent 自动回复/代发标识（不伪装成发送者手写；2026-11-08
					    collector_e3ec8d50 起与 ShareThreadDialog 同款 violet
					    胶囊 + 按来源分文案） */}
					{isAgentSource(it.source) && (
						<span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-1.5 py-px text-[10px] text-violet-600 dark:text-violet-400">
							<Bot className="size-2.5" />
							{t(
								agentSourceName(it.source) === "shared-agent"
									? "main.agentAutoReply"
									: "main.agentSentBy"
							)}
						</span>
					)}
				</div>
				<div className="px-1">
					<CardSummary
						src={display(it)}
						onImageClick={onImageClick}
						onImageLongPress={onImageLongPress}
						onUrlClick={onUrlClick}
					/>
				</div>
			</div>
		);
	};
	return (
		<div
			data-item-id={root.id}
			className="group/card relative flex w-full flex-col rounded-2xl border bg-card p-4 text-left shadow-sm ring-1 ring-foreground/5 card-hover dark:ring-foreground/10"
		>
			{/* 多选 checkbox：贴纸式浮出卡片左上角（SentCard 同款形态——整个
			    会话作为一个选择单元） */}
			{onToggle && (
				<div
					className={cn(
						"absolute -top-1.5 -left-1.5 z-10 transition-opacity motion-reduce:transition-none",
						selecting || selected
							? "opacity-100"
							: isTouch
								? "scale-90 opacity-50"
								: "opacity-0 group-hover/card:opacity-100 focus-within:opacity-100"
					)}
					onClick={(e) => e.stopPropagation()}
				>
					<Checkbox
						checked={selected}
						onCheckedChange={() => onToggle()}
						className="size-5 rounded-[0.4rem] border border-foreground/25 bg-background/70 shadow-sm backdrop-blur-sm dark:bg-card/70"
					/>
				</div>
			)}
			{/* 会话头：身份（回复自 X / 链根标题）+ 可见消息数；点击看完整对话。
			    右侧补已读标 + 元信息（2026-11-09 collector_0363e30e「看不了对方
			    是否已读 / 看不了元信息 / copy 不了 Collector ID」——单条消息卡
			    （SentCard）有而会话卡漏带的三件套）：已读 = 我方最后一条的
			    三态双勾（SentCard 同口径，ReadRosterSpot 点开名单）；元信息 =
			    MetaInfoSpot 喂链根（会话身份的代表行，弹层自带 ID 行 + 一键
			    复制完整 id） */}
			<div className="flex w-full items-center gap-1.5">
				<button
					type="button"
					onClick={() => onThread?.(root)}
					disabled={!onThread}
					title={t("main.thread.title")}
					className={cn(
						"flex w-fit min-w-0 max-w-full items-center gap-1 rounded-lg bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground transition-colors",
						onThread && "hover:bg-muted hover:text-foreground"
					)}
				>
					{label ? (
						<CornerUpLeft className="size-3 shrink-0" />
					) : (
						<MessagesSquare className="size-3 shrink-0" />
					)}
					<span className="min-w-0 truncate">
						{label ? (
							<>
								{t("main.thread.replyTo")}
								<span className="ml-1 text-foreground/75">{label}</span>
							</>
						) : (
							t("main.thread.card")
						)}
					</span>
					<span className="shrink-0 tabular-nums text-muted-foreground/70">
						· {t("main.thread.count", { n: items.length })}
					</span>
				</button>
				{readTitle && readState && lastMine && (
					<ReadRosterSpot state={readState} fallbackCount={readCountOf(lastMine)}>
						<CheckCheck
							className={cn(
								"size-3.5 shrink-0",
								readState.status === "all"
									? "text-emerald-600 dark:text-emerald-400"
									: "text-muted-foreground/70"
							)}
							aria-label={readTitle}
						/>
					</ReadRosterSpot>
				)}
				{proc?.phase && <ProcBadge phase={proc.phase} claimedAt={proc.claimedAt} />}
				{/* 回复直达（2026-11-20 collector_6dfd37db）：续话对象 = 最后
				    一条对方消息，一键开回复弹窗（ShareThreadDialog footer 同
				    语义）；无对方行（全是我发的）不渲染 */}
				{replyTarget && (
					<button
						type="button"
						aria-label={t("ed.share.reply")}
						title={t("ed.share.reply")}
						onClick={() => openReplyShared(replyTarget)}
						className="ml-auto shrink-0 rounded-lg p-1 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
					>
						<MessageSquareReply className="size-3.5" />
					</button>
				)}
				<MetaInfoSpot item={root} />
			</div>
			{/* 对话正文（未读聚焦，2026-11-20 collector_6dfd37db）：已读前缀
			    折叠进「已读 N 条」可展开区（grid-rows 0fr↔1fr + 呼吸位
			    -mx-2 px-2 打在裁剪层——outset ring 裁切红线；展开态不挂 py
			    防 0fr 顶住），铺开段 = 第一条未读起（全已读 = 最后一条）；
			    展开区行照旧可点开预览——操作面不缩水 */}
			<div className="mt-2 flex flex-col">
				{headCount > 0 && (
					<div>
						<button
							type="button"
							onClick={() => setFoldOpen((v) => !v)}
							className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
						>
							{t("main.thread.readFold", { n: headCount })}
							<ChevronDown
								className={cn(
									"size-3.5 transition-transform duration-300",
									foldOpen && "rotate-180"
								)}
							/>
						</button>
						<div
							className={cn(
								"grid transition-[grid-template-rows,opacity] duration-300 ease-out",
								foldOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
							)}
						>
							<div className="min-h-0 overflow-hidden -mx-2 px-2">
								{items.slice(0, headCount).map((it, i) => renderRow(it, i))}
							</div>
						</div>
					</div>
				)}
				{items.slice(startIdx).map((it, i) => renderRow(it, startIdx + i))}
			</div>
		</div>
	);
}

export const ThreadCard = memo(ThreadCardImpl);
