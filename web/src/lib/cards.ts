import { currentLocale } from "@unified-service/i18n";
/**
 * 卡片展示纯函数族（2026-09-27 抽出）——主页卡片列表与导入弹窗预览共用。
 * 卡片渲染与原始输入解耦（产品原则）：这里的函数只做「一眼抓重点」的
 * 展示推导，不改数据；全链路对 null/undefined body 防御（脏数据不白屏）。
 */
import {
  effectiveBodyLines,
  firstMeaningfulLine,
  normalizeFences,
  PATH_TOKEN_RE,
  quoteLines,
  stripFenceLines,
  stripFences,
  stripInlineLinks,
  stripPathTokens,
  TAG_LINE,
  TAG_TOKEN,
} from "@/lib/quick-parse";
import { reportTimeText } from "@/lib/report-time";
import { isLongQuoteSpan, maskTitleQuotes, quotedSpansOf } from "@/lib/card-quotes";
import { LINK_PLACEHOLDER } from "@/lib/path-link-strip";
import { isSecretKeyLine, isSecretToken, stripKeyTokens } from "@/lib/card-secret";
import { dueOf } from "@/lib/when-parse";
import { cachedImgSize } from "@/lib/image-size-cache";
import { relayUrl } from "@/lib/relay";
import type { Item } from "@/lib/realtime";
import { firstCommand, ownLineCommand, stripFirstOwnLineCommand, titleLineBudgetW, unescapeMd } from "@/lib/card-command";
import { splitNoticeBody } from "@/lib/notice-body";
import { noticeFollowUpOf } from "@/lib/review-follow-up";
import { displayHeight } from "@/lib/card-display";
import { firstAttachment, titleSource } from "@/lib/card-attachments";
import { firstUrl as firstUrlOf, headLinkLine, URL_RE } from "@/lib/card-link";
import { translate, type Locale } from "@/i18n";
export { firstAttachment } from "@/lib/card-attachments";
export { firstUrl } from "@/lib/card-link";
// 调用方（item-card/card-blocks 等）从 cards import 的门面不变（2026-10-24
// 拆分到 card-command 的原样转发）
export { firstCommand, isKeybinding, titleSegments } from "@/lib/card-command";
// 密钥行门面（2026-11-03 拆 card-secret）：掩码形态供卡片灰字行渲染
export { maskKeyToken } from "@/lib/card-secret";

// 裸 URL 提取（URL_RE / firstUrl）已拆 `lib/card-link.ts`（2026-11-14 行数
// 守卫）；此处 re-export 保持调用方 import 路径不动。URL_RE 供 cleanInline
// 的占位替换共用（同一条正则两处语义一致）。

/** fence 归一已挪 quick-parse 共用（2026-10-20，quick 历史召回同用）：转义形态剥反斜杠，下游 fence 正则按裸形态匹配。 */

/** 首个 fence 代码块（2026-09-29 用户需求：卡片展示一小部分 + 轻量高亮）——lang + 原文；空块跳过。 */
export const firstFence = (
  body: string | null | undefined
): { lang: string; code: string } | undefined => {
  const m = normalizeFences(body ?? "").match(
    /(^|\n)[ \t]*(?:```|~~~)[ \t]*(\w*)[ \t]*\n([\s\S]*?)\n?[ \t]*(?:```|~~~)/
  );
  const code = m?.[3]?.trim();
  if (!code) return undefined;
  return { lang: m?.[2] ?? "", code };
};

// 行级 fence 块剔除（stripFenceLines）/块级剥除（stripFences）已挪至
// quick-parse 共用（2026-10-12 标签提取 / 2026-11-14 card-link 拆分）。

/** markdown 转义反转义（unescapeMd）已挪至 card-command（2026-10-24 拆分；此处 import，displayLine 等继续用）。 */

/** 成对强调标记剥除（2026-10-05）：`**粗体**`/`*斜体*` 直存的行（MCP add
 *  或编辑器 bold 序列化）在标题行露星号给用户（「**Fuse 排序是什么？**」）。
 *  CommonMark 口径：标记内侧贴空白不算强调（「3 * 4 * 5」不动）；`_` 形态
 *  不处理（snake_case 的下划线误伤风险 > 收益）。`***x***` 两轮剥成 x。 */
const stripEmphasis = (s: string) =>
  s
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, "$1")
    .replace(/\*(?=\S)([^\n]*?\S)\*/g, "$1");

/** 非 http scheme 的行内链接剥壳（2026-10-22 用户实锤「标题只显示 恢复...」）：
 *  quick-parse 的 stripInlineLinks 只认 https?:// 的 href——mailto:/tel: 这类
 *  链接的 `[文字](mailto:…)` 整段原样漏进标题：email + 链接壳 60+ 字符吃掉
 *  80 字截断预算与 line-clamp-1 的单行可视宽度，真正的说明文字被挤成省略号。
 *  标题出口补一刀留文字剥壳（quick-parse 属保存路径共享纯函数、展示口径不
 *  宜去动它）；与 excerpt 的行内链接剥壳对齐——那边本就剥任意 href。 */
const INLINE_LINK_SCHEME = /\[([^\]]*)\]\([a-z][a-z0-9+.\-]*:[^)\s]*\)/g;

/** 行文本展示清洗：再剥 hard-break 序列化残留——tiptap-markdown 把软/硬换行
 *  存成「`\` + 换行」，行文本里表现为尾随 `\`、摘要里被压空白后成「`\` + 空格」
 *  （用户实测「句前多一个反斜杠」的第二形态）。 */
export const displayLine = (s: string) => stripEmphasis(unescapeMd(s.replace(/\\+$/, "")));

/** 卡片摘要：URL 单独渲染成可点链接（见卡片 meta），摘要行不再重复裸 URL；
 *  代码块 fence 标记（```/~~~ 及语言标识，不限位置）与 <> 之类标记噪音不进摘要，
 *  代码内容保留纯文本；图片 markdown（![alt](url)，含 img-pending marker——
 *  alt 曾以「图片待同步」文案漏进摘要）整体剥掉 */
// 命令块/键帽判定一族（CODE_SPAN_CMD/isKeybinding/ownLineCommand/
// stripFirstOwnLineCommand/titleSegments/firstCommand）已挪至 card-command
// （2026-10-24 拆分——行数守卫），下方 re-export 保持调用方 import 路径不动。

/** 摘要片段：quote = 来自 markdown 引用行（`> …`），渲染层套引用样式
 *  （2026-10-27 collector_b51030ed）。 */
export type ExcerptPart = { text: string; quote: boolean };

