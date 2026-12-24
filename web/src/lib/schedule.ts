import { currentLocale } from "@unified-service/i18n";
// ─── 定时/循环 Agent 任务：展示与调控的纯函数层（2026-11-07 collector_1e3c5c3d
//     「定时/循环 Agent 那边的条目要单独定制，我至少要看到下一次执行是什么
//     时候，然后循环是什么样的；还有，要允许我调控」+ collector_3c2b08b5
//     「执行历史，每一次的报告也要能看到」+ collector_f0234458「预览弹窗别
//     什么条目都加标记已完成」）───
// 数据面：metadata.schedule（由 collector-router / 成员服务器 collector-scheduler
// 维护，前端只做展示 + 受控写入）：
//   { status: scheduled|running|done|failed, dueAt, recurring?:{kind,anchor?,label},
//     cwd?, agent?, kind?, attempts?, actions?, lastRun?:ScheduleRun,
//     runs?: ScheduleRun[]   // 执行历史（新在前，≤20 条，2026-11-07 加）
//   }
// 时间口径：dueAt 是毫秒时间戳，展示层一律走 when-parse 的 formatWhen
//（读者本地时区）；循环文案走 recurringLabel（i18n）。写入侧 label 恒中文
//（与 gw worker normalizeRecurring / router 通知同款存档口径）。
// 循环时刻锚 recurring.tod（2026-12-22 collector_06eca65b「定时任务尽可能放到
// 凌晨 3 点到 8 点的空闲时段」）："HH:MM"——日历型周期每期固定在这个钟点。
// 没写时刻的循环任务登记时默认落空闲时段（schedule-intent）；调控面板改周期
// 保留它，用户手动改时刻则跟着改成用户选的钟点。
import { nextDueAt, normMonths, recurringLabel, type Recurring } from "@/lib/when-parse";
import { intervalLabelZh } from "@/lib/loop-command";
import { isCalendarKind, normTod } from "../../shared/idle-window.mjs";
import type { Locale } from "@/i18n/types";

// interval（分钟域，2026-11-14 collector_8ed05682 `/loop <interval>` 指令）：
// 亚小时循环专用 kind（anchor min:N，滚动/展示见 when-parse 头注释的镜像表）
export const SCHEDULE_KINDS = ["hourly", "daily", "weekly", "monthly", "yearly", "interval"] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

export type ScheduleStatus = "scheduled" | "running" | "done" | "failed";

/** 一轮执行记录（调度器完成/失败收尾时追加；note = 该轮报告摘要）。 */
export interface ScheduleRun {
  /** 收尾时刻（ms）。 */
  at: number;
  status: "done" | "failed";
  /** 会话写回的 runNote（该轮报告，md）。 */
  note?: string;
  /** 执行落点（mac / local / pv）。 */
  where?: string;
  /** 派发 key（cchive 会话 id，回溯全过程用）。 */
  key?: string;
  /** 本轮计划执行时刻（滚动前的 dueAt）。 */
  dueAt?: number;
}

export interface ScheduleRecurring {
  kind: Recurring;
  anchor?: string;
  label?: string;
  /** 月份门（2026-12-09）：只在白名单月份触发（如 [1,4,7,10] = 每季度）——
   *  调度侧滚动跳过其他月，非目标月不派发。 */
  months?: number[];
  /** 循环时刻锚 "HH:MM"（2026-12-22）：每期固定在这个本地钟点。 */
  tod?: string;
}

export interface ScheduleInfo {
  status: ScheduleStatus | "unknown";
  dueAt: number | null;
  recurring: ScheduleRecurring | null;
  cwd?: string;
  agent?: string;
  kind?: string;
  /** 最近一轮（调度器滚动后保留，完成检测对账也用）。 */
  lastRun: ScheduleRun | null;
  /** 执行历史（新在前；老数据可能没有这个键——展示层回退 lastRun）。 */
  runs: ScheduleRun[];
}

function numOf(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function runOf(v: unknown): ScheduleRun | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const at = numOf(o.at);
  if (at == null) return null;
  const status = o.status === "failed" ? "failed" : "done";
  return {
    at,
    status,
    ...(typeof o.note === "string" && o.note.trim() ? { note: o.note } : {}),
    ...(typeof o.where === "string" && o.where ? { where: o.where } : {}),
    ...(typeof o.key === "string" && o.key ? { key: o.key } : {}),
    ...(numOf(o.dueAt) != null ? { dueAt: numOf(o.dueAt)! } : {}),
  };
}

