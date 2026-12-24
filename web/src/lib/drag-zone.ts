// ─── 桌面浮窗手动拖动（2026-10-24 collector_c3229cee 终修）───
// 退役 data-tauri-drag-region（wry 自动 startDragging → tao drag_window 在
// currentEvent 已是 mouseMoved 时用**屏幕全局坐标**合成窗口系 mousedown——
// 首次拖动锚点错位窗口「快速右移一下」，上游 tao 0.37.2 未修）。改自定义
// 标记 data-drag-zone + mousedown invoke Rust drag_move_start（CG 轮询手动
// 平移，见 lib.rs）。豁免集对齐 wry 原语义（输入控件不触发拖动）。
import { isDesktop } from "./platform";

/** 不触发拖动的目标（wry drag-region 原豁免集 + 项目实际：.tiptap 是 contenteditable 已覆盖）。 */
const EXCLUDE = 'button, input, textarea, select, option, a, video, audio, [contenteditable="true"], [contenteditable=""]';

/** mousedown 目标是否算「拖动把手命中」（drag-zone 命中且不在豁免集内）——
 * 高度自适应的拖动 hold 与拖动本体共用同一口径（2026-10-25 collector_abdada61：
 * 两处口径不一致时，编辑器内按住选文本也进 hold，拖出窗口松手 mouseup 丢失
 * → dragging 卡死 → 窗口高度永久固定）。 */
export function isDragHandleTarget(t: EventTarget | null): boolean {
	if (!(t instanceof HTMLElement)) return false;
	return !!t.closest("[data-drag-zone]") && !t.closest(EXCLUDE);
}

/** 挂在带 data-drag-zone 容器的 onMouseDown（deep 语义：子树 mousedown 冒泡命中即拖）。 */
export function dragZoneMouseDown(e: React.MouseEvent) {
  if (e.button !== 0 || !isDesktop) return;
  if (!isDragHandleTarget(e.target)) return;
  void import("@tauri-apps/api/core").then(({ invoke }) => invoke("drag_move_start"));
}
