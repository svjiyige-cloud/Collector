/**
 * 已完成列表的日期分组（2026-10-28 collector_2d9fe9c8 用户需求「已完成越来越
 * 多了，按日期分组；如果更多的话，就按周、月分组」）。
 *
 * 粒度按**日历边界**自适应（本地时区口径，与 lib/local-time 同原则——设备
 * 跟随系统时区，不传 timeZone）：
 *   本周（周一 00:00 起）→ 按天（今天 / 昨天 / M月D日）
 *   更早的 8 周         → 按周（周一 ~ 周日）
 *   再早               → 按月
 *
 * 边界一律对齐到周/月起点（而不是「最近 N 天」滚动窗）——否则同一天既有按日
 * 的组又有按周的组，组起点顺序会与条目时间顺序打架。对齐后三个粒度的时间
 * 区间互不重叠，组按 start 倒序即真实时间倒序。
 *
 * 时间轴用 resolvedAt（「什么时候完成的」才是已完成列表的导航维度），旧数据
 * 缺 resolvedAt 时回退 createdAt（与 use-items 的排序口径一致）。
 */
import type { Item } from "@/lib/realtime";

/** 本周之外再往前按周分组的周数（≈ 两个月；再早就按月，防组数无限膨胀）。 */
const WEEK_BAND_WEEKS = 8;

export type ResolvedGroupKind = "day" | "week" | "month";

export interface ResolvedGroup {
  /** 稳定键（kind + 组起点毫秒）——展开态记账 / React key。 */
  key: string;
  kind: ResolvedGroupKind;
  /** 组起点（本地时区的当日/当周/当月 00:00 ms）。 */
  start: number;
  /** 组内条目（resolvedAt 倒序）。 */
  items: Item[];
}

/** 条目在已完成时间轴上的时刻（脏数据不炸：非数按 0 垫底）。 */
export function resolvedAtOf(it: Item): number {
  const t = it.resolvedAt ?? it.createdAt;
  return typeof t === "number" && Number.isFinite(t) ? t : 0;
}

/** 本地时区当日 00:00。 */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 本地时区当周周一 00:00（getDay 0 = 周日）。 */
export function startOfWeek(ms: number): number {
  const d = new Date(startOfDay(ms));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** 本地时区当月 1 号 00:00。 */
export function startOfMonth(ms: number): number {
  const d = new Date(ms);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 按日历日平移（用 setDate 而非 ±ms 固定差——跨夏令时的日子不是 24h）。 */
export function shiftDays(ms: number, days: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** 已完成条目 → 日期分组（组按时间倒序，组内条目也倒序）。 */
export function groupResolved(items: Item[], now = Date.now()): ResolvedGroup[] {
  const weekStart = startOfWeek(now);
  const weekBandStart = shiftDays(weekStart, -7 * WEEK_BAND_WEEKS);
  const map = new Map<string, ResolvedGroup>();
  for (const it of items) {
    const t = resolvedAtOf(it);
    const kind: ResolvedGroupKind = t >= weekStart ? "day" : t >= weekBandStart ? "week" : "month";
    const start = kind === "day" ? startOfDay(t) : kind === "week" ? startOfWeek(t) : startOfMonth(t);
    const key = `${kind}:${start}`;
    const g = map.get(key);
    if (g) g.items.push(it);
    else map.set(key, { key, kind, start, items: [it] });
  }
  const groups = [...map.values()];
  for (const g of groups) g.items.sort((a, b) => resolvedAtOf(b) - resolvedAtOf(a));
  groups.sort((a, b) => b.start - a.start);
  return groups;
}

/** 初始自动展开：按时间倒序累计到预算条数（至少 1 组）。 */
export function autoExpandKeys(groups: ResolvedGroup[], budget = 30): Set<string> {
  const keys = new Set<string>();
  let n = 0;
  for (const g of groups) {
    if (n >= budget && keys.size > 0) break;
    keys.add(g.key);
    n += g.items.length;
  }
  return keys;
}