/** 防御读出 metadata.schedule（非定时任务条目 / 脏数据返回 null，零扰动）。 */
export function scheduleOf(metadata: unknown): ScheduleInfo | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const raw = (metadata as Record<string, unknown>).schedule;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const statusRaw = typeof o.status === "string" ? o.status : "";
  const status: ScheduleInfo["status"] =
    statusRaw === "scheduled" || statusRaw === "running" || statusRaw === "done" || statusRaw === "failed"
      ? statusRaw
      : "unknown";
  let recurring: ScheduleRecurring | null = null;
  const rRaw = o.recurring;
  if (rRaw && typeof rRaw === "object" && !Array.isArray(rRaw)) {
    const r = rRaw as Record<string, unknown>;
    const kind =
      typeof r.kind === "string" && (SCHEDULE_KINDS as readonly string[]).includes(r.kind)
        ? (r.kind as Recurring)
        : null;
    if (kind)
      recurring = {
        kind,
        ...(typeof r.anchor === "string" && r.anchor ? { anchor: r.anchor } : {}),
        ...(typeof r.label === "string" && r.label ? { label: r.label } : {}),
        ...(Array.isArray(r.months) ? { months: normMonths(r.months as number[]) } : {}),
        // tod 必须读出来：调控面板「改周期」会用这里的字段重建 recurring，
        // 读不到就等于用户一改周期把时刻锚洗掉
        ...(typeof r.tod === "string" && r.tod ? { tod: normTod(r.tod) ?? r.tod } : {}),
      };
  }
  const runs = (Array.isArray(o.runs) ? o.runs : [])
    .map(runOf)
    .filter((x): x is ScheduleRun => x != null)
    .sort((a, b) => b.at - a.at);
  return {
    status,
    dueAt: numOf(o.dueAt),
    recurring,
    ...(typeof o.cwd === "string" && o.cwd ? { cwd: o.cwd } : {}),
    ...(typeof o.agent === "string" && o.agent ? { agent: o.agent } : {}),
    ...(typeof o.kind === "string" && o.kind ? { kind: o.kind } : {}),
    lastRun: runOf(o.lastRun),
    runs,
  };
}

/** 是否为定时任务条目（调度体系在管——「标记已完成」对它没有语义：
 *  循环任务每轮自动滚动、一次性任务由调度器收档；2026-11-07
 *  collector_f0234458 用户实锤「不要哪个都加」）。 */
export function isScheduleItem(item: { metadata?: unknown } | null | undefined): boolean {
  return !!scheduleOf(item?.metadata);
}

/** 配对来源条目 id（metadata.scheduleOrigin，顶层键——router 侧 patch 都是
 *  先展开旧 metadata 再写，顶层键不会被调度滚动洗掉）：定时任务行由用户
 *  手写条目派生时（judge 经 POST /api/schedule 带 originId 登记），记录
 *  用户原话条目的 id——「Agent 定时/循环」视图据此把两行整合成一张定制卡
 *  （collector_63987ff1 用户需求「这两个是互相关联的，应该整合到一张卡片
 *  上显示」）。无值 = 独立登记的任务（用户 /定时 直建等），普通卡照常。 */
export function scheduleOriginOf(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const v = (metadata as Record<string, unknown>).scheduleOrigin;
  return typeof v === "string" && v.trim() ? v : null;
}

/** 循环文案（i18n）：存储的 label 是中文存档，展示一律用 recurringLabel
 *  重新本地化（monthly dom / weekly wd / yearly md 都能还原）。 */
export function scheduleCycleLabel(
  info: Pick<ScheduleInfo, "recurring">,
  locale: Locale = currentLocale()
): string {
  const rec = info.recurring;
  if (!rec) return "";
  return recurringLabel(rec.kind, rec.anchor, locale, rec.months);
}

/** 单位 → 是否带数量输入（周/年沿用下次执行时刻的周几/月日，不单独填数）。 */
export function cycleUnitNeedsCount(kind: ScheduleKind): boolean {
  return kind === "hourly" || kind === "daily" || kind === "monthly" || kind === "interval";
}

