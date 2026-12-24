// ─── `~HH:MM` 定时任务触发词（2026-11-21 用户定案：原 `>` 行首指令与公共
//     收集箱推送（`》`/`>` 前缀联想）撞车，换波浪号；且不能只行首触发——
//     任意位置（行首/空白/句读后）命中即可）───
//
// 语义：**一次性/循环的定点定时任务**（登记给 Agent 调度体系，到点派活）。
// 相对延时（`>30m`/`>2h`/`>稍后`）同日取消——「稍后」现在有专门的 `/稍后`
// 指令（只入收集库、由人决定何时执行），不再需要「N 分钟后自动跑」。
//
// 语法（`~`/全角 `～` 同认；`:` 全角 `：` 同认）：
//   ~15:30 任务内容            今天 15:30；已过滚明天
//   ~9:00 每天 任务内容         每天 9:00 循环（循环词复用 parseRecurring 词形）
//   ~15:30 每周五 发周报
//   ~10:00 每月 19 号 对账
//
// ⚠️ 与 when-parse 成环：本模块扫描循环后缀要 parseRecurring，when-parse 的
// matchWhen/resolveDueMeta 要 maskDelayTokens 把 `~…` 从提醒识别里挖掉。
// 两侧都只在**函数体内**互调、模块初始化期零访问（cat-triggers ↔ quick-parse
// 的同款纪律），ESM 环安全。
import { parseRecurring, type Recurring } from "./when-parse";
import { maskQuoted } from "./text-mask";

export interface DelayRecurring {
  kind: Recurring;
  anchor?: string;
  label: string;
}

export interface DelayHit {
  /** 执行时刻（今天该时刻；已过滚明天）。 */
  dueAt: number;
  /** 提示文案用的时刻（"15:30"）。 */
  label: string;
  recurring?: DelayRecurring;
  /** 命中区间（触发符起、循环后缀止）——剥除/装饰/取消用。 */
  start: number;
  end: number;
  /** 点击取消的归一 key（"15:30" / "15:30|每天"）。 */
  key: string;
}

/** 触发符 + 钟点（两位分钟与 when-parse 同口径；`~` 与全角 `～` 同认）。
 *  前置边界：行首/空白/句读（中文不打空格，「，~15:30」「：~15:30」也认）。
 *  **可选反斜杠**：prosemirror-markdown 序列化会把 `~` 转义成 `\~`（esc
 *  正则含 `~`）——保存路径拿到的是 md 文本，反斜杠并入命中区间一起剥掉
 *  （编辑器文档里没有反斜杠，装饰/提示两域不受影响）。 */
const CLOCK_RE = /(?<=[\s。！？…!?.．，,；;：:、]|^)\\?[~～]\s*(\d{1,2})[:：](\d{2})/g;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 全文扫描全部定时 token（含可选循环后缀）。引号内不计。 */
export function scanDelayHits(text: string, now = new Date()): DelayHit[] {
  const src = String(text || "");
  if (!src.includes("~") && !src.includes("～")) return [];
  // 引号内是引用原文不是指令（与 when-parse 掩蔽同口径；等长掩蔽 → 偏移对位）
  const view = maskQuoted(src);
  const out: DelayHit[] = [];
  CLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CLOCK_RE.exec(view))) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh > 23 || mm > 59) continue;
    const start = m.index;
    const clockEnd = start + m[0].length;
    // 循环后缀：同行紧随（`~9:00 每天`）；parseRecurring 只给归一文本，
    // 回填原文区间 = 把文本逐字符用 \s* 连接后锚定在紧随位置（`每月 19 号`
    // 带排版空格也命中；不在紧随位置/不匹配 = 无后缀，token 只到钟点）
    let end = clockEnd;
    let recurring: DelayRecurring | undefined;
    const lineEnd = view.indexOf("\n", clockEnd);
    const rest = view.slice(clockEnd, lineEnd === -1 ? view.length : lineEnd);
    const rec = parseRecurring(rest.replace(/\s+/g, ""));
    if (rec) {
      const seq = rec.text.split("").map(esc).join("\\s*");
      const rm = new RegExp(`^\\s*${seq}`).exec(rest);
      if (rm) {
        end = clockEnd + rm[0].length;
        recurring = {
          kind: rec.recurring,
          ...(rec.anchor ? { anchor: rec.anchor } : {}),
          label: rec.text,
        };
      }
    }
    const at = new Date(now);
    at.setHours(hh, mm, 0, 0);
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
    const label = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    out.push({
      dueAt: at.getTime(),
      label,
      ...(recurring ? { recurring } : {}),
      start,
      end,
      key: recurring ? `${label}|${recurring.label}` : label,
    });
    CLOCK_RE.lastIndex = end; // 跳过循环后缀，避免二次命中
  }
  return out;
}

/** 首个未被点击取消的命中（保存门/提示行/调度登记共用一把尺）。 */
export function firstDelayToken(
  text: string,
  now = new Date(),
  cancelled?: Set<string>
): DelayHit | null {
  for (const h of scanDelayHits(text, now)) {
    if (!cancelled?.has(h.key)) return h;
  }
  return null;
}

/** 等长掩蔽（提醒识别挖掉 `~…` 段——定时 token 不是提醒；引号/URL 掩蔽同
 *  协议可叠加）。 */
export function maskDelayTokens(text: string, now = new Date()): string {
  const src = String(text || "");
  const hits = scanDelayHits(src, now);
  if (!hits.length) return src;
  let out = src;
  for (const h of hits) out = out.slice(0, h.start) + " ".repeat(h.end - h.start) + out.slice(h.end);
  return out;
}

/** 剥除定时 token（保存正文出口；纯 token 行整行丢弃、行尾空白收紧）。
 *  与旧的 `>` 整行剔除不同：**只剥 token 本身**，同行其余文字原样保留。 */
export function stripDelayTokens(text: string, now = new Date()): string {
  const src = String(text || "");
  if (!src.includes("~") && !src.includes("～")) return src;
  const kept: string[] = [];
  for (const ln of src.split("\n")) {
    const hits = scanDelayHits(ln, now);
    if (!hits.length) {
      kept.push(ln);
      continue;
    }
    let out = "";
    let last = 0;
    for (const h of hits) {
      out += ln.slice(last, h.start);
      let e = h.end;
      // 吞掉 token 后紧随的一个空白（中段不留双空格）；行尾则收掉前导空白
      if (ln[e] === " " || ln[e] === "\t") e++;
      last = e;
    }
    out += ln.slice(last);
    if (out.trim() === "") continue; // 纯指令行整行丢弃
    kept.push(out.replace(/[ \t]+$/, ""));
  }
  return kept.join("\n");
}
