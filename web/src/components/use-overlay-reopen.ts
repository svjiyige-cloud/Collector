// ─── 浮层窗口重开重置（WebView 摘窗 → hidden、重挂 → visible）───
// ① 选图网格收回（权限申请跳走再回来后重新点图片 = picker 重新 mount 重新
//    queryImages——否则停留上次的错误态）
// ② 回到干净新建态——保存/收起后 React 树未卸载（窗口只是 removeView），
//    editing 不变则打开 effect 不重跑，内容与「已保存」状态会原样残留到
//    下次打开（真机「第二次打开还是之前保存的内容和状态」）。已保存路径
//    草稿已清 → 空白；中途收起路径草稿在 → 恢复草稿继续写。顺带重查
//    pending 截图（原生 700ms 去抖落盘在关窗期间已完成）
import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { readQuickDraftForRestore } from "@/lib/draft";

export function useOverlayReopen({
  overlay,
  editor,
  editing,
  onResetPicker,
  onOverlayReset,
}: {
  overlay: boolean;
  editor: Editor | null;
  editing: unknown;
  /** visible 时先收回选图网格（全形态）。 */
  onResetPicker: () => void;
  /** overlay 主路径进入时的状态复位（setSaved(false)——「已保存」不跨重开残留）。 */
  onOverlayReset: () => void;
}) {
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      onResetPicker();
      // editor 未就绪（冷启动首开竞态）不整体短路（collector_0c5835c2 真机
      // 实锤：editor null 时 onOverlayReset/startPolling 全没跑，槽里有新鲜
      // 截图无人读——首开不插入、图片按钮也不闪）。onOverlayReset 内部
      // （quick-sheet）对 editorRef 已全部判空；setContent/focus 才真需要
      // editor。截图边沿读不在此做（app 回前台也会触发 onVis——读了就是
      // 绕过消费闸门的误消费）：startPolling 挂的 collector-panel-shown
      // 监听（show() 广播两拍）覆盖「先截图后开面板」，且过 panelShown
      // 闸门。
      if (overlay && editing !== null) {
        onOverlayReset();
        if (editor) {
          editor.commands.setContent(readQuickDraftForRestore() ?? "");
          editor.commands.focus("end");
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay, editor, editing]);
}
