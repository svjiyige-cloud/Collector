// ─── @collector 问答浮层（2026-11-04 collector_87ecdde3「@collector，然后
//    输入内容回车，agent 在后台处理；处理好了在右上角显示一个浮窗展示；
//    处理中可在右上区放动画指示，设置里关掉就完全静默」）───
//
// 两个部件（同一订阅喂出来的栈）：
// 1. 处理中指示 pill——metadata.agentChat.status==="dispatched" 的条目
//    （isAgentChatProcessing：未回写/未解决/30min 内），设置
//    agentChatIndicator（默认开）关掉即完全静默；
// 2. 答案卡片——answered/paused 的 reply 且未「知道了」（云端 seen 集
//    agentChatSeen，useSetting 跨端同步，一端收掉其他端同步消失——通知
//    横幅 noticeSeen 同族语义）。paused（需用户输入）用 amber 状态条区分。
//
// 消费面两形态共用本模块的 useAgentChatFeed/AnswerCard（2026-11-04
// collector_734fa2c5「悬浮到整个屏幕右上角」）：
// - Web/移动（features/main/agent-chat-pop.tsx 的 AgentChatPop）——主窗内
//   右上角 fixed 栈；
// - 桌面（components/agent-float.tsx）——独立置顶小窗 #/agent-float
//   （todo-float 同款），主窗里只剩 watcher（agent-chat-float.tsx）负责
//   自动 spawn/抑制，主窗浮层不再渲染（避免双份）。
//
// 自持订阅（where shareToUid="agent:collector"，createdAt 倒序 limit 50）：
// 不吃 Main 的 useItems——agent 回写后随即 resolve，条目会离开活跃订阅 #1，
// 而已解决订阅 #3 是条件激活的，靠它会漏答案；按 shareToUid 订阅与
// resolved 正交，答案永不被分页窗口吞掉。scopeItems 裁剪 admin 越域行。
//
// 动画纪律（UI 一律动画化）：卡片进场 animate-pill-in（transform/opacity），
// 退场 grid-rows 0fr↔1fr 收拢 + 负 margin 补容器 gap（裁剪层带 -mx-2 px-2
// 呼吸位——outset ring 卡片两侧被切的铁律），退场期间内容用**冻结快照**
// 渲染（seen 落地会把行从订阅视图滤掉——快照防退场中途闪变）；指示点用
// SlowBlink 低频两态慢闪（~1fps 呼吸灯，不做恒 60fps 的无限 CSS 动画）。
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Bot, Check, ExternalLink } from "lucide-react";
import { db, type Item } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";
import { useFlags } from "@/lib/state-records";
import { scopeItems } from "@/lib/item-scope";
import { localStampMin } from "@/lib/local-time";
import {
	agentChatReplyOf,
	isAgentChatProcessing,
	AGENT_CHAT_SHARE,
} from "@/lib/agent-chat";
import { SlowBlink } from "@/components/slow-blink";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import { useT } from "@/i18n";

// markdown 渲染走 lazy chunk（ai-note-block 同款，不进主 bundle）
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** 问答条目专属订阅（模块级常量——引用稳定，SDK 订阅不重建）。导出供
 *  agent-chat-history（历史面板，2026-11-21 collector_80475ce9）复用同一
 *  引用——同 query 常量确保 SDK 合并订阅，不开第二份连接。 */
export const CHAT_QUERY = {
	items: {
		$: {
			where: { shareToUid: AGENT_CHAT_SHARE },
			order: { field: "createdAt", dir: "desc" },
			limit: 50,
		},
	},
} as const;

export interface ChatReply {
	status: "answered" | "paused";
	reply: string;
	at?: number;
}

/** 问题摘要（卡片题行）：标题空时并正文，压空白截 48 字。导出供
 *  agent-chat-history 历史面板行复用（同一摘要口径）。 */
