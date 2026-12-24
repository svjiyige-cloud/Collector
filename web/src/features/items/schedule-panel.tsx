// ─── 定时/循环 Agent 任务预览面板（2026-11-07 collector_1e3c5c3d「定时/循环
//     Agent 那边的条目要单独定制——至少要看到下一次执行是什么时候、循环是
//     什么样的；还有，要允许我调控」+ collector_3c2b08b5「执行历史，每一次
//     的报告也要能看到」）───
// 挂在 AgentPreview 正文顶部（定时任务条目的点开形态）：状态 / 下次执行 /
// 循环 / 调控（立即执行、调整周期、改下次时间、停用启用）/ 执行历史。
// 数据面 metadata.schedule 归调度器维护，本面板只做**受控写入**——写路径
// 与通知动作（features/notice/notice-actions.tsx）同款：只送 metadata 列，
// schedule 键内只合并自己改的子键（不带旧状态字段——重放洗字段纪律）；
// 停用走 archived 单字段（归档=停用，可逆）。
// 执行历史拆在 ./schedule-history（runs + 老 lastRun + 历史通知三源合并）。
import { useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, Play, Power, Repeat } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { Input } from "@unified-service/ui/components/input";
import { useT } from "@/i18n";
import { db, type Item } from "@/lib/realtime";
import { blockedWrite } from "@/lib/write-guard";
import { formatWhen } from "@/lib/when-parse";
import {
	buildScheduleCycle,
	carriedTod,
	cycleCountMax,
	cycleDraftOf,
	cycleUnitNeedsCount,
	firstCycleDue,
	localDatetimeValue,
	msOfLocalDatetime,
	SCHEDULE_KINDS,
	scheduleCycleLabel,
	scheduleHistoryOf,
	scheduleOf,
	type ScheduleInfo,
	type ScheduleKind,
} from "@/lib/schedule";
import { isCalendarKind, normTod } from "../../../shared/idle-window.mjs";
import { CHIP_CLS, CHIP_OFF_CLS, CHIP_OK_CLS, Collapse, StatusPill } from "./schedule-ui";
import { ScheduleHistory } from "./schedule-history";
import type { Locale, TranslateFn } from "@unified-service/i18n";

/** 单位 → i18n key（周期编辑器的单位按钮）。 */
const UNIT_KEY: Record<ScheduleKind, string> = {
	// interval（分钟域，2026-11-14 /loop 指令）——数量即分钟数（1..1440）
	interval: "sched.cycle.unitMinute",
	hourly: "sched.cycle.unitHour",
	daily: "sched.cycle.unitDay",
	weekly: "sched.cycle.unitWeek",
	monthly: "sched.cycle.unitMonth",
	yearly: "sched.cycle.unitYear",
};

