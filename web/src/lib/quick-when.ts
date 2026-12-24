import { tCurrent } from "@unified-service/i18n";
/**
 * quick 编辑器的日期/时间高亮家族（2026-10-28 从 quick-extensions.ts 拆出，
 * 行数守卫）：QuickWhen 装饰 + scanWhenToken 扫描 + 提示行数据源
 * currentWhenToken + 保存路径过滤 dueAfterCancel。纯 TipTap 扩展层，
 * 识别逻辑在 when-parse 的 matchWhen（与保存路径 resolveDueMeta 同源）。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { matchWhen, parseRecurring, intervalRecDue, standaloneRecOk, normWhen } from "@/lib/when-parse";
import { parseLoopCommand } from "@/lib/loop-command";
import { readLocalProjectNames } from "@/lib/local-projects";
import { hasHumanMention } from "@/features/items/mention-targets";

// ─── 日期/时间高亮（2026-10-21 用户需求「quick 窗识别到日期或时间就自动
//     高亮，输入框下边提示，可点击取消」——QuickCat 同构的日期版三件套）───
// 与分类不同：识别是纯函数（when-parse 的 matchWhen，与保存路径
// resolveDueMeta 同一份逻辑），无词表门——命中 parseWhen 的表达区间即上
// 蓝色装饰。扫描口径与 parseWhen 的 scanLines 一致：fence（codeBlock 节
// 点）外的前两个非空行；成对引号内不识别（2026-10-22 用户需求「引号里边
// 的日期和时间不要识别」）——掩蔽在 matchWhen 内部做（maskQuoted），装饰
// 与保存路径零漂移（上色即「保存会设 dueAt」）。

/** when 归一 key：when-parse 的 normWhen（2026-11-12 挪出共享——
 *  schedule-intent 的定时取消过滤同尺）。 */

export interface WhenTok {
  /** 完整匹配区间的归一 key（取消集合/保存过滤共用——与保存域 dueText
   *  同域：「明天下午 3 点」与「明天下午3点」是同一个） */
  name: string;
  ms: number;
  /** doc 内要上色的区段：日期与时间各自的子区间（区间中段的正文文字不
   *  高亮——「明天开会 9 点」只染「明天」「9 点」）；跨行时按行拆段
   *  （Decoration 不能跨块）。 */
  ranges: { from: number; to: number }[];
  /** 循环表达标签（2026-11-01 collector_db55fb8e「每两天要看得见被认出」）：
   *  命中 parseRecurring 时的原文 token（「每两天」）——提示行报「将设为
   *  循环提醒」用；循环词本身不上色（保存与识别域在去空格文本上，span 定
   *  位要跨空格映射，收益不抵复杂度——提示行已给足可见反馈）。 */
  rec?: NonNullable<ReturnType<typeof parseRecurring>>;
}

/** doc 开头（fence 外前两个非空行）的日期/时间命中——QuickWhen 装饰/
 *  提示行/点击取消三链路共用扫描（scanCatTokens 的日期版）。每行 = 一个
 *  textblock 的文本（首尾空白剔除对齐 scanLines 的 trim，偏移映射按剔完
 *  的窗口）。skip = 点击取消的归一名集合（token 退化普通文本）。 */
