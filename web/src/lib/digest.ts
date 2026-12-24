// ─── 日/周/月总结（2026-10-28 路由派发需求）───
// 每天起床（本地 06:00 后）首次打开 Collector 全屏弹「昨日总结」；周一弹
// 上周周报（聚合上周各日总结）、每月 1 号弹上月月报（聚合周报）。展示层在
// features/digest/digest-dialog.tsx（触发 hook + 全屏弹窗）与设置回看视图
// （features/settings/digest-view.tsx），本文件是逻辑单点：
// - **数据源 = 本地条目流**（useItems 订阅全集，离线优先——断网统计版照样
//   能出），不走网络拉全量；AI 生成复用 gw /api/ask（askAI，模型走学习模型
//   白名单），失败/离线退化为本地统计版 md；
// - **存储** = settings 行 `digest:<scope>`（scope = daily:2026-10-27 /
//   weekly:2026-W43 / monthly:2026-10），value = {md, at, model, start, end,
//   stats}——云端跨端（成员自动命名空间行，settingRowId 单点）；留档 90 天
//   滚动清理（pruneDigestRows best-effort）；
// - **已读水位 = 端级** localStorage `collector:digestSeenAt`（2026-11-02
//   collector_41dfea01 用户定案「先打开谁谁就先弹」：Mac 弹过周报、移动端
//   打开照样弹——各端独立看各端的，**一端点过全端不弹的旧云端语义退役**
//   （旧 settings 行 digestSeenAt 不再读写）；本地 `collector:digestPrompted:
//   <日期>` 防同日重复探测——水位只被「知道了」推进，X/Esc 关闭不推进
//   （次日按新窗口自然再弹）；
// - **触发判定**（dueDigest）：月 > 周 > 日优先级、一次性水位压制（看了
//   月报，同日的周/日报不再弹——回看入口补看）。各窗口门槛 = 本月 1 号 /
//   本周周一 / 今日 的 06:00，水位早于门槛即到期——昨晚 23:50 看过日报、
//   今早 06:10 打开照样弹（昨日是新窗口）。
import { db, type Item } from "@/lib/realtime";
import { cardTitle, isAgentSource, shortenSource } from "@/lib/cards";
import { isNoticeItem } from "@/lib/notice";
import { isDecisionItem } from "@/lib/decision";
import { settingRowId } from "@/lib/setting-scope";
import { askAI } from "@/lib/ask";
import { isKnownModel, LEARN_MODEL_DEFAULT } from "@/lib/learn-models";
import { logDiag } from "@/lib/diag";
import { localDate } from "@/lib/local-time";
import { translate, type Locale } from "@/i18n";

export type DigestKind = "daily" | "weekly" | "monthly";

/** 一个总结窗口（本地时区自然边界；end 不含）。 */
export interface DigestScope {
  kind: DigestKind;
  /** 行 id 尾段（`daily:2026-10-27` 形态，键 = digest:<id>）。 */
  id: string;
  start: number;
  end: number;
}

/** 窗口内条目活动统计（统计版 md 与 AI prompt 的共同数据源）。 */
export interface DigestStats {
  /** 新建（标题/来源；外部通知条目不计）。 */
  created: { t: string; src: string; agent: boolean }[];
  /** Agent 交付（resolve 带 AI 备注：标题 + 结论行）。 */
  agentDone: { t: string; note: string }[];
  /** 手动完成（resolve 无 AI 备注——多为用户自己打钩的待办）。 */
  userDone: string[];
  /** 分类归置（catOrigin.at 落窗内）。 */
  categorized: { t: string; cat: string }[];
  /** 到期提醒（dueAt 落窗内；ok = 现已解决/归档）。 */
  due: { t: string; ok: boolean }[];
}

/** settings 行 digest:<scope> 的 value（脏数据防御见 parseDigestRows）。 */
export interface DigestRowValue {
  md: string;
  at: number;
  model?: string;
  start: number;
  end: number;
  stats?: DigestStats;
}