/** 单位数量上限（hourly 1..24 / interval 1..1440 分钟 / 其余 1..31）。 */
export function cycleCountMax(kind: ScheduleKind): number {
  if (kind === "hourly") return 24;
  if (kind === "interval") return 1440;
  return 31;
}

/** 周期编辑的初值：当前 recurring 的 kind + 数量（读不出给 每天/1）。 */
export function cycleDraftOf(
  info: Pick<ScheduleInfo, "recurring" | "dueAt">,
  fallbackMs = Date.now()
): { kind: ScheduleKind; n: number } {
  const rec = info.recurring;
  const due = info.dueAt ?? fallbackMs;
  if (!rec) return { kind: "daily", n: 1 };
  const anchor = rec.anchor ?? "";
  const nOf = (prefix: string, max = 31) => {
    const v = anchor.startsWith(prefix) ? Number(anchor.slice(prefix.length)) : NaN;
    return Number.isInteger(v) && v >= 1 && v <= max ? v : 0;
  };
  if (rec.kind === "interval") return { kind: "interval", n: nOf("min:", 1440) || 5 };
  if (rec.kind === "hourly") return { kind: "hourly", n: nOf("h:") || 1 };
  if (rec.kind === "daily") return { kind: "daily", n: nOf("d:") || 1 };
  if (rec.kind === "weekly") return { kind: "weekly", n: 1 };
  if (rec.kind === "monthly") return { kind: "monthly", n: nOf("dom:") || new Date(due).getDate() };
  return { kind: "yearly", n: 1 };
}

/**
 * 周期输入 → recurring 存储形状（与 gw worker normalizeRecurring / router 滚动
 * 读取形状一致：{kind, anchor?, label, months?, tod?}，label 恒中文存档）。
 * - 周/年沿用 baseMs（下次执行时刻）的周几 / 月日作锚点——「每周」即每周同
 *   一天的同一时刻，符合滚动语义且展示能还原成「每周三」。
 * - 无效数量返回 null（调用方 toast）。
 * - tod（2026-12-22）：沿用的循环时刻锚——只对日历型周期生效；换成小时级循环
 *   没有「几点」的概念，自然丢弃。
 */
export function buildScheduleCycle(
  kind: ScheduleKind,
  n: number,
  baseMs: number,
  months?: number[],
  tod?: string
): ScheduleCycle | null {
  const rec = buildScheduleCycleBase(kind, n, baseMs, months);
  if (!rec) return null;
  return tod && isCalendarKind(rec.kind) ? { ...rec, tod } : rec;
}
export type ScheduleCycle = {
  kind: Recurring;
  anchor?: string;
  label: string;
  months?: number[];
  tod?: string;
};

function buildScheduleCycleBase(
  kind: ScheduleKind,
  n: number,
  baseMs: number,
  months?: number[]
): ScheduleCycle | null {
  const d = new Date(baseMs);
  if (kind === "interval") {
    // 分钟域（2026-11-14）：数量即分钟数（1..1440）；label 与 /loop 指令、
    // worker normalizeRecurring 同款中文存档（intervalLabelZh 单点）
    if (!Number.isInteger(n) || n < 1 || n > 1440) return null;
    return { kind: "interval", anchor: `min:${n}`, label: intervalLabelZh(n) };
  }
  if (kind === "hourly") {
    if (!Number.isInteger(n) || n < 1 || n > 24) return null;
    return { kind: "hourly", anchor: `h:${n}`, label: n === 1 ? "每小时" : `每 ${n} 小时` };
  }
  if (kind === "daily") {
    if (!Number.isInteger(n) || n < 1 || n > 31) return null;
    return n === 1
      ? { kind: "daily", label: "每天" }
      : { kind: "daily", anchor: `d:${n}`, label: `每 ${n} 天` };
  }
  if (kind === "weekly") {
    const wd = d.getDay();
    return { kind: "weekly", anchor: `wd:${wd}`, label: `每周${"日一二三四五六"[wd]}` };
  }
  if (kind === "monthly") {
    if (!Number.isInteger(n) || n < 1 || n > 31) return null;
    const anchor = `dom:${n}`;
    // months 门保留（2026-12-09）：用户只调日号时，原有的「每季度」月份
    // 约束不能丢——label 由 recurringLabel 单点生成（[1,4,7,10] → 每季度 N 号）
    const ms = normMonths(months);
    return ms.length
      ? { kind: "monthly", anchor, months: ms, label: recurringLabel("monthly", anchor, "zh", ms) }
      : { kind: "monthly", anchor, label: `每月 ${n} 号` };
  }
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  return { kind: "yearly", anchor: `md:${mm}-${dd}`, label: `每年 ${mm} 月 ${dd} 日` };
}

