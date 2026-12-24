import { tCurrent } from "@unified-service/i18n";
// ─── quick 编辑器共用的 TipTap 扩展（2026-10-09 从 quick-capture 抽出——行数守卫；
//     移动端 QuickSheet 同款复用，quick-capture re-export 保持旧 import 兼容）───
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { CAT_TOKEN, maskQuoted, NEW_CAT_TOKEN, normCat } from "@/lib/quick-parse";
import { DEFER_WORD, maskDeferTokens, scanDeferSpans } from "@/lib/quick-defer";
import { maskStashTokens, STASH_TOKEN_G, STASH_WORD } from "@/lib/quick-stash";
import {
  askSearchArgOf,
  exploreNowArgOf,
  QMARK_KEY,
  qmarkAliasLen,
  qmarkAnyRe,
  qmarkArgOf,
  resolveCatName,
  scanAutoWordHits,
  todoTokenRe,
  todayTokenRe,
} from "@/lib/cat-triggers";
import { maskTodoTokens } from "@/lib/todo-token";
import { EXPLORE_CAT, QUESTION_CAT } from "@/lib/cats";
import { assignHues } from "@/lib/tags";
// 触发前缀即时高亮（2026-11-21 collector_6324ef22）：读 `/分类` 联想插件态 +
// 候选门（与 CatSuggestBar 共用 suggestCats 口径）。⚠️ cat-suggest 只依赖
// quick-parse/cat-triggers/quick-mention，无回边，环状 import 纪律不受影响。
import { activeCatSuggestOf, suggestCats } from "@/lib/cat-suggest";
// QuickWhen 家族已拆至 ./quick-when（2026-10-28 行数守卫）；re-export 保持既有 import 路径
export { QuickWhen, currentWhenToken, dueAfterCancel, scanWhenToken, cancelledWhenOf } from "./quick-when";
export type { WhenTok } from "./quick-when";

/** #标签 高亮：纯装饰（Decoration）方案——不改文档、不套 mark，每次文档/选区变化
 *  全量重算。mark + InputRule 在中文 IME 下不可靠（composition 期间重放会吞字甚至
 *  清空），装饰只加视觉层，从根上避开；导出 markdown 天然是纯文本。
 *  颜色节奏：光标在 token 内/紧随其后 = 输入进行中 → 灰色；离开（空格/换行定格）
 *  → tag-tone 色环赋色（按标签名哈希 + 相邻撞色顺移，同主窗 Badge）。
 *  口径与保存提取（extractTags）一致（2026-10-12）：代码块内的 # 不高亮
 *  （代码语义）、成对引号内的 #token 不高亮（引用原文的标签）——高亮即
 *  「会被提取」的预期，两层不一致会让用户误判。 */
const TAG_SCAN = /(?<=^|\s)#[^\s#，,]+/g;