// ── 日期数学（全本地时区；setHours/setDate 保持 DST 语义）──
const DAY_MS = 86_400_000;
const dayStart = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
/** 当日本地 06:00（起床线）。 */
const sixAm = (t: number) => {
  const d = new Date(t);
  d.setHours(6, 0, 0, 0);
  return d.getTime();
};
const addDays = (t: number, n: number) => {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
/** 本周周一 0 点（周一为一周之始）。 */
const mondayStart = (t: number) => {
  const d = new Date(dayStart(t));
  return addDays(d.getTime(), -((d.getDay() + 6) % 7));
};
const monthStart = (t: number) => {
  const d = new Date(t);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const pad = (n: number) => String(n).padStart(2, "0");

/** ISO 周键（2026-W43 形态；周四锚定跨年周归属）。 */
function isoWeekKey(t: number): string {
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 3); // 本 ISO 周的周四
  const y = d.getFullYear();
  const firstThu = new Date(y, 0, 4);
  firstThu.setDate(firstThu.getDate() - ((firstThu.getDay() + 6) % 7) + 3);
  const week = 1 + Math.round((d.getTime() - firstThu.getTime()) / (7 * DAY_MS));
  return `${y}-W${pad(week)}`;
}

/** 某时刻应看的总结窗口：daily=昨天、weekly=上周、monthly=上月。 */
export function digestScope(kind: DigestKind, now: number): DigestScope {
  if (kind === "daily") {
    const start = addDays(dayStart(now), -1);
    return { kind, id: `daily:${localDate(new Date(start))}`, start, end: addDays(start, 1) };
  }
  if (kind === "weekly") {
    const start = addDays(mondayStart(now), -7);
    return { kind, id: `weekly:${isoWeekKey(start)}`, start, end: addDays(start, 7) };
  }
  const end = monthStart(now);
  const e = new Date(end);
  const start = new Date(e.getFullYear(), e.getMonth() - 1, 1).getTime();
  const d = new Date(start);
  return { kind, id: `monthly:${d.getFullYear()}-${pad(d.getMonth() + 1)}`, start, end };
}

/** 到期判定（月 > 周 > 日，水位压制次优先级）：水位早于窗口门槛即到期。
 *  返回应弹的 scope；null = 无到期。窗口空不在此判（触发 hook 拿到后用
 *  stats 空判跳过——数据晚到仍可当日再弹）。 */
export function dueDigest(now: number, seenAt: number): DigestScope | null {
  const monthGate = sixAm(monthStart(now));
  if (now >= monthGate && seenAt < monthGate) return digestScope("monthly", now);
  const weekGate = sixAm(mondayStart(now));
  if (now >= weekGate && seenAt < weekGate) return digestScope("weekly", now);
  const dayGate = sixAm(now);
  if (now >= dayGate && seenAt < dayGate) return digestScope("daily", now);
  return null;
}

/** 手动打开应看的窗口（2026-10-28 collector_1a0aecf8 起退役为子菜单直达：
 *  顶栏快捷菜单的日报/周报/月报三项各自 digestScope 取最近一期，不再走
 *  月 > 周 > 日的「当前到期」推导——用户要补昨日日报时它永远排不上号）。 */

// ── 统计 ──
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);
const titleOf = (it: Item) => cardTitle(it).trim();
/** AI 备注首行（与 ai-note-block 的 aiNoteOf 同式——那边是组件模块，这里
 *  纯逻辑层本地实现防拉进组件图）。 */
function noteHead(it: Item): string {
  const v = it.metadata?.aiNote;
  if (typeof v !== "string" || !v) return "";
  const line = v
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").replace(/^\s*[-*>]\s*/, "").replace(/\*\*/g, "").trim())
    .find((l) => l);
  return line ? clip(line, 80) : "";
}

/** 窗口内条目活动统计（items = 订阅全集，含已解决/归档）。 */
export function digestStats(items: Item[], start: number, end: number): DigestStats {
  const st: DigestStats = { created: [], agentDone: [], userDone: [], categorized: [], due: [] };
  for (const it of items) {
    if (typeof it.body !== "string") continue; // 脏行过滤（use-items 同口径）
    if (metricHit(it, "created", start, end))
      st.created.push({ t: titleOf(it), src: shortenSource(it.source ?? ""), agent: isAgentSource(it.source) });
    if (metricHit(it, "agent", start, end)) st.agentDone.push({ t: titleOf(it), note: noteHead(it) });
    if (metricHit(it, "done", start, end)) st.userDone.push(titleOf(it));
    if (metricHit(it, "cat", start, end)) st.categorized.push({ t: titleOf(it), cat: String(it.category) });
    if (metricHit(it, "due", start, end))
      st.due.push({ t: titleOf(it), ok: it.resolved === true || it.archived === true });
  }
  return st;
}