export function scanWhenToken(
  doc: import("@tiptap/pm/model").Node,
  skip?: Set<string>,
  /** QuickCat 的取消集（`/loop` 命令让位门用——点掉的命令 token 退化普通
   *  文本，时间装饰照常；与 parseInput 的 stripLoopCommand 同一把尺）。 */
  catSkip?: Set<string>
): WhenTok | null {
  const lines: { ch: string; at: number }[][] = [];
  doc.descendants((node, pos) => {
    if (lines.length >= 2) return false;
    if (!node.isTextblock || node.type.name === "codeBlock") return;
    const chars: { ch: string; at: number }[] = [];
    let abs = pos + 1;
    node.forEach((child) => {
      if (child.isText && child.text) {
        // link mark 的文本（拖文件/贴链接插入的 `[文件名](url)`，mark 形态）
        // 不参与时间识别（2026-11-22 collector_cf790279 拖文件日期误识别）：
        // 链接文本是引用物的名字（附件=文件名），不是用户的时间表达——与
        // 保存路径 matchWhen 的 maskMdLinks 同口径（「上色即保存会设 dueAt」
        // 契约两层一致：这里不上色的，保存也不设）
        const linked = child.marks.some((m) => m.type.name === "link");
        if (!linked) {
          for (let i = 0; i < child.text.length; i++) chars.push({ ch: child.text[i], at: abs + i });
        }
      }
      abs += child.nodeSize;
    });
    let a = 0;
    let b = chars.length;
    while (a < b && /\s/.test(chars[a].ch)) a++;
    while (b > a && /\s/.test(chars[b - 1].ch)) b--;
    if (a < b) lines.push(chars.slice(a, b));
    return lines.length < 2;
  });
  if (!lines.length) return null;
	// @ **人类收件人**（成员 uid / team 群发）= 纯发送物，时间识别整体让位
	// （2026-10-29 collector_6556ca0d「如果成功 @ 了用户，那就不要识别时间了」）
	// ——「上色即保存会设 dueAt」契约不许提示行预告一个不会发生的提醒。
	// ⚠️ 让位条件 2026-11-12 从「任何 @ 意图」收窄为「人类收件人」
	// （collector_402c201a「触发定时任务，触发词要高亮」二次实锤）：@agent
	// 派活的时间/循环表达会**真实转登记定时任务**（schedule-intent），高亮
	// 预告成立——@agent-only 场景装饰照常上色（WhenHintBar 的 Bot 提示行
	// 同步报「将登记定时任务」）。@ 判定扫**全文**（保存消费是全文扫描）。
	if (hasHumanMention(doc.textBetween(0, doc.content.size, "\n", ""))) return null;
	// `/loop <interval>` 命中 = 循环任务语境（2026-11-14 collector_8ed05682）：
	// prompt 里的时间词是任务内容不是提醒（保存走 loop 登记不写顶层 dueAt），
	// 「上色即保存会设 dueAt」契约下装饰让位——预告归 WhenHintBar 的循环
	// 登记行（ed.hint.loopSet）。catSkip = 点掉的命令 token（取消命令后时间
	// 识别照常——与保存面互斥接线同尺）
	if (parseLoopCommand(doc.textBetween(0, doc.content.size, "\n", ""), readLocalProjectNames(), catSkip))
		return null;
  // 行拼接成 parseWhen 等价文本（"\n" 分隔，无 doc 位置——映射时跳过）
  const segs: { s: number; e: number; chars: { ch: string; at: number }[] }[] = [];
  let text = "";
  for (const l of lines) {
    if (text.length) text += "\n";
    segs.push({ s: text.length, e: text.length + l.length, chars: l });
    text += l.map((c) => c.ch).join("");
  }
  const m = matchWhen(text);
  if (!m) {
    // 每(隔) N 天无钟点（2026-11-05 collector_cb2087ab「每隔 7 天擦亮一次」）：
    // 间隔型/频次型循环独立成提醒（保存域 resolveDueMeta 的 !cur 分支同口径
    // 谓词 standaloneRecOk——d:/h: 间隔锚 N≥2 ＋ freq 频次量词「每周一次」
    // collector_77f8bbf7，「上色即保存」契约扩为「提示即保存」，无 when 区间
    // 可上色）。ranges 置空只报 recLabel+ms 让提示行可见；无高亮区间 → 点击
    // 取消不适用，取消走保存后卡片 badge ✕（取消记忆同文不复活）。@ 短路已
    // 在上方全文判定。
    const rec = parseRecurring(text.replace(/[ \t　]+/g, ""), text);
    if (standaloneRecOk(rec)) {
      const name = normWhen(rec.text);
      if (skip?.has(name)) return null;
      return { name, ms: intervalRecDue(rec), ranges: [], rec };
    }
    return null;
  }
  const name = normWhen(text.slice(m.start, m.end));
  if (skip?.has(name)) return null;
  const map = (rs: number, re: number) => {
    const out: { from: number; to: number }[] = [];
    for (const seg of segs) {
      const a = Math.max(rs, seg.s);
      const b = Math.min(re, seg.e);
      if (a < b) {
        const c0 = seg.chars[a - seg.s];
        const c1 = seg.chars[b - seg.s - 1];
        out.push({ from: c0.at, to: c1.at + 1 });
      }
    }
    return out;
  };
  const parts = [m.date, m.time].filter((r) => r != null) as { start: number; end: number }[];
  const ranges = (parts.length ? parts : [{ start: m.start, end: m.end }]).flatMap((r) =>
    map(r.start, r.end)
  );
  if (!ranges.length) return null;
  // 循环表达（2026-11-01 collector_db55fb8e）：与保存路径同口径——parseWhen
  // 命中后 parseRecurring 才被采用（循环绑具体 dueAt），在去空格文本上扫
  // （「每 2 天」带排版空格也要认）；循环词在扫描窗（前两行）外时不报——
  // 提示行是即见即得的确认，不预告完整保存域
  const rec = parseRecurring(text.replace(/[ \t　]+/g, ""), text);
  return { name, ms: m.ms, ranges, ...(rec ? { rec } : {}) };
}