/** 移动端 QuickSheet 复用（导出）。 */
export const QuickTag = Extension.create({
  name: "quickTag",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("quickTagDeco"),
        props: {
          decorations(state) {
            const tokens: { from: number; to: number; tag: string }[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isTextblock || node.type.name === "codeBlock") return;
              // 块内 text 子节点拼接 + 字符索引→绝对位置映射（text 可能被 mark 拆开）
              const chars: { ch: string; at: number }[] = [];
              let abs = pos + 1;
              node.forEach((child) => {
                if (child.isText && child.text) {
                  for (let i = 0; i < child.text.length; i++) chars.push({ ch: child.text[i], at: abs + i });
                }
                abs += child.nodeSize;
              });
              if (!chars.length) return;
              // 引号内 token 掩蔽后扫（等长替换 → 索引与原文对位，直取原文位置）
              const text = maskQuoted(chars.map((c) => c.ch).join(""));
              for (const m of text.matchAll(TAG_SCAN)) {
                const from = chars[m.index].at;
                const last = chars[m.index + m[0].length - 1];
                tokens.push({ from, to: last.at + 1, tag: m[0].slice(1) });
              }
            });
            if (!tokens.length) return DecorationSet.empty;
            const hues = assignHues(tokens.map((t) => t.tag));
            const head = state.selection.head;
            const decos = tokens.map((t, i) =>
              head >= t.from && head <= t.to
                ? Decoration.inline(t.from, t.to, { class: "quick-tag quick-tag-editing" })
                : Decoration.inline(t.from, t.to, { class: "quick-tag tag-tone", style: `--tag-h:${hues[i]}` })
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/** `/分类` 高亮（2026-10-19 快录分类语法，纯装饰——同 QuickTag 方案）：
 *  **词表模糊命中的 token 上色**（2026-10-20 放宽：忽略大小写 + 分级
 *  模糊——matchCat；误识别点高亮处取消。词表经 options.cats getter 注入——
 *  useSetting live，词表变化即时跟随）；未匹配的 `/word` 保持普通文本：
 *  上色即「保存会归类」的预期，文件路径/URL 不在词表永远不上色（与保存
 *  提取 collectCats 同门）。与 #标签 不同处：无「输入中灰色」态——分类
 *  有词表门，匹配/不匹配本身就是信号（彩色 = 生效、原样 = 没认出来），
 *  不存在「灰色 = 暂缓判定」的中间态。色调用固定色相（tag 彩虹之外的
 *  单色系——分类是文件夹语义，所有分类同色可循；tag 按名哈希撒彩虹）。
 *  active getter：编辑已有条目态（quick-sheet）保存不动 category（只送
 *  内容字段），高亮同步关闭——两层不一致会让用户误判（同 TAG_SCAN 注释
 *  原则）。quick 窗历史召回态 2026-10-22 起不再关：召回保存已支持 token
 *  归类（生效才附带 category），高亮开着即真实生效。 */
/** doc 里的分类 token（位置 + 归一名 + 形态）——装饰/自动改写/点击取消
 *  三链路共用扫描。kind "cat" = `/／、》` 触发（**别名精确 > 词表模糊**——
 *  resolveCatName，2026-10-29 起系统分类触发词直达；词表模糊 2026-10-20
 *  放宽：忽略大小写 + 分级模糊，误识别点高亮取消）**或 `？`/`?`+疑问
 *  触发词组合**（2026-10-29 collector_90311304 起，2026-10-30
 *  collector_71aa62b0 定案：裸问号不上色不触发，必须问号+紧贴触发词——
 *  name 恒 QMARK_KEY、hit 恒疑问，与 `/分类` token 同链路上色/取消）；
 *  "new" = `+` 新建声明（无词表门槛；词表/别名命中则等效归类已有）；
 *  "todo" = `/待办` 固定词族（2026-10-28，无词表门——保存打 metadata.todo，
 *  2026-10-29 起动态词表含 todo/task 英文词；装饰/取消/改写与分类 token
 *  同链路）；"today" = `/今日` 固定词族（2026-11-21 collector_019f9b06，无
 *  词表门——保存打 todo+todayAt 进今日执行组，今日词表内置 cat-triggers；
 *  装饰/取消/改写同链路）；"auto" = 自动归类裸词（2026-11-04 collector_3d4d59f8「"探一下"
 *  自动归为探索」：行首/空白后的裸词，cat-triggers 的 autoWords 词表——
 *  无触发符、无词表门；保存层 stripAutoWords 全剥 + 首个命中归类，装饰
 *  全部命中上色，两层零漂移）；"stash" = `/草稿` 暂存指令（2026-11-07
 *  collector_90f6438c：命令不是分类——保存动作整体变为「暂存草稿」，仅
 *  quick-capture 开启（第 4 参 stash）；词表有「草稿」名也指令优先——
 *  maskStashTokens 掩蔽后分类扫描看不见；装饰 rose／点击取消／顿号改写
 *  全套同链路）。
 *  chars = token 逐字符的绝对位置（改写换算用）。fence/引号/行内 code
 *  （code mark）内跳过（与保存提取同口径）。hit = 命中的词表完整路径
 *  （保存落点/提示文案/装饰
 *  配色都用它——`/github` 命中的是 Github账户维稳）。 */
export interface CatTok {
  from: number;
  to: number;
  raw: string;
  name: string;
  kind: "cat" | "new" | "todo" | "today" | "auto" | "stash" | "defer";
  matched: boolean; // cat: 词表命中；new: 恒 true
  hit?: string; // 词表命中的完整路径（new 且命中 = 等效归类已有）
  askSearch: boolean; // 命中「疑问」且后随联网参数词（`/疑问 联网`，2026-10-27 collector_73102211）
  exploreNow: boolean; // 命中「探索」且后随立即参数词（`/探索 现在`，2026-11-02 collector_269f99a5）
  chars: { ch: string; at: number }[];
}
export function scanCatTokens(
  doc: import("@tiptap/pm/model").Node,
  cats: Set<string>,
  skip?: Set<string>,
  stash = false
): CatTok[] {
  const out: CatTok[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.name === "codeBlock") return;
    const chars: { ch: string; at: number }[] = [];
    let abs = pos + 1;
    node.forEach((child) => {
      if (child.isText && child.text) {
        // 行内 code（code mark）掩蔽（2026-10-23 用户实锤 U4l8zYuh）：``
        // `/Users` ``、`` `+foo/bar` `` 的触发符是代码语义——带 code mark 的
        // 字符置空格（`at` 照常保留、偏移连续不塌陷），token 天然扫不进；
        // 与保存路径 collectCats 的 maskInlineCode 同口径（上色即会被提取）
        const inCode = child.marks.some((m) => m.type.name === "code");
        for (let i = 0; i < child.text.length; i++)
          chars.push({ ch: inCode ? " " : child.text[i], at: abs + i });
      }
      abs += child.nodeSize;
    });
    if (!chars.length) return;
    const text = maskQuoted(chars.map((c) => c.ch).join(""));
    // 分类扫描在 todo＋stash＋defer 掩蔽文本上（等长对位）——`/待办` 不进词表
    // 匹配（2026-10-28 用户需求「编辑框的 /待办 要触发」：系统固定 token，防词
    // 表近似名抢走）；`/草稿`、`/稍后` 指令同理（stash 开启时掩蔽；defer 恒掩
    // 蔽——命令优先于词表近似名，同内置别名直达先例）
    const catText = maskTodoTokens(maskDeferTokens(stash ? maskStashTokens(text) : text));
    const push = (re: RegExp, kind: "cat" | "new") => {
      for (const m of catText.matchAll(re)) {
        const name = normCat(m[0]);
        // 别名精确 > 词表模糊（2026-10-29 collector_90311304：/question、/q
        // 等系统分类触发词直达，词表有无不影响）
        const hit = resolveCatName(name, cats);
        if (kind === "cat" && !hit) continue;
        if (skip?.has(name)) continue; // 点过取消的名字：token 退化普通文本（三层一致）
        const tc = chars.slice(m.index, m.index + m[0].length);
        // `/疑问 联网` 参数检测（2026-10-27 collector_73102211）：归一落点=
        // 疑问 且 token 后紧跟联网参数词——与保存层 applyAskSearchWord 同口径
        //（askSearchArgOf 单点判定，掩蔽文本上跑=引号/行内 code 内不认）；
        // CatHintBar 据此自动拨开联网开关（保存剥词在 parseInput）
        const landed = kind === "new" ? (hit ?? name) : hit;
        out.push({
          from: tc[0].at,
          to: tc[tc.length - 1].at + 1,
          raw: m[0],
          name,
          kind,
          matched: kind === "new" || !!hit,
          hit: hit ?? undefined,
          askSearch:
            landed === QUESTION_CAT &&
            askSearchArgOf(catText.slice(m.index + m[0].length)),
          exploreNow:
            landed === EXPLORE_CAT &&
            exploreNowArgOf(catText.slice(m.index + m[0].length)),
          chars: tc,
        });
      }
    };
    push(CAT_TOKEN, "cat");
    push(NEW_CAT_TOKEN, "new");
    // `/待办` 固定词族（text 上扫——catText 里它已被掩蔽；2026-10-29 起
    // 动态词表含 todo/task 等英文词）：无词表门，skip 按命中的词排除点过
    // 取消的；matched 恒 true → rewrite（、》→/）与点击取消链路天然覆盖
    //（与保存层 stripTodoTokens 同口径）
    for (const m of text.matchAll(todoTokenRe())) {
      const word = m[0]!.slice(1);
      if (skip?.has(word)) continue;
      const tc = chars.slice(m.index, m.index + m[0].length);
      out.push({
        from: tc[0].at,
        to: tc[tc.length - 1].at + 1,
        raw: m[0],
        name: word,
        kind: "todo",
        matched: true,
        askSearch: false,
        exploreNow: false,
        chars: tc,
      });
    }
    // `/今日` 固定词族（2026-11-21 collector_019f9b06）：与 `/待办` 同链路
    //（text 上扫——catText 里已被 maskTodoTokens 掩蔽）；无词表门，skip 按
    // 命中的词排除；matched 恒 true → 顿号改写与点击取消天然覆盖
    for (const m of text.matchAll(todayTokenRe())) {
      const word = m[0]!.slice(1);
      if (skip?.has(word)) continue;
      const tc = chars.slice(m.index, m.index + m[0].length);
      out.push({
        from: tc[0].at,
        to: tc[tc.length - 1].at + 1,
        raw: m[0],
        name: word,
        kind: "today",
        matched: true,
        askSearch: false,
        exploreNow: false,
        chars: tc,
      });
    }
    // `/草稿` 暂存指令（2026-11-07 collector_90f6438c）：text 上扫（引号/
    // 行内 code 掩蔽内不认，fence 块级已跳过）；无词表门（固定词指令），
    // skip 按 STASH_WORD 排除点过取消的；matched 恒 true → 顿号改写与点击
    // 取消链路天然覆盖（与保存层 stripStashToken 同口径——上色即会暂存）
    if (stash)
      for (const m of text.matchAll(STASH_TOKEN_G)) {
        if (skip?.has(STASH_WORD)) continue;
        const tc = chars.slice(m.index, m.index + m[0].length);
        out.push({
          from: tc[0].at,
          to: tc[tc.length - 1].at + 1,
          raw: m[0],
          name: STASH_WORD,
          kind: "stash",
          matched: true,
          askSearch: false,
          exploreNow: false,
          chars: tc,
        });
      }
    // `/稍后` 指令（2026-11-17 collector_2540a4e9）：恒开（quick 两端保存都
    // 支持，编辑器装饰无 stash 门）；无词表门（固定词指令），skip 按 DEFER_WORD
    // 排除点过取消的；matched 恒 true → 顿号改写与点击取消链路天然覆盖（与
    // 保存层 stripDeferCommand 同口径——上色即会带 deferRoute）。只染 token
    // 本身，不解析时间参数（2026-11-26 collector_9d2d63dc：`/稍后 4:20` 的
    // 「4:20」是正文，不是取消时刻）
    for (const sp of scanDeferSpans(text)) {
      if (skip?.has(DEFER_WORD)) continue;
      const tc = chars.slice(sp.start, sp.end);
      out.push({
        from: tc[0].at,
        to: tc[tc.length - 1].at + 1,
        raw: tc.map((c) => c.ch).join(""),
        name: DEFER_WORD,
        kind: "defer",
        matched: true,
        askSearch: false,
        exploreNow: false,
        chars: tc,
      });
    }
    // 自动归类裸词（2026-11-04 collector_3d4d59f8）：catText 上扫（引号/
    // 行内 code/待办 token 掩蔽同口径），全部命中上色（hit=目标分类，同
    // `/分类` 归类已有紫）；点击取消按词（name=小写规范词，skip 全局灭灯）；
    // 保存层 stripAutoWords 同词表全剥——上色即会被剥除，两层零漂移
    for (const h of scanAutoWordHits(catText, skip)) {
      const tc = chars.slice(h.index, h.index + h.len);
      out.push({
        from: tc[0].at,
        to: tc[tc.length - 1].at + 1,
        raw: tc.map((c) => c.ch).join(""),
        name: h.word,
        kind: "auto",
        matched: true,
        hit: h.cat,
        askSearch: false,
        exploreNow: false,
        chars: tc,
      });
    }
    // `？`/`?`+疑问触发词**组合**标记（2026-10-29 collector_90311304 起，
    // 2026-10-30 collector_71aa62b0 定案收口：**裸问号不上色不触发**——
    // 问号必须与疑问触发词紧贴组合（`？疑问`/`？q`，triggerWordsOf 动态
    // 词表）才是疑问意图表达）：整段 `？疑问` 一起上色（词也是 token 的
    // 一部分，保存层 stripQmarkToken 同口径剥除，两层零漂移）；组合不限
    // 位置（2026-10-30 collector_2a023fe4「tRPC 批量调用？疑问」三报实锤
    // ——句尾后缀「内容？疑问」与前缀「？疑问 内容」同权）。kind "cat" +
    // hit 疑问——提示行/AskSearchRow 联动/点击取消/与 `/分类` token 的
    // 位置序竞争全套沿用；掩蔽文本上扫 = 引号/行内 code 内不认；skip 按
    // 共用 key QMARK_KEY（？/? 两形态同键）
    if (!skip?.has(QMARK_KEY))
      for (const c of text.matchAll(qmarkAnyRe())) {
        const wl = qmarkAliasLen(text.slice(c.index! + 1));
        if (!wl) continue;
        const tc = chars.slice(c.index!, c.index! + 1 + wl);
        out.push({
          from: tc[0].at,
          to: tc[tc.length - 1].at + 1,
          raw: c[0],
          name: QMARK_KEY,
          kind: "cat",
          matched: true,
          hit: QUESTION_CAT,
          askSearch: qmarkArgOf(text.slice(c.index! + 1 + wl)),
          exploreNow: false,
          chars: tc,
        });
      }
  });
  return out.sort((a, b) => a.from - b.from);
}

export const QuickCat = Extension.create({
  name: "quickCat",
  addOptions() {
    // stash：`/草稿` 指令识别（2026-11-07 collector_90f6438c）——仅 quick-capture
    // 开（quick-sheet/主窗编辑器没有暂存动作，开了就是误导高亮）
    return { cats: (): string[] => [], active: (): boolean => true, stash: (): boolean => false };
  },
  // 点击取消的名字集合（2026-10-20 用户定案「取消高亮+取消动作，**不移除
  // 触发符号**」）：token 文本原样保留，只是退化为普通文本——不上色、不改写
  //（顿号变斜杠跳过）、保存不归不建不剥除（调用方把它传进 parseInput 的
  // skip）。doc 清空时自动复位（保存清稿/切编辑目标/全删重来都是新一轮）
  addStorage() {
    return { cancelled: new Set<string>() };
  },
  addProseMirrorPlugins() {
    // options/editor 在插件闭包外捕获（props 方法里的 this 是 Plugin 实例）
    const opts = this.options;
    const ed = this.editor;
    const key = new PluginKey("quickCatDeco");
    const cancelled = (): Set<string> | undefined =>
      (ed?.storage as { quickCat?: { cancelled?: Set<string> } } | undefined)?.quickCat?.cancelled;
    // 生效 token 的 `、／》` → 半角 `/`（appendTransaction 与 view 兜底共用；
    // 幂等——无可换字符返回 null，改写产生的事务再进来即 no-op 终止）
    const rewrite = (state: import("@tiptap/pm/state").EditorState) => {
      const toks = scanCatTokens(state.doc, new Set(opts.cats()), cancelled(), opts.stash()).filter(
        (t) => t.matched && t.kind !== "auto" && /[／、》]/.test(t.raw)
      );
      if (!toks.length) return null;
      const tr = state.tr;
      for (const t of toks)
        for (const c of t.chars)
          if (c.ch === "／" || c.ch === "、" || c.ch === "》")
            tr.replaceWith(c.at, c.at + 1, state.schema.text("/"));
      return tr;
    };
    return [
      new Plugin({
        key,
        props: {
          decorations(state) {
            if (!opts.active()) return DecorationSet.empty;
            const cats = new Set(opts.cats());
            const toks = scanCatTokens(state.doc, cats, cancelled(), opts.stash());
            const decos: Decoration[] = toks.map((t) => {
                // 配色按实际动作（2026-10-20 模糊化顺手对齐）：命中词表 =
                // 归类已有（紫）——`+名字` 词表已有同紫（等效归类，不再是
                // 误导的「新建」绿）；未命中才是新建绿；`/待办` 固定词
                // amber（2026-10-28，与提醒同族语义色）；`/草稿` 指令
                // rose（2026-11-07，暂存语义——与 header 草稿图标同族）
                if (t.kind === "stash")
                  return Decoration.inline(t.from, t.to, {
                    class: "quick-cat quick-stash",
                    title: tCurrent("ui.cancelStash"),
                  });
                if (t.kind === "defer")
                  return Decoration.inline(t.from, t.to, {
                    class: "quick-cat quick-defer",
                    title: tCurrent("ui.cancelDefer"),
                  });
                if (t.kind === "todo")
                  return Decoration.inline(t.from, t.to, {
                    class: "quick-cat quick-todo",
                    title: tCurrent("ui.cancelTodo"),
                  });
                if (t.kind === "today")
                  return Decoration.inline(t.from, t.to, {
                    class: "quick-cat quick-today",
                    title: tCurrent("ui.cancelToday"),
                  });
                if (t.kind === "auto")
                  return Decoration.inline(t.from, t.to, {
                    class: "quick-cat",
                    title: tCurrent("ui.cancelAuto"),
                  });
                const existing = t.hit != null;
                return Decoration.inline(t.from, t.to, {
                  class: existing ? "quick-cat" : "quick-cat quick-cat-new",
                  title: existing ? tCurrent("ui.cancelCat") : tCurrent("ui.cancelNewCat"),
                });
            });
            // 触发前缀即时高亮（2026-11-21 collector_6324ef22「输入 >、》、、
            // 这些触发前缀也要高亮啊，像 @ 那样」）：与 @ 的「提前高亮」同构
            // （quick-mention 的输入中前缀装饰）——光标紧跟 `[/／、]` + 前缀
            //（含刚敲触发符，前缀可空）且联想有候选时，触发符+前缀整段先上
            // .quick-cat 色。逻辑自检：候选门与 CatSuggestBar 同源
            //（suggestCats，无候选不亮——同 @ 口径，别让无效前缀亮着误导）；
            // 已被完整 token（含 todo/today/stash/defer 的联想整词、以及点击
            // 取消过的 token）占据的触发符区间不再叠一层——着色归 token 层。
            const live = activeCatSuggestOf(state);
            if (live && suggestCats(live.text, [...cats]).length) {
              const owned = scanCatTokens(state.doc, cats, undefined, opts.stash()).some(
                (t) => t.from === live.triggerAt
              );
              if (!owned)
                decos.push(
                  Decoration.inline(live.triggerAt, live.triggerAt + 1 + live.text.length, {
                    class: "quick-cat",
                  })
                );
            }
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
          // 点击高亮 token = 取消该名字（不删字符——文本原样保留，只是不再
          // 高亮/不再执行对应动作）；dispatch 一个 meta 空事务触发装饰重算
          handleDOMEvents: {
            click(view, event) {
              if (!opts.active()) return false;
              const el = (event.target as HTMLElement).closest?.(".quick-cat");
              if (!el) return false;
              const pos = view.posAtDOM(el, 0);
              const tok = scanCatTokens(view.state.doc, new Set(opts.cats()), cancelled(), opts.stash()).find(
                (t) => pos >= t.from && pos <= t.to
              );
              if (!tok) return false;
              cancelled()?.add(tok.name);
              view.dispatch(view.state.tr.setMeta(key, { cancel: tok.name }));
              return true;
            },
          },
        },
        appendTransaction: (transactions, oldState, newState) => {
          // doc 清空（保存清稿/切编辑目标）= 新一轮输入：取消集复位
          if (
            transactions.some((t) => t.docChanged) &&
            !newState.doc.textContent.trim() &&
            oldState.doc.textContent.trim()
          ) {
            cancelled()?.clear();
          } else if (transactions.some((t) => t.docChanged)) {
            // 取消不再一棒子打死（2026-10-24 collector_856dcdd5 用户反馈
            // 「点击取消的时候，应该允许下次重新触发」）：token 从文档消失
            // 即从取消集移除该名——删掉重打同名 token 恢复生效（高亮/改写/
            // 保存归类全套）。取消只对「当前在场的 token」有效（点取消后
            // token 还在，仍保持取消防手滑误触高亮）
            const set = cancelled();
            if (set?.size) {
              const live = new Set(
                scanCatTokens(newState.doc, new Set(opts.cats()), undefined, opts.stash()).map(
                  (t) => t.name
                )
              );
              for (const name of [...set]) if (!live.has(name)) set.delete(name);
            }
          }
          // 生效 token 的 `、／` 自动改写成半角 `/`（2026-10-20 用户需求
          // 「顿号后匹配到现有分类后要变成斜杠」——中文输入法按 `/` 键上屏
          // 顿号，匹配成功的瞬间归一显示，最终形态全半角）。1:1 等长替换，
          // 光标经 mapping 保持相对位置；appendTransaction 与触发事务合并
          // 为同一步 undo。改写只动「已生效」token——`、Users` 不匹配不动。
          // IME composition 中绝不改写（打断组合=吞字，改写用户输入的大忌）。
          if (!transactions.some((t) => t.docChanged)) return null;
          if (!opts.active() || ed?.view?.composing) return null;
          return rewrite(newState);
        },
      }),
      new Plugin({
        key: new PluginKey("quickCatRewrite"),
        // IME 兜底（真机实锤「顿号匹配后没换斜杠」）：中文按字上屏的组合
        // flush 事务到达 appendTransaction 时 view.composing 可能仍为 true
        //（时序黑箱），被挡后若用户停手就再无事务补跑——这里再挂两路兜底，
        // 全部幂等（无可换字符即 no-op，不会循环）：
        // ① view update（任意 state 变化后，非 composing 时补扫一遍）
        view(view) {
          return {
            update(v) {
              if (v.composing || !opts.active() || v !== view) return;
              const tr = rewrite(v.state);
              if (tr) v.dispatch(tr);
            },
          };
        },
        props: {
          // ② compositionend 后一拍（rAF 等 PM 把 composing 标志翻完）
          handleDOMEvents: {
            compositionend: (view) => {
              requestAnimationFrame(() => {
                if (view.isDestroyed || view.composing || !opts.active()) return;
                const tr = rewrite(view.state);
                if (tr) view.dispatch(tr);
              });
              return false;
            },
          },
        },
      }),
    ];
  },
});

/** quick 语义 = 首段即标题，全文只允许一个标题块：新出现的多余 heading 在
 *  appendTransaction 层自动转回段落（保留第一个），并 toast 提示。输入、粘贴、
 *  格式刷全都兜住——比拦 InputRule/快捷键可靠。
 *  移动端 QuickSheet 复用（导出）。
 *  active 门（2026-10-28 collector_ca3f90be「打开条目误弹标题校验 toast」）：
 *  单标题是**快录输入语法**，不管存量文档——编辑已有条目/召回已存条目时 body
 *  可以有任意多个 heading（agent/MCP/主编辑器写入的文档，如团队指南），装载的
 *  setContent 同样是 docChanged 事务，无差别触发会把小节标题洗成段落 + 误弹
 *  toast。编辑态关闭后用户在里面加小节标题也不拦（保存取首个 heading 做
 *  title，其余原样保留，兼容多标题）。判据同 QuickWhen（itemRef 在 render 期
 *  同步更新，setContent 的 effect 跑在其后，无时序竞态）。 */
export const SingleHeading = Extension.create({
  name: "singleHeading",
  addOptions() {
    return { onBlocked: () => {}, active: (): boolean => true };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("singleHeadingGuard"),
        appendTransaction: (transactions, _oldState, newState) => {
          if (!this.options.active()) return null;
          if (!transactions.some((t) => t.docChanged)) return null;
          let seen = 0;
          const extra: number[] = [];
          newState.doc.forEach((node, pos) => {
            if (node.type.name === "heading" && ++seen > 1) extra.push(pos);
          });
          if (!extra.length) return null;
          const tr = newState.tr;
          for (const pos of extra) tr.setNodeMarkup(pos, newState.schema.nodes.paragraph);
          this.options.onBlocked();
          return tr;
        },
      }),
    ];
  },
});