/** 链接占位哨兵（2026-11-10 collector_7fbb90e8「标题下的灰字里边的链接
 *  咋没了？可以用链接占位嘛」）：摘要剥链接换 [链接] 占位而非剥空——但
 * cleanInline 末段的标记剥除会吃掉方括号，哨兵（\u0000 正文不可能出现）
 * 先顶位、链路跑完在出口还原成 LINK_PLACEHOLDER 字样（与标题层占位同款
 * 文本，渲染层 ExcerptText 再给键帽特殊显示）。 */
const LINK_PH = "\u0000L\u0000";

/** 摘要行内清洗（2026-10-27 从 excerpt 抽出行级复用——引用行要按行分段）：
 *  剥图片 markdown、fence 标记、链接壳、行内标记字符；链接（尖括号自动
 *  链接/裸 URL）换 [链接] 占位（2026-11-10 collector_7fbb90e8：链接行只收
 *  引号外首个 URL，引号内（原话块）与次序靠后的 URL 此前被剥空「凭空
 *  消失」——占位标记句中位置，点开条目见真身）。不压空白、不截断（总预算
 *  在 partsText 里按块累计）。 */
const cleanInline = (s: string) =>
  s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/(?:```+|~~~+)[^\n]*/g, " ")
    .replace(/<>\S*/g, " ") // <>txt：fence 的替代写法，标记连同语言标识整体删
    // 行内链接剥壳留文字（2026-10-08 用户实锤「链接重复显示在描述里」）：
    // href 裹在 () 里，URL 剥除的排除集含括号删不到；等标记清理删掉 ()
    // 后 URL 已裸露但剥除早已跑过——[url](url) 形态的 href 整条漏进摘要。
    // 文字部分保留（[说明文字](url) 的文字是摘要语义），是 URL 会被下条换占位
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    // 尖括号自动链接 <url>（2026-10-16 用户实锤「卡片上渲染出 <>」）：整对
    // 连壳换占位（collector_7fbb90e8 起换占位不剥空）；<+/>+ 容忍多层包裹
    //（quick 输入 <<url>> 实锤：单层口径只吃内层，外层 <> 残留进摘要），
    // 先于下条跑（<url> 形态 URL_RE 从 https 处起匹配，换完剩 <> 壳）
    .replace(/<+(?:https?:\/\/|localhost:\d{1,5}|127\.0\.0\.1:\d{1,5})[^>\s]*>+/g, LINK_PH)
    // 裸 URL 全部换占位（此前无 g 只删首个 + 剥空）：URL 走卡片专门的
    // 链接行，摘要不重复 URL 本体——占位标位（2026-11-10 collector_7fbb90e8）
    .replace(new RegExp(URL_RE.source, "gi"), LINK_PH)
    // 本地路径保持剥空（2026-10-21 用户实锤「路径不应当作为标题」）：路径有
    // 卡片专门的路径行展示位（无「路径占位」诉求，不动）
    .replace(new RegExp(PATH_RE.source, "g"), " ")
    // <> 不删（2026-10-16）：`-&gt;` 实体还原后的 `->` 是正文语义（用户实锤
    // 摘要箭头被吃）；尖括号噪音已有前置专门剥除（<url> 自动链接 / <>txt
    // fence 替代写法 / 链接壳），`<div>` 之类残留保留原样比删掉更忠实
    .replace(/[#*`!\[\]()]/g, "")
    // 哨兵还原（标记剥除已跑完，方括号安全着陆）
    .replace(new RegExp(LINK_PH, "g"), LINK_PLACEHOLDER);

/** markdown 引用行前缀（`> ` / 嵌套 `>> `，行首允许 ≤3 空格缩进）。
 *  2026-10-27 collector_b51030ed 用户需求「右箭头的引用在摘要那边要渲染成
 *  对应的样式，不要显示成原始符号」——前缀剥掉、行标记为 quote 供渲染层
 *  套引用样式（左竖线 + 弱化色）。 */
const QUOTE_PREFIX = /^\s{0,3}(?:>\s?)+/;

/** 摘要分段（2026-10-27）：正文行 → {text, quote} 块序列。连续同类行
 *  合并成一段（摘要保持紧凑）；行选择（标题源行/标签行/fence 剔除）在
 *  调用方完成。 */
const excerptPartsOf = (body: string): ExcerptPart[] => {
  const src = unescapeMd(stripFirstOwnLineCommand(body))
    // hard-break 残留（`\` + 空白）先剥（原 excerpt 同款，2026-09-28）
    .replace(/\\(?=\s)/g, " ");
  const parts: ExcerptPart[] = [];
  for (const raw of src.split("\n")) {
    const quote = QUOTE_PREFIX.test(raw);
    const text = cleanInline(raw.replace(QUOTE_PREFIX, ""))
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    // 占位独占行 = 纯链接行（2026-11-10 collector_7fbb90e8，与标题层
    // collector_4dccc42a「链接独占行不要占位」同语义）：剥掉占位后无字 =
    // 链接不嵌在句中，占位没有「标记句中位置」的语义，独占成行是纯噪音
    //（链接行/书签头已有专门展示位）——整行让位
    if (text.split(LINK_PLACEHOLDER).join("").trim() === "") continue;
    const last = parts[parts.length - 1];
    if (last && last.quote === quote) last.text += ` ${text}`;
    else parts.push({ text, quote });
  }
  return parts;
};

/** 分段拼回纯文本（原 excerpt 出口口径：块间空格连接 + 120 字总预算）。 */
const partsText = (parts: ExcerptPart[]): string => {
  let total = 0;
  const out: string[] = [];
  for (const p of parts) {
    const remain = 120 - total;
    if (remain <= 0) break;
    const t = p.text.slice(0, remain);
    out.push(t);
    total += t.length + 1; // 块间分隔空格
  }
  return out.join(" ");
};

/** 展示层卡片标题（不改数据）：title（恒纯文字）优先；无标题时取 body
 *  第一个有文字的行——「上图下文无标题」的记录在卡片上文字渲染成标题、
 *  图显示在标题下方，点开编辑仍是原始输入。标题源行里的**独占行**命令
 *  span 已提升为命令块（firstCommand），从标题里剥掉只留剩余文字；句中
 *  夹杂的命令 span（2026-10-24 独占行口径）与快捷键 span 保留
 *  （titleSegments 行内渲染成键帽样式）。
 *  标题剥 tag token（2026-10-14 用户实锤「这标签咋还进标题了」）：quick
 *  记录无 heading → 存储 title 空 → 展示回退 body 首行，`#tag` 带进标题。
 *  展示层剥除**含引号内**——与 parseInput 存储层的「引号内不剥防丢字」
 *  不同口径：这里不丢信息（tags 有独立展示位、body 原文不动），只保证
 *  标题干净。 */
