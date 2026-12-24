// ─── 路由日报：可视化回看（2026-11-16 collector_153cb313）───
// 数据唯一生成方 = router 侧 scripts/collector-router/lib/router-daily.mjs
// （每日 06:00 后汇总昨日账本 → settings 行 routerDaily:<date>）；本组件只
// 订阅回看，不重算口径。入口：顶栏快捷菜单「总结 → 路由日报」（admin 可见，
// 行是 owner 裸行，成员读不到）。
// 形态：全屏弹窗 + 日期前后翻页；指标磁贴（新建/派发/重派/未归属/完成）+
// 项目派发量条形 + 三阶段耗时（平均/中位/P95）+ 重派与未归属逐条列表。
// 弹层纪律同 digest（单层、guardDialogLeak、ghost click 吞噬）；内容随日期
// 切换用 animate-section-in 轻落淡入（UI 动画化纪律）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Clock, Inbox, Route, RotateCcw } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { db } from "@/lib/realtime";
import {
  fmtDuration,
  parseRouterDailyRows,
  routerDailyLabel,
  type RouterDailyItemRow,
  type RouterDailySummary,
} from "@/lib/router-daily";
import { guardDialogLeak } from "@/lib/ui-events";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { registerFabViewer } from "@/lib/fab-viewer";
import { telemetryPrefixRangeQuery } from "@/lib/setting-keys";
import { settingRowId } from "@/lib/setting-scope";
import { useT, type Locale } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";

let openRouterDailyExternal: (() => void) | null = null;
/** 顶栏快捷菜单入口（RouterDailyHost 常驻 Main）。 */
export function openRouterDaily(): void {
  openRouterDailyExternal?.();
}

/** 指标磁贴（与 digest 的 DigestStatTiles 同视觉家族，纯展示不筛选）。 */
function Tiles({ s }: { s: RouterDailySummary }) {
  const { t } = useT();
  const tiles = [
    { key: "created", label: t("routerDaily.tile.created"), n: s.totals.created },
    { key: "dispatched", label: t("routerDaily.tile.dispatched"), n: s.totals.dispatched },
    { key: "redispatch", label: t("routerDaily.tile.redispatch"), n: s.totals.redispatch },
    { key: "unrouted", label: t("routerDaily.tile.unrouted"), n: s.totals.unrouted },
    { key: "resolved", label: t("routerDaily.tile.resolved"), n: s.totals.resolved },
  ];
  return (
    <div className="grid grid-cols-5 gap-1.5">
      {tiles.map((x) => (
        <div
          key={x.key}
          className="flex min-w-0 flex-col items-center gap-0.5 rounded-lg border border-border/60 bg-muted/30 px-1 py-2 text-center"
        >
          <span
            className={cn(
              "text-base font-semibold tabular-nums",
              x.n === 0 && "text-muted-foreground/50"
            )}
          >
            {x.n}
          </span>
          <span className="text-[11px] leading-tight break-words text-muted-foreground">{x.label}</span>
        </div>
      ))}
    </div>
  );
}

/** 各项目派发量（条形按 派发+重派 排序，最长条满宽；重派以深色叠加段表示）。 */
function ProjectBars({ s }: { s: RouterDailySummary }) {
  const { t } = useT();
  const max = Math.max(1, ...s.projects.map((p) => p.dispatched + p.redispatch));
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{t("routerDaily.projects")}</h3>
      {s.projects.length === 0 ? (
        <p className="text-xs text-muted-foreground/70">{t("routerDaily.projects.empty")}</p>
      ) : (
        s.projects.map((p) => {
          return (
            <div key={p.project} className="flex min-w-0 items-center gap-2">
              <span className="w-24 shrink-0 truncate text-[11px] text-muted-foreground" title={p.project}>
                {p.project}
              </span>
              <div className="flex h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-foreground/55"
                  style={{ width: `${(p.dispatched / max) * 100}%` }}
                />
                <div
                  className="h-full bg-amber-500/70"
                  style={{ width: `${(p.redispatch / max) * 100}%` }}
                />
              </div>
              <span className="shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                {p.dispatched}
                {p.redispatch > 0 && (
                  <span className="ml-1 text-amber-600 dark:text-amber-400">
                    {t("routerDaily.projects.redispatch", { n: p.redispatch })}
                  </span>
                )}
                {p.resolved > 0 && (
                  <span className="ml-1 opacity-70">{t("routerDaily.projects.resolved", { n: p.resolved })}</span>
                )}
              </span>
            </div>
          );
        })
      )}
    </section>
  );
}