/** 组件层提示用（2026-10-20 用户需求「触发时输入框下边提示一下，不然用户
 *  不知道是干啥的」）：editor 当前首个生效分类 token——quick-capture /
 *  quick-sheet 的输入框下方提示行数据源（useEditorState selector 里调，
 *  doc 变化即重算；取消集合从扩展 storage 读，与装饰层同源）。stash 参
 * （2026-11-07）：开启时 `/草稿` 掩蔽后分类扫描看不见——词表有「草稿」
 * 近似名也不误报分类提示（命令优先）。 */
export function currentCatToken(
  editor: { state: import("@tiptap/pm/state").EditorState; storage: object } | null | undefined,
  cats: string[],
  stash = false
): CatTok | null {
  if (!editor) return null;
  const cancelled = (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat
    ?.cancelled;
  // kind=todo/today/stash/defer 不算分类 token（提示行各司其职，2026-10-28 /
  // 2026-11-07；defer 2026-11-20 collector_d1483a84 补——谓词漏排除时 `/稍后`
  // 被当分类 token 返回，hint bar 多渲染一行「将创建分类「稍后」并归入」）
  return (
    scanCatTokens(editor.state.doc, new Set(cats), cancelled, stash).find(
      (t) => t.matched && t.kind !== "todo" && t.kind !== "today" && t.kind !== "stash" && t.kind !== "defer"
    ) ?? null
  );
}

/** currentCatToken 的草稿版（2026-11-07 `/草稿` 提示行数据源）：当前生效
 *  的暂存指令 token——固定词无参；取消集合同 quickCat storage（skip 排除）。
 *  仅 quick-capture 调（其他编辑器没有暂存动作）。 */
export function currentStashToken(
  editor: { state: import("@tiptap/pm/state").EditorState; storage: object } | null | undefined
): CatTok | null {
  if (!editor) return null;
  const cancelled = (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat
    ?.cancelled;
  return scanCatTokens(editor.state.doc, new Set(), cancelled, true).find(
    (t) => t.kind === "stash"
  ) ?? null;
}

/** currentCatToken 的待办版（2026-10-28 `/待办` 提示行数据源）：editor
 *  当前生效的待办 token——无词表参数（固定词）；取消集合同 quickCat
 *  storage（scanCatTokens 内部 skip 排除）。 */
export function currentTodoToken(
  editor: { state: import("@tiptap/pm/state").EditorState; storage: object } | null | undefined
): CatTok | null {
  if (!editor) return null;
  const cancelled = (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat
    ?.cancelled;
  return scanCatTokens(editor.state.doc, new Set(), cancelled).find((t) => t.kind === "todo") ?? null;
}

/** currentTodoToken 的今日版（2026-11-21 collector_019f9b06 `/今日` 提示行
 *  数据源）：当前生效的今日待办 token——无词表参数（固定词）；取消集合同
 *  quickCat storage。 */
export function currentTodayToken(
  editor: { state: import("@tiptap/pm/state").EditorState; storage: object } | null | undefined
): CatTok | null {
  if (!editor) return null;
  const cancelled = (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat
    ?.cancelled;
  return scanCatTokens(editor.state.doc, new Set(), cancelled).find((t) => t.kind === "today") ?? null;
}

/** currentCatToken 的稍后版（2026-11-17 `/稍后` 提示行数据源）：当前生效的
 *  稍后指令 token——固定词无参；取消集合同 quickCat storage。quick 两端编辑
 *  器都挂（保存恒支持 defer，非 quick-capture 专属）。 */
export function currentDeferToken(
  editor: { state: import("@tiptap/pm/state").EditorState; storage: object } | null | undefined
): CatTok | null {
  if (!editor) return null;
  const cancelled = (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat
    ?.cancelled;
  return scanCatTokens(editor.state.doc, new Set(), cancelled).find(
    (t) => t.kind === "defer"
  ) ?? null;
}