export const QuickWhen = Extension.create({
  name: "quickWhen",
  addOptions() {
    return { active: (): boolean => true };
  },
  // 点击取消的名字集合（QuickCat 同款机制）：文本原样保留，token 退化为
  // 普通文本——不上色、不提示，保存不带 dueAt（调用方 dueAfterCancel 过
  // 滤）。doc 清空自动复位（保存清稿/切编辑目标/全删重来都是新一轮）。
  addStorage() {
    return { cancelled: new Set<string>() };
  },
  addProseMirrorPlugins() {
    const opts = this.options;
    const ed = this.editor;
    const key = new PluginKey("quickWhenDeco");
    const cancelled = (): Set<string> | undefined =>
      (ed?.storage as { quickWhen?: { cancelled?: Set<string> } } | undefined)?.quickWhen?.cancelled;
    // QuickCat 取消集（/loop 命令让位门的取消尺——装饰与保存/提示行同源）
    const catCancelled = (): Set<string> | undefined =>
      (ed?.storage as { quickCat?: { cancelled?: Set<string> } } | undefined)?.quickCat?.cancelled;
    return [
      new Plugin({
        key,
        props: {
          decorations(state) {
            if (!opts.active()) return DecorationSet.empty;
            const tok = scanWhenToken(state.doc, cancelled(), catCancelled());
            if (!tok) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              tok.ranges.map((r) =>
                Decoration.inline(r.from, r.to, { class: "quick-when", title: tCurrent("ui.cancelTime") })
              )
            );
          },
          // 点击高亮区间 = 取消该表达（不删字符——文本原样保留，只是不再
          // 高亮/不设提醒）；dispatch 一个 meta 空事务触发装饰重算
          // （QuickCat 同款）
          handleDOMEvents: {
            click(view, event) {
              if (!opts.active()) return false;
              const el = (event.target as HTMLElement).closest?.(".quick-when");
              if (!el) return false;
              const pos = view.posAtDOM(el, 0);
              const tok = scanWhenToken(view.state.doc, cancelled(), catCancelled());
              if (!tok || !tok.ranges.some((r) => pos >= r.from && pos <= r.to)) return false;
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
          }
          return null;
        },
      }),
    ];
  },
});

/** editor 的 when 取消集（WhenHintBar 的定时分支与保存路径共用读取器——
 *  与装饰层 storage 同源，2026-11-12 collector_402c201a 定时取消闭环）。 */
export function cancelledWhenOf(
  editor: { storage: object } | null | undefined
): Set<string> | undefined {
  return (editor?.storage as { quickWhen?: { cancelled?: Set<string> } } | undefined)?.quickWhen
    ?.cancelled;
}

/** 组件层提示用（WhenHintBar 数据源，currentCatToken 的日期版）：editor
 *  当前开头的日期/时间命中——useEditorState selector 里调，doc 变化即重
 *  算；取消集合从扩展 storage 读（与装饰层同源）。 */
export function currentWhenToken(
  editor: { state: import("@tiptap/pm/state").EditorState; storage: object } | null | undefined
): WhenTok | null {
  if (!editor) return null;
  const cancelled = (editor.storage as { quickWhen?: { cancelled?: Set<string> } }).quickWhen
    ?.cancelled;
  const catCancelled = (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat
    ?.cancelled;
  return scanWhenToken(editor.state.doc, cancelled, catCancelled);
}

/** 保存路径过滤（quick 新建/草稿召回路径用）：resolveDueMeta 的结果若命中
 *  点击取消的名字（normWhen 归一——dueText 来自 markdown 可能带 `**`，
 *  两侧统一归一后必同 key），**持久化取消记忆**（dueAt:null + dueText 留档，
 *  与卡片 badge ✕ 的 dismissDue 同形态）——此前返回 undefined 只挡当次保存，
 *  取消只活在编辑器实例的 Set 里，后续任何编辑保存（quick 召回/主窗 Editor）
 *  经 resolveDueMeta 无记忆可用即复活 dueAt（2026-11-04 collector_db1afb47
 *  用户实锤「我点击取消了呀，怎么保存后还是能看到时间徽标」）；落了记忆，
 *  编辑路径的取消记忆分支（!prevDue && prevText 同 → 不复活）天然接住，
 *  连带不自动归「提醒」。循环三键不随记忆落（点取消整体退场同旧义）。
 *  编辑召回路径不适用（装饰 active 关、集合非空也只是残留）。 */
export function dueAfterCancel(
  editor: { storage: object } | null | undefined,
  due: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!due || typeof due.dueAt !== "number") return due;
  const cancelled = (editor?.storage as { quickWhen?: { cancelled?: Set<string> } } | undefined)
    ?.quickWhen?.cancelled;
  if (!cancelled?.size) return due;
  return cancelled.has(normWhen(String(due.dueText ?? "")))
    ? { dueAt: null, dueText: String(due.dueText ?? "") }
    : due;
}
