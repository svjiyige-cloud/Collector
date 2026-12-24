/**
 * quick 窗 `/稍后` 指令（2026-11-17 collector_2540a4e9 用户需求「在 collector
 * 输入处实现一个 /稍后 指示，只是入收集库，不被路由器收捡」）：
 * - token 命中 → 保存照常建条目（进收集箱），metadata.deferRoute: true——
 *   云端路由 Agent 巡检口径（scripts/collector-router/lib/candidates.mjs
 *   isCandidate）见此键即跳过，条目不被自动分拣；
 * - 解除（卡片「稍后」徽标点击 / 菜单「取消稍后」）：清两键——update 刷
 *   updated_at，router 的 24h 宽窗口 + seen 账本（updated_at 变化即重进候选，
 *   2026-10-31 晚到补推机制）下轮巡检自然收走，无需专门信号；
 * - 放回（菜单「稍后」）：重新置位——router 消费侧 isCandidate 与写前复核
 *   stillCandidate 都会拦下，幂等闭环。
 * 与 /草稿（quick-stash）同族：命令不是分类，不进 quick-parse 词表链；词表
 * 有「稍后」近似名也指令优先（maskDeferTokens 掩蔽后分类扫描看不见）；
 * `/稍等` 与 `/稍后` 同指令（DEFER_WORDS，2026-11-20 collector_2c3f8850）。
 *
 * ⚠️ 指令只认 token 本身，**不解析时间参数**（2026-11-26 collector_9d2d63dc
 * 用户定案「只要稍后、稍等这些，不需要时间表达式」）：`/稍后 4:20 修复登录`
 * 的「4:20」是普通正文，照常按提醒识别；自动取消时刻只能在卡片的「稍后」
 * 徽标 / 菜单「稍后到…」弹窗里设。
 */

import { maskInlineCode, maskQuoted } from "@/lib/text-mask";
import { DEFER_ARCHIVED } from "@/lib/defer-archived";

/** 指令词面（取消集合 key / 装饰 name 单点） */
export const DEFER_WORD = "稍后";

/** 同义词面集合（2026-11-20 collector_2c3f8850 用户定案「“稍等”和“稍后”
 * 一致，也要能归属到“稍后”」）：`/稍等` 与 `/稍后` 是同一指令——口述
 * 「稍等一下」与「稍后处理」语义一回事，词面不该挡归属。装饰 chip 标签
 * 与取消 skip 键仍单点 DEFER_WORD（「稍后」），不随词面碎片化。 */
export const DEFER_WORDS = ["稍后", "稍等"] as const;

/** `/稍后` 指令 token：触发符与 CAT_TOKEN 同源（/／、——`》` 2026-11-20
 * 退役，专职公共项目推送，collector_96d69c12），词面精确「稍后」，
 * 尾边界空白/行末（`/稍后x`、`/稍后。接文` 这类紧贴文字不算指令）。 */
const DEFER_TOKEN = /(?<=^|\s)[/／、](?:稍后|稍等)(?=\s|$)/;

/** 全局形态（装饰扫描/掩蔽用——quick-extensions 在等长文本上 matchAll）。 */
export const DEFER_TOKEN_G = /(?<=^|\s)[/／、](?:稍后|稍等)(?=\s|$)/g;

/** 指令 token 掩蔽（等长替换空格，索引对位）：分类扫描链用——`/稍后` 优先
 * 于词表近似名（同 maskStashTokens 先例）。 */
export function maskDeferTokens(s: string): string {
  if (!DEFER_WORDS.some((w) => s.includes(w))) return s;
  return s.replace(DEFER_TOKEN_G, (m) => " ".repeat(m.length));
}

export const hasDeferToken = (s: string): boolean =>
  // 归档（2026-12-13 collector_e3edddec）：指令不再识别，token 是普通文本
  !DEFER_ARCHIVED && DEFER_TOKEN.test(s);

/** 一处 `/稍后` 指令在文本里的落点。 */
export interface DeferSpan {
  /** 指令 token 区间 [start, end)。 */
  start: number;
  end: number;
}

