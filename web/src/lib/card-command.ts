// ─── 卡片命令块 / 键帽判定（2026-10-24 从 cards.ts 拆出——行数守卫 587→
//    ~480；语义零改动，cards re-export 保持调用方 import 路径不动）───
//    收拢一族：命令块提升（firstCommand——只认独占行）、独占行判据
//    （ownLineCommand）、快捷键组合判定（isKeybinding）、标题 code span
//    分段（titleSegments）、markdown 反转义（unescapeMd——命令文本提取
//    的伴生工具，cards 的 displayLine 也用）。
import { unescapeTextEntities } from "@/lib/quick-parse";
import { isTouch } from "@/lib/platform";

/** markdown 转义反转义（展示层专用，2026-09-28）：编辑器保存经 tiptap-markdown
 *  序列化，文本里的标记字符会带 `\` 转义存进 body（\` \[ \* …）——卡片展示
 *  不能把这些反斜杠露给用户（曾致「反引号前边多一个反斜杠」）。CommonMark
 *  可转义集 = ASCII 标点；`\\` 还原为字面反斜杠。
 *  2026-10-16 加实体还原（quick-parse 的 unescapeTextEntities，fence 内保留）：
 *  tiptap-markdown 的 text 序列化把 < > 存成 &lt;/&gt;——存量条目标题/摘要
 *  曾显示 -&gt;（用户实锤），此处兜底（新数据已被序列化出口修净）。 */
export const unescapeMd = (s: string) =>
  unescapeTextEntities(s).replace(/\\([!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])/g, "$1");

// 行内 code span 扫描形态（g 供 matchAll 逐 span 扫）：转义形态 \`...\`
// 与裸形态 `...`（反向引用保证两端一致）。多 token（含空白）才算命令——
// 单词 span（函数名/按键名）是正文语义，不提升。
const CODE_SPAN_CMD = /(\\`|`)([^`\n]+)\1/g;

/** 键名 token（快捷键组合判定用，2026-09-28）：修饰键/功能键/方向键/
 *  符号键/单字符键。`` `Shift + Enter` `` 这类 span 含空白但不是命令——
 *  firstCommand 须跳过、标题里保留并渲染成键帽样式。 */
const KEY_TOKEN =
  /^(?:⌘|⇧|⌥|⌃|⎋|Ctrl|Control|Cmd|Command|Meta|Super|Alt|Option|Opt|Shift|Enter|Return|Esc|Escape|Tab|Space|Delete|Backspace|Del|Ins|Insert|Home|End|PageUp|PageDown|PgUp|PgDn|Up|Down|Left|Right|↑|↓|←|→|F\d{1,2}|[A-Za-z0-9])$/;

/** 快捷键组合判定：span 内容按空白/`+` 拆开后全部是键名（`Shift + Enter`、
 *  `⌘ Space`、`Enter`）。`claude --resume x` 首词不是键名 → 命令。 */
export const isKeybinding = (s: string): boolean => {
  const parts = s.trim().split(/[\s+]+/).filter(Boolean);
  return parts.length > 0 && parts.every((p) => KEY_TOKEN.test(p));
};

/** code span 是否提升为命令块：多 token 且不是快捷键组合，且**够长**
 *  （2026-09-28 用户实锤 `` `View code` `` 这类短英文短语被误判成命令
 *  ——短的一般不是命令：真命令是程序名 + 参数/flag 的组合，长度门槛
 *  12 字符起步；被排除的短 span 留在正文渲染，误判时编辑条目去掉
 *  反引号即可人工纠正）。 */
const isCommandSpan = (c: string) =>
  c.trim().length >= 12 && /\s/.test(c.trim()) && !isKeybinding(c);

/** 标题一行显示预算（cjkWidth 单位，CJK=2 / 拉丁=1）：桌面 640-1024 两列
 *  窄列 ≈ 28（14 个 16px 汉字），移动端全宽 32（16 字）。标题刀口
 *  （cards.ts 的 titleOneLineW）与命令块「放得下」判定共用本函数——单一
 *  来源，两处口径不漂移。 */
export const titleLineBudgetW = () => (isTouch ? 32 : 28);

/** 文本显示宽度（CJK=2 / 拉丁=1，码点迭代——emoji 等代理对算一个字形）。 */
const lineWidth = (s: string) =>
  [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);

/** 行首命令判定（2026-10-24 collector_83ad8da7「行内的代码块不该渲染成
 *  卡上的命令块，要区分场景」；2026-10-27 collector_ad426f71 收口）：
 *  句中夹杂的 code span（「通过 \`p cc service\` 启动」——span 前面有文字）是
 *  叙述性提及不是命令意图；**span 位于行首**（前面只剩空白）时——
 *  - 后面还有文字（「\`pull --rebase\` 是什么意思？」）：**整行放得进标题
 *    一行就不提升**（行内代码在标题里渲染即可，用户定「行内代码渲染能放
 *    的下，就不要放到卡片上渲染成代码块」）；放不下（长命令 + 长说明）
 *    才提升，命令单独成块、可复制。
 *  - 独占行（后面也无字）：命令意图，恒提升。
 *  firstCommand（逐行扫 body）/excerpt/cardTitle（标题源行自身单行判定）
 *  三处共用，判据零漂移。返回该行首个行首命令 span 的纯命令文本与行内
 *  起止偏移（excerpt/cardTitle 按偏移剥原文）；无则 undefined。 */
export const ownLineCommand = (
  line: string
): { cmd: string; start: number; end: number } | undefined => {
  for (const m of line.matchAll(CODE_SPAN_CMD)) {
    const cmd = unescapeMd(m[2] ?? "").trim();
    if (!cmd || !isCommandSpan(cmd)) continue;
    const i = m.index ?? 0;
    // span 前面还有文字 = 句中夹杂（叙述性提及），跳过找下一个
    if (line.slice(0, i).trim()) continue;
    const tail = line.slice(i + m[0].length).trim();
    // 反引号不参与显示宽度（TitleText 渲染时剥掉）
    if (tail && lineWidth(unescapeMd(line).replace(/`/g, "").trim()) <= titleLineBudgetW())
      continue;
    return { cmd, start: i, end: i + m[0].length };
  }
  return undefined;
};

