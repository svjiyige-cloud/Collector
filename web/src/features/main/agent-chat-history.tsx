// ─── @collector 问答历史面板（2026-11-21 collector_80475ce9「像这种和
//     Collector Agent 的会话消息，要专门显示，而不是放到收集箱当中」）───
// 问答条目（shareToUid=agent:collector）自本条起退出收集箱（isOffInboxItem
// 的 isAgentChatItem）——「知道了」收掉浮窗答案后不再是黑洞：本面板给全部
// 问答会话一个**常驻回看入口**（顶栏快捷菜单「Agent 问答」，通知中心同族
// 通道形态）。浮窗（agent-chat-pop/agent-float）保持通知型不动：处理中指示
// + 未读答案卡；历史沉淀在这里。
//
// 数据：与浮窗同一份 CHAT_QUERY 订阅（agent-chat-pop 导出的模块级常量——
// SDK 合并订阅不开第二份连接），按 shareToUid 订阅与 resolved 正交，agent
// 回写答案后随即 resolve 也不丢行；scopeItems 裁剪 admin 越域行。
//
// 行形态（最新在前）：时间 + 问题摘要 + 状态徽标（处理中呼吸点 / 「需要你
// 的输入」amber）+ 展开箭头；展开 = 问题原文（muted 小字）+ 答案全文
// （ViewerBody md——与查看类弹窗同排版）。展开/收拢走 grid-rows 0fr↔1fr
// 收拢配方（UI 一律动画化；行内容无 outset ring 卡壳，呼吸位免）。
//
// 弹窗纪律：独立入口（快捷菜单打开）的一层 Dialog，不叠任何既有弹层；
// 打开时若浮窗还有未读答案，浮窗照常自持（两条通道数据同源不同职责）。
import { useEffect, useMemo, useState } from "react";
import { Bot, ChevronDown } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { db, type Item } from "@/lib/realtime";
import { scopeItems } from "@/lib/item-scope";
import { localStampMin } from "@/lib/local-time";
import { agentChatOf, isAgentChatProcessing } from "@/lib/agent-chat";
import { ViewerBody, ViewerDialog } from "@/components/viewer-dialog";
import { SlowBlink } from "@/components/slow-blink";
import { useT } from "@/i18n";
import { CHAT_QUERY, questionOf } from "./agent-chat-pop";

// 模块级开面板通道（notice.ts openCenterExternal 同模式）：快捷菜单等
// 够不到组件树内 state 的入口经此打开；Host 挂载时注册、卸载时清退。
let openExternal: (() => void) | null = null;

/** 打开问答历史面板（顶栏快捷菜单「Agent 问答」行调用）。 */
export function openAgentChatHistory(): void {
	openExternal?.();
}

/** 单行问答会话卡（展开态 0fr↔1fr 收拢——展开箭头随态翻转）。 */
function ChatRow({ it }: { it: Item }) {
	const { t } = useT();
	const [open, setOpen] = useState(false);
	const chat = agentChatOf(it);
	const processing = isAgentChatProcessing(it);
	// 问题原文：title 换行接 body（快录首段即标题的存储形态）
	const question = `${it.title ? it.title + "\n\n" : ""}${it.body ?? ""}`.trim();
	return (
		<div className="rounded-xl border bg-card">
			{/* 题行：时间 + 摘要 + 状态徽标 + 展开箭头（点整行 toggle） */}
			<button
				type="button"
				onClick={() => setOpen((v) => !v)}
				aria-expanded={open}
				className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
			>
				<span className="shrink-0 text-[11px] leading-4 tabular-nums text-muted-foreground">
					{localStampMin(new Date(it.createdAt ?? Date.now()))}
				</span>
				<span className="min-w-0 flex-1 truncate text-sm">{questionOf(it)}</span>
				{processing ? (
					<span
						className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"
						title={t("agentChat.processing")}
					>
						<SlowBlink className="size-1.5 rounded-full bg-emerald-500" periodMs={2800} />
					</span>
				) : chat?.status === "paused" ? (
					<span className="ml-1 shrink-0 rounded-full border border-amber-600/25 bg-amber-500/10 px-1.5 py-0.5 text-[11px] leading-4 text-amber-700 dark:text-amber-300">
						{t("agentChat.needsYou")}
					</span>
				) : null}
				<ChevronDown
					className={cn(
						"size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
						open && "rotate-180"
					)}
				/>
			</button>
			{/* 展开区：问题原文 + 答案全文（grid 收拢配方，min-h-0 裁剪层） */}
			<div
				className={cn(
					"grid transition-[grid-template-rows] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
					open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
				)}
			>
				<div className="min-h-0 overflow-hidden">
					<div className="flex flex-col gap-2 border-t px-3 pb-3 pt-2.5">
						{question && (
							<div className="text-xs leading-5 whitespace-pre-wrap text-muted-foreground">
								{question}
							</div>
						)}
						{chat?.reply ? (
							<div className="min-w-0">
								<ViewerBody text={chat.reply} />
							</div>
						) : (
							<div className="flex items-center gap-2 text-xs text-muted-foreground">
								<SlowBlink className="size-1.5 rounded-full bg-emerald-500" periodMs={2800} />
								{t("agentChat.processing")}
							</div>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}

/** 问答历史面板宿主（常驻 TopBar——菜单在任何视图可达）：模块级 openExternal
 *  注册开态；数据自持订阅（与浮窗同 CHAT_QUERY）。 */
export function AgentChatHistoryHost() {
	const { t } = useT();
	const [open, setOpen] = useState(false);
	useEffect(() => {
		openExternal = () => setOpen(true);
		return () => {
			openExternal = null;
		};
	}, []);
	const r = db.useQuery(CHAT_QUERY);
	const rows = (r.data as Record<string, Item[]> | undefined)?.items;
	const items = useMemo(() => scopeItems(rows ?? []), [rows]);
	// 会话全集（最新在前）：answered/paused/dispatched 都算——面板是历史沉淀
	// 不是未读队列；resolved 与否不影响（shareToUid 订阅与 resolved 正交）
	const sorted = useMemo(
		() => [...items].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
		[items]
	);
	return (
		<ViewerDialog
			icon={Bot}
			iconCls="text-primary"
			title={t("agentChat.historyTitle")}
			meta={sorted.length > 0 ? t("agentChat.historyCount", { n: sorted.length }) : undefined}
			open={open}
			onClose={() => setOpen(false)}
			anchorTop
			dismissOnOutside
			expandable
		>
			{sorted.length === 0 ? (
				<div className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
					<Bot className="size-6 text-muted-foreground/50" />
					{t("agentChat.historyEmpty")}
				</div>
			) : (
				<div className="flex flex-col gap-2">
					{sorted.map((it) => (
						<ChatRow key={it.id} it={it} />
					))}
				</div>
			)}
		</ViewerDialog>
	);
}
