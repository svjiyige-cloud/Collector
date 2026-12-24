// ─── 定时任务面板的共用展示原子（schedule-panel / schedule-history 共用）───
// 拆出原因：单文件 550 行守卫；状态徽标/收拢壳/时间格式三处复用。
import type { ReactNode } from "react";
import { CalendarClock, CircleCheck, CircleX, Loader2, Power } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import type { Locale, TranslateFn } from "@unified-service/i18n";
import type { ScheduleInfo } from "@/lib/schedule";

/** 调控动作 chip 形态（与通知动作 chip 同口径）。 */
export const CHIP_CLS =
	"outline-hidden inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors";
export const CHIP_OK_CLS = "text-foreground/85 hover:bg-muted hover:text-foreground";
export const CHIP_OFF_CLS = "cursor-not-allowed opacity-45";

/** 面板时间格式（完整到分钟——执行历史要能对账到具体时刻）。 */
export function fullTime(ms: number, locale: Locale): string {
	return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	}).format(new Date(ms));
}

/** 状态徽标（停用优先——归档条目调度器不认）。 */
export function StatusPill({
	status,
	stopped,
	t,
}: {
	status: ScheduleInfo["status"];
	stopped: boolean;
	t: TranslateFn;
}) {
	const key = stopped ? "stopped" : status;
	const Icon =
		key === "running"
			? Loader2
			: key === "done"
				? CircleCheck
				: key === "failed"
					? CircleX
					: key === "stopped"
						? Power
						: CalendarClock;
	const tone =
		key === "running"
			? "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400"
			: key === "done"
				? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
				: key === "failed"
					? "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400"
					: "border-border bg-background/60 text-muted-foreground";
	return (
		<span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", tone)}>
			<Icon className={cn("size-3 shrink-0", key === "running" && "animate-spin")} />
			{t(`sched.status.${key}`)}
		</span>
	);
}

/** grid-rows 收拢壳（0fr↔1fr 可插值高度；收拢后 invisible——DOM 常驻保
 *  输入态，但幽灵内容不可聚焦不可点）。 */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
	return (
		<div
			className={cn(
				"grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out",
				open ? "visible grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0"
			)}
		>
			<div className="min-h-0 overflow-hidden">{children}</div>
		</div>
	);
}