/** 指标键（磁贴点击筛选用；与 digestStats 同口径）。 */
export type DigestMetric = "created" | "agent" | "done" | "cat" | "due";

/** 单条条目是否命中某指标（digestStats 与点击列表共用的唯一判定）。
 *  窗口 = [start, end)。 */
function metricHit(it: Item, metric: DigestMetric, start: number, end: number): boolean {
  const inWin = (t: unknown): t is number =>
    typeof t === "number" && Number.isFinite(t) && t >= start && t < end;
  const md = it.metadata ?? {};
  const notice = isNoticeItem(it);
  // 决策条目（2026-11-23 collector_21fe5580）：cc 提问卡片不是用户收集
  // 内容——与通知同口径不进 created/due 指标（digest 数的是「我收了什么」）
  const sys = notice || isDecisionItem(it);
  switch (metric) {
    case "created":
      return !sys && inWin(it.createdAt);
    case "agent":
      return inWin(it.resolvedAt) && !!noteHead(it);
    case "done":
      return inWin(it.resolvedAt) && !noteHead(it);
    case "cat": {
      const co = md.catOrigin as { at?: unknown } | undefined;
      return !!co && inWin(co.at) && typeof it.category === "string" && !!it.category;
    }
    case "due": {
      const due = md.dueAt;
      return !sys && inWin(due);
    }
  }
}

/** 指标命中条目（磁贴点击后在弹层内展示的列表；sub = 次要说明行）。
 *  计数与 digestStats 同源：digestMetricRows(...).length === 磁贴数字。 */
export function digestMetricRows(
  items: Item[],
  start: number,
  end: number,
  metric: DigestMetric
): { it: Item; sub: string }[] {
  const out: { it: Item; sub: string }[] = [];
  for (const it of items) {
    if (typeof it.body !== "string" || !metricHit(it, metric, start, end)) continue;
    let sub = "";
    if (metric === "created") sub = shortenSource(it.source ?? "");
    else if (metric === "agent") sub = noteHead(it);
    else if (metric === "cat") sub = String(it.category ?? "");
    else if (metric === "due") sub = it.resolved === true || it.archived === true ? "done" : "open";
    else if (metric === "done" && it.archived === true) sub = "archived";
    out.push({ it, sub });
  }
  // 新建按时间倒序；其余按各自事件时间倒序（列表更好读）
  const tsOf = (it: Item) =>
    metric === "created"
      ? (it.createdAt ?? 0)
      : metric === "cat"
        ? Number((it.metadata?.catOrigin as { at?: number } | undefined)?.at ?? 0)
        : metric === "due"
          ? Number(it.metadata?.dueAt ?? 0)
          : (it.resolvedAt ?? 0);
  return out.sort((a, b) => tsOf(b.it) - tsOf(a.it));
}

export const statsEmpty = (st: DigestStats) =>
  st.created.length === 0 &&
  st.agentDone.length === 0 &&
  st.userDone.length === 0 &&
  st.categorized.length === 0 &&
  st.due.length === 0;

// ── 文案标签（统计版 md 与 prompt 共用；翻译走 translate 单点）──
const L = (locale: Locale, key: string) => translate(locale, `digest.md.${key}`);
const secTitles = (kind: DigestKind, locale: Locale) => ({
  overview: L(locale, `overview.${kind}`),
  agent: L(locale, "agent"),
  todo: L(locale, "todo"),
  data: L(locale, "data"),
});

const dayFmt = (locale: Locale) =>
  new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric" });
/** 窗口日期范围标签（读者本地时区；daily 单日、周/月给区间）。 */
export function digestRangeLabel(kind: DigestKind, start: number, end: number, locale: Locale): string {
  const f = dayFmt(locale);
  if (kind === "daily") return f.format(new Date(start));
  return `${f.format(new Date(start))} ${L(locale, "range.to")} ${f.format(new Date(addDays(end, -1)))}`;
}

/** 统计版 md（离线/AI 失败的完整兜底——分区结构与 AI 输出一致）。
 *  空分区整个省略（2026-10-28 collector_4075362a 用户需求「某个分区没有
 *  数据就不要显示那个分区」——Agent 交付/待办无数据不出「（无）」占位）；
 *  数据一览用 Markdown 表格（同日用户需求「数据概览做成数据表格，现在
 *  没对齐」——列表行宽不定没对齐感，表格列天然对齐，remarkGfm 渲染）。
 *  表格之外不写来源/日期行（2026-10-30 collector_6f7187d0：日期在弹窗头部
 *  已有、正文再贴纯冗余；来源分布由 DigestSourceBars 条形组件渲染，文本
 *  行只会重复——展示层对存量 md 也做同款摘行兜底）。 */
