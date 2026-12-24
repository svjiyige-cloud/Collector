// ─── 路由日报数据层（2026-11-16 collector_153cb313）───
// 云端 settings 行 `routerDaily:<YYYY-MM-DD>` 由 router 侧每日汇总昨日账本
// 写入（scripts/collector-router/lib/router-daily.mjs，单一生成方）；App 侧
// 只读订阅、零计算口径分叉。本文件：类型 + 行解析（脏数据防御）+ 耗时格式化。
import { settingRowId } from "@/lib/setting-scope";
import type { Locale } from "@/i18n";

export interface RouterLatency {
  n: number;
  avg: number | null;
  p50: number | null;
  p95: number | null;
}

export interface RouterDailyProject {
  project: string;
  dispatched: number;
  redispatch: number;
  resolved: number;
}

export interface RouterDailyItemRow {
  itemId: string;
  title: string;
  reason?: string;
  note?: string;
  project?: string;
  at: number;
}

export interface RouterDailySummary {
  v: number;
  date: string;
  start: number;
  end: number;
  at: number;
  totals: {
    created: number;
    dispatched: number;
    redispatch: number;
    resolved: number;
    dispatchFailed: number;
    unrouted: number;
    todo: number;
    question: number;
    explore: number;
    watchdogResolved: number;
  };
  projects: RouterDailyProject[];
  redispatched: RouterDailyItemRow[];
  unrouted: RouterDailyItemRow[];
  latency: { dispatch: RouterLatency; completion: RouterLatency; total: RouterLatency };
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const latency = (v: unknown): RouterLatency => {
  const o = (v ?? {}) as Partial<RouterLatency>;
  return { n: n(o.n), avg: typeof o.avg === "number" ? o.avg : null, p50: typeof o.p50 === "number" ? o.p50 : null, p95: typeof o.p95 === "number" ? o.p95 : null };
};
const rowsOf = (v: unknown): RouterDailyItemRow[] =>
  Array.isArray(v)
    ? v
        .filter((r) => r && typeof r === "object" && typeof (r as { itemId?: unknown }).itemId === "string")
        .map((r) => {
          const x = r as Record<string, unknown>;
          return {
            itemId: String(x.itemId),
            title: typeof x.title === "string" ? x.title : "",
            reason: typeof x.reason === "string" ? x.reason : undefined,
            note: typeof x.note === "string" ? x.note : undefined,
            project: typeof x.project === "string" ? x.project : undefined,
            at: n(x.at),
          };
        })
    : [];

/** 从 {settings:{}} 订阅帧解析日报行（Map<date, summary>；坏行跳过）。
 *  成员账户读不到主人裸行 → 空 Map（入口按 admin 显隐，见 TopBar）。 */
export function parseRouterDailyRows(data: unknown): Map<string, RouterDailySummary> {
  const m = new Map<string, RouterDailySummary>();
  const prefix = settingRowId("routerDaily:");
  const rows = (data as Record<string, { id: string; value: unknown }[]> | null)?.settings ?? [];
  for (const r of rows) {
    if (typeof r?.id !== "string" || !r.id.startsWith(prefix)) continue;
    const v = r.value as Partial<RouterDailySummary> | null;
    if (!v || typeof v !== "object" || typeof v.date !== "string" || typeof v.at !== "number") continue;
    const t = (v.totals ?? {}) as Record<string, unknown>;
    m.set(v.date, {
      v: n(v.v) || 1,
      date: v.date,
      start: n(v.start),
      end: n(v.end),
      at: v.at,
      totals: {
        created: n(t.created),
        dispatched: n(t.dispatched),
        redispatch: n(t.redispatch),
        resolved: n(t.resolved),
        dispatchFailed: n(t.dispatchFailed),
        unrouted: n(t.unrouted),
        todo: n(t.todo),
        question: n(t.question),
        explore: n(t.explore),
        watchdogResolved: n(t.watchdogResolved),
      },
      projects: Array.isArray(v.projects)
        ? v.projects
            .filter((p) => p && typeof p.project === "string")
            .map((p) => ({ project: p.project, dispatched: n(p.dispatched), redispatch: n(p.redispatch), resolved: n(p.resolved) }))
        : [],
      redispatched: rowsOf(v.redispatched),
      unrouted: rowsOf(v.unrouted),
      latency: {
        dispatch: latency(v.latency?.dispatch),
        completion: latency(v.latency?.completion),
        total: latency(v.latency?.total),
      },
    });
  }
  return m;
}

/** 列表日期标签（读者本地时区；date 串本身已是路由本机日期）。 */
export function routerDailyLabel(date: string, locale: Locale): string {
  const [y, mo, d] = date.split("-").map(Number);
  if (!y || !mo || !d) return date;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    weekday: "short",
  }).format(new Date(y, mo - 1, d, 12, 0, 0, 0));
}

/** 耗时紧凑格式（<1 分钟 → 秒；<1 小时 → 分；<1 天 → 时；否则 天+时）。 */
export function fmtDuration(ms: number | null | undefined, locale: Locale): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—";
  const en = locale === "en";
  const s = Math.round(ms / 1000);
  if (s < 60) return en ? `${s}s` : `${s} 秒`;
  const mi = Math.round(s / 60);
  if (mi < 60) return en ? `${mi}m` : `${mi} 分钟`;
  const h = Math.floor(mi / 60);
  const rm = mi % 60;
  if (h < 24) return en ? `${h}h ${rm}m` : `${h} 小时 ${rm} 分`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return en ? `${d}d ${rh}h` : `${d} 天 ${rh} 小时`;
}
