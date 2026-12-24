// ─── quick-sheet 历史召回状态（2026-10-24 collector_914f3abf「移动端编辑
//    sheet 也要能方便地进行记录切换，有时候想改之前的那条记录」）───
// 桌面 quick 的 ↑↓ 召回无键盘形态，移动端以列表入口替代（头部历史按钮 →
// 同 sheet 内切换 QuickHistoryList）。本 hook 持有列表视图态 + 召回绑定：
// 已存条目 → 保存 = 更新原条目（只送内容字段）；草稿 → 保存 = 新建——
// 语义同桌面 lib/quick-history 的 useQuickHistory.binding，quick-sheet 的
// submit 消费 recallRef 决定保存目标。
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Editor } from "@tiptap/react";
import type { QuickHistEntry } from "@/lib/quick-history";
import { logDiag } from "@/lib/diag";
import { scrollEditorToBottom } from "./quick-sheet-utils";

export interface QuickRecall {
  /** 已存条目 id：保存 = 更新原条目。 */
  itemId?: string;
  /** 未存草稿（多窗遗留）：保存 = 新建 + 清该草稿键。 */
  draftLabel?: string;
  /** 已存条目原 metadata（dueAt 保留/取消记忆判定用）。 */
  meta?: Record<string, unknown> | null;
}

export function useQuickRecall(editorRef: React.RefObject<Editor | null>) {
  /** 列表视图态（编辑器/工具栏隐藏、QuickHistoryList 占位）。 */
  const [histOpen, setHistOpen] = useState(false);
  const [recall, setRecall] = useState<QuickRecall | null>(null);
  // ref 镜像：QuickWhen 装饰的 active 闭包（静态 extensions）与 submit 读最新
  const recallRef = useRef<QuickRecall | null>(null);
  recallRef.current = recall;

  /** 打开列表：先收键盘（列表态编辑器隐藏，IME 挂着白占半屏——blur 即收，
   *  同 openPicker 的收键盘配方）。 */
  const openHistory = () => {
    setHistOpen(true);
    editorRef.current?.commands.blur();
    (document.activeElement as HTMLElement | null)?.blur();
  };

  /** 载入一条：单例 setContent（勿 key 重挂——ProseMirror 实例更替有竞态）+
   *  召回绑定 + 光标置末。⚠️ flushSync 先同步摘掉列表态的 hidden 再 focus：
   *  hidden 元素不可聚焦，且 focus 必须留在点按手势链内（Android WebView
   *  非手势链的 focus 拉不起 IME，异步 focus 会掉出手势链——键盘不回）。 */
  const pickHistory = (e: QuickHistEntry) => {
    flushSync(() => setHistOpen(false));
    setRecall(
      e.itemId ? { itemId: e.itemId, meta: e.meta } : e.draftLabel ? { draftLabel: e.draftLabel } : null
    );
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;
    ed.commands.setContent(e.md);
    // 黑匣子对账（同桌面 useQuickHistory.move 2026-10-30 版——本路径是
    // 2026-11-12 collector_834159c8 审计出的盲区：移动端列表召回此前无对账，
    // 丢行无现场）：装载后一拍对比期望/实际非空行数，丢失即上报 deviceLog
    const expectLines = e.md.split("\n").filter((l) => l.trim()).length;
    setTimeout(() => {
      if (ed.isDestroyed) return;
      const got = ed.getText().split("\n").filter((l) => l.trim()).length;
      if (got < expectLines) {
        logDiag(
          "recall-line-loss",
          `召回行数丢失 id=${e.itemId ?? e.draftLabel ?? "?"} 期望${expectLines}行实际${got}行 md头=${JSON.stringify(e.md.slice(0, 100))}`,
          "warn"
        );
      }
    }, 250);
    ed.commands.focus("end");
    scrollEditorToBottom(ed, [100, 300, 700]);
  };

  /** 归位（调用方在 editing 变化的 effect 里挂）：切换编辑目标/保存切回
   *  新建/关闭面板时清召回绑定 + 收列表。 */
  const reset = () => {
    setRecall(null);
    setHistOpen(false);
  };

  return { histOpen, setHistOpen, recall, setRecall, recallRef, openHistory, pickHistory, reset };
}
