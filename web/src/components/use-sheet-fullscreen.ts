// ─── 快录 sheet 的全屏拉伸手势（2026-10-21 collector_b81e7ae5）───
// 上拉（drag handle / header）松手越阈 → 面板展开到全屏；全屏态下拉
// 松手越阈回半屏。与既有下拉关闭手势（use-sheet-dismiss）分层共存：
// - 基态：下拉 = dismiss 原语义（分层收缩/关闭），上拉叠加全屏检测——本
//   hook 包住 dismiss 的三个 handler；app 内拖动跟手走「生长片」（capSet）
// - 全屏态：本 hook 接管下拉（回半屏），不再走 dismiss——防「全屏下拉
//   直接把 sheet 关掉」；选图展开态（showPicker）优先级更高，仍由 dismiss
//   的「先收选区」层处理（收起后 full 态接管窗口高度）。
// ⚠️ 浮层（overlay）不拉长（2026-10-24 collector_463d6630「悬浮窗 sheet 这边
// 不用拉长」）：上拉手势在 overlay 形态整体退役（full 恒 false，下拉只走
// dismiss——基态下拉改为贴底最小化，见 quick-sheet 的 onBaseDismiss）；
// 选图展开的原生 setPanelFullscreen 通道不受影响（那是另一回事）。
// app 内 sheet 照旧（纯 CSS 全屏，键盘不动）。
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { overlayPanelFullscreen } from "@/lib/floating-ball";

/** 上拉进全屏的触发阈值（px）；下拉回半屏与 dismiss 的关闭阈值同用 80。 */
const EXPAND_AT = 64;
const COLLAPSE_AT = 80;