/** 把「重新启用/改成循环」的任务排到未来第一个周期（done/failed 一次性
 *  任务加循环时用——dueAt 已过，直接按周期从 now 起算下一次）。带时刻锚的
 *  周期落在下一个该钟点。 */
export function firstCycleDue(rec: ScheduleCycle, now = Date.now()): number {
  return nextDueAt(rec.kind, rec.anchor, now, now, rec.months, rec.tod);
}

/** 改周期时沿用的循环时刻锚：新旧都是日历型周期才带过去（换成小时级循环丢弃）。 */
export function carriedTod(
  prev: Pick<ScheduleRecurring, "kind" | "tod"> | null | undefined,
  nextKind: ScheduleKind
): string | undefined {
  const tod = prev?.tod ? normTod(prev.tod) : undefined;
  return tod && isCalendarKind(nextKind) ? tod : undefined;
}

/** 毫秒 → datetime-local 输入值（读者本地时区，YYYY-MM-DDTHH:mm）。 */
export function localDatetimeValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** datetime-local 输入值 → 毫秒（无效返回 null；按读者本地时区解析）。 */
export function msOfLocalDatetime(v: string): number | null {
  const s = String(v || "").trim();
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

/** 执行历史合并：runs + lastRun 兜底（老数据只有 lastRun）。去重按时刻。 */
export function scheduleHistoryOf(info: ScheduleInfo): ScheduleRun[] {
  const out = [...info.runs];
  const seen = new Set(out.map((r) => r.at));
  if (info.lastRun && !seen.has(info.lastRun.at)) out.push(info.lastRun);
  return out.sort((a, b) => b.at - a.at);
}

/** 通知行 → 该任务的执行报告（历史回填：2026-11-07 之前没有 runs 字段，但
 *  每轮完成/失败都发过通知——标题固定「定时任务完成/失败：<任务标题>」，
 *  正文就是那轮报告）。不是本任务的通知返回 null。 */
export function noticeRunOf(
  itemTitle: string,
  notice: { title?: string | null; body?: string | null; createdAt?: number | null; metadata?: unknown }
): ScheduleRun | null {
  const title = String(notice.title ?? "").trim();
  if (!title || !itemTitle) return null;
  const m = /^定时任务(完成|失败（已滚动下一轮）|失败)：(.+)$/.exec(title);
  if (!m) return null;
  const tail = m[2]!.trim();
  const want = itemTitle.trim();
  // 通知标题按 80/60 字截断——短标题精确匹配，长标题比前缀
  if (tail !== want && tail !== want.slice(0, 60) && tail !== want.slice(0, 80)) return null;
  const at = numOf(notice.createdAt);
  if (at == null) return null;
  const meta = notice.metadata;
  const level =
    meta && typeof meta === "object" && !Array.isArray(meta)
      ? (meta as Record<string, unknown>).notice
      : null;
  const lv =
    level && typeof level === "object" && !Array.isArray(level)
      ? (level as Record<string, unknown>).level
      : null;
  // 通知正文 = 报告 + 「**执行信息**」小节（落点/下次执行）——历史里只留报告部分
  const body = String(notice.body ?? "");
  const ix = body.search(/\n\*\*执行信息\*\*/);
  const note = (ix >= 0 ? body.slice(0, ix) : body).trim();
  return { at, status: lv === "error" ? "failed" : "done", ...(note ? { note } : {}) };
}

/** 历史合并（runs + lastRun + 通知报告）：通知与 runs 会覆盖同一轮——
 *  90 秒内的视为同一条（优先 runs 的 note），通知只补历史缺口。 */
export function mergeRunHistory(runs: ScheduleRun[], fromNotices: ScheduleRun[]): ScheduleRun[] {
  const out = [...runs];
  for (const n of fromNotices) {
    if (out.some((r) => Math.abs(r.at - n.at) < 90_000)) continue;
    out.push(n);
  }
  return out.sort((a, b) => b.at - a.at);
}
