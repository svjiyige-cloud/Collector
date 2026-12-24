// ─── 弹窗关闭后的幽灵点击防护（2026-10-08 用户三轮实锤「点蒙层还是弹
//     编辑 sheet」）───
// React portal 事件沿组件树冒泡：蒙层（Overlay）也在 VoiceFixBadge 的
// 组件树里，蒙层 click 触发 Dialog 关闭（swallowGhostClick 挂上）后，
// **同一个 click 事件继续冒泡到卡片 onClick** = 打开编辑——swallow 拦得
// 住后续事件、拦不住当前正在冒泡的这个（DialogContent 的
// stopPropagation 也罩不住蒙层）。标记「刚关过弹窗」时间戳，卡片点击
// 入口最近关过弹窗即忽略——普适救所有「弹窗关闭透传」。
import type { MouseEvent as RMouseEvent, TouchEvent as RTouchEvent } from "react";

let overlayClosedAt = 0;

export const markOverlayClosed = () => {
  overlayClosedAt = Date.now();
};

export const recentlyOverlayClosed = () => Date.now() - overlayClosedAt < 350;

// ─── Dialog 内容区事件隔离（guardDialogLeak，2026-10-27 从 ai-note-block
//     收敛到零依赖事件工具模块——此前 4 份拷贝各自漂移）───
// React portal 事件沿**组件树**冒泡：portal 出去的 Dialog 仍在挂出方的
// 组件树里——touchstart 冒泡回卡片根的长按 500ms 计时器（弹卡片操作菜单，
// 2026-10-25 collector_ff98aa2a 真机实锤「弹窗里长按选中文本弹出『AI 结构
// 优化』菜单、操作透到底部」）、click 冒回卡片 onClick（误开编辑）、触屏
// 弹窗冒回 QuickSheet 的下滑关闭手势。弹窗内容区一律 stopPropagation 切断
// 外泄、**不 preventDefault**——原生滚动/文本选择照常。contextmenu 同款
// （2026-10-27 collector_4027e491 真机实锤「弹窗文本能选中但选中后没弹
// 复制菜单」：此前 preventDefault 双杀把系统菜单也一起禁了。冒泡与默认
// 行为是两回事——卡片长按菜单由 touchstart 计时器驱动（onTouchStart 已
// 切断）、contextmenu 冒回卡片根 handler 由 stopPropagation 切断，
// E8knIB7P 防线一条不少；系统右键/长按的复制/全选菜单还给用户）。
export const guardDialogLeak = {
  onClick: (e: RMouseEvent) => e.stopPropagation(),
  onContextMenu: (e: RMouseEvent) => e.stopPropagation(),
  onTouchStart: (e: RTouchEvent) => e.stopPropagation(),
  onTouchMove: (e: RTouchEvent) => e.stopPropagation(),
  onTouchEnd: (e: RTouchEvent) => e.stopPropagation(),
  onTouchCancel: (e: RTouchEvent) => e.stopPropagation(),
};

// ─── Esc 归属仲裁（2026-10-29 collector_e3648482 用户实锤「弹窗开着按返
//     回键，应该关闭弹窗，而不是直接回到收集库」）───
// __collectorBack（Android 返回键）与桌面 Esc 的 keydown 是广播，window 级
// 的视图导航/搜索/筛选清理监听都要让位：弹层真显示时这一发 Esc 属于弹窗，
// 返回键一层一层退（弹窗 → 搜索/多选 → 筛选 → 视图）。
// ⚠️ 必须按「真显示」判（hidden / 零布局盒不算，同 toast-dismiss-on-overlay
// 的 isShown 口径）：quick-sheet/AgentBanner 面板是 keepMounted 常驻 DOM，
// 只查选择器恒命中。也不能只看 querySelector 首个命中——常驻隐藏面板可能
// 排在真弹窗前面，全量扫到任一真显示即算开。
const MODAL_SEL = '[role="dialog"], [data-slot="sheet-content"]';

export function modalVisible() {
  for (const el of document.querySelectorAll<HTMLElement>(MODAL_SEL)) {
    if (!el.hidden && el.getClientRects().length > 0) return true;
  }
  return false;
}

// ─── 弹层打开广播（2026-11-07 collector_b9678ec1 用户实锤「编辑 sheet 起来
//     的时候，那个元信息的 tooltip 应该隐藏」；2026-11-14 collector_0af244b7
//     泛化「不管什么时候，弹窗出来的时候 tooltip 都要隐藏」）───
// 卡片上的元信息 Tooltip/Popover 是悬浮层：桌面 hover 打开后点卡片开弹窗，
// 指针离开触发源才收；移动端 Popover 由外部按压关闭——两条路径都靠「用户
// 交互离开」，弹窗抢到焦点/遮罩时并不保证触发，浮层就压在弹窗上了。
// 两个广播源：QuickEntry 编辑面 editing 变非空时；toast-dismiss-on-overlay
// 的 MO 观察到 dialog/sheet/手写菜单出现时（全弹窗覆盖）。MetaInfoSpot
// 等受控悬浮层收到即主动收起。
export const SHEET_OPEN_EVENT = "collector:sheet-open";

export const broadcastSheetOpen = () => {
  window.dispatchEvent(new CustomEvent(SHEET_OPEN_EVENT));
};