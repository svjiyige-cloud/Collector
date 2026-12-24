/**
 * 卡片 AI 排版槽位（2026-10-25 collector_160f5769 用户需求「系统要支持一些
 * 插槽，方便 AI 重新排布显示」）——**展示层元数据**，存在条目
 * `metadata.display`，卡片渲染时按它排布；原文（title/body/tags）一个字都
 * 不改（卡片渲染与原始输入解耦原则，见 docs/claude/cards-ui.md）。
 *
 * 写法通道（任何 agent 会话都能用）：MCP `update_items` 的 metadata 显式键
 * （merge 语义）：
 *   metadata: { display: { highlight, bullets, order } }
 * 或者用户在界面右键/长按「AI 结构优化」让 worker 生成（/api/optimize）。
 *
 * ⚠️ 2026-11-03 起 AI 结构整理全应用归档（用户定案「暂时不要移除相关
 * 代码」，见 lib/display-archived.ts）——displayOf 读路径短路恒 null，
 * 槽位体系/校验归一仅为恢复时保留，代码零删除。
 *
 * 槽位只覆盖**内容块**；标题恒在最上、徽标/标签行与 meta/按钮行恒在最下
 * （交互位置要稳定：多选勾选、归档/删除按钮不能因为 AI 排版而漂移）。
 * 槽位键缺失/顺序里没有的块不会被丢弃——按默认顺序补在末尾（防御 AI
 * 输出残缺/旧版本槽位）。
 */
import { DISPLAY_ARCHIVED } from "@/lib/display-archived";

/** 可排布的内容槽位（名字同时是 MCP/worker 的契约值，勿随意改名）。 */
export type DisplaySlot =
  | "highlight" // AI 一句话摘要（新）
  | "bullets" // AI 要点（新）
  | "command" // 命令块
  | "image" // 首图
  | "code" // 代码块
  | "tasks" // 待办打钩列表
  | "list" // 列表摘要（原文）
  | "excerpt" // 摘要（原文）
  | "link" // 链接行
  | "path"; // 本地路径行

export const DISPLAY_SLOTS: readonly DisplaySlot[] = [
  "highlight",
  "bullets",
  "command",
  "image",
  "code",
  "tasks",
  "list",
  "excerpt",
  "link",
  "path",
];

const SLOT_SET = new Set<string>(DISPLAY_SLOTS);

/** 默认排布（无 display.order 或顺序里漏掉的块走这里）。 */
const DEFAULT_ORDER: DisplaySlot[] = [
  "highlight",
  "bullets",
  "command",
  "image",
  "code",
  "tasks",
  "list",
  "excerpt",
  "link",
  "path",
];

/** 文本上限（worker 服务端同值校验，两处保持一致）。 */
export const HIGHLIGHT_MAX = 60;
export const BULLET_MAX = 40;
export const BULLETS_MAX = 5;

export interface DisplaySpec {
  highlight?: string;
  bullets?: string[];
  order?: DisplaySlot[];
  /** 生成时间（审计）——读路径不消费。 */
  at?: number;
  /** 生成模型（审计）——读路径不消费。 */
  model?: string;
}

/** 截断上限随书写系统（与 web/worker/optimize.ts 同口径，两处必须一致）：
 *  CJK 按字（60/40 原值），拉丁系等按字符放宽 ≈2.5 倍——英文 40 字符只有
 *  六七个词，按汉字上限截会断在半句（2026-10-29 collector_6246e077 语言
 *  适配）。判定按非空白字符里 CJK 占比 ≥25%。 */
function cjkHeavy(s: string): boolean {
  let total = 0;
  let cjk = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c <= 0x20) continue;
    total++;
    if (
      (c >= 0x3000 && c <= 0x9fff) || // CJK 标点 + 表意文字
      (c >= 0xac00 && c <= 0xd7a3) || // 谚文
      (c >= 0xf900 && c <= 0xfaff) || // 兼容表意
      (c >= 0xff00 && c <= 0xffef) // 全角
    )
      cjk++;
  }
  return total > 0 && cjk / total >= 0.25;
}
export const textLimit = (s: string, max: number): number =>
  cjkHeavy(s) ? max : Math.round(max * 2.5);

