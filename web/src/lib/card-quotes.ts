// ─── 卡片标题/摘要的引号 span 术（2026-10-25 从 cards.ts 拆出——行数守卫，
//     cards.ts 因单行长文刀口修复超 550 线）───
// 口径与 quick-parse 的 maskQuoted 一致（开/闭引号混用容忍配对、未闭合视为
// 普通字符不吞后半文）；被 cards.ts 的 fallbackTitleFull（标题源行掩蔽）与
// cardExcerpt（长引文降级摘要）共用。
import { QUOTE_CLOSE_OF, quoteClosesAt, quoteOpensAt } from "@/lib/quick-parse";

/** 标题引号阈值（2026-10-22 collector_f9808a96）：引文 span 内容 ≤8 字算
 *  标题素材（强调词组不是引用原文），>8 字才视为引文掩掉降摘要。 */
export const TITLE_QUOTE_MAX = 8;

/** 行内引号 span 列表（含引号自身，2026-10-22）：cardExcerpt 的标题源行
 *  降级用——标题掩掉了长引文，原文留在摘要（标题下）承担描述。口径与
 *  maskQuoted 一致（开/闭引号混用容忍配对、未闭合视为普通字符不配）。 */
export const quotedSpansOf = (line: string): string[] => {
  const out: string[] = [];
  const chars = Array.from(line);
  let open = -1;
  let close = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (open < 0) {
      const closer = QUOTE_CLOSE_OF[c];
      if (closer !== undefined && quoteOpensAt(chars, i)) {
        open = i;
        close = closer;
      }
    } else if (c === close && quoteClosesAt(chars, i)) {
      out.push(chars.slice(open, i + 1).join(""));
      open = -1;
    }
  }
  return out;
};

/** span 内容是否超标题阈值（剥引号自身计长）。 */
export const isLongQuoteSpan = (s: string): boolean =>
  Array.from(s.slice(1, -1)).length > TITLE_QUOTE_MAX;

/** 标题源行的长引文掩蔽：逐 span 判定（2026-10-22 collector_f9808a96）——
 *  只把内容 >8 字的 span 等长换空格（maskQuoted 同机制），短引文原样保留
 *  在标题里。 */
export const maskTitleQuotes = (line: string): string => {
  const chars = Array.from(line);
  let open = -1;
  let close = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (open < 0) {
      const closer = QUOTE_CLOSE_OF[c];
      if (closer !== undefined && quoteOpensAt(chars, i)) {
        open = i;
        close = closer;
      }
    } else if (c === close && quoteClosesAt(chars, i)) {
      if (Array.from(chars.slice(open + 1, i)).length > TITLE_QUOTE_MAX)
        for (let j = open; j <= i; j++) chars[j] = " ";
      open = -1;
    }
  }
  return chars.join("");
};