/** 标题截断预算：无 title 条目取 body 首行做标题的 80 字上限——cardTitle
 *  截断与单行长文剩余（cardTitleRest，collector_3e2bb178）共用同一常量，
 *  两段文本按同一刀切开、衔接处不重复不缺字。 */
const TITLE_MAX = 80;

/** 单行长文形态的一行视觉预算（cjkWidth 单位：CJK=2/拉丁=1）：标题元素
 *  是 line-clamp-1（item-card），预算必须 ≤ **实际一行能力**，否则 CSS 再
 *  截一刀、两刀之间的字既不在标题也不在灰字（2026-10-25 collector_ff30a8e6
 *  实锤：预算 40（20 字）> 桌面两列窄列 ~15.7 字 → line-clamp 吞掉中间
 *  「，不要全部」，灰字从 JS 刀口接「挤到同一段里边！」——中间六字蒸发）。
 *  取值（单一来源 = card-command 的 titleLineBudgetW，命令块「放得下」
 *  判定同口径；注释见彼处）：
 *  - 移动端单列全宽一行能力 ~17.5 字（360 视口 - main px-4 - 卡片 px-6 →
 *    280px），28（14 字）余量过大——标题提前收刀、灰字提前接管，标题行
 *    右侧常年留白；放宽到 32（16 字，仍留 1.5 字余量）。
 *  - 桌面 640-1024 两列窄列（列宽 ≈284px - 卡片 padding 48 ≈ 15.7 个 16px
 *    汉字）是硬顶，维持 28。
 *  - LinkHead（书签头）标题区被 logo 让位 ~52px（≈3.25 字）更窄，不吃分端
 *    放宽、恒用 28（消费方 item-card 经 cardTitle/cardTitleRest 的 w 参数
 *    显式传）。宽列少填几字由灰字接住（clamp-2），孤儿碎片/丢字不可接受。 */
const titleOneLineW = titleLineBudgetW;

/** 刀口收尾标点集（2026-10-24 collector_e12d6ffa）：闭合标点无独立语义、
 *  依附前词收尾——并入标题侧（与拉丁词回退同一条「标题止于完整边界」
 *  原则）。⚠️ 只收**闭合**标点；开引号/开括号（（“「）属于后续文本不动。 */
const CUT_TAIL = new Set("，。、；：？！）】」』”’…~,.;:?!)]}".split(""));

/** 单行截断刀口（2026-10-24 collector_349309c5「cky」实锤：80 字刀口把
 *  「双 sticky」劈成 sti|cky，摘要行孤零零剩个尾巴）：刀口劈在拉丁词
 *  中间（两侧都是词字符）时回退到词首——整词让给 Rest，标题止于完整
 *  边界；中文无「词」概念逐字截断不受影响（相邻汉字不匹配 \w）。
 *  刀口后紧跟收尾标点（2026-10-24 collector_e12d6ffa 实锤：81 字单行被
 *  劈出 rest="。"——标题下摘要行孤零零一个句号）→ 标点并入标题，
 *  Rest 从正文词起头，两段拼回仍无缺字。 */
const titleCutAt = (full: string): number => {
  if (full.length <= TITLE_MAX) return full.length;
  let cut = TITLE_MAX;
  while (cut > 0 && /\w/.test(full[cut - 1] ?? "") && /\w/.test(full[cut] ?? "")) cut--;
  while (cut < full.length && CUT_TAIL.has(full[cut] ?? "")) cut++;
  return cut;
};

/** 宽度感知刀口（collector_b925b077 单行长文形态专用）：按 cjkWidth 累计
 *  到预算得初始刀口，再走 titleCutAt 同款边界规则（拉丁词不劈 + 闭合
 *  标点并入标题侧）——预算是「一行显示能力」不是字符数。 */
const titleCutAtWidth = (full: string, budgetW: number): number => {
  let w = 0;
  let i = 0;
  for (; i < full.length; i++) {
    w += full.charCodeAt(i) > 0x2e80 ? 2 : 1;
    if (w > budgetW) break;
  }
  if (i >= full.length) return full.length;
  let cut = i;
  while (cut > 0 && /\w/.test(full[cut - 1] ?? "") && /\w/.test(full[cut] ?? "")) cut--;
  while (cut < full.length && CUT_TAIL.has(full[cut] ?? "")) cut++;
  return cut;
};

/** 显示宽度（CJK=2 / 拉丁=1，码点迭代——emoji 等代理对算一个字形）。
 *  2026-11-02 起 export：已发送瀑布流的消息卡高度估算（estimateSentCardHeight）
 *  与本文件 estimateCardHeight 同口径复用，别再手抄一份宽度折算。 */
export const cjkWidth = (s: string) =>
  [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);

/** 极短剩余并回标题（collector_93e6c9fc 2026-10-25 用户定案「只有一个
 *  『请』字被分配到标题下显示的话，就不用显示那个字了，直接在标题那边
 *  省略」）：刀口之后只剩 1~2 个字时，灰字摘要行不值得单独成行（标题下
 *  孤零零一个字很扎眼）——刀口直接推到底，剩余并入标题，由 line-clamp-1
 *  自然省略。阈值按显示宽度：≤2 个汉字（4）并回，「请了」这类也算；三个
 *  汉字起仍算有语义的剩余照常进灰字。与 cardTitleRest 共用同一条刀口，
 *  两段仍不重复不缺字（并回时 Rest 为空串，高度估算同步归零）。 */
const SHORT_REST_W = 4;
const titleCutAtWidthOrAbsorb = (full: string, budgetW: number): number => {
  const cut = titleCutAtWidth(full, budgetW);
  if (cut >= full.length) return cut;
  return cjkWidth(full.slice(cut).trim()) <= SHORT_REST_W ? full.length : cut;
};

/** 无显式标题条目的标题源全文（TITLE_MAX 截断**前**，2026-10-24 从
 *  cardTitle 抽出共用）：完整首行上剥命令 span 再截断——先截断会把长命令
 *  后的剩余文字挤没（2026-09-28 实锤「代理稳」三字标题）；fence 块先剥
 *  （2026-10-04：代码块开头的条目标题取 fence 之后的首个文字行）；行内
 *  引号掩蔽（2026-10-22 UfR3v5OP + WPpjIeO4：>8 字长引文掩掉、剥空保留
 *  原行）；命令 span 剥除走独占行口径（2026-10-24，与 firstCommand 同
 *  判据）；mailto: 等非 http 链接剥壳留文字。 */
const fallbackTitleFull = (body: string | null | undefined): string => {
  const line = firstMeaningfulLine(stripFences(body ?? ""));
  const masked = maskTitleQuotes(line);
  const src = masked.trim() ? masked : line;
  const own = ownLineCommand(src);
  const stripped = (own ? src.slice(0, own.start) + src.slice(own.end) : src)
    .replace(QUOTE_PREFIX, "") // 引用行首 `>` 不显示成原始符号（2026-10-27）
    .replace(INLINE_LINK_SCHEME, "$1")
    .trim();
  return stripTagTokens(displayLine(stripped));
};

