// ─── 通知可操作 Action 通用组件（2026-11-06 collector_752af424 用户需求
//     「给通知加上可操作的 Action……我们可以提前造一些通用基础组件，来
//     适应这些 Action」）───
// 数据面：metadata.notice.actions = [{id,label,kind,hint?,targetId?,url?}]
//（HTTP /api/notify 的 actions 参数 / MCP add_items notice.actions / 定时
// 任务体系完成通知自动附）——解析单点在 lib/notice.ts 的 noticeActionsOf。
// 本文件 = 展示与执行：
//   - NoticeActionRow：动作 chip 行（通知中心单条卡 + 单条直达弹窗两处挂载；
//     条目没有 actions 零渲染，零扰动）；schedule-cycle 点击**卡内内联展开**
//     周期输入（数字 + 小时/天/周单位）——不弹第二层 Dialog（弹窗单显纪律，
//     RemindDueHost 单壳两级的「壳内解决」同源：输入行就在通知卡里，任何
//     挂载位都自包含，不需要宿主壳配合切视图）；
//   - 执行器（applyScheduleCycle / stopSchedule / applyDispatchCloud）与目标
//     定点订阅（useNoticeTargets）拆在 notice-action-writes.ts（文件行数守卫
//     550 触顶拆分）——kind 执行语义注释在那边。
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Bot, CalendarClock, Check, CheckCircle2, CloudUpload, Copy, ExternalLink, LocateFixed, MoreHorizontal, Play, Power, ShieldCheck, X } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { Input } from "@unified-service/ui/components/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@unified-service/ui/components/dropdown-menu";
import { useT } from "@/i18n";
import type { Item } from "@/lib/realtime";
import { displayItemId } from "@/lib/item-id";
import { jumpToItemEvent } from "@/features/items/jump-item";
import { openExternal } from "@/features/items/actions";
import { postDebugGrant } from "@/lib/pv-agent";
import {
  applyDispatchCloud,
  applyScheduleCycle,
  stopSchedule,
} from "@/features/notice/notice-action-writes";
import { useNoticeConfirm } from "@/features/notice/notice-confirm";
import {
  alreadyDispatched,
  buildCycleRecurring,
  cyclePrefillOf,
  DEFAULT_ACTION_LABELS,
  noticeActionsOf,
  type CycleUnit,
  type NoticeAction,
  type NoticeItem,
} from "@/lib/notice";
import { NoticeContinueChip, NoticeContinueRow } from "@/features/notice/notice-continue";
import { useNoticeContinue } from "@/features/notice/notice-continue-state";

/** 平铺 chip 上限（超出收进「⋯」菜单——首批场景最多 2 个，分支保通用性）。 */
const FLAT_MAX = 2;
/** 完成态闪烁时长（cycle 应用成功后 chip 上打勾，随即恢复可再调）。 */
const DONE_MS = 1600;

/** kind → 系统 i18n key（label 等于系统默认值时映射，自定义 label 原样）。 */
const KIND_I18N: Record<NoticeAction["kind"], string> = {
  "schedule-cycle": "notice.actions.cycle",
  "schedule-stop": "notice.actions.stop",
  open: "notice.actions.open",
  "debug-grant": "pvdebug.grant30",
  "dispatch-cloud": "notice.actions.dispatchCloud",
  confirm: "notice.actions.confirm",
  run: "notice.actions.run",
};

/** 动作展示文案：系统默认 label（定时任务体系写入的「调整周期/停用/打开」）
 *  换 i18n 文案，写入方自定义 label 原样显示。 */
export function actionLabelOf(a: NoticeAction, t: (k: string) => string): string {
  return a.label === DEFAULT_ACTION_LABELS[a.kind] ? t(KIND_I18N[a.kind]!) : a.label;
}

/** 始终复制完整编号，成功后用勾号反馈 1.2 秒。 */
export function NoticeIdInline({ id, compact = false }: { id: string; compact?: boolean }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
      toast.success(t("notice.idCopied"));
    } catch {
      toast.error(t("notice.idCopyFail"));
    }
  };
  const Icon = copied ? Check : Copy;
  const value = displayItemId(id);
  const short = value.length > 9 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
  const button = (
    <button type="button" onClick={() => void copy()}
      title={compact ? `${t("notice.copyId")} · ${value}` : t("notice.copyId")}
      aria-label={t("notice.copyId")}
      className={cn("outline-hidden inline-flex items-center justify-center rounded transition-colors hover:bg-muted hover:text-foreground",
        compact ? "-my-0.5 h-6 min-w-0 gap-1 px-1 font-mono text-[11px] text-muted-foreground" : "size-5 shrink-0 text-muted-foreground/60")}
    >
      {compact && <span className="truncate">ID {short}</span>}
      <Icon className={compact ? "size-3.5 shrink-0" : "size-3"} />
    </button>
  );
  return compact ? button : (
    <span className="inline-flex min-w-0 max-w-full items-center gap-0.5 align-baseline">
      <span className="truncate font-mono text-[11px] leading-none text-muted-foreground/70">{value}</span>
      {button}
    </span>
  );
}