/** 单行文本清洗：压空白、剥成对引号与 markdown 强调符、截断。 */
const cleanLine = (s: string, max: number): string =>
  s
    .replace(/\s+/g, " ")
    .replace(/\*\*|__|`/g, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, "")
    .trim()
    .slice(0, textLimit(s, max))
    .trim();

/** 校验并归一 display（脏数据/旧版本/手写 MCP metadata 都走这里）：
 *  全空 → null（等于没有排版，卡片走默认渲染）。 */
export function sanitizeDisplay(raw: unknown): DisplaySpec | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const highlight =
    typeof o.highlight === "string" ? cleanLine(o.highlight, HIGHLIGHT_MAX) : "";
  const bullets = Array.isArray(o.bullets)
    ? o.bullets
        .filter((b): b is string => typeof b === "string")
        .map((b) => cleanLine(b, BULLET_MAX))
        .filter(Boolean)
        .slice(0, BULLETS_MAX)
    : [];
  const order = Array.isArray(o.order)
    ? ([...new Set(o.order.filter((s): s is string => typeof s === "string" && SLOT_SET.has(s)))] as DisplaySlot[])
    : [];
  if (!highlight && bullets.length === 0 && order.length === 0) return null;
  const spec: DisplaySpec = {};
  if (highlight) spec.highlight = highlight;
  if (bullets.length) spec.bullets = bullets;
  if (order.length) spec.order = order;
  if (typeof o.at === "number" && Number.isFinite(o.at)) spec.at = o.at;
  if (typeof o.model === "string" && o.model) spec.model = o.model.slice(0, 80);
  return spec;
}

/** 读条目 metadata.display（无/非法 → null，调用方走默认渲染路径）。
 *  归档短路（2026-11-03 用户定案「全应用归档 AI 结构整理」，见
 *  lib/display-archived.ts）：功能下线后存量 display（含别人发来的条目
 *  随共享原件带来的）不再被任何渲染面消费——单点短路同时覆盖 item-card
 *  槽位排布与 estimateCardHeight 高度估算，全部回默认渲染。 */
export function displayOf(metadata: unknown): DisplaySpec | null {
  if (DISPLAY_ARCHIVED) return null;
  return sanitizeDisplay(
    (metadata as { display?: unknown } | null | undefined)?.display
  );
}

/** 最终渲染顺序：AI 给的 order 优先（过滤掉当前不存在的块），未提及的
 *  块按默认顺序补在末尾——AI 只排一部分也不会让内容消失。
 *  mediaOrder（image/code 谁在原文先出现）只在 AI 没显式排这两个时生效，
 *  保持「原文顺序」这一既有观感。 */
export function displayOrder(
  spec: DisplaySpec,
  present: Partial<Record<DisplaySlot, boolean>>,
  codeFirst: boolean
): DisplaySlot[] {
  const explicit = spec.order ?? [];
  const out: DisplaySlot[] = [];
  for (const slot of [...explicit, ...DEFAULT_ORDER]) {
    if (present[slot] && !out.includes(slot)) out.push(slot);
  }
  if (!explicit.includes("image") && !explicit.includes("code") && codeFirst) {
    const i = out.indexOf("image");
    const c = out.indexOf("code");
    if (i >= 0 && c >= 0 && i < c) {
      out[i] = "code";
      out[c] = "image";
    }
  }
  return out;
}

/** 瀑布流初始高度估算（estimateCardHeight 用，粗估量级即可）：AI 摘要/
 *  要点占的高度，抵掉被替代的自动摘要两行——实测轮会修正剩余偏差。 */
export function displayHeight(metadata: unknown): number {
  const d = displayOf(metadata);
  if (!d) return 0;
  let h = 0;
  if (d.highlight) h += 40;
  if (d.bullets?.length) h += Math.min(d.bullets.length, BULLETS_MAX) * 22 + 6;
  if (d.highlight || d.bullets?.length) h -= 44;
  return Math.max(0, h);
}
