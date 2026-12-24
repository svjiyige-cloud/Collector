/**
 * 单行标题精确断行（2026-10-27 接入 @chenglou/pretext）。
 *
 * 背景：卡片标题是 line-clamp-1，「标题填满、剩余进灰字摘要」过去靠
 * 「容器实测宽 ÷ 半字号」估预算（cards.ts 的 cjkWidth 刀口）。那一刀只到
 * 半个字宽精度，且不认字体/字母间距/混合语言的真实字宽。
 *
 * Pretext（纯 TS 文本排版库，零依赖）按 canvas 字宽做真正的逐行断行：
 * `prepare()` 一次性测量 + `layoutWithLines()` 纯算术取行——这里把
 * prepare 结果按 (font, text) 缓存（README 明确：同一文本别重复 prepare，
 * resize 只重跑 layout），卡片重渲/窗口缩放都只走热路径。
 *
 * 用法：卡片测量标题容器宽度后调用 fitTitleLine()；返回 null 表示不可用
 * （空文本/宽度未知/库异常）——调用方回退到 cards.ts 的预算刀口。
 */
import { layoutWithLines, prepareWithSegments, type PreparedTextWithSegments } from "@chenglou/pretext";

const PREPARED_LIMIT = 400;
const preparedCache = new Map<string, PreparedTextWithSegments>();

function preparedOf(text: string, font: string): PreparedTextWithSegments {
  const key = `${font}\u0000${text}`;
  const hit = preparedCache.get(key);
  if (hit) {
    // LRU：命中的挪到末尾
    preparedCache.delete(key);
    preparedCache.set(key, hit);
    return hit;
  }
  // ⚠️ layoutWithLines 要的是 prepareWithSegments 的结果（不是 prepare 的
  // 轻量句柄——传错会在内部抛 Cannot read properties of undefined）。
  const p = prepareWithSegments(text, font);
  preparedCache.set(key, p);
  if (preparedCache.size > PREPARED_LIMIT) {
    const oldest = preparedCache.keys().next().value;
    if (oldest !== undefined) preparedCache.delete(oldest);
  }
  return p;
}

/** 显示宽度（CJK=2 / 拉丁=1）——只用于「剩余太短就并回标题」的阈值判断 */
const cjkWidth = (s: string) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
/** 与 cards.ts 的 SHORT_REST_W 同口径：刀口后只剩 1~2 个汉字就并回标题 */
const SHORT_REST_W = 4;

export interface FittedTitle {
  title: string;
  rest: string;
}

/**
 * 把单行文本按真实字宽切成「一行标题 + 剩余」。
 *
 * @param full       标题源全文（cards.singleLineTitleSource）
 * @param width      标题容器内容宽（px，实测）
 * @param font       canvas font 简写（与 CSS 同步，如 "500 16px Inter, system-ui, sans-serif"）
 * @param lineHeight 行高（px，与 CSS 同步；单行场景只影响内部计算）
 * @returns 切分结果；null = 不可用，调用方回退预算刀口
 */
export function fitTitleLine(
  full: string,
  width: number,
  font: string,
  lineHeight: number
): FittedTitle | null {
  const text = String(full ?? "").replace(/\s+/g, " ").trim();
  if (!text || !(width > 0) || !font) return null;
  try {
    const prepared = preparedOf(text, font);
    const { lines } = layoutWithLines(prepared, width, lineHeight > 0 ? lineHeight : 24);
    const first = lines[0]?.text ?? text;
    if (first.length >= text.length) return { title: text, rest: "" };
    const rest = text.slice(first.length).trim();
    if (!rest) return { title: text, rest: "" };
    // 极短剩余并回标题（标题下孤零零一两个字很扎眼，交给 CSS 省略）
    if (cjkWidth(rest) <= SHORT_REST_W) return { title: text, rest: "" };
    return { title: first, rest };
  } catch {
    return null;
  }
}

/** 字体就绪后重测用：加载该字体（含文本依赖的 unicode-range 子集）。 */
export function whenFontReady(font: string, text: string): Promise<void> {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return Promise.resolve();
  return fonts.load(font, text).then(
    () => undefined,
    () => undefined
  );
}