/** 单行长文形态判定（cardTitle/cardTitleRest 共用刀口的依据）：无显式
 *  title、body 无换行、非待办列表——首行即全文，标题 line-clamp-1 装不下
 *  的剩余进灰字。多行形态不适用（首行后内容走 cardExcerpt）。 */
export const isSingleLineBody = (item: Pick<Item, "title" | "body">): boolean =>
  cardExtractOf(item).singleLine();

// ── per-item 提取缓存（2026-11-24 logo 菜单切换视图耗时实测）──
// 视图切换 = 全卡片 mount：每张卡渲染要跑 cardTitle（×2——titleText 与
// LinkHead 分支）+ cardTitleRest + cardExcerptParts + isSingleLineBody +
// singleLineTitleSource，内部各自独立跑 firstMeaningfulLine/引号掩蔽/
// fence 剥除/excerptSource 全套文本分析——同一 item 一轮渲染重复算 3-5 遍
// （trace 实测 63 卡 mount maskQuoted ~18ms + 全链放大）。这里按 item 引用
// 建惰性字段缓存：SDK stabilizeItems/不可变更新保证「内容变必换引用」，
// 引用稳定 = 结果恒定（纯函数只读 title/body），缓存零陈旧风险。调用方
// 传字面临时对象的场景只是 miss（行为不变），热路径（卡片渲染/池过滤）
// 全部传稳定引用。世代不需要——没有跨 item 的可变依赖。
interface CardExtract {
  /** item.title 展示口径（空 title = 空串）。 */
  displayTitle(): string;
  /** 标题源全文（titleSource + fallbackTitleFull）。 */
  titleFull(): string;
  /** 单行长文形态。 */
  singleLine(): boolean;
  /** 首行 task 待办形态（标题让位）。 */
  taskFirst(): boolean;
  /** 纯列表形态（标题让位）。 */
  pureList(): boolean;
  /** 摘要分段（excerptSource + excerptPartsOf）。 */
  excerptParts(): ExcerptPart[];
}

function extractMemo<T>(fn: () => T): () => T {
  let has = false;
  let v: T;
  return () => {
    if (!has) {
      v = fn();
      has = true;
    }
    return v;
  };
}

const cardExtractCache = new WeakMap<object, CardExtract>();

const cardExtractOf = (item: Pick<Item, "title" | "body">): CardExtract => {
  const hit = cardExtractCache.get(item);
  if (hit) return hit;
  const ex: CardExtract = {
    displayTitle: extractMemo(() =>
      item.title?.trim() ? stripTagTokens(displayLine(item.title)) : ""
    ),
    titleFull: extractMemo(() => titleSource(item.body, fallbackTitleFull)),
    singleLine: extractMemo(() => {
      if (item.title?.trim()) return false;
      const raw = (item.body ?? "").trim();
      if (!raw || raw.includes("\n")) return false;
      return !/^\s*[-*+]\s+\[[ xX]\]/.test(firstMeaningfulLine(item.body ?? ""));
    }),
    taskFirst: extractMemo(() =>
      /^\s*[-*+]\s+\[[ xX]\]/.test(firstMeaningfulLine(item.body ?? ""))
    ),
    pureList: extractMemo(() => {
      if (item.title?.trim()) return false;
      const lines = effectiveBodyLines(item.body ?? "");
      return lines.length > 0 && lines.every((l) => LIST_ITEM_LINE.test(l));
    }),
    excerptParts: extractMemo(() => excerptPartsOf(excerptSource(item))),
  };
  cardExtractCache.set(item, ex);
  return ex;
};

/** 列表行（含有序/待办形态——待办 `- [ ]` 是列表行的子集）。 */
const LIST_ITEM_LINE = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** 纯列表形态（collector_33def8f9 2026-10-25）：有效内容行全部是列表行
 *  ——列表本体是主体（前 3 项走 listExcerpt 列表块），标题让位（对齐待办
 *  条目 2026-10-17 先例）；「说明文字 + 列表」不纯（说明行照常当标题）。 */
export const pureListBody = (item: Pick<Item, "title" | "body">): boolean =>
  cardExtractOf(item).pureList();

/** 单行长文形态的标题源全文（pretext 精确排版用，2026-10-27）：非单行形态
 *  返回空串。与 cardTitle/cardTitleRest 同源（titleSource + fallbackTitleFull），
 *  供卡片按真实字宽断行（lib/title-fit）后再决定标题/剩余切点。 */
export const singleLineTitleSource = (item: Pick<Item, "title" | "body">): string => {
  const ex = cardExtractOf(item);
  return ex.singleLine() ? ex.titleFull() : "";
};

/** w：单行形态刀口预算覆盖（默认分端 titleOneLineW——LinkHead 标题区被
 *  logo 让位更窄，item-card 传 28 恒窄档；与 cardTitleRest 同刀传入，
 *  两段衔接不重复不缺字）。 */
export const cardTitle = (item: Pick<Item, "title" | "body">, w?: number): string => {
  const ex = cardExtractOf(item);
  // title 也过 displayLine（2026-10-05）：MCP 直传的 title 可带 `**` 强调
  //  标记/转义，展示口径与 body 提取路径一致（「恒纯文字」的承诺）
  if (item.title?.trim()) return ex.displayTitle();
  // 待办条目（2026-10-17）：首行是 task 行时标题让位——待办列表本体是
  // 主体（全部项可打钩），首项文本不当标题（否则首项要么不可打钩、要么
  //  与列表第一行重复）
  if (ex.taskFirst()) return "";
  // 纯列表条目（2026-10-25）：列表本体是主体，标题让位（listExcerpt 的
  //  start 同步不跳首项——见彼处）
  if (ex.pureList()) return "";
  const full = ex.titleFull();
  // 单行长文形态：刀口对齐一行显示能力（collector_b925b077）——标题元素
  //  line-clamp-1，80 字预算与视觉能力脱节会造出「省略号吞字 + 灰字孤儿
  //  碎片」的错位拆分；一行预算与 cardTitleRest 同刀，衔接不重复不缺字
  //  （刀口后只剩 1~2 个字的极短剩余并回标题，见 titleCutAtWidthOrAbsorb）
  if (ex.singleLine())
    return full.slice(0, titleCutAtWidthOrAbsorb(full, w ?? titleOneLineW()));
  return full.slice(0, titleCutAt(full));
};

/** 通知与待阅标题共用，先沿用卡片的脱敏与纯文本规则。 */
export const reportTitle = (item: Pick<Item, "title" | "body">) => reportTimeText(cardTitle(item));

