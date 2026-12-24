import { tCurrent } from "@unified-service/i18n";
/**
 * quick 编辑器 `~HH:MM` 定时任务高亮（2026-11-21 用户需求「波浪号关键词输入
 * 时也要高亮和提示」——`~` 取代 `>` 成为定时任务触发词，与 QuickWhen 同构
 * 的三件套：装饰 / 点击取消 / 提示行数据源在 WhenHintBar 的 sched 分支）。
 *
 * 识别单点在 lib/delay-token（扫描/剥除/掩蔽同源）：命中 token（含循环后缀
 * `~9:00 每天`）上绿色装饰——上色即「保存会登记定时任务」，点击高亮 = 取消
 * （文本原样保留，退化为普通文本：不登记、也不设提醒——when-parse 的提醒
 * 识别统一掩蔽 delay token，见 matchWhen/resolveDueMeta）。
 *
 * 取消集在存储层 quickDelay.cancelled（按 hit.key 归一，同 QuickCat/QuickWhen
 * 机制）：doc 清空自动复位——保存清稿/切编辑目标/全删重来都是新一轮。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { scanDelayHits } from "@/lib/delay-token";

interface DelayRange {
  from: number;
  to: number;
  key: string;
}

/** 文档全文 + 字符绝对位置表（行间用 "\n" 占位，位置记 -1）。 */
function docText(doc: PMNode): { text: string; pos: number[] } {
  let text = "";
  const pos: number[] = [];
  let first = true;
  doc.descendants((node, at) => {
    if (!node.isTextblock) return true;
    if (!first) {
      text += "\n";
      pos.push(-1);
    }
    first = false;
    let abs = at + 1;
    node.forEach((child) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) {
          text += child.text[i]!;
          pos.push(abs + i);
        }
      } else if (child.isLeaf) {
        text += "￼"; // 原子内联节点（图片等）占位，不参与 token
        pos.push(-1);
      }
      abs += child.nodeSize;
    });
    return false;
  });
  return { text, pos };
}

/** 文档内全部定时 token 的高亮区间（保存域用 firstDelayToken，装饰域全标）。 */
function scanDelayRanges(doc: PMNode, skip?: Set<string>): DelayRange[] {
  const { text, pos } = docText(doc);
  if (!text.includes("~") && !text.includes("～")) return [];
  const out: DelayRange[] = [];
  for (const h of scanDelayHits(text)) {
    if (skip?.has(h.key)) continue;
    if (h.start >= h.end) continue;
    const from = pos[h.start];
    const to = pos[h.end - 1];
    if (from == null || to == null || from < 0 || to < 0) continue;
    out.push({ from, to: to + 1, key: h.key });
  }
  return out;
}

export const QuickDelay = Extension.create({
  name: "quickDelay",
  addOptions() {
    return { active: (): boolean => true };
  },
  addStorage() {
    return { cancelled: new Set<string>() };
  },
  addProseMirrorPlugins() {
    const opts = this.options;
    const ed = this.editor;
    const key = new PluginKey("quickDelayDeco");
    const cancelled = (): Set<string> | undefined =>
      (ed?.storage as { quickDelay?: { cancelled?: Set<string> } } | undefined)?.quickDelay
        ?.cancelled;
    return [
      new Plugin({
        key,
        props: {
          decorations(state) {
            if (!opts.active()) return DecorationSet.empty;
            const ranges = scanDelayRanges(state.doc, cancelled());
            if (!ranges.length) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              ranges.map((r) =>
                Decoration.inline(r.from, r.to, {
                  class: "quick-delay",
                  title: tCurrent("ui.cancelSchedule"),
                })
              )
            );
          },
          // 点击高亮区间 = 取消该 token（不删字符——文本原样保留，退化为
          // 普通文本）；dispatch 一个 meta 空事务触发装饰/提示重算
          handleDOMEvents: {
            click(view, event) {
              if (!opts.active()) return false;
              const el = (event.target as HTMLElement).closest?.(".quick-delay");
              if (!el) return false;
              const at = view.posAtDOM(el, 0);
              const ranges = scanDelayRanges(view.state.doc, cancelled());
              const hit = ranges.find((r) => at >= r.from && at <= r.to);
              if (!hit) return false;
              cancelled()?.add(hit.key);
              view.dispatch(view.state.tr.setMeta(key, { cancel: hit.key }));
              return true;
            },
          },
        },
        appendTransaction: (transactions, oldState, newState) => {
          // doc 清空（保存清稿/切编辑目标/全删重来）= 新一轮输入：取消集复位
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

/** editor 的 delay 取消集（WhenHintBar 定时分支与保存路径共用读取器）。 */
export function cancelledDelayOf(
  editor: { storage: object } | null | undefined
): Set<string> | undefined {
  return (editor?.storage as { quickDelay?: { cancelled?: Set<string> } } | undefined)?.quickDelay
    ?.cancelled;
}
