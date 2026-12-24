/**
 * 保存序列化归一（markdown 出口纯函数，2026-11-07 行数守卫，自
 * lib/quick-parse.ts 拆出——「输入解析」与「序列化出口归一」分域，
 * 继 text-mask / cat-triggers / path-link-strip 后 quick-parse 第四次
 * 拆分；quick-parse 经 re-export 保持既有调用方 import 路径不变）。
 */

/** 保存序列化归一（2026-10-08 用户实锤「本意是删掉查询参数再录入」）：
 *  编辑器里粘贴 URL 被 linkify 成 mark（文字=href），之后手动删掉文字里的
 *  查询参数**只改可见文字**——link mark 的 href 原样残留，存成
 *  `[短url](长url?参数)`。保存出口把「链接文字本身是 URL 且 href 是它加
 *  query/fragment 变体」的链接退化为裸 URL 文本，存进去的就是用户看到的
 *  短链接（编辑往返/复制出去也不再冒出没删干净的长 href）。
 *  2026-10-12 扩展：linkify 还会把「像域名的裸词」（如 Update.download）
 *  自动补协议存成 `[Update.download](http://Update.download)`（用户实锤
 *  「好像被识别为链接了，有问题」）——href 剥掉协议后与文字相同 =
 *  linkify 补全形态（用户手打不出这种自嵌链接），同样退化成裸文本。
 *  2026-11-14 扩展：tiptap-markdown 对「文字==URL 的链接」序列化成
 *  autolink 尖括号形态 `<https://…>` 存储（collector_c89ab71a 用户实锤
 *  「复制下来的链接两边会带上尖括号」）——渲染层 remark 能解析回链接，
 *  但存储/复制/MCP 读到的都是带 `<>` 的脏形态。剥掉尖括号存裸 URL：
 *  渲染语义不变（linkify 照样链接化），`<` 前是字母数字/反引号（行内
 *  code 字面 `<url>`）的不动。 */
