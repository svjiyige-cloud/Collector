// ─── 消息处理状态徽章（2026-11-08 collector_5ebc340d 状态机；2026-11-09
//     collector_7388d950 抽公共件）───
// 「处理中」amber（Bot：交给 Agent 的认领回执 metadata.shareProc，gw 旁路
// 写回 live 推送）/「已处理」emerald（MessageSquareCheck：线程上出现处理方
// 的回复——发送侧 sentProcDone / 收件侧 procRepliedRoots，Main 推导喂入）。
// 消费三处：SentCard（已发送消息卡）、item-card（发给我的/分类等一般卡——
// collector_7388d950「交给 Agent 处理的当时卡片上就要带徽标，处理完了换成
// 另一个」）、ThreadCard（发给我的会话卡头部）。
import { Bot, MessageSquareCheck } from "lucide-react";
import { useT } from "@/i18n";
import type { ShareProcPhase } from "./share-proc";
import { messageStampOf } from "./sent";

export function ProcBadge({
	phase,
	claimedAt,
}: {
	phase: ShareProcPhase;
	/** 认领时刻（title 悬浮展示；触屏不显 title 由预览详陈）。 */
	claimedAt?: number;
}) {
	const { t } = useT();
	if (!phase) return null;
	return (
		<span
			title={
				phase === "claimed"
					? t("main.proc.claimedTitle", { time: claimedAt ? messageStampOf(claimedAt) : "" })
					: t("main.proc.doneTitle")
			}
			className={
				"inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-medium " +
				(phase === "claimed"
					? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
					: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")
			}
		>
			{phase === "claimed" ? (
				<Bot className="size-3 shrink-0" />
			) : (
				<MessageSquareCheck className="size-3 shrink-0" />
			)}
			{phase === "claimed" ? t("main.proc.claimed") : t("main.proc.done")}
		</span>
	);
}