/** 单个动作 chip（NoticeActionRow 与「⋯」菜单项共用形态）。 */
function ActionChip({
  action,
  target,
  stopped,
  done,
  onCycle,
  onStop,
  onGrant,
  onDispatch,
  onConfirm,
  confirmDone,
}: {
  action: NoticeAction;
  target: Item | undefined;
  stopped: boolean;
  done: boolean;
  onCycle: () => void;
  onStop: () => void;
  onGrant?: () => void;
  onDispatch?: () => void;
  onConfirm?: () => void;
  /** confirm 已点态（行级 noticeConfirm ∪ 本会话刚点）——持久灰态带勾；
   *  点击当帧即置（乐观，不再转圈等派发往返）。 */
  confirmDone?: boolean;
}) {
  const { t } = useT();
  const Icon =
    action.kind === "schedule-cycle"
      ? CalendarClock
      : action.kind === "schedule-stop"
        ? Power
        : action.kind === "debug-grant"
          ? ShieldCheck
          : action.kind === "dispatch-cloud"
            ? CloudUpload
            : action.kind === "confirm"
              ? CheckCircle2
              : action.kind === "run"
                ? Play
                : ExternalLink;
  // schedule 类前置可用性：目标条目不在池（已删除/池未传）或已停用 → 灰态；
  // open/debug-grant 类无前置（debug-grant 操作的是自己的授权态）；dispatch-
  // cloud 类目标已派发（本钮改派过 / Mac 恢复自动补派过）→ 灰态「已派发」；
  // confirm/run 类已点过（回执/执行防重）→ 持久灰态带勾
  const missing =
    (action.kind === "schedule-cycle" || action.kind === "schedule-stop" || action.kind === "dispatch-cloud") && !target;
  const dispatched = action.kind === "dispatch-cloud" && alreadyDispatched(target);
  const disabled = stopped || missing || dispatched || !!confirmDone;
  const title = confirmDone
    ? t(action.kind === "run" ? "notice.actions.runDone" : "notice.actions.confirmDone")
    : stopped
      ? t("notice.actions.stopped")
      : missing
        ? t("notice.actions.targetMissing")
        : dispatched
          ? t("notice.actions.dispatched")
          : action.hint ?? actionLabelOf(action, t);
  return (
    <button
      type="button"
      /* 灰态可点（aria-disabled 而非 disabled，2026-11-06 collector_1gof11aw）：
         移动端没有 hover，disabled 钮点上去毫无反馈（「点不了」且无解释）——
         改为点击时 toast 说明灰因（已停用/目标不可达），排障与体验双赢；
         真正的互斥由 onCycle/onStop 内部的 target 守卫承担 */
      aria-disabled={disabled}
      title={title}
      onClick={() => {
        if (disabled) {
          toast(title, { id: `notice-action-${action.id}`, duration: 2200 });
          return;
        }
        if (action.kind === "schedule-cycle") onCycle();
        else if (action.kind === "schedule-stop") onStop();
        else if (action.kind === "debug-grant") onGrant?.();
        else if (action.kind === "dispatch-cloud") onDispatch?.();
        else if (action.kind === "confirm" || action.kind === "run") onConfirm?.();
        else if (action.url) openExternal(action.url);
      }}
      className={cn(
        "outline-hidden inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        disabled
          ? "cursor-not-allowed opacity-45"
          : "hover:bg-muted text-foreground/85 hover:text-foreground"
      )}
    >
      {done || confirmDone ? (
        <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Icon className="size-3" />
      )}
      {actionLabelOf(action, t)}
    </button>
  );
}

/** 通知动作行（通知中心单条卡底部 + 单条直达弹窗共用）。条目没有 actions
 *  零渲染；targets = 目标条目定点订阅结果（宿主 NoticeCenterHost 用
 *  useNoticeTargets 汇集展示中通知的 targetIds 订阅一份传下来——不依赖
 *  宿主活跃池，resolved 的定时任务条目照常解析，collector_fa11ca0d）。 */