export function SchedulePanel({ item }: { item: Item }) {
	const { t, locale } = useT();
	const info = scheduleOf(item.metadata);
	// 调控动作的展开态（null = 全收起；弹窗单显纪律——输入行壳内展开，不叠弹窗）
	const [editor, setEditor] = useState<null | "cycle" | "when">(null);
	const [whenValue, setWhenValue] = useState("");
	const [cycleKind, setCycleKind] = useState<ScheduleKind>("daily");
	const [cycleN, setCycleN] = useState("1");

	if (!info) return null;
	const stopped = item.archived === true;
	const canArm = !stopped && info.status !== "running";

	/** 受控写（fire-and-forget，2026-11-07 collector_1da8dd0b「点击应用后
	 *  一直在转——UI 必须快速反应，数据变更在后台进行」）：只送 metadata 列，
	 *  schedule 键内合并 patch（调度器管理的其他子键原样保留）；extra 是同时
	 *  要写的顶层字段（重新排期要清 resolved）。**不等 transact**——离线优先
	 *  写入队即落袋（桌面 WAL / SDK 队列），乐观层当场把值进显示层；此前
	 *  await 转圈在桥接路径会等服务端 ack（半开连接永不回）= 永远转圈。成功
	 *  即时提示，失败由数据层回滚（SDK rollback / WAL 弃单）+ 错误 toast
	 *  （onMutateError / rt-bridge send）——与全 app 归档/resolve/snooze 同款。 */
	const commitSchedule = (
		patch: Record<string, unknown>,
		extra?: { resolved?: boolean; resolvedAt?: number | null }
	): boolean => {
		if (blockedWrite([item])) return false;
		const prev = item.metadata?.schedule;
		if (!prev || typeof prev !== "object" || Array.isArray(prev)) return false;
		const metadata = {
			...(item.metadata ?? {}),
			schedule: { ...(prev as Record<string, unknown>), ...patch },
		};
		void db.transact(db.tx.items[item.id].update({ metadata, ...(extra ?? {}) }));
		return true;
	};

	const runNow = () => {
		if (!canArm) return;
		const ok = commitSchedule(
			{ status: "scheduled", dueAt: Date.now(), attempts: 0 },
			{ resolved: false, resolvedAt: null }
		);
		if (ok) toast.success(t("sched.toast.runNow"));
	};

	const openWhen = () => {
		setWhenValue(localDatetimeValue(info.dueAt ?? Date.now()));
		setEditor((e) => (e === "when" ? null : "when"));
	};

	const applyWhen = () => {
		const ms = msOfLocalDatetime(whenValue);
		if (ms == null) {
			toast.error(t("sched.toast.invalid"));
			return;
		}
		// 用户亲手改的时刻 = 用户要的钟点：日历型循环的时刻锚跟着改成它（2026-12-22）。
		// 此前滚动沿用 dueAt 的时分，效果相同；写成锚以后，之后点「立即执行」
		// 或被手动提前一轮，循环时刻仍回到这里选的钟点
		const rec = info.recurring;
		const tod = rec && isCalendarKind(rec.kind) ? normTod(whenValue.slice(11, 16)) : undefined;
		if (
			commitSchedule(
				{
					status: "scheduled",
					dueAt: ms,
					attempts: 0,
					...(rec && tod ? { recurring: { ...rec, tod } } : {}),
				},
				{ resolved: false, resolvedAt: null }
			)
		) {
			toast.success(t("sched.toast.whenDone", { when: formatWhen(ms, new Date(), locale) }));
			setEditor(null);
		}
	};

	const openCycle = () => {
		const draft = cycleDraftOf(info);
		setCycleKind(draft.kind);
		setCycleN(String(draft.n));
		setEditor((e) => (e === "cycle" ? null : "cycle"));
	};

	const applyCycle = () => {
		const n = Number(cycleN);
		// 月份门保留（2026-12-09）：只调 monthly 的日号时，原「每季度（只在
		// 1/4/7/10 月触发）」约束不丢；切成别的单位 = 用户显式改语义，不保留。
		// 循环时刻锚同理带过去（2026-12-22）：改周期不改钟点——换成小时级循环丢弃。
		const prevRec = info.recurring;
		const keepMonths = cycleKind === "monthly" && prevRec?.kind === "monthly" ? prevRec.months : undefined;
		const rec = buildScheduleCycle(cycleKind, n, info.dueAt ?? Date.now(), keepMonths, carriedTod(prevRec, cycleKind));
		if (!rec) {
			toast.error(t("sched.toast.invalid"));
			return;
		}
		const patch: Record<string, unknown> = { recurring: rec };
		// 已完成/失败的一次性任务改循环 = 重新排期：按新周期排到未来第一个
		// 发生（dueAt 已过，只写 recurring 调度器不会复活它）
		const rearm = info.status === "done" || info.status === "failed";
		if (rearm) {
			patch.status = "scheduled";
			patch.dueAt = firstCycleDue(rec);
			patch.attempts = 0;
		}
		if (commitSchedule(patch, rearm ? { resolved: false, resolvedAt: null } : undefined)) {
			toast.success(t("sched.toast.cycleDone", { label: scheduleCycleLabel({ recurring: rec }, locale) }));
			setEditor(null);
		}
	};

	const toggleStop = () => {
		if (blockedWrite([item])) return;
		const next = !stopped;
		void db.transact(db.tx.items[item.id].update({ archived: next }));
		if (next)
			toast.success(t("sched.toast.stopped"), {
				action: {
					label: t("sched.toast.stopUndo"),
					onClick: () => void db.transact(db.tx.items[item.id].update({ archived: false })),
				},
				duration: 6000,
			});
		else toast.success(t("sched.toast.enabled"));
	};

	return (
		<section className="animate-section-in mb-4 rounded-2xl border bg-muted/30 p-3.5">
			{/* 状态行：状态徽标 + 循环 + 来源 */}
			<div className="flex flex-wrap items-center gap-2">
				<StatusPill stopped={stopped} status={info.status} t={t} />
				{info.recurring ? (
					<span className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/[0.06] px-2 py-0.5 text-[11px] font-medium text-primary">
						<Repeat className="size-3 shrink-0" />
						{scheduleCycleLabel(info, locale)}
					</span>
				) : (
					<span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
						<Repeat className="size-3 shrink-0" />
						{t("sched.cycleNone")}
					</span>
				)}
				{info.agent && (
					<span className="text-[11px] text-muted-foreground">{t("sched.agent", { name: info.agent })}</span>
				)}
			</div>

			{/* 下次执行 / 当前轮次说明 */}
			<div className="mt-2 text-sm leading-relaxed">
				<NextLine info={info} stopped={stopped} t={t} locale={locale} />
			</div>

			{/* 调控动作行 */}
			<div className="mt-2.5 flex flex-wrap items-center gap-1.5">
				{!stopped && (
					<button
						type="button"
						aria-disabled={!canArm}
						title={t("sched.act.runNowHint")}
						onClick={() => {
							if (!canArm) return;
							runNow();
						}}
						className={cn(CHIP_CLS, canArm ? CHIP_OK_CLS : CHIP_OFF_CLS)}
					>
						<Play className="size-3" />
						{t("sched.act.runNow")}
					</button>
				)}
				<button
					type="button"
					title={t("sched.cycle.hint")}
					onClick={openCycle}
					className={cn(CHIP_CLS, CHIP_OK_CLS, editor === "cycle" && "bg-muted text-foreground")}
				>
					<Repeat className="size-3" />
					{t("sched.act.cycle")}
				</button>
				{!stopped && (
					<button
						type="button"
						aria-disabled={!canArm}
						title={t("sched.when.hint")}
						onClick={() => {
							if (!canArm) return;
							openWhen();
						}}
						className={cn(CHIP_CLS, canArm ? CHIP_OK_CLS : CHIP_OFF_CLS, editor === "when" && "bg-muted text-foreground")}
					>
						<CalendarClock className="size-3" />
						{t("sched.act.when")}
					</button>
				)}
				<button
					type="button"
					title={t("sched.act.stopHint")}
					onClick={toggleStop}
					className={cn(CHIP_CLS, CHIP_OK_CLS, stopped && "border-primary/35 text-primary")}
				>
					{stopped ? <Check className="size-3" /> : <Power className="size-3" />}
					{stopped ? t("sched.act.enable") : t("sched.act.stop")}
				</button>
			</div>

			{/* 周期编辑行（壳内展开——grid-rows 0fr↔1fr 可插值高度 + 淡入淡出） */}
			<Collapse open={editor === "cycle"}>
				<div className="flex flex-wrap items-center gap-1.5 pt-2">
					<span className="text-[11px] text-muted-foreground">{t("sched.cycle.title")}</span>
					{cycleUnitNeedsCount(cycleKind) && (
						<Input
							type="number"
							inputMode="numeric"
							min={1}
							max={cycleCountMax(cycleKind)}
							value={cycleN}
							onChange={(e) => setCycleN(e.target.value)}
							aria-label={t("sched.cycle.count")}
							className="h-7 w-16 text-xs"
						/>
					)}
					{(SCHEDULE_KINDS as readonly ScheduleKind[]).map((u) => (
						<button
							key={u}
							type="button"
							onClick={() => setCycleKind(u)}
							className={cn(
								"outline-hidden rounded-full px-2 py-0.5 text-[11px] transition-colors",
								cycleKind === u
									? "bg-primary/10 font-medium text-primary"
									: "text-muted-foreground hover:bg-muted"
							)}
						>
							{t(UNIT_KEY[u])}
						</button>
					))}
					<button
						type="button"
						onClick={applyCycle}
						className="outline-hidden rounded-full bg-foreground/[0.07] px-2.5 py-1 text-xs font-medium transition-colors hover:bg-foreground/10"
					>
						{t("sched.cycle.apply")}
					</button>
					<button
						type="button"
						onClick={() => setEditor(null)}
						className="outline-hidden rounded-full px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
					>
						{t("sched.cycle.cancel")}
					</button>
					<span className="w-full text-[10px] leading-tight text-muted-foreground/70">
						{cycleKind === "weekly"
							? t("sched.cycle.weekHint")
							: cycleKind === "yearly"
								? t("sched.cycle.yearHint")
								: t("sched.cycle.hint")}
					</span>
				</div>
			</Collapse>

			{/* 下次时间编辑行 */}
			<Collapse open={editor === "when"}>
				<div className="flex flex-wrap items-center gap-1.5 pt-2">
					<span className="text-[11px] text-muted-foreground">{t("sched.when.title")}</span>
					<Input
						type="datetime-local"
						value={whenValue}
						onChange={(e) => setWhenValue(e.target.value)}
						aria-label={t("sched.when.title")}
						className="h-7 w-[11.5rem] text-xs"
					/>
					<button
						type="button"
						onClick={applyWhen}
						className="outline-hidden rounded-full bg-foreground/[0.07] px-2.5 py-1 text-xs font-medium transition-colors hover:bg-foreground/10"
					>
						{t("sched.when.apply")}
					</button>
					<button
						type="button"
						onClick={() => setEditor(null)}
						className="outline-hidden rounded-full px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
					>
						{t("sched.when.cancel")}
					</button>
					<span className="w-full text-[10px] leading-tight text-muted-foreground/70">
						{t("sched.when.hint")}
					</span>
				</div>
			</Collapse>

			{/* 执行历史（runs + 老 lastRun + 历史通知三源合并） */}
			<ScheduleHistory
				runs={scheduleHistoryOf(info)}
				itemTitle={item.title ?? ""}
				t={t}
				locale={locale}
			/>
		</section>
	);
}

/** 下次执行说明（停用/执行中/已收档各有专属文案）。 */
function NextLine({
	info,
	stopped,
	t,
	locale,
}: {
	info: ScheduleInfo;
	stopped: boolean;
	t: TranslateFn;
	locale: Locale;
}) {
	if (stopped)
		return <span className="text-muted-foreground">{t("sched.stoppedHint")}</span>;
	if (info.status === "running")
		return <span className="text-muted-foreground">{t("sched.runningHint")}</span>;
	if (info.status === "done")
		return <span className="text-muted-foreground">{t("sched.oneTimeDone")}</span>;
	if (info.status === "failed")
		return <span className="text-muted-foreground">{t("sched.oneTimeFailed")}</span>;
	if (info.dueAt == null) return null;
	if (info.dueAt <= Date.now())
		return <span className="text-amber-600 dark:text-amber-400">{t("sched.nextPast")}</span>;
	return (
		<span className="font-medium">
			{t("sched.next", { when: formatWhen(info.dueAt, new Date(), locale) })}
		</span>
	);
}