/** 扫描文本里的全部 `/稍后` 指令 token。引号内的由调用方先做等长掩蔽
 *  （maskQuoted）——掩蔽文本里 token 扫不出来，偏移仍与原文对位。 */
export function scanDeferSpans(text: string): DeferSpan[] {
  // 归档（2026-12-13 collector_e3edddec）：/稍后 指令停用——不扫描即无装饰
  // 高亮（quick-extensions 消费本函数），stripDeferCommand 同步不剥不落键
  if (DEFER_ARCHIVED) return [];
  if (!DEFER_WORDS.some((w) => text.includes(w))) return [];
  const out: DeferSpan[] = [];
  for (const m of text.matchAll(DEFER_TOKEN_G))
    out.push({ start: m.index, end: m.index + m[0].length });
  return out;
}

/** 剥除全部 `/稍后` 指令 token，返回剩余正文；无指令（或已被点击取消）
 *  返回 null（调用方据此知道本次保存是否带 `/稍后`）。纯指令行整行吞掉
 *  （对齐 /分类 token 剥除口径，不留空行）。token 后的时间表达不是参数，
 *  原样留在正文里（照常参与提醒识别）。
 *
 *  skip = 装饰层点击取消的归一名集合（与 /分类、/待办 同一把尺）：点过
 *  「稍后」高亮 = 这条指令退化为普通文本——不剥、不落 deferRoute
 *  （2026-11-26 collector_a14db82e 顺带修：旧实现不吃 skip，点了取消高亮
 *  保存后照样被标稍后）。
 *
 *  识别面与装饰层同口径（2026-11-26 collector_a14db82e 顺带补齐——旧实现
 *  裸正则扫原文，引号里 / 行内 code 里 / 代码块里的 `/稍后` 装饰层不上色、
 *  保存却被剥掉还落了 deferRoute）：成对引号与行内 code 先等长掩蔽再找
 *  （命中区间直接映射原文位置），fence（``` / ~~~）代码块行里的不剥。
 *  同族先例 lib/todo-token 的 stripTodoTokens。 */
export function stripDeferCommand(s: string, skip?: Set<string>): string | null {
  // 归档（2026-12-13 collector_e3edddec）：不剥 token、不落 deferRoute——
  // `/稍后` 字样原样留在正文（普通文本）
  if (DEFER_ARCHIVED) return null;
  if (skip?.has(DEFER_WORD)) return null;
  const spans = scanDeferSpans(maskInlineCode(maskQuoted(s)));
  if (!spans.length) return null;
  const lines = s.split("\n");
  const starts: number[] = [];
  const fenced = new Set<number>();
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    starts.push(i === 0 ? 0 : starts[i - 1]! + lines[i - 1]!.length + 1);
    if (/^\s*(?:```|~~~)/.test(lines[i]!)) fence = !fence;
    else if (fence) fenced.add(i);
  }
  // 指令按行归位（区间不跨行，spans 按起点升序）
  const perLine = new Map<number, DeferSpan[]>();
  let li = 0;
  for (const sp of spans) {
    while (li + 1 < starts.length && starts[li + 1]! <= sp.start) li++;
    if (fenced.has(li)) continue; // fence 代码块里的是示例文本，不是指令
    const arr = perLine.get(li);
    if (arr) arr.push(sp);
    else perLine.set(li, [sp]);
  }
  if (perLine.size === 0) return null;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const mine = perLine.get(i);
    if (!mine) {
      out.push(lines[i]!);
      continue;
    }
    const a = starts[i]!;
    let ln = lines[i]!;
    for (let j = mine.length - 1; j >= 0; j--)
      ln = ln.slice(0, mine[j]!.start - a) + ln.slice(mine[j]!.end - a);
    if (!ln.trim()) continue; // 整行只有指令 → 丢行
    // token 两侧空格收拢成一个；指令在行首时连带收掉前导空白
    ln = ln.replace(/ {2,}/g, " ");
    if (mine[0]!.start === a) ln = ln.replace(/^\s+/, "");
    out.push(ln);
  }
  return out.join("\n").replace(/^\n+/, "").replace(/\n{3,}/g, "\n\n").trim();
}
