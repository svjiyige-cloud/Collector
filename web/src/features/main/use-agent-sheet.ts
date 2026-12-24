// ─── Agent sheet 的手势与高度锚定（2026-10-29 从 AgentBanner 抽出——行数
//     守卫超限拆分，逻辑原文搬移零改动）───
// 两块自治逻辑，语义见各段注释：
// - 下拉收起（2026-10-22 collector_a509f2ed「允许下拉隐藏」；2026-10-27
//   collector_537a366c 手势区扩展）：手势区三处（顶部空白带+手柄+标题行 /
//   列表滚到顶的内容区），松手 >80px 判关、不足 0.2s 回弹。拖动**只改 DOM**
//  （imperative transform）——sheet 里可能有几百张卡片，每帧 setState 会
//   整面板重渲，拖动必卡。
// - 高度锚定（2026-10-27 collector_525b1869「高度不要跳变」）：内容区
//   minHeight = max(各 tab 内容估高)、上限实测可用视口——条目最多的 tab
//   定高，切 tab 时 sheet 高度恒定；估高只超上限被截断、低估则该 tab 内滚。
//   实测棘轮：激活面板真实内容高（scrollHeight）只涨不缩地并进锚定高度。
import {
  useLayoutEffect,
  useRef,
  useState,
  type TouchEvent,
} from "react";
import type { AgentBlocks } from "@/lib/task-zones";
import { estBlocksH } from "./agent-sheet-tabs";

export function useAgentSheetShell({
  open,
  close,
  blocks,
  activeTab,
}: {
  /** sheet 开态（高度锚定仅开时测）。 */
  open: boolean;
  /** 下拉判关的收起回调（setOpen(false)）。 */
  close: () => void;
  /** 双态项目分组（已领取/待阅，估高数据源）。 */
  blocks: AgentBlocks;
  /** 激活 tab（实测棘轮按它找面板）。 */
  activeTab: string;
}) {
  // ── 下拉收起 ──
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ active: false, startY: 0, y: 0 });
  const clearDragStyle = () => {
    const el = sheetRef.current;
    if (!el) return;
    el.style.transform = "";
    el.style.transition = "";
  };
  const applyDrag = (y: number) => {
    const el = sheetRef.current;
    if (!el) return;
    drag.current.y = y;
    el.style.transition = y > 0 ? "none" : "transform .2s";
    el.style.transform = y > 0 ? `translateY(${y}px)` : "";
  };
  const endDrag = () => {
    if (!drag.current.active) return;
    const d = drag.current.y;
    drag.current.active = false;
    drag.current.y = 0;
    if (d > 80) {
      // 清掉 inline 样式，把关闭动画交还 Base UI（否则 inline transition
      // 只含 transform，淡出失效）
      clearDragStyle();
      close();
      return;
    }
    applyDrag(0);
    window.setTimeout(() => {
      if (!drag.current.active) clearDragStyle();
    }, 240);
  };
  const headerTouch = {
    onTouchStart: (e: TouchEvent) => {
      drag.current.active = true;
      drag.current.startY = e.touches[0].clientY;
    },
    onTouchMove: (e: TouchEvent) => {
      if (!drag.current.active) return;
      applyDrag(Math.max(0, e.touches[0].clientY - drag.current.startY));
    },
    onTouchEnd: endDrag,
    onTouchCancel: endDrag,
  };
  // 列表下拉：只在列表已在顶端时接管；手势一旦向上就交还正常滚动
  const listTouch = {
    onTouchStart: (e: TouchEvent) => {
      const el = e.currentTarget as HTMLElement;
      if (el.scrollTop > 0) return;
      drag.current.active = true;
      drag.current.startY = e.touches[0].clientY;
    },
    onTouchMove: (e: TouchEvent) => {
      if (!drag.current.active) return;
      const dy = e.touches[0].clientY - drag.current.startY;
      if (dy < 0) {
        drag.current.active = false;
        drag.current.y = 0;
        applyDrag(0);
        return;
      }
      applyDrag(dy);
    },
    onTouchEnd: endDrag,
    onTouchCancel: endDrag,
  };
  // ── 高度锚定 ──
  // 可用视口按内容区顶沿实测（offsetTop 相对 sheet（fixed 弹层）不受进场
  // translateY / 下拉拖动 transform 影响——chrome 上方高度不用估算），底距
  // 读 sheet resolved 的 paddingBottom（含 safe-area）。首开时弹层 portal
  // 可能还没落 DOM——补几帧重试，测到即停。
  const contentRef = useRef<HTMLDivElement>(null);
  const [availH, setAvailH] = useState<number>();
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = contentRef.current;
      if (!el || el.offsetTop <= 0) return false;
      // 底距读 sheet（offsetParent=fixed 弹层）resolved 的 paddingBottom
      //（含 env(safe-area-inset-bottom)）——精确让位不溢出屏也不浪费；
      // 高度基线上限读 sheet 的 max-height（2026-10-27 collector_537a366c
      // 起 max-h 让出了状态栏高度，用 innerHeight 会把可用高度多算一截
      // 状态栏，锚定高过 sheet 上限就会顶出去）
      const sheet = el.offsetParent as HTMLElement | null;
      const padB = sheet
        ? parseFloat(getComputedStyle(sheet).paddingBottom) || 12
        : 12;
      const maxH = sheet ? parseFloat(getComputedStyle(sheet).maxHeight) : NaN;
      const base = Number.isFinite(maxH) && maxH > 0 ? maxH : window.innerHeight;
      setAvailH(base - el.offsetTop - padB);
      return true;
    };
    let raf = 0;
    let tries = 0;
    const tick = () => {
      if (measure()) return;
      if (++tries < 12) raf = requestAnimationFrame(tick);
    };
    tick();
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
    };
  }, [open]);
  const maxEst = Math.max(
    estBlocksH(blocks.claimed),
    estBlocksH(blocks.review),
  );
  // 实测棘轮：激活面板真实内容高（scrollHeight——内容超出面板时即为全量
  // 内容高）只涨不缩地并进锚定高度——估算偏低时首次切到高 tab 会短暂调
  // 一次，棘轮随即锁到实测，同一次 sheet 会话内后续切换零跳变。
  // 2026-11-19 collector_5cf54126 起关闭**不再重置**：sheet 走 SheetContent
  // keepMounted DOM 常驻（「弹窗关闭后保持状态」），棘轮值随挂载树存活，
  // 重开不重测不跳变——live 推送内容变化时 scrollHeight 只会触发新的只涨
  // 棘轮（useLayoutEffect 依赖 [open, activeTab]，重开/切 tab 复测），缩
  // 侧由 maxEst 估高与 availH 上限自然兜住，无缩跳风险。
  const [ratchetH, setRatchetH] = useState(0);
  useLayoutEffect(() => {
    if (!open) return;
    const el = contentRef.current?.querySelector<HTMLElement>(
      `[data-agent-tab="${activeTab}"]`,
    );
    if (el && el.scrollHeight > 0)
      setRatchetH((h) => (el.scrollHeight > h ? el.scrollHeight : h));
  }, [open, activeTab]);
  const anchorH =
    availH != null ? Math.min(Math.max(maxEst, ratchetH), availH) : undefined;
  return { sheetRef, headerTouch, listTouch, contentRef, anchorH };
}