/** 一个阶段耗时的三数字（中位为主，平均/P95 辅）。 */
function LatencyCell({
  label,
  v,
  locale,
}: {
  label: string;
  v: { n: number; avg: number | null; p50: number | null; p95: number | null };
  locale: Locale;
}) {
  const { t } = useT();
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border/60 bg-card/40 px-2.5 py-2">
      <span className="truncate text-[11px] text-muted-foreground">{label}</span>
      <span className="text-base font-semibold tabular-nums">{fmtDuration(v.p50, locale)}</span>
      <span className="text-[11px] tabular-nums text-muted-foreground">
        {v.n > 0
          ? `${t("routerDaily.latency.avg")} ${fmtDuration(v.avg, locale)} · ${t("routerDaily.latency.p95")} ${fmtDuration(v.p95, locale)}`
          : t("routerDaily.latency.none")}
      </span>
      {v.n > 0 && (
        <span className="text-[10px] tabular-nums text-muted-foreground/70">
          {t("routerDaily.latency.n", { n: v.n })}
        </span>
      )}
    </div>
  );
}

function ItemRows({
  rows,
  kind,
  locale,
}: {
  rows: RouterDailyItemRow[];
  kind: "redispatch" | "unrouted";
  locale: Locale;
}) {
  const { t } = useT();
  const badge =
    kind === "unrouted"
      ? { text: t("routerDaily.badge.unrouted"), cls: "bg-muted text-muted-foreground" }
      : null;
  const time = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return (
    <ul className="divide-y divide-border/40 rounded-lg border border-border/60 bg-card/40">
      {rows.map((r) => (
        <li key={`${kind}:${r.itemId}`} className="flex min-w-0 items-baseline gap-2 px-2.5 py-1.5">
          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/70">
            {r.at ? time.format(new Date(r.at)) : "—"}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-foreground/90">
            {r.title || r.itemId}
          </span>
          {badge && (
            <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px]", badge.cls)}>
              {badge.text}
            </span>
          )}
          {(r.reason || r.note || r.project) && (
            <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">
              {r.project ? `${r.project} · ` : ""}
              {r.reason || r.note || ""}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: typeof Clock; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      <Icon className="size-3.5 shrink-0" />
      {children}
    </h3>
  );
}

function DailyBody({ s, locale }: { s: RouterDailySummary; locale: Locale }) {
  const { t } = useT();
  return (
    // key 在父层按日期换 → 切换日报时整块轻落淡入
    <div className="animate-section-in flex flex-col gap-3.5">
      <Tiles s={s} />
      <p className="text-[11px] tabular-nums text-muted-foreground/80">
        {t("routerDaily.aux", {
          q: s.totals.question,
          t: s.totals.todo,
          e: s.totals.explore,
          f: s.totals.dispatchFailed,
        })}
      </p>
      <ProjectBars s={s} />
      <section className="flex flex-col gap-1.5">
        <SectionTitle icon={Clock}>{t("routerDaily.latency")}</SectionTitle>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          <LatencyCell label={t("routerDaily.latency.dispatch")} v={s.latency.dispatch} locale={locale} />
          <LatencyCell label={t("routerDaily.latency.completion")} v={s.latency.completion} locale={locale} />
          <LatencyCell label={t("routerDaily.latency.total")} v={s.latency.total} locale={locale} />
        </div>
      </section>
      <section className="flex flex-col gap-1.5">
        <SectionTitle icon={RotateCcw}>{t("routerDaily.redispatch")}</SectionTitle>
        {s.redispatched.length === 0 ? (
          <p className="text-xs text-muted-foreground/70">{t("routerDaily.redispatch.empty")}</p>
        ) : (
          <ItemRows rows={s.redispatched} kind="redispatch" locale={locale} />
        )}
      </section>
      <section className="flex flex-col gap-1.5">
        <SectionTitle icon={Inbox}>{t("routerDaily.unrouted")}</SectionTitle>
        {s.unrouted.length === 0 ? (
          <p className="text-xs text-muted-foreground/70">{t("routerDaily.unrouted.empty")}</p>
        ) : (
          <ItemRows rows={s.unrouted} kind="unrouted" locale={locale} />
        )}
      </section>
    </div>
  );
}

/** 常驻 Main 的宿主：settings 订阅 + 日期翻页 + 单层弹窗。
 *  订阅 = routerDaily 前缀范围（2026-12-05 collector_69cca5ac：不再全表订
 *  settings，见 digest-dialog 同款注释——毒瘤行不进常驻管道）。 */
export function RouterDailyHost() {
  const { t, locale } = useT();
  const q = useMemo(() => telemetryPrefixRangeQuery(settingRowId("routerDaily:")), []);
  const { data } = db.useQuery(q);
  const rows = useMemo(() => parseRouterDailyRows(data), [data]);
  // 最新在前（翻页语义：dates[0] = 最近一天）
  const dates = useMemo(() => [...rows.keys()].sort().reverse(), [rows]);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    openRouterDailyExternal = () => {
      setPicked(null); // 每次打开落到最新一天
      setOpen(true);
    };
    return () => {
      openRouterDailyExternal = null;
    };
  }, []);

  // 查看类弹窗 FAB 提层（同 digest）
  useEffect(() => {
    if (!open) return;
    return registerFabViewer("router-daily", () => closeRef.current(), true);
  }, [open]);

  const sel = picked && rows.has(picked) ? picked : (dates[0] ?? null);
  const idx = sel ? dates.indexOf(sel) : -1;
  const older = idx >= 0 ? dates[idx + 1] : undefined;
  const newer = idx > 0 ? dates[idx - 1] : undefined;
  const s = sel ? rows.get(sel) : undefined;
  if (!open) return null;
  const timeFmt = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) {
          swallowGhostClick();
          close();
        }
      }}
      disablePointerDismissal
    >
      <DialogContent
        className="flex h-[100dvh] max-h-none w-full max-w-2xl flex-col gap-3 p-4 max-sm:rounded-none max-sm:border-0 max-sm:pt-[calc(1rem+env(safe-area-inset-top))] max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] max-sm:[&_[data-slot=dialog-close]]:top-[calc(1rem+env(safe-area-inset-top))] sm:h-[88dvh] sm:p-6"
        {...guardDialogLeak}
      >
        <DialogHeader className="pb-0">
          <DialogTitle className="flex items-center gap-1.5 text-base">
            <Route className="size-4 shrink-0 text-primary" />
            {t("routerDaily.title")}
          </DialogTitle>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={t("routerDaily.prev")}
              disabled={!older}
              onClick={() => older && setPicked(older)}
              className="outline-hidden rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {sel ? routerDailyLabel(sel, locale) : ""}
            </span>
            <button
              type="button"
              aria-label={t("routerDaily.next")}
              disabled={!newer}
              onClick={() => newer && setPicked(newer)}
              className="outline-hidden rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </DialogHeader>
        <div className="thin-sb -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {!s ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm text-muted-foreground">{t("routerDaily.empty")}</p>
              <p className="max-w-sm text-xs text-muted-foreground/70">{t("routerDaily.emptyHint")}</p>
            </div>
          ) : (
            <>
              <DailyBody key={s.date} s={s} locale={locale} />
              <p className="mt-3 text-[11px] text-muted-foreground/60">
                {t("routerDaily.generatedAt", { time: timeFmt.format(new Date(s.at)) })}
              </p>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2">
          <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{t("routerDaily.desc")}</p>
          <button
            type="button"
            onClick={close}
            className="outline-hidden shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground transition-opacity hover:opacity-90"
          >
            {t("routerDaily.close")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