export function NoticeActionRow({
  item,
  targets,
  className,
  trailing,
  read,
  onNavigate,
}: {
  item: NoticeItem;
  targets?: Map<string, Item>;
  className?: string;
  trailing?: React.ReactNode;
  /** 已读回看的卡（宿主传 true）：回复形态不默认摊开输入行——回看区求紧凑，
   *  chip 照常是「回复」入口。缺省 = 未读卡 / 单条弹窗。 */
  read?: boolean;
  /** 「定位条目」跳转前收尾（2026-11-07 collector_3d2e551b）：通知中心/
   *  单条弹窗把自身关掉——壳关了才能看到跳过去的条目（宿主注入）。 */
  onNavigate?: () => void;
}) {
  const { t } = useT();
  const actions = useMemo(() => noticeActionsOf(item), [item]);
  // confirm 回执交互态（2026-11-25 自定义按钮）：已点持久灰态 + 派发 busy +
  // 执行链（confirmFromNotice / markNoticeConfirm 都在 writes 侧）
  const confirmCtl = useNoticeConfirm(item);
  // 「下一步指令 / 追问 / 回复」chip + 输入行的联动态（草稿自动展开、回复
  // 形态默认摊开、已发送态——语义见 useNoticeContinue）
  const cont = useNoticeContinue(item, read);
  // 展开周期输入的 action id（null = 全收起）
  const [cycleOpen, setCycleOpen] = useState<string | null>(null);
  // 展开调试授权确认行的 action id（debug-grant chip 点击展开，同 cycle 模式）
  const [debugOpen, setDebugOpen] = useState<string | null>(null);
  // 完成态闪烁的 action id（应用成功打勾 DONE_MS 后恢复）——写路径已改
  // fire-and-forget（collector_1da8dd0b），点击即反馈，无 in-flight 转圈态
  const [done, setDone] = useState<string | null>(null);

  const targetOf = (a: NoticeAction): Item | undefined =>
    a.targetId ? targets?.get(a.targetId) : undefined;
  const stoppedOf = (a: NoticeAction): boolean => targetOf(a)?.archived === true;

  /** schedule-cycle 输入行状态（每个展开的 action 独立持值）。 */
  const [cycleN, setCycleN] = useState("1");
  const [cycleUnit, setCycleUnit] = useState<CycleUnit>("day");
  // 周期输入行 DOM（展开后滚进可视区用——输入行常在通知卡底部，靠近弹窗
  // 滚动层下沿时新出的「应用/取消」按钮被裁在可视区外，collector_4c8b3f1e
  // 用户实锤「应该滚动到弹窗底部，让新出的按钮可见」）
  const cycleRowRef = useRef<HTMLDivElement | null>(null);

  const openCycle = (a: NoticeAction, target: Item) => {
    const pre = cyclePrefillOf(target);
    setCycleN(String(pre.n));
    setCycleUnit(pre.unit);
    setCycleOpen(a.id);
    // 等展开过渡（grid-rows 0fr→1fr，200ms）播完再滚——收拢态高度 0，立即
    // scrollIntoView nearest 会判「已可见」不滚；nearest 而非硬滚到底：卡片
    // 在视口中上部时零滚动不打扰，只在底端被裁时滚到刚好露出整行（含底部
    // hint 小字）
    window.setTimeout(
      () => cycleRowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
      220,
    );
  };

  const flashDone = (id: string) => {
    setDone(id);
    window.setTimeout(() => setDone((d) => (d === id ? null : d)), DONE_MS);
  };

  /** 确认周期输入：校验 → 立即写（后台落库）→ 打勾 + 收起输入行。 */
  const applyCycle = (a: NoticeAction) => {
    const target = targetOf(a);
    if (!target) return;
    const n = Number(cycleN);
    if (!Number.isInteger(n) || !buildCycleRecurring(n, cycleUnit)) {
      toast.error(t("notice.actions.cycleInvalid"));
      return;
    }
    if (applyScheduleCycle(target, n, cycleUnit)) {
      flashDone(a.id);
      setCycleOpen((c) => (c === a.id ? null : c));
    }
  };

  const stop = (a: NoticeAction) => {
    const target = targetOf(a);
    if (!target) return;
    if (stopSchedule(target)) flashDone(a.id);
  };

  const dispatchCloud = (a: NoticeAction) => {
    const target = targetOf(a);
    if (!target) return;
    if (applyDispatchCloud(target)) flashDone(a.id);
  };

  // 「追问」chip 常驻（2026-11-23 collector_ea1562f4）：无 actions、无续做
  // 留痕的通知（HTTP 告警/报告类）也保留追问入口。ask 形态判定按「有没有
  // 会话可回」（2026-11-25 collector_6ba60ed7「追问不要放收集箱，直接派回/
  // 开新会话」）：有 sid/key = 「下一步指令」（resume）；仅项目路标或无路标
  // = 「追问」形态——提交前者开新会话直接派（continueFromNotice）、后者落
  // 收集箱由路由派发（followUpFromNotice），同一交互语言。
  /* 定位条目（2026-11-07 collector_3d2e551b「要允许我快速定位到具体的条目，
   * 然后进行控制」）：schedule 类动作的目标条目就是「具体条目」——首位
   * 带目标解析的 targetId 出一个定位 chip，点击关壳（onNavigate）+
   * jumpToItemEvent 落选中态（到期横幅跳转同款：闪环 + 勾选 + 工具条，
   * 归档/删除等控制就地可用）。目标不在池/已停用（归档）灰态可点（toast
   * 说灰因，ActionChip 同款口径）——已停用的任务跳不过去（归档视图定位
   * 通道另议），控制 chips 本就灰。 */
  const locateAction = actions.find((a) => a.kind !== "open" && a.targetId);
  const locateTarget = locateAction ? targets?.get(locateAction.targetId!) : undefined;
  const locateDisabled = !!locateAction && (!locateTarget || locateTarget.archived === true);
  const locateTitle = !locateTarget
    ? t("notice.actions.targetMissing")
    : locateTarget.archived === true
      ? t("notice.actions.locateArchived")
      : t("notice.actions.locate");
  const flat = actions.slice(0, FLAT_MAX);
  const rest = actions.slice(FLAT_MAX);
  // 周期输入行挂在「展开中的 cycle action」上（flat 里的那个；收进菜单的
  // cycle 点菜单项即提到 flat 语义——展开前先把它换到平铺位，输入行始终可达）
  const openAction = cycleOpen ? actions.find((a) => a.id === cycleOpen) : undefined;
  const openTarget = openAction ? targetOf(openAction) : undefined;
  const debugAction = debugOpen ? actions.find((a) => a.id === debugOpen) : undefined;

  // 乐观提交（2026-11-26 collector_1d91b497）：点击当帧打勾 + 收起确认行，
  // 授权请求后台跑——失败只用 toast 如实报错（不把已收起的状态转回去闪一下）
  const grantDebug = (a: NoticeAction, act: "grant" | "deny") => {
    flashDone(a.id);
    setDebugOpen((d) => (d === a.id ? null : d));
    void (async () => {
      try {
        await postDebugGrant(act);
        toast.success(t(act === "grant" ? "pvdebug.grantedToast" : "pvdebug.deniedToast"));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t("pvdebug.failToast"));
      }
    })();
  };

  const chipOf = (a: NoticeAction) => (
    <ActionChip
      key={a.id}
      action={a}
      target={targetOf(a)}
      stopped={stoppedOf(a)}
      done={done === a.id}
      onCycle={() => {
        const tg = targetOf(a);
        if (tg) openCycle(a, tg);
      }}
      onStop={() => stop(a)}
      onGrant={() => setDebugOpen((d) => (d === a.id ? null : a.id))}
      onDispatch={() => dispatchCloud(a)}
      onConfirm={() => confirmCtl.confirm(a)}
      confirmDone={(a.kind === "confirm" || a.kind === "run") && confirmCtl.confirmed(a.id)}
    />
  );

  // 快捷回复紧跟问题，定时任务等独立操作排在其后。普通输入行仍跟在回复入口下方。
  const quick = cont.row.choices.length > 0;
  const replyRow = <NoticeContinueRow key="reply" {...cont.row} />;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {quick && replyRow}
      <div className="notice-action-buttons flex flex-wrap items-center gap-1.5">
        {locateAction && (
          <button
            type="button"
            aria-disabled={locateDisabled}
            title={locateTitle}
            aria-label={locateTitle}
            onClick={() => {
              if (locateDisabled || !locateTarget) {
                toast(locateTitle, { id: "notice-action-locate", duration: 2200 });
                return;
              }
              onNavigate?.();
              jumpToItemEvent(locateTarget.id, locateTarget.category ?? null, true);
            }}
            className={cn(
              "outline-hidden inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/[0.06] px-2.5 py-1 text-xs font-medium text-primary transition-colors",
              locateDisabled && "cursor-not-allowed border-border bg-transparent opacity-45 text-foreground/85",
            )}
          >
            <LocateFixed className="size-3" />
            {t("notice.actions.locate")}
          </button>
        )}
        {flat.map(chipOf)}
        {!quick && <NoticeContinueChip {...cont.chip} />}
        {rest.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={t("notice.actions.more")}
                  title={t("notice.actions.more")}
                  className="outline-hidden inline-flex size-6 items-center justify-center rounded-full border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                />
              }
            >
              <MoreHorizontal className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {rest.map((a) => (
                <DropdownMenuItem
                  key={a.id}
                  disabled={
                    (a.kind !== "open" && a.kind !== "confirm" && a.kind !== "run" &&
                    (!targetOf(a) || stoppedOf(a) || (a.kind === "dispatch-cloud" && alreadyDispatched(targetOf(a))))) ||
                    ((a.kind === "confirm" || a.kind === "run") && confirmCtl.confirmed(a.id))
                  }
                  onClick={() => {
                    if (a.kind === "schedule-cycle") {
                      const tg = targetOf(a);
                      if (tg) openCycle(a, tg);
                    } else if (a.kind === "schedule-stop") {
                      stop(a);
                    } else if (a.kind === "dispatch-cloud") {
                      dispatchCloud(a);
                    } else if (a.kind === "confirm" || a.kind === "run") {
                      void confirmCtl.confirm(a);
                    } else if (a.url) {
                      openExternal(a.url);
                    }
                  }}
                >
                  {actionLabelOf(a, t)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {trailing}
      </div>
      {/* 下一步指令/追问/回复输入行（2026-11-10 collector_8a66aa32；2026-11-23
          collector_ea1562f4 无留痕通知同挂；回复形态默认摊开见 useNoticeContinue） */}
      {!quick && replyRow}
      {/* 调试授权确认行（2026-11-08 用户定案「点横幅 → 确认授权不就得了」：
          debug-grant chip 点击卡内展开——同意 30 分钟 / 拒绝，同周期输入行
          的 grid-rows 收拢形态） */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out",
          debugAction
            ? "grid-rows-[1fr] visible opacity-100"
            : "grid-rows-[0fr] invisible opacity-0"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2">
            <Bot className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 text-[11px] leading-relaxed text-muted-foreground">
              {t("pvdebug.confirmHint")}
            </span>
            <button
              type="button"
              onClick={() => debugAction && void grantDebug(debugAction, "deny")}
              className="outline-hidden shrink-0 rounded-full border border-border px-2.5 py-1 text-xs text-foreground/85 transition-colors hover:bg-muted"
            >
              {t("pvdebug.deny")}
            </button>
            <button
              type="button"
              onClick={() => debugAction && void grantDebug(debugAction, "grant")}
              className="outline-hidden shrink-0 rounded-full border border-primary/40 bg-primary/[0.06] px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
            >
              <ShieldCheck className="mr-0.5 inline size-3" />
              {t("pvdebug.grant30")}
            </button>
          </div>
        </div>
      </div>
      {/* 周期输入行（卡内内联展开——grid-rows 0fr↔1fr 可插值高度过渡 +
          淡入淡出；收拢后 invisible：DOM 常驻保输入态，但幽灵按钮不可聚焦
          不可点（visibility 过渡离散——展开立即可见、收拢等淡出播完再隐） */}
      <div
        ref={cycleRowRef}
        className={cn(
          "grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out",
          openAction && openTarget
            ? "grid-rows-[1fr] visible opacity-100"
            : "grid-rows-[0fr] invisible opacity-0"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">{t("notice.actions.cycleTitle")}</span>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={cycleUnit === "min" ? 1440 : cycleUnit === "hour" ? 24 : cycleUnit === "day" ? 31 : 1}
              value={cycleN}
              disabled={cycleUnit === "week"}
              onChange={(e) => setCycleN(e.target.value)}
              aria-label={t("notice.actions.cycleTitle")}
              className="h-7 w-16 text-xs"
            />
            {(["min", "hour", "day", "week"] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => {
                  setCycleUnit(u);
                  if (u === "week") setCycleN("1");
                }}
                className={cn(
                  "outline-hidden rounded-full px-2 py-0.5 text-[11px] transition-colors",
                  cycleUnit === u
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted"
                )}
              >
                {t(`notice.actions.cycle${u === "min" ? "Min" : u === "hour" ? "Hour" : u === "day" ? "Day" : "Week"}`)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => openAction && applyCycle(openAction)}
              className="outline-hidden rounded-full bg-foreground/[0.07] px-2.5 py-1 text-xs font-medium transition-colors hover:bg-foreground/10"
            >
              {t("notice.actions.cycleApply")}
            </button>
            <button
              type="button"
              onClick={() => setCycleOpen(null)}
              aria-label={t("notice.actions.cycleCancel")}
              className="outline-hidden inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
            >
              <X className="size-3.5" />
            </button>
            <span className="w-full text-[10px] leading-tight text-muted-foreground/70">
              {t("notice.actions.cycleHint")}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
