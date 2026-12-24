// ─── 到期提醒横幅（2026-10-07 用户需求「通知项做成横幅放收件箱，方便
//    快速点击查看——尤其 web/桌面系统通知容易漏看，移动端有系统通知渠道
//    兜底」）───
// 应用内常驻呈现，与系统通知互补：lib/remind.ts 的推送照发（记账只防推送
// 重复），横幅按状态实时计算——dueAt 已过且未处理未归档的条目，处理 /
// 改期 / 点叉取消（dismissDue）后自然消。
// **点击 = 弹「条目内容 + 顺延」弹窗（2026-11-05 collector_deadf813 用户
// 定案「点通知不要再定位到对应的条目了，直接弹窗显示条目内容，然后下边
// 放顺延的操作按钮」——推翻 2026-10-07 的「跳转定位」终版）**：单条直接弹，
// 多条弹菜单选哪条 → 弹窗；弹窗正文 = 条目内容（ViewerBody，一眼知道是
// 什么事），底部 = 「知道了」（记账消横幅，跨端）+「顺延」（3/7/10/自定义，
// 复用 due-snooze——dueAt 换键 = 通知/横幅记账自然失效，到点重新提醒）。
// 弹窗本体在常驻 Main 的 RemindDueHost（NoticeCenterHost 模式）——横幅
// 只挂首页，但系统通知点击（`collector:remind-focus` 事件）在任何视图都
// 该弹：事件消费收进 host，detail.id 精确直达（remind.ts 发通知时带），
// 无 id 兜底最早到期一条；横幅闪环保留（视觉反馈）。
// **选中一条消一条且跨端同步**（「点了就要消失」「哪端点了其他端都不再
// 出现」）：「知道了」记 id:dueAt 键到云端 settings 行 remindSeen（useSetting
// live 跨端 + 乐观，FIFO 500）——键带 dueAt，改期后再到期键变即重新出现。
// 系统通知不受影响（remind.ts 独立记账）。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlarmClock, CalendarClock, ChevronRight } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useExitKeep } from "@/lib/enter-exit";
import type { Item } from "@/lib/realtime";
import { dueOf, formatWhen, reminderEnded } from "@/lib/when-parse";
import { cardTitle } from "@/lib/cards";
import { useFlags } from "@/lib/state-records";
import { snoozeDue, snoozeDueTo } from "@/lib/due-snooze";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { ViewerBody, ViewerDialog } from "@/components/viewer-dialog";
import { Input } from "@unified-service/ui/components/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@unified-service/ui/components/dropdown-menu";

/** 已点掉键集上限（FIFO——与 remind.ts 系统通知记账同量级）。 */

/** 快捷顺延档位（用户点名 3/7/10 天 + 自定义）。 */
const SNOOZE_DAYS = [3, 7, 10] as const;
/** 通知点开时横幅高亮时长 */
const FLASH_MS = 1800;

/** 到期候选（横幅与 RemindDueHost 共用口径）：dueAt 已过未处理未归档、
 *  未 seen（id:dueAt 键）、非发送/派活（shareToUid 非空 = 交代出去的事，
 *  collector_9b609c7e 口径）、提醒未整体结束（expireAt 期限已过 = 提醒
 *  完结不再横幅，2026-11-24 collector_0b862e37），最早到期的排前。 */
function overdueCandidatesOf(items: Item[], now: number, seenSet: Set<string>) {
  return items
    .map((it) => ({ it, due: dueOf(it.metadata) }))
    .filter(
      (x) =>
        !x.it.shareToUid &&
        x.due !== null &&
        x.due.dueAt <= now &&
        !reminderEnded(x.it.metadata, now) &&
        !seenSet.has(`${x.it.id}:${x.due.dueAt}`)
    )
    .sort((a, b) => a.due!.dueAt - b.due!.dueAt);
}

// ── 到期内容弹窗的模块级单点（NoticeCenterHost 模式；CustomEvent 桥有
//    间歇缺失先例——notice-island 教训，直接订阅集合）──
/** dueOf 的返回形态（when-parse 未导出类型名，这里别名一份）。 */
type WhenDue = { dueAt: number; dueText?: string };
type DueOpen = { item: Item; due: WhenDue } | null;
let dueOpenSnap: DueOpen = null;
const dueSubs = new Set<() => void>();
function notifyDueSubs() {
  dueSubs.forEach((f) => f());
}
/** 打开「条目内容 + 顺延」弹窗（横幅点击 / remind-focus 事件两入口共用）。 */
export function openRemindDue(item: Item, due: WhenDue) {
  dueOpenSnap = { item, due };
  notifyDueSubs();
}
function closeRemindDue() {
  if (!dueOpenSnap) return;
  dueOpenSnap = null;
  notifyDueSubs();
}