/** 单行长文剩余（collector_3e2bb178 2026-10-24 用户反馈「只有一句话且
 *  比较长、标题放不下的条目——剩余内容以灰色小字显示在标题下，最多两行」；
 *  2026-10-25 collector_b925b077 口径校正「拆的就有问题」：刀口从 80 字预算
 *  改为一行显示能力（与 cardTitle 同刀，标题视觉装不下的全部进灰字——
 *  clamp-2 封顶，孤儿碎片不再出现））：单行形态返回标题之后的剩余部分
 *  （与标题同源同加工）——卡片摘要位在 cardExcerpt 为空时用它兜底：
 *  单行条目首行整行做了标题，常规摘要必空。其余形态一律空串：有显式
 *  标题 / 多行条目（首行后的内容本就走 cardExcerpt）/ 待办列表。展示层
 *  纯函数，存储与保存路径不动。刀口后只剩 1~2 个字的极短剩余并回标题时
 *  返回空串（collector_93e6c9fc，见 titleCutAtWidthOrAbsorb）。 */
export const cardTitleRest = (item: Pick<Item, "title" | "body">, w?: number): string => {
  const ex = cardExtractOf(item);
  if (!ex.singleLine()) return "";
  const full = ex.titleFull();
  const rest = full.slice(titleCutAtWidthOrAbsorb(full, w ?? titleOneLineW()));
  return rest.trim() ? rest : "";
};

/** 标题展示层剥 tag token（含引号内）：`#tag` 是标签语义不是标题文字——
 *  剥后空格归并。存储/提取/编辑回填不动，仅卡片标题出口。 */
export const stripTagTokens = (line: string): string =>
  line.replace(TAG_TOKEN, "").replace(/\s+/g, " ").trim();

/** 标题引号术已拆 `lib/card-quotes.ts`（2026-10-25 行数守卫）：
 *  maskTitleQuotes/quotedSpansOf/isLongQuoteSpan 由彼处导入。 */

/** 摘要文本源：与展示标题去重——标题来自 body 提取时（title 空），摘要
 *  跳过标题源行（一图一文的记录不再「标题+摘要」重复显示同一段字）。
 *  cardExcerpt（纯文本出口）与 cardExcerptParts（分段出口）共用本函数，
 *  两出口行选择零漂移。返回时已滤掉纯标签行。 */
const excerptSource = (item: Pick<Item, "title" | "body">): string => {
  const raw = normalizeFences(item.body ?? "");
  // 纯标签行不进摘要（2026-09-29）：tags 有卡片 Badge 展示位，正文里的
  // `#tag` 行经标记清理只剩残缺文字（「账户卡片」）混进摘要——整行滤掉
  const noTagLines = (s: string) =>
    s.split("\n").filter((l) => !TAG_LINE.test(l.trim())).join("\n");
  // 纯 key 行不进摘要（2026-11-03）：掩码灰字行是 key 的唯一卡片展示位，
  // 两条出口（有无显式 title）都必须滤——明文不能从任何摘要出口漏出
  const noKeyLines = (s: string) =>
    s.split("\n").filter((l) => !isSecretKeyLine(l)).join("\n");
  // fence 内容不进摘要（2026-10-04 用户实锤「渲染了代码块视图、描述里又有
  // 代码块内容」重复）：卡片已由 FenceBlock 渲染代码预览，摘要剔除 fence 块
  if (item.title?.trim()) return noTagLines(noKeyLines(stripFenceLines(raw)));
  // 标题源行与 fallbackTitle/firstMeaningfulLine 同口径（2026-09-28 用户
  // 实锤「标题和摘要一样」：链接条目标题已跳过链接行取说明行，这里还在
  // 跳 body 首行（=URL 行）→ 摘要与标题重复）——图片行/纯链接行都跳过，
  // 按行索引删除（源行含图时 replace 串不中）
  const IMG_MD = /!\[[^\]]*\]\([^)]*\)/g;
  const URL_LINE = /^https?:\/\/\S+$/;
  const lines = stripFenceLines(raw).split("\n");
  const isSrc = (l: string) => {
    const t = l.replace(IMG_MD, "").trim();
    if (!t || URL_LINE.test(t) || TAG_LINE.test(t)) return false;
    // 与标题源同口径（2026-09-29）：行内链接剥后还有字才算标题源行；
    // 纯标签行同跳（标题跳过它取下一行——这里不跳会删错行，真标题行
    // 留在摘要里 → 「标题和摘要一样」复发）
    // 本地路径同行（2026-10-21）：纯路径行标题会让位给下一行，这里也必须
    // 不当标题源行（否则删的是路径行、真标题留在摘要里重复）
    // 密钥行同行（2026-11-03 collector_99b14c73）：纯 key 行标题让位掩码行，
    // 这里不当标题源行——它整行不进摘要（见下方 noKeyLines），否则明文漏出
    return stripKeyTokens(stripPathTokens(stripInlineLinks(t))).length > 0;
  };
  // 引文行不删（2026-09-29 引用+短评形态）：标题跳过它取后面的行，
  // 引文留在摘要里承担「描述」角色；全是引文时引文行退回标题源
  //（与 firstMeaningfulLine 回退同口径），照删防「标题=摘要」重复。
  // 2026-10-21：引文判定走 quoteLines（含跨行引文区）——整段被引的邮件
  // 标题取自引文外的短评，摘要跳过该短评行、保留引文正文
  const quoted = quoteLines(lines);
  let srcIdx = lines.findIndex((l, i) => !quoted[i] && isSrc(l));
  if (srcIdx < 0) srcIdx = lines.findIndex(isSrc);
  // 找不到标题源行（纯代码块条目）也**不再回退 raw**——fence 内容会整个
  // 漏进摘要，与代码块视图重复；用剔除后的行集（可能为空 = 无摘要）
  // 标题源行的长引文保留（2026-10-22 UfR3v5OP + collector_f9808a96）：
  // cardTitle 对长引文只取了引号外文字——整行删会把引文从卡片上抹掉（它
  // 只在这一行），换成被掩的长引文 span 原文降为摘要行（标题下）；短引文
  // span 留在标题里（≤8 字豁免），不重复进摘要。无长引文 span（普通标题源
  // 行/只有短引文）/ 剥空整行全被长引文（标题退回引文行的场景）保持整行删
  //（标题=摘要重复的既有去重不动）
  const srcLine = srcIdx >= 0 ? (lines[srcIdx] ?? "") : "";
  const srcKeep =
    maskTitleQuotes(srcLine).trim() && quotedSpansOf(srcLine).some(isLongQuoteSpan)
      ? quotedSpansOf(srcLine).filter(isLongQuoteSpan).join(" ")
      : "";
  const rest =
    srcIdx >= 0
      ? lines
          .map((l, i) => (i === srcIdx ? srcKeep : l))
          .filter((l, i) => i !== srcIdx || l !== "")
          .join("\n")
      : lines.join("\n");
  return noTagLines(noKeyLines(rest));
};

