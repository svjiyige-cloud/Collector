// ─── 快录面板的关闭交互（下拉手势 + 分层收缩）───
// drag handle 下拉关闭：整卡跟手（dy 提升 state 驱动面板平移），松手超
// 80px 判关闭、不足回弹（回弹走 CSS transition，拖动中关 transition）。
// 分段式收缩（2026-09-27 用户定案）：下拉 / scrim 点击 / 面板空白点击
// 三条路共用——有层先收一层（选图展开→收选区回面板；键盘弹着→只收键盘
// sheet 留底部基态），已是基态才彻底收起。返回 false = 已是基态。
// 基态下拉的落点可覆写（onBaseDismiss，2026-10-24 collector_463d6630）：
// 浮层形态传「贴底最小化」——sheet 落到最底部不消失（蒙层撤、放开背后
// 应用操作），app 内不传保持「彻底收起」原语义。
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { overlayKeyboard } from "@/lib/floating-ball";

export function useSheetDismiss({
  editorRef,
  showPicker,
  closePicker,
  closeWithIme,
  onBaseDismiss,
}: {
  editorRef: React.RefObject<Editor | null>;
  showPicker: boolean;
  closePicker: (refocus?: boolean) => void;
  closeWithIme: (viaGesture?: boolean) => void;
  /** 基态下拉的替代落点（overlay = 贴底最小化）；不传 = 关闭面板。 */
  onBaseDismiss?: () => void;
}) {
  const baseDismissRef = useRef(onBaseDismiss);
  baseDismissRef.current = onBaseDismiss;
  const [dragY, setDragY] = useState(0);
  const dragging = useRef(false);
  const startY = useRef(0);
  const imeKilledInDrag = useRef(false);
  // 手势真关闭标记（2026-11-05 collector_bfd7fe6a「下拉关闭末段卡顿」）：
  // 宿主据此把退场改成「从松手位置接着滑出屏幕」（ending 位移出屏 +
  // transition 剔除 transform 通道，见 quick-sheet）。⚠️ 置位/复位的唯一
  // 入口 = 宿主 closeWithIme(viaGesture)——手势路径传 true、其余关闭路径
  // 进门即清回 false；不依赖任何异步回调的复位时序（后台 tab 节流会让
  // setTimeout 迟到，迟到的复位漏进下次非手势关闭 = ending 错用出屏位移）
  const dragDismissRef = useRef(false);

  const onTouchStart = (e: React.TouchEvent) => {
    dragging.current = true;
    imeKilledInDrag.current = false;
    startY.current = e.touches[0].clientY;
  };

  const shrinkLayer = (): boolean => {
    if (showPicker) {
      closePicker(false); // 展开态：收选区回面板（不关）
      return true;
    }
    if (editorRef.current?.isFocused) {
      editorRef.current?.commands.blur(); // 键盘弹着：只收键盘，sheet 留在底部
      overlayKeyboard(false);
      return true;
    }
    return false;
  };
  const shrinkRef = useRef(shrinkLayer);
  shrinkRef.current = shrinkLayer;

  // 原生 scrim 点击转发口（QuickPanel 触摸→evaluateJavascript）：分层收缩，
  // 基态才彻底关（close 桥=原生 hide）
  useEffect(() => {
    (window as unknown as { __collectorShrink?: () => boolean }).__collectorShrink = () => {
      if (shrinkRef.current()) return true;
      (window as unknown as { CollectorBridge?: { close?: () => void } })
        .CollectorBridge?.close?.();
      return true;
    };
    return () => {
      delete (window as unknown as { __collectorShrink?: () => boolean }).__collectorShrink;
    };
  }, []);

  const onTouchMove = (e: React.TouchEvent) => {
    if (!dragging.current) return;
    const dy = Math.max(0, e.touches[0].clientY - startY.current);
    setDragY(dy);
    // 拖动越过 ~40px：软键盘立即隐藏（不等松手）
    if (dy > 40 && !imeKilledInDrag.current) {
      imeKilledInDrag.current = true;
      editorRef.current?.commands.blur();
      overlayKeyboard(false);
    }
  };
  const onTouchEnd = () => {
    dragging.current = false;
    const dismiss = dragY > 80;
    // 逐层收（选区→键盘），基态落点：onBaseDismiss（浮层=贴底最小化）优先，
    // 无覆写才彻底隐藏
    if (dismiss && !shrinkLayer()) {
      const alt = baseDismissRef.current;
      if (alt) {
        // 浮层贴底最小化：面板不隐藏，保持回弹原语义
        setDragY(0);
        alt();
      } else {
        // app 内真关闭（2026-11-05 collector_bfd7fe6a）：dragY 不清零——
        // transform 停在松手位置（连续、不回弹），退场由 translate 通道从
        // 该位置接着滑出屏幕；dragY 的归零交给宿主的关闭 500ms 窗
        //（面板隐藏后）+ 重开兜底。清零回弹会让 transform(松手位置→0)
        // 与 ending 下沉(0→55vh) 两通道反向并行，合成位移先顿后爬在
        // 屏内悬停——「停在那里一会儿才完全隐藏」的卡顿来源。
        // viaGesture=true 在 closeWithIme 入口分流（而非这里置 ref）：
        // 非手势关闭一律把标记清回 false，复位不依赖异步回调时序
        closeWithIme(true);
      }
      return;
    }
    // 未越阈回弹 / 分层收缩（收选区·键盘不关面板）——弹回基态
    setDragY(0);
  };

  return {
    dragY,
    setDragY,
    dragDismissRef,
    dragging,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    shrinkLayer,
  };
}