/** 剥掉 body 首个独占行命令 span（excerpt 用）：已提升为命令块的那条不
 *  重复进摘要；只剥首个（与 firstCommand 只提升首个对齐——次个独占行
 *  命令的文本仍进摘要）。句中夹杂的 span 保留正文，由 excerpt 的标记
 *  清理剥反引号。 */
export const stripFirstOwnLineCommand = (body: string): string => {
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const own = ownLineCommand(lines[i]!);
    if (!own) continue;
    lines[i] = lines[i]!.slice(0, own.start) + " " + lines[i]!.slice(own.end);
    break;
  }
  return lines.join("\n");
};

/** 标题行的 code span 分段（键帽样式渲染用，2026-09-28 用户需求）：
 *  `` `Shift + Enter` 换行…`` → [{k: "Shift + Enter"}, {t: " 换行…"}]，
 *  k 段渲染成 kbd、t 段纯文本。入参是反转义后的行（反引号为裸形态）。 */
export function titleSegments(
  line: string
): Array<{ t: string } | { k: string }> {
  const out: Array<{ t: string } | { k: string }> = [];
  let last = 0;
  for (const m of line.matchAll(/`([^`\n]+)`/g)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ t: line.slice(last, i) });
    out.push({ k: m[1] ?? "" });
    last = i + m[0].length;
  }
  if (last < line.length) out.push({ t: line.slice(last) });
  return out;
}

/** 卡片命令行（2026-09-28 用户需求）：body 首个多 token 行内 code span
 *  （`\`claude --resume ...\`` 这类）单独渲染成命令块、可一键复制——
 *  复制内容是反转义后的纯命令（无反引号无转义反斜杠）。快捷键组合
 *  （`Shift + Enter`）含空白但不是命令，跳过。
 *  独占行判据（2026-10-24 collector_83ad8da7 用户定案「要区分场景」）：
 *  只有独占一行的 span 才算命令意图——句中夹杂的（「通过 \`p cc service\`
 *  启动」）是叙述性提及，不提升、留在正文行内渲染。 */
export const firstCommand = (body: string | null | undefined): string | undefined => {
  for (const line of (body ?? "").split("\n")) {
    const own = ownLineCommand(line);
    if (own) return own.cmd;
  }
  return undefined;
};