export function RemindBanner({
  items,
}: {
  /** 未处理未归档全量（跨分类——到期的事不管归在哪个分类都该提醒）。 */
  items: Item[];
}) {
  // 30s tick：「未到期 → 已到期」的跨越条目集不变不触发渲染，得自己醒
  const { t } = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // 已选掉键集（云端跨端）：选中即写（乐观），他端 live 推送同步消失
  const {ids: seenSet} = useFlags("remindSeen");

  // 已到期（口径单点 overdueCandidatesOf，RemindDueHost 同源）
  const overdue = useMemo(
    () => overdueCandidatesOf(items, now, seenSet),
    [items, now, seenSet]
  );
  // 通知点开时闪一下（2026-10-29）：系统通知点开 = 用户来看这条提醒了
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<number | null>(null);
  useEffect(() => {
    const onFocusBanner = () => {
      setFlash(true);
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlash(false), FLASH_MS);
    };
    window.addEventListener("collector:remind-focus", onFocusBanner);
    return () => {
      window.removeEventListener("collector:remind-focus", onFocusBanner);
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, []);
  // 进出场动画（2026-10-29 collector_70f721df「以后都要动画化」）：选中/
  // 顺延/处理后 overdue 即空，退场期间用冻结列表播完收拢再摘 DOM
  const { visible, leaving } = useExitKeep(overdue.length > 0);
  const lastOverdue = useRef(overdue);
  if (overdue.length > 0) lastOverdue.current = overdue;
  const shown = overdue.length > 0 ? overdue : lastOverdue.current;
  if (!visible) return null;
  const bannerInner = (
    <>
      <AlarmClock className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{t("remind.overdueN", { n: shown.length })}</span>
        <span className="ml-1.5 text-muted-foreground">{t("remind.tapToView")}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </>
  );
  return (
    <>
      <div
        className={cn(
          "mx-auto mb-6 flex w-fit max-w-full items-center rounded-xl border border-amber-500/30 bg-amber-500/[0.08] p-1 text-sm transition-shadow",
          leaving ? "banner-leave" : "banner-enter",
          flash && "ring-2 ring-amber-500/60"
        )}
      >
        {/* 点击 = 弹「条目内容 + 顺延」弹窗（2026-11-05 collector_deadf813
            「直接弹窗显示条目内容，下边放顺延操作按钮」——不再跳转定位）。
            ⚠️ 取值一律用 shown（冻结列表，与 length 判断同源）——曾用
            overdue[0]：他端处理掉条目后 overdue 即空，退场期渲染仍走单条
            分支，overdue[0].it 崩整树（collector_b9ea7244 桌面端 undefined
            is not object 'c[0].it'） */}
        {shown.length === 1 ? (
          <button
            type="button"
            onClick={() => openRemindDue(shown[0]!.it, shown[0]!.due!)}
            className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-amber-500/15"
          >
            {bannerInner}
          </button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-amber-500/15"
                />
              }
            >
              {bannerInner}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" className="max-h-[60svh] w-72 overflow-y-auto">
              {shown.map(({ it, due }) => (
                <DropdownMenuItem
                  key={it.id}
                  onClick={() => openRemindDue(it, due!)}
                  className="flex items-center gap-2"
                >
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {cardTitle(it).trim() || t("actions.untitled")}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {formatWhen(due!.dueAt)}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {/* 顺延按钮已移除（2026-11-07 collector_b35ded09「到期横幅通知那边的
            顺延就不需要了，弹窗内已经有了呀」）：点击横幅弹「条目内容 + 顺延」
            弹窗（RemindDueHost，2026-11-05 起），顺延操作集中在弹窗里——横幅
            上的独立顺延下拉（2026-10-29）成了重复入口；随之下拉的「自定义」
            入口（CustomSnoozeDialog）在本组件一并退役 */}
      </div>
    </>
  );
}

// ─── 到期内容弹窗宿主（2026-11-05 collector_deadf813）：常驻 Main（横幅只挂
//     首页，但系统通知点击在任何视图都该弹）。单壳两级视图（弹窗单显纪律）：
//     content = 条目内容 + 「知道了/顺延」；custom = 日期时刻表单（同壳切内容，
//     不叠第二层 Dialog）。───
export function RemindDueHost({ items }: { items: Item[] }) {
  const { t } = useT();
  const open = useSyncExternalStore(
    (cb) => {
      dueSubs.add(cb);
      return () => dueSubs.delete(cb);
    },
    () => dueOpenSnap,
    () => null as DueOpen
  );
  // 记账（「知道了」）：云端跨端（与横幅同键同 FIFO）
  const {ids: seenSet, save: setSeen} = useFlags("remindSeen");
  // 自定义顺延视图（单壳二级）：open 条目 + 表单值
  const [custom, setCustom] = useState<DueOpen>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("09:00");

  // 系统通知点击（collector:remind-focus）：detail.id 精确直达（remind.ts 发
  // 通知时带），无 id/找不到兜底最早到期一条——任何视图都能弹（host 常驻）
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ id?: unknown }>).detail;
      const id = typeof d?.id === "string" ? d.id : null;
      const cands = overdueCandidatesOf(items, Date.now(), seenSet);
      const hit = (id && cands.find((c) => c.it.id === id)) || cands[0];
      if (hit) openRemindDue(hit.it, hit.due!);
    };
    window.addEventListener("collector:remind-focus", h);
    return () => window.removeEventListener("collector:remind-focus", h);
  }, [items, seenSet]);
  // 打开新条目时退出 custom 视图 + 表单重置「3 天后 09:00」
  useEffect(() => {
    setCustom(null);
    if (!open) return;
    const d = new Date();
    d.setDate(d.getDate() + 3);
    const pad = (n: number) => String(n).padStart(2, "0");
    setDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    setTime("09:00");
  }, [open]);
  if (!open) return null;
  const item = open.item;
  const due = open.due;
  const markSeen = () => {
    const key = `${item.id}:${due.dueAt}`;
    setSeen([key], true);
    closeRemindDue();
  };
  // 顺延档位（content 视图菜单 + host 独立入口共用形态）
  const snoozeMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={t("remind.snoozeHint")}
            className="outline-hidden flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground"
          />
        }
      >
        <CalendarClock className="size-3.5 shrink-0" />
        <span>{t("remind.snooze")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {SNOOZE_DAYS.map((d) => (
          <DropdownMenuItem key={d} onClick={() => { snoozeDue(item, d); closeRemindDue(); }}>
            {t("remind.snoozeDays", { n: d })}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={() => requestAnimationFrame(() => setCustom(open))}>
          {t("remind.snoozeCustom")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // custom 视图（单壳二级）：日期时刻表单
  if (custom) {
    const submit = () => {
      const [y, m, d] = date.split("-").map(Number);
      const [hh, mm] = time.split(":").map(Number);
      const target = new Date(y!, (m ?? 1) - 1, d!, hh ?? 9, mm ?? 0).getTime();
      if (!Number.isFinite(target) || target <= Date.now()) {
        toast.error(t("remind.snoozeInvalid"));
        return;
      }
      snoozeDueTo(item, target);
      closeRemindDue();
    };
    return (
      <ViewerDialog
        icon={CalendarClock}
        iconCls="text-amber-600 dark:text-amber-400"
        title={t("remind.snoozeTitle")}
        onClose={() => setCustom(null)}
      >
        <div className="flex flex-col gap-3 py-2">
          <p className="truncate text-xs text-muted-foreground">
            {cardTitle(item).trim() || t("actions.untitled")}
          </p>
          <div className="flex items-center gap-2">
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-label={t("remind.snoozeDate")}
              className="h-9 flex-1"
            />
            <Input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              aria-label={t("remind.snoozeTime")}
              className="h-9 w-28 shrink-0"
            />
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setCustom(null)}
            className="outline-hidden rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted"
          >
            {t("common.back")}
          </button>
          <button
            type="button"
            onClick={submit}
            className="outline-hidden rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground"
          >
            {t("remind.snooze")}
          </button>
        </div>
      </ViewerDialog>
    );
  }
  // content 视图：条目内容 + 知道了/顺延
  return (
    <ViewerDialog
      icon={AlarmClock}
      iconCls="text-amber-600 dark:text-amber-400"
      title={cardTitle(item).trim() || t("actions.untitled")}
      meta={
        <span>
          {formatWhen(due.dueAt)}
          {due.dueText ? `（${due.dueText}）` : ""}
        </span>
      }
      onClose={closeRemindDue}
      footer={
        <>
          <button
            type="button"
            onClick={markSeen}
            title={t("remind.gotItHint")}
            className="outline-hidden mr-auto rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted"
          >
            {t("remind.gotIt")}
          </button>
          {snoozeMenu}
        </>
      }
    >
      <ViewerBody text={item.body ?? ""} />
    </ViewerDialog>
  );
}

// 自定义顺延弹窗（CustomSnoozeDialog）已随横幅顺延下拉一并退役（2026-11-07
// collector_b35ded09）——RemindDue 弹窗内的单壳二级「自定义」表单是现存实现。