export const normalizeLinkMd = (md: string): string =>
  unescapeTextEntities(md)
    .replace(/(^|[^`\\\w])<(https?:\/\/[^>\s]+)>/g, "$1$2")
    .replace(
      /\[([^\]\s]+)\]\((https?:\/\/[^)\s]+)\)/g,
      (full, text: string, href: string) => {
        // 归一可比形态：剥协议 + 去尾斜杠（两侧同口径）
        const bare = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/+$/, "");
        const t = bare(text);
        const b = bare(href);
        // 文字与 href 的差异仅来自链接化/删参数的机械加工即退化：自嵌
        //（含双带协议）、linkify 协议补全、query/fragment 变体（含无协议文字）
        if (b === t || b.startsWith(t + "?") || b.startsWith(t + "#")) return text;
        return full;
      }
    )
    // linkify 吞尾形态（2026-11-07 collector_f1f3cd75「链接划线把中文逗号和后
    // 边内容也包含进去」）：编辑器里 linkify 出的链接占位处继续输入中文会继承
    // link mark（中文无空格断开），存成 `[html.to.design，还有一些…](http://
    // html.to.design)`——label 以 URL 裸形态开头、紧跟非 ASCII 尾巴。保存出口
    // 拆回 `[html.to.design](http://html.to.design)，还有一些…`：链接只包住
    // URL，尾巴还原为正文（显示层 remarkTrimAutolinkCjk 同口径兜底存量）。
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      (full, label: string, href: string) => {
        const bare = href.replace(/^https?:\/\//, "").replace(/\/+$/, "");
        const form = label.startsWith(href)
          ? href
          : bare && label.startsWith(bare)
            ? bare
            : "";
        if (!form) return full;
        const tail = label.slice(form.length);
        // URL 后接空格是作者显式写的 label，不动；紧跟非 ASCII 才算吞尾
        if (!tail || !/[^\x00-\x7F]/.test(tail[0] ?? "")) return full;
        return `[${form}](${href})${tail}`;
      }
    );

/** 复制出口链接拍平（2026-11-20 collector_92a15239 用户需求「quick 窗直接
 *  选中 copy，不要把链接的 md 格式复制下来」「命令就应该是纯命令」）：quick
 *  窗编辑器选中复制的 text/plain 走 md 序列化（transformCopiedText 语义），
 *  链接 mark 序列化成 `[text](href)` 源码——粘贴到终端/纯文本目标命令就废
 *  了。复制出口把链接拍平成显示文本（所见即所得）；fence 与行内 code 里的
 *  字面 `[text](url)` 是代码不动。只用于复制出口——保存出口不拍（md 往返
 *  无损，拍了丢 href）。 */
export const stripLinkMd = (md: string): string => {
  let fenceOn = false;
  return md
    .split("\n")
    .map((ln) => {
      if (/^\s*(?:```|~~~)/.test(ln)) {
        fenceOn = !fenceOn;
        return ln;
      }
      if (fenceOn) return ln;
      // 行内 code 段保护：按反引号切分，奇数下标是 code 内容
      const segs = ln.split("`");
      return segs
        .map((seg, i) => {
          if (i % 2 === 1) return seg;
          // ① `[text](href)` → text；② 文字==URL 的链接被序列化成尖括号
          // autolink `<https://…>`（tiptap-markdown 规格）——剥掉尖括号存裸
          // URL（`<` 前是字母数字的行内 code 字面 `<url>` 场景已被切分保护，
          // 这里同 normalizeLinkMd 的边界正则口径）
          return seg
            .replace(/\[([^\]]*)\]\([^)\s]*\)/g, "$1")
            .replace(/(^|[^\w])<(https?:\/\/[^>\s]+)>/g, "$1$2");
        })
        .join("`");
    })
    .join("\n");
};

/** 粘贴 HTML 链接拍平（2026-11-20 collector_92a15239「命令就应该是纯命令！
 *  不要解析成 md 链接」）：从网页复制安装命令贴进 quick 窗时，剪贴板
 *  text/html 里的 `<a href>` 被 ProseMirror 解析成 link mark，保存序列化成
 *  `[显示文本](真身URL)`——显示文本（前缀/文件名）与 href 拼不回可跑命令，
 *  「粘贴链接再改改就成 md 源码」的事故形态。粘贴入口把 <a> 拍平成其显示
 *  文本（浏览器 text/plain 复制同语义——前缀+文件名的拼接恰好是完整命
 *  令），quick 快录场景链接富文本没有保留价值（要存 URL 用户自己贴裸
 *  URL，渲染层 linkify 照样可点）。仅 quick 双窗粘贴用；保存的 md 链接
 *  （img-pending 附件占位等）不走这里不受影响。 */
export const flattenAnchorHtml = (html: string): string =>
  html.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1");

/** 编辑器裸域名自动转链守卫（2026-11-23 collector_ee02be1f「后边的文本怎么
 *  全跟着划线了」）：linkifyjs 的 fuzzy 匹配把紧邻裸域名的中文吞进 URL
 *  token（实测「整理CLAUDE.md我就是要…」→ token=「整理CLAUDE.md」、
 *  href=http://整理CLAUDE.md——IME 中文连打无空格是常态，`.md` 这类
 *  文件名后缀恰是真实 TLD），TipTap autolink 从段首挂 link mark，之后
 *  输入的文本**继承 mark**＝整段下划线。守卫（shouldAutoLink，入参是
 *  原始匹配文本而非补好 scheme 的 href）：自动转链只认显式 https?:// 或
 *  www. 前缀——裸域名（CLAUDE.md／example.file／中文+域名）一律不转；
 *  显式 [text](url)、<url>、粘贴与 img-pending 附件不受影响。配套：
 *  Markdown.configure 的 linkify 同步关（解析侧同源问题——召回/装载时
 *  裸域名/CJK 混串也会被 markdown-it linkify 吞成链接）。 */
export const shouldAutoLinkUrl = (raw: string): boolean =>
  /^(https?:\/\/|www\.)\S+$/i.test(raw.trim());

/** 待办列表紧凑化（2026-10-17）：tiptap-markdown 序列化 taskItem 项间出
 *  空行（loose list——TaskItem 的序列化规格直接 renderContent 无 tight
 *  处理，与 ListItem 不同族）——把「task 行 + 空行 + task 行」压成单换行
 *  （tight 形态）。段落与列表之间的空行不动（前行不是 task 行不命中，
 *  markdown 里段落接列表本就需要空行）。 */
export const normalizeTaskListMd = (md: string): string =>
  md.replace(/([-*+]\s+\[[ xX]\][^\n]*)\n+(?=\s*[-*+]\s+\[[ xX]\])/g, "$1\n");

/** HTML 实体还原（&lt;→<、&gt;→>，2026-10-16 用户实锤「条目进来 -> jev」
 *  存/显都成 -&gt;）：tiptap-markdown 的 text 节点序列化内置 escapeHTML——
 *  普通 text 的 < > 一律加工成实体（行内 code/fence 走原生序列化不受影响）。
 *  markdown 语义里实体本就解码（markdown-it 读回还原成 < >，编辑往返正常），
 *  但卡片标题/摘要走纯函数不渲染 markdown、存储值/MCP 读到的都是脏实体——
 *  序列化出口（normalizeLinkMd）与展示层（cards.ts unescapeMd）都还原。
 *  fence 行内原样保留（代码不走 text 序列化，实体是字面意图）。 */
export const unescapeTextEntities = (s: string): string => {
  if (!s.includes("&")) return s;
  let fenceOn = false;
  return s
    .split("\n")
    .map((ln) => {
      if (/^\s*(?:```|~~~)/.test(ln)) {
        fenceOn = !fenceOn;
        return ln;
      }
      return fenceOn ? ln : ln.replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    })
    .join("\n");
};
