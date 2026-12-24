/**
 * 文本掩蔽纯函数（2026-10-27 从 quick-parse.ts 拆出，行数守卫）：
 * 引号 / URL / 行内 code 三类「不该被提取或识别」的片段——等长换成空格，
 * 偏移与原文对位，调用方拿命中区间直接映射原文位置。无任何依赖，纯函数。
 *
 * 成对引号 span 掩蔽（2026-10-12 用户实锤「引号内的链接就不要做提取了」
 * 「块中的标签也不要提取」）：被引内容是引用的原文，其中的链接/标签属于被引
 * 的来源，不属于本条目——链接行/标签提取都在掩蔽后的文本上跑。引号内字符
 * （含引号自身）等长换成空格：行结构与偏移不变，URL/#tag 扫描天然跳过、
 * 装饰层索引照常对位。混用容忍（与 QUOTE_LINE 同口径）：开引号 “「『" 与
 * 闭引号 ”」』" 任意组合配对；未闭合（到文末没等到闭引号）视为普通字符不
 * 掩蔽——奇数个直引号/残留开引号不吞后半文。
 */

/** 引号族映射（2026-10-24 collector_268c1dd9 修「引文提前结束」）：开引号
 *  → **同族**闭引号。外层 “…” 内嵌 「…」 时，」 是「族的闭引号、不是 ”
 *  的闭合点——此前 close 集不分族，`“…「仓库一览」` 的 」 会提前闭合外层
 *  引文，引文后半泄漏进标题（真机实锤「标题显示异常」）。各族独立配对 =
 *  天然嵌套容忍（maskQuoted / cards.ts 的 quotedSpansOf / maskTitleQuotes
 *  三处共用）。
 *  单引号族（2026-11-02 collector_7f610be5 用户实锤「引号和反引号包裹内的
 *  链接不要提取到卡片上」——单引号对 'https://…' 此前完全不在映射里漏掩
 *  被提成链接行）：加入配对，但带撇号防误判——don't/it's 这类英文缩写的
 *  撇号前后邻都是拉丁字母，不是引号；见 quoteOpensAt/quoteClosesAt。 */
export const QUOTE_CLOSE_OF: Record<string, string> = {
  "“": "”",
  "「": "」",
  "『": "』",
  '"': '"',
  "'": "'",
};

/** 单引号撇号判定：拉丁字母前邻（don'|t）当开引号、拉丁字母后邻（i|t's 闭位）
 *  当闭引号都是缩写撇号形态，不是引号。汉字/数字/空白/标点邻接照常配对
 *  （中文语境 '链接' / '中文' 单引号引用是真引号）。 */
const isLatinLetter = (c: string | undefined) => !!c && /[A-Za-z]/.test(c);

/** 该位置的引号字符能否当「开引号」（单引号族需前邻非拉丁字母）。 */
export const quoteOpensAt = (chars: string[], i: number): boolean =>
  chars[i] !== "'" || !isLatinLetter(chars[i - 1]);

/** open 态下该位置的闭引号字符能否真正闭合（单引号族需后邻非拉丁字母——
 *  it's 的 ' 后邻是 s，是缩写不是闭引号，跳过继续等真正的闭）。 */
export const quoteClosesAt = (chars: string[], i: number): boolean =>
  chars[i] !== "'" || !isLatinLetter(chars[i + 1]);

export function maskQuoted(text: string): string {
  const chars = Array.from(text);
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
      for (let j = open; j <= i; j++) chars[j] = " ";
      open = -1;
    }
    // open 态下其他族的引号（开或闭）一律视为普通字符
  }
  return chars.join("");
}

/** markdown 链接掩蔽（2026-11-22 collector_cf790279 用户实锤「拖文件进 quick
 * 窗，文件名里的日期被识别为提醒」）：`[label](href)` 的 label 是引用物的
 * 名字（附件=文件名），不是用户的时间表达——整段（含语法与 href）等长换
 * 空格（偏移对位同 maskQuoted）。图片形态 `![alt](url)` 的 `!` 落在 span 外
 * 残留，孤立叹号不影响时间识别；label 含 `]`/换行、href 含 `)`/换行的不完
 * 整形态不吞（与未闭合引号同精神）。消费方 when-parse 的 matchWhen（掩蔽在
 * 它内部做，保存与 quick 装饰两层单点生效）；装饰层 doc 形态链接是 mark、
 * 无 `[]()` 语法——quick-when 的 scanWhenToken 跳过 link mark 文本，同口径。 */