export function statsMarkdown(st: DigestStats, kind: DigestKind, locale: Locale): string {
  const S = secTitles(kind, locale);
  const none = L(locale, "none");
  const lines: string[] = [];
  lines.push(`## ${S.overview}`);
  lines.push(
    `- ${L(locale, "created")} ${st.created.length} · ${S.agent} ${st.agentDone.length} · ${L(locale, "done")} ${st.userDone.length} · ${L(locale, "categorized")} ${st.categorized.length} · ${L(locale, "due")} ${st.due.length}`
  );
  if (st.agentDone.length > 0) {
    lines.push(`## ${S.agent}`);
    for (const a of st.agentDone.slice(0, 20)) lines.push(`- **${a.t || none}** — ${a.note}`);
  }
  const todoLines = [
    ...st.due.slice(0, 10).map((d) => `- ${L(locale, "due")}：${d.t || none}（${d.ok ? L(locale, "handled") : L(locale, "open")}）`),
    ...st.userDone.slice(0, 8).map((t) => `- ${L(locale, "done")}：${t || none}`),
  ];
  if (todoLines.length > 0) {
    lines.push(`## ${S.todo}`);
    lines.push(...todoLines);
  }
  lines.push(`## ${S.data}`);
  lines.push(`| ${L(locale, "created")} | ${S.agent} | ${L(locale, "done")} | ${L(locale, "categorized")} | ${L(locale, "due")} |`);
  lines.push("| --- | --- | --- | --- | --- |");
  lines.push(
    `| ${st.created.length} | ${st.agentDone.length} | ${st.userDone.length} | ${st.categorized.length} | ${st.due.length} |`
  );
  return lines.join("\n");
}

// ── AI 生成（prompt 单点）──
/** stats → 紧凑数据文本（喂 prompt；列表截断防 question 超 worker 4000 上限）。 */
function statsDataText(st: DigestStats, locale: Locale): string {
  const out: string[] = [];
  out.push(`${L(locale, "created")} ${st.created.length}`);
  for (const c of st.created.slice(0, 14)) out.push(`  + ${clip(c.t, 34) || "—"}${c.agent ? `（${L(locale, "src")} ${c.src || "agent"}）` : ""}`);
  out.push(`${L(locale, "agent")} ${st.agentDone.length}`);
  for (const a of st.agentDone.slice(0, 14)) out.push(`  ✓ ${clip(a.t, 30) || "—"}：${clip(a.note, 70)}`);
  out.push(`${L(locale, "done")} ${st.userDone.length}`);
  for (const t of st.userDone.slice(0, 8)) out.push(`  ✓ ${clip(t, 34)}`);
  out.push(`${L(locale, "categorized")} ${st.categorized.length}`);
  for (const c of st.categorized.slice(0, 10)) out.push(`  → ${clip(c.cat, 24)}：${clip(c.t, 26)}`);
  out.push(`${L(locale, "due")} ${st.due.length}`);
  for (const d of st.due.slice(0, 10)) out.push(`  ⏰ ${clip(d.t, 30) || "—"}${d.ok ? "" : `（${L(locale, "open")}）`}`);
  return out.join("\n");
}