export function useSheetFullscreen({
  overlay,
  showPicker,
  closePicker,
  fullRef,
  dismiss,
}: {
  overlay: boolean;
  showPicker: boolean;
  closePicker: (refocus?: boolean) => void;
  /** editorRef 已不消费（原全屏 blur 已随原生 keepFocus 解耦退役），类型
   *  保留——调用方 quick-sheet 仍传，签名稳定零改动。 */
  editorRef?: React.RefObject<Editor | null>;
  /** 全屏态的同步镜像（quick-sheet 持有——closePicker/closeWithIme 定义在
   *  本 hook 之前，读 state 会滞后一拍）。 */
  fullRef: React.RefObject<boolean>;
  dismiss: {
    onTouchStart: (e: React.TouchEvent) => void;
    onTouchMove: (e: React.TouchEvent) => void;
    onTouchEnd: () => void;
  };
}) {
  const [full, setFull] = useState(false);
  // 基态上拉（2026-10-22 collector_ca5c132c 用户实锤「拉上去一点也不流畅，
  // 直接跳上去」后曾加跟手；2026-10-23 真机实锤「拉一点闪一点」「整个视图
  // 碎了」三版跟手全灭——React state 高度 / DOM 直写面板 height / DOM 直写
  // 编辑器 max-height 逐帧全碎。**取证（CDP screencast 504 帧渲染器内容 +
  // screencap 合成快照均完好）**：碎不在渲染器/合成器，在 ColorOS 呈现管线
  // （fixed 面板逐帧 reflow 的 HWC 实时撕裂，仅肉眼可见，截图通道一律重合
  // 成拍不出）；下拉关闭不碎正因它只走 transform（合成器属性零 reflow）。
  // 终案（四修）：**面板布局拖动全程恒定**，跟手交给「生长片」scaleY（同
  // transform 零 reflow 原理，见 capSet）；松手越阈一次布局过渡进全屏。
  const sheetRef = useRef<HTMLDivElement | null>(null); // 调用方挂到 SheetContent
  fullRef.current = full; // 每渲染同步（写入者唯此一处 + 下面的复位路径）
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const showPickerRef = useRef(showPicker);
  showPickerRef.current = showPicker;
  const closePickerRef = useRef(closePicker);
  closePickerRef.current = closePicker;
  const upStart = useRef<number | null>(null); // 基态上拉检测起点
  const fsStart = useRef<number | null>(null); // 全屏态下拉起点
  const fsDragging = useRef(false);
  const pullDown = useRef(0); // 全屏下拉累计位移（只记账，松手才判定）
  const baseH = useRef(0); // 基态面板自然高（capSet 首拍记，collapseNow 的过渡目标）
  // 全屏接管手势判定（选图展开态让位 dismiss 的收选区层；触屏事件从
  // touchstart 的目标元素派发，渲染中途换 handler 不影响在途手势）
  const fsMode = full && !showPicker;

  const enterFull = () => {
    // overlay 不拉长（2026-10-24 collector_463d6630）——上拉手势已退役，
    // 此处硬门兜底（未来误接也不会把浮层拉全屏）；app 内 sheet 纯 CSS 全屏
    if (fullRef.current || showPickerRef.current || overlayRef.current) return;
    setFull(true);
    fullRef.current = true;
    try {
      navigator.vibrate?.(10); // 触觉确认（best-effort，同长按保存）
    } catch {}
  };
  /** 全屏 → 半屏。**一次性切换，绝不做 height 过渡**（2026-10-23 真机实锤
   *  「拉下来会碎裂闪烁」：CSS height 动画的每一帧都是布局 reflow——等于把
   *  逐帧 reflow 碎源请回来，「单次过渡不碎」是错误判断）。面板 fixed bottom
   *  → 高度变小是顶部下移、底部和工具栏不动。React 侧 full→false 时内联
   *  height（100svh）随之移除，vendor 的 data-[side=bottom]:h-auto 接管。 */
  const collapseNow = () => {
    if (!fullRef.current) return;
    fullRef.current = false;
    setFull(false);
    try {
      navigator.vibrate?.(10);
    } catch {}
    if (overlayRef.current) overlayPanelFullscreen(false);
  };
  const exitFull = collapseNow; // 对外语义名不变（scrim/空白点击同走）
  /** 状态与浮层窗口高度无条件复位（关闭/切换目标/重开路径统一走）。 */
  const resetFull = () => {
    setFull(false);
    fullRef.current = false;
    if (overlayRef.current) overlayPanelFullscreen(false);
  };

  // ── 生长片（grow cap）：app 内基态上拉跟手 ──
  // 面板布局全程恒定（零 reflow = 不碎的铁律），面板上方叠一个同色圆角块，
  // 每帧只改 scaleY（transform 合成器层）——视觉上面板顶部跟手指生长
  //（2026-10-23 用户定案「上边那部分在拉，不是整个 sheet 移」+「快捷操作栏
  // 全程不要动」）。fixed 元素不占文档流、scaleY(0) 常驻零布局；bottom/height
  // 在手势首拍直写一次（贴面板顶）。quick-sheet 渲染载体、capRef 由 hook 持有。
  const capRef = useRef<HTMLDivElement | null>(null);
  const capOn = useRef(false);
  const capSpan = useRef(0); // 基态顶 → 屏顶的距离（首拍定死，跟手比例分母）
  const capSet = (dy: number) => {
    const cap = capRef.current;
    const sheet = sheetRef.current;
    if (!cap || !sheet || overlayRef.current) return;
    if (!capOn.current) {
      // 首拍：定位 + 记基态高（一次性写入，之后每帧只动 transform）
      baseH.current = sheet.offsetHeight;
      capSpan.current = Math.max(60, window.innerHeight - baseH.current);
      cap.style.bottom = `${baseH.current}px`;
      cap.style.height = `${capSpan.current}px`;
      cap.style.transition = "none";
      capOn.current = true;
    }
    const k = Math.max(0, Math.min(1, dy / capSpan.current));
    cap.style.transform = k > 0 ? `scaleY(${k})` : "";
  };
  /** 生长片收回（不足阈值松手/转下拉/打断）：transform .15s 过渡回 scaleY(0)。 */
  const capHide = () => {
    const cap = capRef.current;
    if (!cap || !capOn.current) return;
    capOn.current = false;
    cap.style.transition = "transform .15s ease-out";
    cap.style.transform = "";
  };

  // 基态：包住 dismiss（下拉原语义）+ 上拉全屏检测（松手判定）
  /** app 内 sheet 越阈进全屏：生长片**瞬收**（面板同帧同色顶上补齐，视觉
   *  零变化），面板高度由 React full 渲染**一次性**切到 100svh——不钉 px、
   *  不加 transition：height 动画每帧 reflow = ColorOS 呈现层撕裂（2026-10-23
   *  真机实锤「拉上去会闪/拉下来碎裂」）。fixed bottom 向上生长 = 底部与
   *  工具栏不动。 */
  const expandNow = () => {
    const cap = capRef.current;
    if (cap && capOn.current) {
      capOn.current = false;
      cap.style.transition = "none";
      cap.style.transform = "";
    }
    const sheet = sheetRef.current;
    if (sheet) {
      sheet.style.removeProperty("height");
      sheet.style.removeProperty("transition");
    }
    enterFull();
  };
  const baseTouchStart = (e: React.TouchEvent) => {
    upStart.current = e.touches[0].clientY;
    dismiss.onTouchStart(e);
  };
  const baseTouchMove = (e: React.TouchEvent) => {
    dismiss.onTouchMove(e);
    if (upStart.current == null || fullRef.current) return;
    // 浮层：不拉长（2026-10-24 collector_463d6630）——上拉手势整体退役，
    // 下拉 dismiss 原样透传（基态下拉 = 贴底最小化，由 quick-sheet 的
    // onBaseDismiss 接管）
    if (overlayRef.current) return;
    const dy = upStart.current - e.touches[0].clientY;
    // app 内：生长片跟手（面板零布局写入，见 capSet 注释），越阈与否松手才判
    if (dy > 0) capSet(dy);
    else if (capOn.current) capHide(); // 转下拉：收片交还 dismiss 原语义
  };
  const baseTouchEnd = (e: React.TouchEvent) => {
    const yEnd = e.changedTouches[0]?.clientY;
    if (
      upStart.current != null &&
      yEnd != null &&
      !fullRef.current &&
      !overlayRef.current &&
      upStart.current - yEnd > EXPAND_AT
    ) {
      expandNow();
    } else {
      capHide();
    }
    upStart.current = null;
    dismiss.onTouchEnd();
  };

  // 全屏态：下拉松手判定（零跟手零写入——2026-10-23 用户定案「快捷操作栏
  // 全程不要动」：跟手平移会拖着工具栏走，改为纹丝不动 + 越阈平滑收回）
  const fullTouchStart = (e: React.TouchEvent) => {
    fsStart.current = e.touches[0].clientY;
    fsDragging.current = true;
    pullDown.current = 0;
  };
  const fullTouchMove = (e: React.TouchEvent) => {
    if (!fsDragging.current || fsStart.current == null) return;
    pullDown.current = Math.max(0, e.touches[0].clientY - fsStart.current);
  };
  const fullTouchEnd = () => {
    fsDragging.current = false;
    fsStart.current = null;
    const d = pullDown.current;
    pullDown.current = 0;
    if (d > COLLAPSE_AT) collapseNow();
  };

  // 挂到手势面（handle/header）的最终 handler：按当前态路由（touchend 要
  // 读 changedTouches 判定松手 dy，事件得传进来）
  const touchStart = (e: React.TouchEvent) =>
    fsMode ? fullTouchStart(e) : baseTouchStart(e);
  const touchMove = (e: React.TouchEvent) =>
    fsMode ? fullTouchMove(e) : baseTouchMove(e);
  const touchEnd = (e: React.TouchEvent) =>
    fsMode ? fullTouchEnd() : baseTouchEnd(e);
  /** 手势被系统打断（页面抢滚动/来电）：生长片收回（transform 过渡），面板
   *  布局从未动过无残留；expandNow 已钉的 height 由其 rAF 回调正常走完进
   *  全屏（越阈已成立 = 用户意图明确）。 */
  const touchCancel = () => {
    upStart.current = null;
    fsDragging.current = false;
    fsStart.current = null;
    pullDown.current = 0;
    capHide();
  };

  // 原生 scrim 点击转发口（QuickPanel 触摸 → __collectorShrink）包一层：
  // 全屏态优先退全屏（分层：全屏 → 选区/键盘 → 彻底关）。⚠️ 本 hook 必须
  // 在 use-sheet-dismiss 之后调用——effect 执行序保证包到它装的那个；同时
  // 防「浮层以全屏高窗口被直接 hide」（lp.height 跨开合复用，残留全屏高
  // 下次打开就是一整屏面板）。
  const exitFullRef = useRef(exitFull);
  exitFullRef.current = exitFull;
  useEffect(() => {
    const w = window as unknown as { __collectorShrink?: () => boolean };
    const prev = w.__collectorShrink;
    w.__collectorShrink = () => {
      if (fullRef.current) {
        exitFullRef.current();
        return true;
      }
      return prev?.() ?? false;
    };
    return () => {
      w.__collectorShrink = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    full,
    /** app 内 sheet 的面板 ref（越阈进全屏时钉 px 起点 + 单次过渡，见上）。 */
    sheetRef,
    /** 生长片载体（quick-sheet 渲染常驻 fixed 元素挂此 ref，见 capSet 注释）。 */
    capRef,
    touchStart,
    touchMove,
    touchEnd,
    touchCancel,
    exitFull,
    resetFull,
  };
}
