// ─── Collector agent 回答块（2026-11-04 collector_87ecdde3 @collector 问答）───
// @collector 问出去的条目，agent 的答案落在 metadata.agentChat.reply——
// 首发消费面是右上角浮窗（agent-chat-pop），这里给**持久回看面**：编辑弹窗
// （Editor）里在 AI 备注块上方展示（问答条目已 resolve，从已完成分组/搜索
// 点开时浮窗可能早收掉了，这里永远可回看）。与 AiNoteBlock 同款纪律：
// 只在弹窗展示、绝不进编辑器文档/保存路径；轻量无 TipTap 依赖。
// 处理中（dispatched 未回写）给单行提示行，答案没到也有交代。
import { Suspense, lazy } from "react";
import { Bot } from "lucide-react";
import { localStampMin } from "@/lib/local-time";
import { agentChatOf, isAgentChatProcessing } from "@/lib/agent-chat";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import { useT } from "@/i18n";

// md 渲染 lazy chunk（ai-note-block 同款）
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** 编辑弹窗的回答块：有 agentChat 才渲染（dispatched→提示行，reply→全文）。 */
export function AgentAnswerBlock({ item }: { item: { shareToUid?: string | null; resolved?: boolean | null; metadata?: Record<string, unknown> | null } }) {
	const { t } = useT();
	const chat = agentChatOf(item);
	if (!chat) return null;
	if (chat.status === "dispatched") {
		// 处理中（含超时线内）：单行提示——答案还没到
		if (!isAgentChatProcessing(item)) return null;
		return (
			<div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
				<Bot className="size-3.5 shrink-0 text-primary/70" />
				{t("ed.answer.processing")}
			</div>
		);
	}
	const reply = chat.reply;
	if (!reply) return null;
	return (
		<div className="rounded-lg border border-primary/15 bg-primary/[0.04] p-3">
			<div className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
				<Bot className="size-3.5 shrink-0 text-primary/70" />
				<span className="font-medium text-foreground">{t("ed.answer.title")}</span>
				{chat.at != null && <span>{localStampMin(new Date(chat.at))}</span>}
				{chat.status === "paused" && (
					<span className="ml-auto shrink-0 rounded-full border border-amber-600/25 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
						{t("ed.answer.needsYou")}
					</span>
				)}
			</div>
			{/* 限高内滚（长答案不把编辑框挤扁——AiNoteBlock 同款纪律） */}
			<div className="thin-sb mt-1.5 max-h-48 overflow-x-hidden overflow-y-auto">
				<Suspense fallback={<MdBodySkeleton />}>
					<div className="animate-section-in">
						<Markdown className="text-sm text-muted-foreground [&_pre]:whitespace-pre [&_pre]:overflow-x-auto [&_pre]:[scrollbar-width:none] [&_pre::-webkit-scrollbar]:hidden">
							{reply}
						</Markdown>
					</div>
				</Suspense>
			</div>
		</div>
	);
}
