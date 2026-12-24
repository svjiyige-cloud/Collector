import { useEffect } from "react";
import { toast } from "sonner";
import { broadcastSheetOpen } from "./ui-events";

/** 弹层识别白名单：Base UI 弹层 portal 挂 body 的 data-slot（下拉/子弹单/
 *  浮窗/对话框/底部 sheet/下拉选择器）+ [role=menu] 兜底 + 手写 DOM 菜单的
 *  [data-overlay] 标记（条目右键菜单 actions.ts / 图片菜单 image-menu.ts
 *  不走组件库，创建时打的标）。tooltip 故意不在名单（悬停提示不挡操作，
 *  消它反而打断视觉）。 */
export const OVERLAY_OPEN_SEL = [
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="dropdown-menu-sub-content"]',
  '[data-slot="popover-content"]',
  '[data-slot="dialog-content"]',
  '[data-slot="sheet-content"]',
  '[data-slot="select-content"]',
  '[data-overlay]',
  '[role="menu"]',
].join(",");

/** 真正显示中的弹层元素：keepMounted 的关闭态靠 hidden 属性隐藏
 *  （base-ui DialogPopup: hidden: !mounted），hidden 或零布局盒 = 没开。
 *  getClientRects 顺带覆盖「容器被隐藏」——display:none 的祖先会让内部
 *  所有元素 rects 归零。 */
function isShown(el: HTMLElement) {
  return !el.hidden && el.getClientRects().length > 0;
}

/** node 自身或其子树里有没有「显示中」的弹层（portal 容器是 body 直接
 *  子级，弹层内容在容器内部——自身命中或深查都算出现）。 */
function overlayShownIn(node: HTMLElement) {
  if (node.matches(OVERLAY_OPEN_SEL)) return isShown(node);
  for (const el of node.querySelectorAll(OVERLAY_OPEN_SEL)) {
    if (isShown(el as HTMLElement)) return true;
  }
  return false;
}

/** 「弹窗出现 → 收悬浮 tooltip」的弹层子集（2026-11-14 collector_0af244b7
 *  用户需求「不管什么时候，弹窗出来的时候，那个 tooltip 都要隐藏」）：
 *  dialog/sheet/手写菜单/role=menu——命中即广播 SHEET_OPEN_EVENT，
 *  MetaInfoSpot 等受控悬浮层收到即收。**不含** popover/select/dropdown
 *  （meta 元信息浮窗移动端自己就是 Popover——广播会把自己收掉；交互型
 *  选择浮层与 tooltip 无抢占冲突）。是 OVERLAY_OPEN_SEL 的真子集，沿同款
 *  isShown 真显示判定。 */
const TOOLTIP_RETREAT_SEL = [
  '[data-slot="dialog-content"]',
  '[data-slot="sheet-content"]',
  "[data-overlay]",
  '[role="menu"]',
].join(",");

function retreatShownIn(node: HTMLElement) {
  if (node.matches(TOOLTIP_RETREAT_SEL)) return isShown(node);
  for (const el of node.querySelectorAll(TOOLTIP_RETREAT_SEL)) {
    if (isShown(el as HTMLElement)) return true;
  }
  return false;
}

/** 弹层出现即清 toast（2026-10-23 用户需求 collector_f6b55808「菜单或浮窗
 *  出现的时候 toast 要马上消失，不能残留，不然会影响之后在菜单或浮窗上的
 *  操作」）：toast 残留在底部会盖住后开的底部 sheet / 挡住菜单项。全弹层
 *  种类在这里一次性覆盖（三入口 App/quick/todo-float 都渲染 ThemedToaster），
 *  不用每个菜单组件各自接线。2026-11-14 collector_0af244b7 起同路叠加广播
 *  SHEET_OPEN_EVENT（dialog/sheet/菜单子集）：受控悬浮层（MetaInfoSpot 的
 *  元信息 tooltip）收到即收——「弹窗出来的时候 tooltip 都要隐藏」。
 *
 *  两路观察缺一不可：
 *  - childList（新增节点）：非 keepMounted 弹层、手写 DOM 菜单每次打开都
 *    新建 portal 节点；
 *  - hidden 属性翻转：keepMounted 弹层（quick-sheet 编辑面板，2026-10-24
 *    为修 TipTap 重挂碎裂改成常驻 DOM）打开时不新增节点，只把 popup 的
 *    hidden 摘掉——只盯 childList 会漏，编辑 sheet 弹起时 toast 照旧残留
 *    （2026-10-26 用户实锤 collector_5cf7523b）。 */
export function useToastsDismissOnOverlay() {
  useEffect(() => {
    const onOverlayShown = (node: HTMLElement) => {
      toast.dismiss(); // 无参 = 全部收掉
      if (retreatShownIn(node)) broadcastSheetOpen();
    };
    const added = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (!(n instanceof HTMLElement)) continue;
          if (overlayShownIn(n)) {
            onOverlayShown(n);
            return;
          }
        }
      }
    });
    added.observe(document.body, { childList: true });

    const shown = new MutationObserver((muts) => {
      for (const m of muts) {
        const t = m.target;
        if (!(t instanceof HTMLElement)) continue;
        // 不看方向：关闭中 target 带 hidden / 内部 rects 归零，isShown 自然
        // 判否；只在真显示时才清（重开 keepMounted 面板即命中）
        if (overlayShownIn(t)) {
          onOverlayShown(t);
          return;
        }
      }
    });
    shown.observe(document.body, {
      attributes: true,
      attributeFilter: ["hidden"],
      subtree: true,
    });

    return () => {
      added.disconnect();
      shown.disconnect();
    };
  }, []);
}