/** 卡片摘要分段（2026-10-27 collector_b51030ed）：markdown 引用行（`> …`）
 *  单独标记 quote，渲染层套引用样式（左竖线 + 弱化色）而不是露出原始
 *  `>` 符号；普通行照旧。单块非引用时渲染结果与原卡片一致（零视觉变化）。 */
export const cardExcerptParts = (item: Pick<Item, "title" | "body">): ExcerptPart[] =>
  cardExtractOf(item).excerptParts();

/** 卡片摘要（纯文本出口，notice/菜单/高度估算等消费）：与
 *  标题去重后的行集清洗成一段；引用行剥掉 `>` 前缀（不显示原始符号）。 */
export const cardExcerpt = (item: Pick<Item, "title" | "body">): string =>
  partsText(cardExcerptParts(item));

/** 卡片首图（body 的 markdown 图取第一张；含 img-pending marker——本地
 *  IndexedDB 有 blob 时直接渲染，不等上传完成）。 */
export const firstImage = (body: string | null | undefined) => {
  const b = body ?? "";
  return (
    b.match(/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/)?.[1] ??
    b.match(/!\[[^\]]*\]\((img-pending:[^)]+)\)/)?.[1]
  );
};

/** 卡片图片计数（2026-11-02 collector_219f7ab5 已发送消息卡直显首图）：
 *  body 的 markdown 图片总数（远程 URL + img-pending marker，口径同
 *  firstImage）——消息卡只显第一张，多图时右下「+N」角标提示还有几张
 *  （点开弹窗看完整原文）。 */
export const imageCountOf = (body: string | null | undefined): number => {
  const b = body ?? "";
  return (
    [...b.matchAll(/!\[[^\]]*\]\(https?:\/\/[^)]+\)/g)].length +
    [...b.matchAll(/!\[[^\]]*\]\(img-pending:[^)]+\)/g)].length
  );
};

/** 卡片链接行素材（标题区闸门版，2026-11-14 collector_56721fae 用户定案
 *  「条目里边的链接不应该提到卡片上。什么时候该提？只有出现在标题和标题
 *  下灰字，用链接占位省略时，才需要在灰字下渲染链接」）：firstUrl 扫全文
 *  拿素材，**住没住进标题区**在这里把关——
 *  - 标题侧（headLinkLine，lib/card-link）：标题源行句中的链接（占位形态）
 *    及其上方被让位的链接独占行（collector_4dccc42a 让位形态——链接行是
 *    它唯一的卡片展示位）；
 *  - 灰字侧：单行长文剩余（cardTitleRest）/ 摘要可见段（cardExcerpt，120
 *    字预算内）里可见的 [链接] 占位（collector_7fbb90e8 占位形态——灰字
 *    里被省略掉的链接在灰字下补真身）。
 *  两者都不命中 = 链接住在正文深处（摘要可见窗之外），是内容本身——不上
 *  卡片提行（点开条目原文照常可点）。书签头（linkCardOf，归类「链接」强制）
 *  不走本闸门：链接是主体，与位置无关。 */
export const titleZoneLink = (
  item: Pick<Item, "title" | "body">
): string | undefined => {
  const url = firstUrlOf(item.body);
  if (!url) return undefined;
  if (!item.title?.trim() && headLinkLine(item.body)) return url;
  return cardTitleRest(item).includes(LINK_PLACEHOLDER) ||
    cardExcerpt(item).includes(LINK_PLACEHOLDER)
    ? url
    : undefined;
};

/** 提取正文首个密钥 token（2026-11-03 collector_99b14c73「这种 key 要掩码，
 *  放到灰色小字」）：fence 外逐行扫（代码块里的串是代码语义），token 级
 *  判定见 lib/card-secret（已知前缀 / ≥32 裸串 / JWT，引号剥壳）。卡片用它
 *  渲染掩码灰字行——返回**原文 token**，掩码形态由 maskKeyToken 现算。 */
