// ─── 定时任务「执行历史」区（2026-11-07 collector_3c2b08b5「对于每个定时/
//     循环 Agent 任务，我要看到它的执行历史，每一次的报告也要能看到」）───
// 数据三源合并（lib/schedule 的 mergeRunHistory 收口）：
//   - metadata.schedule.runs（调度器 2026-11-07 起每轮追加）
//   - metadata.schedule.lastRun（老数据兜底）
//   - 历史通知：每轮完成/失败都发过通知，标题固定带任务名——2026-11-07 之前
//     没有 runs 字段，通知正文就是那轮报告（同源合并后老任务也有历史可看）。
// 每条折叠展示（首行摘要），点开用 ViewerBody 渲染该轮报告全文（md）。
import { useMemo, useState } from "react";
import { ChevronDown, CircleCheck, CircleX, History } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import type { Locale, TranslateFn } from "@unified-service/i18n";
import { db, type Item } from "@/lib/realtime";
import { ViewerBody } from "@/components/viewer-dialog";
import { mergeRunHistory, noticeRunOf, type ScheduleRun } from "@/lib/schedule";
import { Collapse, fullTime } from "./schedule-ui";

/** 历史通知的定点查询（router 通知 + HTTP 通知两个来源——owner 路由与成员
 *  服务器调度器各写一边；标题匹配在 noticeRunOf 里收口，其他通知自然滤掉）。
 *  模块级常量：引用稳定，面板开合不重建订阅；只在预览打开期间挂载。 */
const NOTICE_HISTORY_Q = {
	items: {
		$: {
			where: { source: { $in: ["agent:collector-router", "agent:http-notify"] } },
			order: { field: "createdAt", dir: "desc" },
			// 300 条窗口：router/HTTP 通知量大（巡检/告警/派发报告都在这两个
			// source 里），窗口太窄会漏掉较早的历史报告；runs 是新数据正源，
			// 这里只做「2026-11-07 之前老任务」的回填
			limit: 300,
		},
	},
} as const;

export function ScheduleHistory({
	runs,
	itemTitle,
	t,
	locale,
}: {
	/** 调度器记录的轮次（scheduleHistoryOf：runs + lastRun 兜底）。 */
	runs: ScheduleRun[];
	itemTitle: string;
	t: TranslateFn;
	locale: Locale;
}) {
	const [open, setOpen] = useState(true);
	const [openRun, setOpenRun] = useState<number | null>(null);

	const nq = db.useQuery(NOTICE_HISTORY_Q);
	const noticeRows = (nq.data as { items?: Item[] } | null)?.items ?? [];
	const history = useMemo(() => {
		const fromNotices = noticeRows
			.map((row) => noticeRunOf(itemTitle, row))
			.filter((x): x is ScheduleRun => x != null);
		return mergeRunHistory(runs, fromNotices).slice(0, 30);
	}, [runs, noticeRows, itemTitle]);

	return (
		<div className="mt-2.5 border-t pt-2">
			<button
				type="button"
				onClick={() => setOpen((v) => !v)}
				aria-expanded={open}
				className="outline-hidden flex w-full items-center gap-1.5 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
			>
				<History className="size-3.5 shrink-0" />
				{t("sched.history.count", { n: String(history.length) })}
				<ChevronDown
					className={cn(
						"ml-auto size-3.5 shrink-0 transition-transform duration-200",
						open && "rotate-180"
					)}
				/>
			</button>
			<Collapse open={open}>
				{history.length === 0 ? (
					<p className="px-0.5 pb-1 text-[11px] leading-relaxed text-muted-foreground/80">
						{t("sched.history.empty")}
					</p>
				) : (
					<div className="flex flex-col gap-1 pb-1">
						{history.map((run) => (
							<RunRow
								key={run.at}
								run={run}
								open={openRun === run.at}
								onToggle={() => setOpenRun((v) => (v === run.at ? null : run.at))}
								t={t}
								locale={locale}
							/>
						))}
					</div>
				)}
			</Collapse>
		</div>
	);
}

/** 单条执行记录：时刻 + 状态 + 落点，点开看该轮报告全文。 */
function RunRow({
	run,
	open,
	onToggle,
	t,
	locale,
}: {
	run: ScheduleRun;
	open: boolean;
	onToggle: () => void;
	t: TranslateFn;
	locale: Locale;
}) {
	const whereText =
		run.where === "mac"
			? t("sched.history.whereMac")
			: run.where === "local"
				? t("sched.history.whereLocal")
				: run.where === "pv"
					? t("sched.history.wherePv")
					: run.where || "";
	return (
		<div className="rounded-xl border bg-background/60">
			<button
				type="button"
				onClick={onToggle}
				aria-expanded={open}
				className="outline-hidden flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-muted/40"
			>
				{run.status === "failed" ? (
					<CircleX className="mt-0.5 size-3.5 shrink-0 text-rose-500" />
				) : (
					<CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
				)}
				<span className="min-w-0 flex-1">
					<span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
						<span className="text-xs font-medium tabular-nums">{fullTime(run.at, locale)}</span>
						<span
							className={cn(
								"text-[10px]",
								run.status === "failed" ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"
							)}
						>
							{run.status === "failed" ? t("sched.history.failed") : t("sched.history.done")}
						</span>
						{whereText && (
							<span className="text-[10px] text-muted-foreground">
								· {t("sched.history.where", { where: whereText })}
							</span>
						)}
					</span>
					{!open && (
						<span className="mt-0.5 block truncate text-[11px] text-muted-foreground/80">
							{firstLine(run.note) || t("sched.history.noNote")}
						</span>
					)}
				</span>
				<ChevronDown
					className={cn(
						"mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
						open && "rotate-180"
					)}
				/>
			</button>
			<Collapse open={open}>
				<div className="px-2.5 pb-2.5">
					{run.dueAt != null && (
						<div className="mb-1 text-[10px] text-muted-foreground/70">
							{t("sched.history.due", { when: fullTime(run.dueAt, locale) })}
						</div>
					)}
					{run.note ? (
						<ViewerBody text={run.note} />
					) : (
						<div className="text-[11px] text-muted-foreground/80">{t("sched.history.noNote")}</div>
					)}
				</div>
			</Collapse>
		</div>
	);
}

/** 报告首行摘要（折叠态预览）：跳过空行与 md 结构前缀。 */
function firstLine(note?: string): string {
	if (!note) return "";
	const line = String(note)
		.split("\n")
		.map((s) => s.replace(/^[#>*\-\s]+/, "").trim())
		.find((s) => s.length > 0);
	return line ?? "";
}