export const questionOf = (it: Item): string =>
	`${it.title ? it.title + " " : ""}${it.body ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 48);

/** 单张答案卡片（退场由父级快照驱动——leaving 播收拢动画，摘除时已是 0 高）。
 *  onOpen：点问题行/「打开条目」直接打开条目（编辑弹窗/Q&A 分流由 Main 的
 *  openItem 决定）——⚠️ 不走 jumpToItemEvent 滚动定位（collector_734fa2c5
 *  实锤「打开条目点了没用」：agent 回写答案后随即 resolve，条目已离开主窗
 *  各视图的卡片列表，DOM 锚点永远找不到＝静默无动作；打开弹窗只需要
 *  Item 对象，订阅里就有，不依赖列表挂载）。
 *  bare＝桌面浮窗形态（2026-11-04 collector_c16b4e48 用户定案「不要卡片
 *  套卡片，直接外层一个容器就成。Collector agent 标题也只要一个」）：浮窗
 *  外层已是容器（border+bg+header），卡内不再套卡片壳（无边框/底色/阴影/
 *  p-3），标题行并入题行（时间+摘要+状态徽标一行）——"Collector agent"
 *  标题只出现在浮窗 header 一处。 */
export function AnswerCard({
	it,
	chat,
	leaving,
	onGotIt,
	onOpen,
	bare = false,
}: {
	it: Item;
	chat: ChatReply;
	leaving: boolean;
	onGotIt: () => void;
	onOpen: (it: Item) => void;
	bare?: boolean;
}) {
	const { t } = useT();
	return (
		// 收拢裁剪层：呼吸位打在本层（outset ring 两侧被切铁律——bare 无
		// ring 无边框，横向呼吸位可免）；grid-rows 0fr↔1fr 收拢 + -my-2 补
		// 容器 gap（收拢动画纪律配方）；min-w-0×3（根→grid 子项→正文滚动
		// 层）：flex/grid 子项默认 min-width:auto，长代码行会把整条链撑到
		// 内容宽（实测 700px > 浮窗 420），右侧被容器 overflow 裁掉——
		// collector_e2a04284「右侧内容被截断」的容器层根因，三处收缩许可
		// 让宽度约束真正传导到 pre 横滚
		<div
			className={`grid min-w-0 transition-[grid-template-rows,margin,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
				leaving ? "pointer-events-none -my-2 grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"
			} ${bare ? "" : "-mx-2 px-2"}`}
		>
			<div className="min-h-0 min-w-0">
				{bare ? (
					<div className="animate-pill-in pointer-events-auto flex min-w-0 flex-col gap-1.5">
						{/* 题行（bare 合并形态）：时间 + 问题摘要 + paused 徽标
						    一行——点开条目看全文（标题在浮窗 header，不重复） */}
						<button
							type="button"
							onClick={() => onOpen(it)}
							className="flex w-full items-center gap-1.5 rounded text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
							title={t("agentChat.open")}
						>
							{chat.at != null && (
								<span className="shrink-0 text-[11px] leading-4 tabular-nums">
									{localStampMin(new Date(chat.at))}
								</span>
							)}
							<span className="truncate">{questionOf(it)}</span>
							{chat.status === "paused" && (
								<span className="ml-auto shrink-0 rounded-full border border-amber-600/25 bg-amber-500/10 px-1.5 py-0.5 text-[11px] leading-4 text-amber-700 dark:text-amber-300">
									{t("agentChat.needsYou")}
								</span>
							)}
						</button>
						<AnswerBody reply={chat.reply} />
						<AnswerActions onOpen={() => onOpen(it)} onGotIt={onGotIt} />
					</div>
				) : (
					<div className="animate-pill-in pointer-events-auto flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 shadow-lg">
						<div className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
							<Bot className="size-3.5 shrink-0 text-primary" />
							<span className="font-medium text-foreground">{t("agentChat.title")}</span>
							{chat.at != null && <span>{localStampMin(new Date(chat.at))}</span>}
							{chat.status === "paused" && (
								<span className="ml-auto shrink-0 rounded-full border border-amber-600/25 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
									{t("agentChat.needsYou")}
								</span>
							)}
						</div>
						{/* 问题摘要：点开条目看全文 */}
						<button
							type="button"
							onClick={() => onOpen(it)}
							className="truncate rounded text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
							title={t("agentChat.open")}
						>
							{questionOf(it)}
						</button>
						<AnswerBody reply={chat.reply} />
						<AnswerActions onOpen={() => onOpen(it)} onGotIt={onGotIt} />
					</div>
				)}
			</div>
		</div>
	);
}

/** 答案正文（两形态共用）：限高内滚（长答案不把卡片撑满屏），md 渲染同
 *  ai-note-block 口径（骨架 + 淡入）。断行配方（2026-11-04 collector_e2a04284
 *  「右侧内容被截断」实锤：长行内 code/无空格长串默认不拆词，撑破容器被
 *  overflow-x-hidden 裁掉——浮窗 420 固定宽比主窗更容易触发）：容器
 *  break-words 断普通文本，code（pre 外）break-all 任意断；pre 显式
 *  break-normal 恢复——break-words 是继承属性，不重置会把代码块从横滚
 *  改成折行（「横滚禁绝折行」原设计） */
function AnswerBody({ reply }: { reply: string }) {
	return (
		<div className="thin-sb max-h-56 min-w-0 overflow-x-hidden overflow-y-auto">
			<Suspense fallback={<MdBodySkeleton />}>
				<div className="animate-section-in">
					<Markdown className="text-sm break-words [&_code:not(pre_code)]:break-all [&_pre]:break-normal [&_pre]:whitespace-pre [&_pre]:overflow-x-auto [&_pre]:[scrollbar-width:none] [&_pre::-webkit-scrollbar]:hidden">
						{reply}
					</Markdown>
				</div>
			</Suspense>
		</div>
	);
}

/** 答案操作行（两形态共用）：打开条目 + 知道了。 */
function AnswerActions({ onOpen, onGotIt }: { onOpen: () => void; onGotIt: () => void }) {
	const { t } = useT();
	return (
		<div className="flex items-center justify-end gap-2">
			<button
				type="button"
				onClick={onOpen}
				className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				<ExternalLink className="size-3" />
				{t("agentChat.open")}
			</button>
			<button
				type="button"
				onClick={onGotIt}
				className="flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
			>
				<Check className="size-3" />
				{t("agentChat.gotIt")}
			</button>
		</div>
	);
}

/** 退场快照收尾延迟（与卡片收拢 transition 时长对齐，略余量）。 */
export const LEAVE_MS = 300;

/** @collector 问答数据面（主窗浮层 AgentChatPop / 桌面浮窗 agent-float /
 *  主窗 watcher agent-chat-float 三处共用）：自持订阅 + processing/answers
 *  过滤 + 「知道了」退场快照。 */
export function useAgentChatFeed() {
	const {ids: seenSet, save: setSeen} = useFlags("agentChatSeen");
	const r = db.useQuery(CHAT_QUERY);
	const rows = (r.data as Record<string, Item[]> | undefined)?.items;

	const scoped = useMemo(() => scopeItems(rows ?? []), [rows]);
	// 订阅首帧未到（undefined）＝ loading：浮窗自毁判定必须等首帧，防冷建即拆
	const loading = r.data == null;
	// 处理中（指示 pill）：设置关 = 完全静默由消费方 gate（pill 不渲染、
	// watcher 不 spawn），答案卡片不受此开关影响
	const processing = useMemo(() => scoped.filter((it) => isAgentChatProcessing(it)), [scoped]);
	// 答案：未「知道了」的 answered/paused，新到的前面
	const answers = useMemo(() => {
		const out: { it: Item; chat: ChatReply }[] = [];
		for (const it of scoped) {
			if (seenSet.has(it.id)) continue;
			const chat = agentChatReplyOf(it);
			if (chat) out.push({ it, chat });
		}
		out.sort((a, b) => (b.chat.at ?? b.it.createdAt ?? 0) - (a.chat.at ?? a.it.createdAt ?? 0));
		return out;
	}, [scoped, seenSet]);
	// 退场快照（「知道了」→ 冻结行渲染 + 播收拢，seen 落地把行滤出订阅视图
	// 也不闪变；LEAVE_MS 后摘除——彼时已 0 高，摘除无跳变）
	const [leaving, setLeaving] = useState<Map<string, { it: Item; chat: ChatReply }>>(new Map());
	useEffect(() => {
		if (leaving.size === 0) return;
		const t = window.setTimeout(
			() => setLeaving(new Map()),
			LEAVE_MS
		);
		return () => window.clearTimeout(t);
	}, [leaving]);
	const dismiss = (it: Item, chat: ChatReply) => {
		setLeaving((m) => new Map(m).set(it.id, { it, chat }));
		setSeen([it.id], true);
	};
	// 展示集 = 未读前 3 张 ∪ 退场快照（去重：仍在未读列表里的不算退场）
	const top = answers.slice(0, 3);
	const topIds = useMemo(() => new Set(top.map((a) => a.it.id)), [top]);
	const leavingOnly = useMemo(
		() => [...leaving.values()].filter((x) => !topIds.has(x.it.id)),
		[leaving, topIds]
	);
	const rest = Math.max(0, answers.length - top.length);
	return { loading, processing, answers, top, leavingOnly, rest, dismiss };
}

/** @collector 问答右上角浮层（Web/移动端主窗形态；桌面走 #/agent-float
 *  独立浮窗，主窗只挂 watcher——Main 按 isDesktop 分流）。 */
export function AgentChatPop({ onOpenItem }: { onOpenItem: (it: Item) => void }) {
	const { t } = useT();
	const [indicator] = useSetting<boolean>("agentChatIndicator", true);
	const { processing, top, leavingOnly, rest, dismiss } = useAgentChatFeed();
	if (processing.length === 0 && top.length === 0 && leavingOnly.length === 0) return null;
	return (
		// 右上角 fixed 栈：容器不挡点击（pointer-events-none），卡片/pill 自开。
		// 顶部沉到状态栏/标题栏之下（notice-popup 同款 safe-area 定位口径）
		<div className="pointer-events-none fixed right-3 top-[calc(env(safe-area-inset-top,0px)+4.5rem)] z-[60] flex w-[min(88vw,21rem)] flex-col gap-2">
			{/* 处理中指示（可选，设置 agentChatIndicator 关=完全静默）：
			    SlowBlink 低频呼吸点 + 计数；多条在跑只显一个 pill 带数 */}
			{indicator && processing.length > 0 && (
				<div className="animate-pill-in pointer-events-auto flex w-fit items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-md">
					<SlowBlink className="size-1.5 shrink-0 rounded-full bg-emerald-500" periodMs={2800} />
					<span>
						{t("agentChat.processing")}
						{processing.length > 1 && (
							<span className="tabular-nums opacity-70"> · {processing.length}</span>
						)}
					</span>
				</div>
			)}
			{top.map(({ it, chat }) => (
				<AnswerCard
					key={it.id}
					it={it}
					chat={chat}
					leaving={false}
					onGotIt={() => dismiss(it, chat)}
					onOpen={onOpenItem}
				/>
			))}
			{leavingOnly.map(({ it, chat }) => (
				<AnswerCard
					key={it.id}
					it={it}
					chat={chat}
					leaving
					onGotIt={() => {}}
					onOpen={onOpenItem}
				/>
			))}
			{rest > 0 && (
				<div className="pointer-events-none px-1 text-right text-[11px] text-muted-foreground">
					{t("agentChat.more", { n: rest })}
				</div>
			)}
		</div>
	);
}