/** 子总结（日 md）的速览段要点（前 3 条 bullet，聚合周/月时喂给 AI）。 */
function overviewBullets(md: string): string {
  const parts = md.split(/^##\s+/m);
  if (parts.length < 2) return "";
  const body = parts[1]!.split("\n").slice(1).join("\n");
  return body
    .split("\n")
    .filter((l) => /^\s*[-*]\s+/.test(l))
    .slice(0, 3)
    .map((l) => clip(l.replace(/^\s*[-*]\s+/, ""), 90))
    .filter(Boolean)
    .join("\n");
}

/** 周/月聚合的逐子窗口文本（缺的日子用本地统计补——离线也成立）。 */
function childDigestText(scope: DigestScope, items: Item[], rows: Map<string, DigestRowValue>, locale: Locale): string {
  const parts: string[] = [];
  const pushUnit = (id: string, label: string, s: number, e: number) => {
    const row = rows.get(id);
    const st = digestStats(items, s, e);
    const ov = row?.md ? overviewBullets(row.md) : "";
    parts.push(
      `### ${label}\n${ov ? ov + "\n" : ""}- ${L(locale, "created")} ${st.created.length} · ${L(locale, "agent")} ${st.agentDone.length} · ${L(locale, "done")} ${st.userDone.length} · ${L(locale, "categorized")} ${st.categorized.length} · ${L(locale, "due")} ${st.due.length}`
    );
  };
  if (scope.kind === "weekly") {
    const wd = ["一", "二", "三", "四", "五", "六", "日"];
    for (let i = 0; i < 7; i++) {
      const s = addDays(scope.start, i);
      pushUnit(`daily:${localDate(new Date(s))}`, `${localDate(new Date(s))}（周${wd[i]}）`, s, addDays(s, 1));
    }
  } else {
    let ws = scope.start;
    while (ws < scope.end) {
      pushUnit(`weekly:${isoWeekKey(ws)}`, `${localDate(new Date(ws))} ~ ${localDate(new Date(addDays(ws, 6)))}`, ws, addDays(ws, 7));
      ws = addDays(ws, 7);
    }
  }
  return parts.join("\n\n");
}

/** 生成 prompt（单点：改提示词只改这里）。输入有序——截断只伤数据尾部
 *  （worker question 上限 4000，prompt 发送前统一 clip 3900）。 */
export function digestPrompt(
  scope: DigestScope,
  st: DigestStats,
  childText: string,
  locale: Locale
): string {
  const S = secTitles(scope.kind, locale);
  const head = [
    `为个人知识库 Collector 生成${digestRangeLabel(scope.kind, scope.start, scope.end, locale)}的${translate(locale, `digest.kind.${scope.kind}`)}。只依据下方数据，不要编造窗口外的事实。`,
    "",
    "输出要求：",
    // 空分区省略 + 数据表格（2026-10-28 collector_4075362a）：Agent 交付/
    // 待办无数据不出「（无）」占位整区省略；数据一览用 Markdown 表格对齐
    `- Markdown，二级标题（## 开头）：${S.overview} 与 ${S.data} 恒有；${S.agent} / ${S.todo} 无数据则整个省略（不输出该标题，也不要「${L(locale, "none")}」占位；「到期提醒：无」「暂无待办」这类空话一行都不要写——整块直接消失）`,
    // 段落顺序（2026-11-23 collector_84af66db「优先显示数据一览」）：数据
    // 区置顶——打开先看数字，叙事区（速览/交付/待办）排后一会儿再看
    `- 段落顺序：${S.data} 最前，其后 ${S.overview}、${S.agent}、${S.todo}`,
    `- ${S.overview}：3-6 条要点，概括该时段整体活动与脉络`,
    `- ${S.agent}：逐项列出（**标题** + 一句话结论）`,
    `- ${S.todo}：到期提醒与手动完成事项`,
    // 数据区只出表格（2026-10-30 collector_6f7187d0）：来源/日期由前端组件
    // 可视化（DigestSourceBars / 弹窗头部），AI 再写文本行只会重复
    `- ${S.data}：只输出 Markdown 表格（表头 ${L(locale, "created")} / ${S.agent} / ${L(locale, "done")} / ${L(locale, "categorized")} / ${L(locale, "due")}，一行计数），不加来源、日期等其他行`,
    `- ${locale === "en" ? "Write in English" : "用简体中文"}；语气简明，不堆砌客套`,
    "",
    "【数据】",
  ].join("\n");
  const data = childText
    ? `${childText}\n\n${translate(locale, "digest.prompt.totals")}：\n${statsDataText(st, locale)}`
    : statsDataText(st, locale);
  return `${head}\n${data}`.slice(0, 3900);
}

/** digest 生成用的模型：Q&A 面板同款偏好（collector:askModel，白名单外不用）。 */
function digestModel(): string | undefined {
  try {
    const m = localStorage.getItem("collector:askModel") ?? "";
    return m && isKnownModel(m) ? m : undefined;
  } catch {
    return undefined;
  }
}

/** 生成一份总结（不落库——调用方决定存档时机）。失败抛错（调用方降统计版）。 */
export async function generateDigest(
  scope: DigestScope,
  items: Item[],
  rows: Map<string, DigestRowValue>,
  locale: Locale
): Promise<{ md: string; model: string }> {
  const st = digestStats(items, scope.start, scope.end);
  const child =
    scope.kind === "daily" ? "" : childDigestText(scope, items, rows, locale);
  const prompt = digestPrompt(scope, st, child, locale);
  const picked = digestModel();
  // 选定模型失败回落默认模型重试一次（2026-10-31 collector_dc716b62「昨日
  // 总结总是 AI 生成失败」：digestModel 跟随 Q&A 面板偏好（collector:askModel），
  // 所选模型上游挂（实测 deepseek/deepseek-v4-pro 稳定超时）时 digest 每次都
  // 50s 超时失败——日报不该被单个模型的 upstream 单点烧掉；回落 flash 仍出
  // 报告，默认模型自身失败（网络）维持原失败语义
  let r: Awaited<ReturnType<typeof askAI>>;
  try {
    r = await askAI(prompt, [], false, picked);
  } catch (e) {
    if (!picked || picked === LEARN_MODEL_DEFAULT) throw e;
    logDiag("digest", `选定模型 ${picked} 生成失败（${String((e as Error)?.message || e).slice(0, 120)}），回落 ${LEARN_MODEL_DEFAULT} 重试`);
    r = await askAI(prompt, [], false, LEARN_MODEL_DEFAULT);
  }
  if (!r.answer.trim()) throw new Error("digest empty");
  return { md: r.answer.trim(), model: r.model };
}

// ── settings 行存取 ──
/** 从 {settings:{}} 订阅帧解析 digest 行（Map<scopeId, value>；成员命名空间
 *  前缀经 settingRowId 单点对齐；坏行跳过）。 */
export function parseDigestRows(data: unknown): Map<string, DigestRowValue> {
  const m = new Map<string, DigestRowValue>();
  const prefix = settingRowId("digest:");
  const rows = (data as Record<string, { id: string; value: unknown }[]> | null)?.settings ?? [];
  for (const r of rows) {
    if (typeof r?.id !== "string" || !r.id.startsWith(prefix)) continue;
    const v = r.value as Partial<DigestRowValue> | null;
    if (!v || typeof v !== "object" || typeof v.at !== "number") continue;
    m.set(r.id.slice(prefix.length), {
      md: typeof v.md === "string" ? v.md : "",
      at: v.at,
      model: typeof v.model === "string" ? v.model : undefined,
      start: typeof v.start === "number" ? v.start : 0,
      end: typeof v.end === "number" ? v.end : 0,
      stats: v.stats,
    });
  }
  return m;
}

/** 生成成功落档（云端跨端；成员命名空间行，写路径同 useSetting 内部直发）。 */
export function saveDigestRow(scope: DigestScope, md: string, model: string | undefined, st: DigestStats): void {
  const rowId = settingRowId(`digest:${scope.id}`);
  void db
    .transact(
      db.tx.settings[rowId].update({
        key: rowId,
        value: { md, at: Date.now(), model, start: scope.start, end: scope.end, stats: st },
      })
    )
    .catch(() => {});
}

/** 留档窗口 90 天外的 digest 行滚动清理（best-effort；成员删自己命名空间行）。 */
export function pruneDigestRows(rows: Map<string, DigestRowValue>): void {
  const cut = Date.now() - 90 * DAY_MS;
  for (const [id, v] of rows) {
    if (Math.max(v.start, v.at) < cut) {
      const rowId = settingRowId(`digest:${id}`);
      void db.transact(db.tx.settings[rowId].delete()).catch(() => {});
    }
  }
}

// ── 端级已看水位（各端独立弹各自的：先打开谁谁就先弹）──
const SEEN_KEY = "collector:digestSeenAt";
export function readDigestSeen(): number {
  try {
    return Number(localStorage.getItem(SEEN_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}
export function writeDigestSeen(t: number): void {
  try {
    localStorage.setItem(SEEN_KEY, String(t));
  } catch {
    /* 尽力而为 */
  }
}

// ── 本地「今日已弹」标记（防水位未推进时同日重复弹）──
const PROMPTED_PREFIX = "collector:digestPrompted:";
export function markDigestPrompted(): void {
  try {
    localStorage.setItem(PROMPTED_PREFIX + localDate(new Date()), "1");
  } catch {
    /* 尽力而为 */
  }
}
export function wasDigestPrompted(): boolean {
  try {
    return !!localStorage.getItem(PROMPTED_PREFIX + localDate(new Date()));
  } catch {
    return false;
  }
}