export const secretKeyOf = (
  body: string | null | undefined
): string | undefined => {
  const b = stripFences(body ?? "");
  for (const line of b.split("\n")) {
    for (const seg of line.split(/[\s"'`“”‘’「」『』]+/)) {
      if (seg && isSecretToken(seg)) return seg;
    }
  }
  return undefined;
};

/** 链接条目判定（2026-10-08 用户需求「链接条目专门渲染 + 站点 logo」）：
 *  链接是内容主体时卡片换书签式渲染。2026-10-13 加分类 gate（只有归类
 *  「链接」的条目走书签渲染）；2026-10-22 收口为**强制**（用户实锤「归属
 *  到链接分类的条目都要按特殊视图显示，左 logo 右标题和链接」）——归类
 *  「链接」= 用户已明确表达链接是主体，此前的形态结构验证（URL 独占行 /
 *  剩余 ≤2 行 40 字 / 无图无代码无列表）整体退役：带图带长说明的条目同样
 *  走书签头，图片/命令块/列表/摘要照常渲染在头下方（LinkHead 只替代
 *  「标题 + 链接行」两行，不吞内容）。唯一回退 = 条目确实无 URL（firstUrl
 *  取不到，没东西可当书签）→ 普通卡片。返回首个 URL 与 host。 */
export const linkCardOf = (
  item: Pick<Item, "title" | "body"> & { category?: string | null }
): { url: string; host: string } | undefined => {
  if (item.category !== "链接") return undefined; // 书签渲染只属于「链接」分类
  const url = firstUrlOf(item.body);
  if (!url) return undefined;
  try {
    return { url, host: new URL(url).host };
  } catch {
    return undefined;
  }
};

/** 本地路径 token（白名单前缀 + 至少两级，定义在 quick-parse 供标题/摘要
 *  剥除共用）。 */
const PATH_RE = PATH_TOKEN_RE;

/** 卡片/编辑器里的本地路径（2026-09-27 用户需求：路径渲染到卡片可点击，
 *  桌面端直接打开）。 */
export const firstPath = (body: string | null | undefined): string | undefined =>
  stripFences(body ?? "").match(PATH_RE)?.[0] ?? undefined;

/** 路径显示缩略：/Users/<name>/... 与 Windows 的 C:\Users\<name>\...
 *  都缩成 ~/...（home 语义直观）。 */
export const shortenPath = (p: string): string =>
  p.replace(/^\/Users\/[^/]+/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~");

/** 剥内联 emphasis 标记·复制出口口径（2026-11-12 collector_07026c6a「复制
 *  出来无序列表两边挂 **」）：复制给「可读文本」而非裸 md 源——`**粗体**` /
 *  `__粗体__` / `*斜体*` / `~~删除~~` 剥壳留内容（库内大量 Agent md 排版
 *  条目整列表包 `**`，粘贴到终端满屏星号）；`_斜体_` 不剥（snake_case/
 *  文件名误伤风险大于收益）；链接/图片/标题/列表结构保留。inline code
 *  span（`x`）内不剥（标记是字面内容）；fence 段由调用方分段天然跳过。
 *  与上方 stripEmphasis（标题行口径，2026-10-05）的关系：本版多 code span
 *  保护与 `__`/`~~`——标题口径久经线上，不并入改动。
 *  ⚠️ 必须在反转义**之前**跑：`\*\*` 是「字面星号」语义，反转义后就无法
 *  与真标记区分；先剥时 `\*\*` 里没有相邻星号对，天然不误伤。 */
const stripCopyEmphasis = (s: string): string =>
  s
    .split(/(`[^`\n]+`)/) // inline code span 原子化（标记是字面内容）
    .map((seg, j) =>
      j % 2
        ? seg
        : seg
            // 转义对原子化：`\*` 是「字面星号」语义，混进剥壳正则会被咬碎
            //（实测 `\*\*x\*\*` 曾被单星号规则吃成 `\x\`）
            .split(/(\\[\s\S])/)
            .map((t, k) =>
              k % 2
                ? t
                : t
                    // CommonMark 口径（同上方 stripEmphasis）：标记内侧贴
                    // 空白不算强调——「3 * 4 * 5」的乘号不动
                    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, "$1")
                    .replace(/__(?=\S)([^\n]*?\S)__/g, "$1")
                    .replace(/~~(?=\S)([^\n]*?\S)~~/g, "$1")
                    .replace(/\*(?=\S)([^\n]*?\S)\*/g, "$1"),
            )
            .join(""),
    )
    .join("");

/** 复制出口的 body 清洗（2026-09-28 用户需求「copy 不要反斜杠」）：markdown
 *  转义还原（\` → `、\\ → \）+ hard-break 残留（`\`+换行）还原成换行 +
 *  emphasis 标记剥壳（2026-11-12，见 stripEmphasis）；fence 代码块内原样
 *  保留（代码里的 `\` 是字面语义，反转义会破坏）。 */
export function copyableBody(body: string): string {
  return normalizeFences(body)
    .split(/(^```[^\n]*\n[\s\S]*?^```\s*$|^~~~[^\n]*\n[\s\S]*?^~~~\s*$)/m)
    .map((seg, i) =>
      i % 2
        ? seg
        : stripCopyEmphasis(seg)
            .replace(/\\\n/g, "\n")
            .replace(/\\([!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])/g, "$1")
            // 实体还原（同 unescapeMd，2026-10-16）：fence 段（上方 i%2 分支）
            // 原样保留，这里只处理文本段
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
    )
    .join("");
}

/** 卡片列表摘要（2026-09-27 用户需求）：正文开头（跳过标题源行）若是
 *  markdown 列表块——直接 `- ` 开头，或「说明行 + 紧跟列表」（「拍摄要点：」
 *  后接列表的典型笔记）——取前 3 项渲染成 ul；散在正文中段的列表不算。
 *  有序列表同享（2026-09-28 用户实锤「有序列表显示有问题」：`1. ` /
 *  `1) ` 开头的列举同样进列表摘要——展示层统一黑点，序号在摘要场景无伤
 *  大雅，存储与点开编辑保持原文不动）。 */
export function listExcerpt(
  item: Pick<Item, "title" | "body">
): { items: string[]; ordered: boolean } | null {
  const raw = item.body ?? "";
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  // 纯列表形态标题已让位（pureListBody，2026-10-25）——首项不跳；
  // 其余无标题形态首行仍由 cardTitle 展示，列表从第 2 项起
  const start = item.title?.trim() || pureListBody(item) ? 0 : 1;
  const rest = lines.slice(start);
  const isItem = (l: string) => /^([-*]|\d+[.)])\s+/.test(l);
  const i = rest.findIndex(isItem);
  if (i < 0 || i > 1) return null; // 无列表 / 前导说明超过 1 行（中段列表不认）
  // 有序列表保序展示（2026-09-28 用户定）：ordered 项**保留原序号文本**
  //（"1. 主动发现…"原样），渲染层不画黑点不缩进；无序照旧剥前缀画黑点
  const ordered = /^\d+[.)]\s+/.test(rest[i]!);
  const items: string[] = [];
  for (let j = i; j < rest.length && isItem(rest[j]!); j++) {
    items.push(
      ordered ? displayLine(rest[j]!) : displayLine(rest[j]!.replace(/^[-*]\s+/, ""))
    );
  }
  return items.length > 0 ? { items: items.slice(0, 3), ordered } : null;
}

// 列表和高度估算只读报告首段，避免把详情里的图片、代码等提升到卡片上。
export function reportCardContent<T extends { source?: string | null; body?: string | null }>(item: T): T {
  const body = item.body;
  if (!body || !isAgentSource(item.source) || !(body.includes("详情") || body.includes("<!--"))) return item;
  const { core } = splitNoticeBody(body);
  return core === body ? item : { ...item, body: core };
}

/** 卡片高度粗估（px，JS 分列瀑布流的最矮列分配用——量级对即可让各列底
 *  齐，渲染后实测轮兜底修正）：各行按行高估，图用缓存尺寸按列宽比例撑
 *  （无缓存给 minHeight 量级），中文按全角宽计（见 accounts-cards 教训：
 *  纯 length 计数会把中文长文低估近半，被低估的大卡轮流进「最矮」列）。 */
export const estimateCardHeight = (
  item: Pick<Item, "title" | "body" | "tags"> &
    Partial<Pick<Item, "metadata" | "category" | "shareToUid" | "source">>
): number => {
  let h = 116; // 卡片内边距、类型栏、时间操作栏及其间距
  // 追问只展示主题、问答和标签，背景里的代码、图片与清单都不占高度。
  const followUp = noticeFollowUpOf(item);
  if (followUp) {
    const lines = (s: string, max: number) => Math.min(max, Math.ceil(cjkWidth(s.slice(0, max * 40)) / 40));
    const note = item.metadata?.aiNote || followUp.answer;
    return 84 + lines(followUp.topic, 2) * 24 + lines(followUp.message, 2) * 22
      + (typeof note === "string" && note ? lines(note, 3) * 22 + 8 : 0)
      + (item.tags?.length ? 30 : 0);
  }
  item = reportCardContent(item);
  // 链接卡片（书签头：logo 行含标题 + 域名行）替代「标题 + 独立链接行」
  const link = linkCardOf(item);
  if (link) h += 56;
  else {
    if (cardTitle(item)) h += 28;
    if (titleZoneLink(item)) h += 18; // 链接行（标题区闸门口径，item-card 同源）
  }
  if (secretKeyOf(item.body)) h += 18; // 密钥掩码灰字行（2026-11-03）
  if (firstAttachment(item.body)) h += 18; // 附件行（纸夹 + 文件名，2026-11-14 补计）
  if (firstCommand(item.body)) h += 40; // 命令块（1-2 行 wrap 量级）
  if (firstFence(item.body)) h += 190; // fence 预览块（8 行截断 + 底注）
  const img = firstImage(item.body);
  if (img) {
    // 缓存 key 必须过 relayUrl（2026-10-06 实锤「生意分类列底差 300+」）：
    // rememberImgSize 记的是渲染 src（中转用户 = 改写后 IP 域），这里拿原始
    // api 域查 = 永远 miss → 图高全估 96px → estimate 系统性偏差 → fresh
    // 在假高度上重分、图片加载后再歪一轮。⚠️ 比例高必须 clamp 到卡片图
    // 封顶（CardImage 的 max-h-44=176px，object-cover 裁切）——竖长图按
    // 比例直算能到 800+，两张「假巨卡」占住前两列、矮卡全灌第三列
    const size = cachedImgSize(relayUrl(img));
    h += size ? Math.min((size[1] / size[0]) * 360, 176) + 16 : 96;
  }
  // 待办列表（2026-10-17，lib/task-list 同源粗检——不 import 防环）：渲染
  // 全部项（上限 30 行）替代摘要两行，行高 22 量级
  const taskCount = (item.body ?? "").split("\n").filter((l) =>
    /^\s*[-*+]\s+\[[ xX]\]/.test(l)
  ).length;
  const listCount = (item.body ?? "").split("\n").filter((l) => LIST_ITEM_LINE.test(l)).length;
  if (taskCount >= 1) h += Math.min(taskCount, 30) * 22 + 6;
  else if (pureListBody(item)) h += Math.min(listCount, 3) * 22 + 6; // 列表块（前 3 项）
  else {
    // 单行长文剩余兜底（collector_3e2bb178）：该形态摘要素显示标题截断后
    // 的剩余，高度口径与渲染同款（line-clamp-2 两行封顶）
    const excerptLen = cjkWidth(cardExcerpt(item) || cardTitleRest(item));
    h += Math.min(2, Math.ceil(excerptLen / 44)) * 22 + 8; // line-clamp-2
  }
  const tags = (item.tags ?? []).slice(0, 4);
  // 标签行存在即计一行（日期时间 badge 同排；无标签时 badge 独占一行也算）。
  // badge 对已发送条目不渲染（2026-10-30 collector_9b609c7e，item-card 同
  // 口径）——估算与渲染不一致会让瀑布流分列高度虚高一截
  h += tags.length || (dueOf(item.metadata) && !item.shareToUid) ? 22 : 0;
  // AI 排版槽位（2026-10-25 metadata.display：highlight/bullets）的净高度
  h += displayHeight(item.metadata);
  return h;
};

export function formatDate(ms?: number, locale: Locale = currentLocale(), now = Date.now()) {
  if (!ms) return "";
  const diff = now - ms;
  // 相对时间（i18n 分片 A）：zh 保留历史紧凑英文形态（字典里原样），en 同
  // 形态；一周外的兜底日期走 Intl（zh-CN / en-US）
  if (diff < 60000) return translate(locale, "time.now");
  if (diff < 3600000) return translate(locale, "time.minAgo", { n: Math.floor(diff / 60000) });
  if (diff < 86400000) return translate(locale, "time.hourAgo", { n: Math.floor(diff / 3600000) });
  if (diff < 604800000) return translate(locale, "time.dayAgo", { n: Math.floor(diff / 86400000) });
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

/** 来源短显（2026-09-28 用户需求「来源缩短」）：生成侧 quick-desktop 已改
 *  quick-pc，存量条目经此映射统一短显示（存储不动）。quick-android →
 *  quick-droid（同日：要与将来的 quick-ios 对齐又不失平台区分，「app」
 *  太泛）——生成侧同步改，映射兜存量。 */
const SOURCE_SHORT: Record<string, string> = {
  "quick-desktop": "quick-pc",
  "quick-android": "quick-droid",
};
export function shortenSource(s: string): string {
  return SOURCE_SHORT[s] ?? s;
}

/** 搜索分词（2026-10-30 collector_13b2acd4 用户需求「搜 Agent first 不仅
 *  要精确命中，还要模糊匹配、分词匹配」）：query 按空白切 token（小写化在
 *  调用方完成）——matchQ 的分词 AND 分支用。空白切分对中文无副作用（无空格
 *  query 整串就是一个 token，走整串精确分支行为不变）。 */
export function qTokensOf(q: string): string[] {
  return q.split(/\s+/).filter(Boolean);
}

/** Agent 来源标识与 AI 备注独立。人写渠道是封闭集合——quick-* 前缀
 *  （quick-pc/quick-droid/quick-voice/quick-overlay 及历史 quick-desktop/
 *  quick-android）、desktop/web/import；其余非空 source 一律视为 Agent 写入
 *  （agent: 前缀 / mcp / 裸 "agent" / 存量裸自报名如 "cchive-session"）。空
 *  source 保守不算（宁可漏标不误标）。
 *  ⚠️ 与 MCP src/project.ts 的同名函数保持同口径（两处同步改）。 */
export function isAgentSource(s: string | null | undefined): boolean {
  if (!s) return false;
  if (s.startsWith("agent:") || s === "mcp" || s === "agent") return true;
  if (s.startsWith("quick-")) return false;
  // "user" = 会话中用户口述、agent 代录（MCP user_spoken）——人写，无 Bot 徽标
  // "ios" = iPhone 端主编辑器（2026-10-25），quick-ios 走上面的 quick- 前缀
  return (
    s !== "desktop" && s !== "web" && s !== "ios" && s !== "import" && s !== "user"
  );
}

/** agent 写入的自报名（agent:cchive-session → "cchive-session"；plain
 *  "agent" → 空串；存量 "mcp" → "MCP"；存量裸自报名 → 原名）。Agent 写入
 *  标识（2026-10-13 用户需求「Agent 写的条目必须加以标识」）——卡片 Bot
 *  徽标 title 与来源详情共用。 */
export function agentSourceName(s: string | null | undefined): string {
  if (!s || !isAgentSource(s)) return "";
  if (s.startsWith("agent:")) return s.slice("agent:".length);
  if (s === "mcp") return "MCP";
  if (s === "agent") return "";
  return s;
}
