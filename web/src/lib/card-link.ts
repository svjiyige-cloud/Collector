/**
 * 卡片链接行提取（2026-11-14 从 cards.ts 拆出——行数守卫；cards.ts re-export
 * firstUrl 保持既有调用方 import 路径不变）。
 *
 * 链接行只收「标题区」的链接（2026-11-14 collector_56721fae 用户定案「条目
 * 里边的链接不应该提到卡片上。只有出现在标题和标题下灰字，用链接占位省略
 * 时，才需要在灰字下渲染链接」）：firstUrl 扫的是**全文**（素材层），住没住
 * 进标题区由 headLinkLine（标题侧：标题源行及其上方被让位的链接独占行）+
 * cards.ts 的 titleZoneLink（灰字侧：标题剩余/摘要可见段的 [链接] 占位）把关
 * ——正文深处（摘要可见窗之外）的 URL 是内容本身，不上卡片提行。
 */
import { effectiveBodyLines, maskInlineCode, maskQuoted, quoteLines, stripFences } from "@/lib/quick-parse";
import { stripInlineLinks, stripPathTokens } from "@/lib/path-link-strip";
import { stripKeyTokens } from "@/lib/card-secret";
import { attachmentUrlsOf } from "@/lib/card-attachments";

// 裸 URL 提取（首个；中文标点/空白/成对括号不算 URL 字符，尾部英文标点收尾剥掉；
// `[]` 也不算——markdown 链接 [url](url) 形态否则会把 `]` 吃进提取结果）。
// 2026-10-14 扩裸本地开发地址（用户需求「127.0.0.1 这样的地址提取为链接放
// 卡片上」）：localhost / 127.0.0.1 **必须带端口**才认（裸单词「localhost」
// 无链接语义，也防普通句子误报）——线上地址仍要求 http(s):// 前缀（裸域名
// 误报面大）。提取后统一归一补 http:// 前缀（见 firstUrl），显示层照旧剥前缀。
// ⚠️ 排除集必须含汉字本体（㐀-鿿 = U+3400-9FFF，2026-10-23 补）：此前只排
// CJK 标点/全角，「URL 直接连写中文」会把「…/a明天下午」整段当 URL 尾部吃
// 进（quick 窗 when 掩蔽实锤：正文时间表达被吞）。quick-parse 的 URL_SCAN
// 同口径复制，两处需同步改。
const URL_RE =
  /(?:https?:\/\/[^\s<>()\[\]　-〿㐀-鿿＀-￯]+)|(?:localhost|127\.0\.0\.1):\d{1,5}(?:[\/?#][^\s<>()\[\]　-〿㐀-鿿＀-￯]*)?/i;

export { URL_RE };

/** 卡片链接行素材：取第一个**非图片、非附件**的 URL——图片 URL 已由首图
 *  渲染、附件（`[文件名](…/files/…)`）有纸夹行（2026-11-14 collector_56721fae
 *  起 markdown 壳里的存储 URL 整体排除，不再被当普通链接提行），再显示裸
 *  链接是冗余（用户反馈）。引号内的 URL 不提取（2026-10-12 起：引用原文里
 *  的地址是被引语义的一部分——maskQuoted 等长掩蔽后扫）。
 *  行内 code span 内的 URL **回退提取**（2026-11-07 collector_dce3716c 用户
 *  定案「可以提取行内代码块的链接」——example-member 实锤 `` `https://…` `` 在标题
 *  里被剥除后链接「凭空消失」：span 内链接也做成卡片链接行 + 标题占位，
 *  掩蔽外正文链接优先于 span 内）。 */
export const firstUrl = (body: string | null | undefined): string | undefined => {
  const noFence = stripFences(body ?? "");
  const b = maskInlineCode(maskQuoted(noFence));
  const imgUrls = new Set(
    [...b.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/g)].map(
      (m) => m[1]
    )
  );
  const attachUrls = attachmentUrlsOf(noFence);
  // 裸本地地址归一补协议（打开/复制/new URL 直接可用；显示层剥前缀不受影响）
  const norm = (raw: string) => (/^https?:\/\//.test(raw) ? raw : `http://${raw}`);
  for (const m of b.matchAll(new RegExp(URL_RE.source, "gi"))) {
    const raw = m[0]?.replace(/[.,;:!?]+$/, "");
    const u = raw ? norm(raw) : raw;
    if (u && !imgUrls.has(u) && !attachUrls.has(u)) return u;
  }
  // 回退：code span 内首个 URL（在**引号掩蔽后、code span 未掩蔽**的文本上
  // 扫——引号里的 span 随引号一起被掩掉，双重包裹仍不提取）。span 形态与
  // card-command 的 CODE_SPAN_CMD 同款（反向引用保证开闭壳一致）
  for (const span of maskQuoted(noFence).matchAll(/(\\`|`)([^`\n]+)\1/g)) {
    const raw = (span[2] ?? "").match(new RegExp(URL_RE.source, "i"))?.[0];
    const u = raw ? norm(raw.replace(/[.,;:!?]+$/, "")) : "";
    if (u && !imgUrls.has(u) && !attachUrls.has(u)) return u;
  }
  return undefined;
};

/** 链接行「标题侧」判定（titleZoneLink 的组成，2026-11-14 collector_56721fae）：
 *  标题源行**或其上方被让位的行**（链接独占行——firstMeaningfulLine 剥完
 *  无字跳过的行）里住着可提取链接 = 链接在标题区（句中占位形态 / 独占行
 *  让位形态，后者链接行是它唯一的卡片展示位，collector_4dccc42a）。行 URL
 *  判定复用 firstUrl（同掩蔽/同排除口径）；标题候选行的扫描与
 *  firstMeaningfulLine 同口径（引文行剔除、剥链接/路径/key 后无字不是标题）。
 *  显式标题的条目不走这里（标题来自 title 字段，body 首行属于灰字区——
 *  由 titleZoneLink 的灰字侧把关）。 */
export const headLinkLine = (body: string | null | undefined): boolean => {
  const lines = effectiveBodyLines(body ?? "");
  const quoted = quoteLines(lines);
  const plain = lines.filter((_, i) => !quoted[i]);
  // 全引文回退首行（firstMeaningfulLine 同口径——总得显示点什么）
  const walk = plain.length > 0 ? plain : lines.slice(0, 1);
  for (const line of walk) {
    if (firstUrl(line)) return true; // 本行有可提取链接（含标题源行句中链接）
    if (stripKeyTokens(stripPathTokens(stripInlineLinks(line))).length > 0)
      return false; // 标题源行（无链接）——标题区到此为止
  }
  return false;
};