export function maskMdLinks(text: string): string {
  if (!text.includes("](")) return text;
  return text.replace(/\[[^\]\n]*\]\([^)\n]*\)/g, (m) => " ".repeat(m.length));
}

/** URL 扫描（2026-10-23 任务一）——与 cards.ts 的 URL_RE **同口径**（http(s)
 *  全式 + localhost/127.0.0.1 带端口 + 可选 path/query/fragment，空白/括号/
 *  方括号/全角/**汉字本体**收尾——㐀-鿿 = U+3400-9FFF，主会话实测补：原排除
 *  集只排 CJK 标点/全角，「URL 直接连写中文」会把「…/a明天下午 3 点」的时段
 *  词和时间表达整段当 URL 尾部吃进，quick 窗 when 掩蔽丢正文；cards 的
 *  URL_RE 同日同修），**两处需同步改**；不直接 import cards：cards 已 import
 *  when-parse 的 dueOf，when-parse → cards 会成环，正则在此复制一份。全局
 *  版（g）供掩蔽逐段命中。序列化转义形态（`_` → `\_`）天然兼容——`\` 与
 *  `_` 都不在排除集内，URL 整体照常命中，掩蔽对 textContent 与 markdown
 *  两种形态都成立。 */
const URL_SCAN =
  /(?:https?:\/\/[^\s<>()\[\]　-〿㐀-鿿＀-￯]+)|(?:localhost|127\.0\.0\.1):\d{1,5}(?:[\/?#][^\s<>()\[\]　-〿㐀-鿿＀-￯]*)?/gi;

/** 裸 URL 掩蔽（2026-10-23 用户实锤 zXyQeg7E「URL 里的日期/时间不要识别」）：
 *  URL 里的 `2026-08-20`、`10-07` 是路径/参数语义，不是本条目的时间——等长
 *  换空格（与 maskQuoted 同协议：偏移与原文对位，调用方拿命中区间直接映射
 *  原文位置）。消费方 when-parse 的 matchWhen（掩蔽在它内部做，quick 装饰
 *  与保存路径两层单点生效）。 */
export function maskUrls(text: string): string {
  if (!text.includes("://") && !text.includes("localhost:") && !text.includes("127.0.0.1:")) return text;
  return text.replace(URL_SCAN, (m) => " ".repeat(m.length));
}

/** 行内 code span 掩蔽（2026-10-23 U4l8zYuh「行内 code 内的 `/`、`+`、`、`
 *  不触发归类或新建」）：触发符是代码语义——含定界反引号在内等长换空格
 *  （偏移对位同 maskQuoted）；fence 行已由 stripFenceLines 行级剔除在先。
 *  定界符两形态（2026-10-25 collector_a3b30aee 实锤 `` \`ssh …127.0.0.1:27883
 *  …\` `` 漏掩、firstUrl 把 span 里的裸本地地址提成卡片链接行）：裸 `` ` ``
 *  对与转义对 `` \`…\` `` 都算（与 CODE_SPAN_CMD 同口径）；两端同形态配对，
 *  对侧形态的反引号是内容。未闭合不吞；不跨行；装饰层（scanCatTokens）
 *  同口径。 */
export function maskInlineCode(text: string, swallowOpen = false): string {
  if (!text.includes("`")) return text;
  return text
    .split("\n")
    .map((ln) => {
      const chars = ln.split("");
      let open = -1, openEsc = false; // 开定界符起始位（转义含前导 \）及其形态
      for (let i = 0; i < ln.length; i++) {
        if (ln[i] !== "`") continue;
        // 前导连续反斜杠数：偶 = 反引号本尊（裸），奇 = \` 的后半
        let bs = 0; for (let j = i - 1; j >= 0 && ln[j] === "\\"; j--) bs++;
        const esc = bs % 2 === 1;
        if (open < 0) { open = esc ? i - 1 : i; openEsc = esc; }
        else if (esc === openEsc) {
          for (let j = open; j <= i; j++) chars[j] = " ";
          open = -1;
        } // 对侧形态 = code 内容字符，跳过
      }
      // swallowOpen（2026-10-27 collector_69e5737b「反引号内的 @ 不要触发」）：
      // 未闭合的开反引号到行尾也掩蔽——@提及专用：打字中途 `` `@f ``（闭合
      // 还没敲）与未闭合残留都不弹建议/「新建 Agent」提示（反引号后 = 在写
      // code 的预判）。触发符（/ 分类）场景维持默认不吞（吞掉正常输入更糟）。
      if (swallowOpen && open >= 0)
        for (let j = open; j < ln.length; j++) chars[j] = " ";
      return chars.join("");
    })
    .join("\n");
}
