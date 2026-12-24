// ─── 划选引用捕获·共享单点（2026-12-05 collector_8833a99b 通知卡划选添注
//     从 notice-quote-pop.tsx 抽出——单通知弹窗浮框与通知中心多卡标注浮框
//     共用同一套「选区 → 引用快照」语义，别两处各养一份）───
// 职责：文档选区 → 引用文本快照 + 锚点 viewport 矩形 + 活 Range（滚动跟随
// 用）。选区归属判定由调用方的 match 回调给出（返回所属 key，null = 不属于
// 任何正文容器）：单通知弹窗用 bodyRef contains，通知中心用卡片正文容器
// 的 [data-nq-body] 祖先查找。
//
// 2026-12-05 collector_db95bbf9 划选稳定口径（用户定案三条）：
// ① 划选没停下来不弹——pointer 按住（拖选进行中）期间 selectionchange
//    全忽略、不启动计时；pointerup 后 settle 一拍再捕获（水滴手柄微调/
//    双击第二击余量）。键盘选区（无 pointer）退化为长防抖兜底；
// ② 纯划选复制不冲突——浮框出现不抢焦点（文档选区不塌，⌘C/右键拷贝
//    照常）；copy 到非浮框内容时浮框自动收起（复制完不用再点 ✕）；
//    所有收起路径都不清文档选区，改走指纹防重弹；
// ③ 不自动聚焦输入框（撤销 collector_3f9707db 的自动聚焦）。
import { useEffect, useRef } from "react";
import type { RefObject } from "react";
/** 引用正文截断（展示侧各自再截；完整引用进任务书，上限 1500 字防刷爆）。 */
export const QUOTE_MAX = 1500;

/** 捕获到的选区快照：引用文本 + 锚点矩形（viewport 坐标）+ 活 Range。 */
export interface QuoteSel {
  text: string;
  top: number;
  bottom: number;
  left: number;
  width: number;
  range: Range | null;
}

/** 选区 → {key, sel}（不在 match 认领的容器内 / 空选区 / 选在浮框自身
 *  （改写批注时选字）返回 null）。key = match 回调给的归属标识（单弹窗 =
 *  条目 id 恒一；通知中心 = 划中的那张卡的条目 id）。 */
export function captureQuote(
  match: (node: Node) => string | null,
  pop: HTMLElement | null,
): { key: string; sel: QuoteSel } | null {
  const s = document.getSelection();
  if (!s || s.isCollapsed || s.rangeCount === 0) return null;
  const node = s.anchorNode;
  // 选在浮框自己里（改写批注时选字）不算正文选区
  if (node && pop?.contains(node)) return null;
  if (!node) return null;
  const key = match(node);
  if (!key) return null;
  const text = s.toString().replace(/\s+/g, " ").trim();
  if (!text) return null;
  const rect = s.getRangeAt(0).getBoundingClientRect();
  return {
    key,
    sel: {
      text: text.length > QUOTE_MAX ? text.slice(0, QUOTE_MAX) + "…" : text,
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      width: rect.width,
      range: s.getRangeAt(0).cloneRange(),
    },
  };
}

/** pointerup 后的稳定等待（水滴手柄微调 / 双击第二击的余量；也拦住
 *  单击后残留旧选区的空捕获窗口——单击先塌选区，settle 时已捕不到）。 */
const POINTER_SETTLE = 250;
/** 无 pointer 的选区变化（键盘 shift 选择等）防抖兜底；触屏水滴若不派发
 *  pointer 事件也走这条（拖选中途停顿超时弹出的概率随防抖拉大而收敛）。 */
const KEYBOARD_DEBOUNCE = 600;

/** 选区指纹（防重弹）：边界容器在父节点中的序位 + 偏移 + 文本。收起浮框
 *  时记下，之后残留选区再触发 selectionchange（他处 focus 变化等）指纹
 *  相同不重开；用户重新拖选同段文字只要边界变了就是新选区，照常弹。 */
export function quoteFingerprint(sel: QuoteSel): string {
  const r = sel.range;
  if (!r) return sel.text;
  const id = (n: Node) => {
    const p = n.parentNode;
    if (!p) return n.nodeName;
    return `${p.nodeName}/${Array.prototype.indexOf.call(p.childNodes, n)}`;
  };
  return `${id(r.startContainer)}@${r.startOffset}-${id(r.endContainer)}@${r.endOffset}:${sel.text}`;
}

/** useQuoteCapture 入参。match/pop 语义同 captureQuote；onCapture 在划选
 *  稳定且未被指纹拦截时拿到捕获结果。 */
export interface QuoteCaptureOpts {
  match: (node: Node) => string | null;
  pop: RefObject<HTMLElement | null>;
  onCapture: (got: { key: string; sel: QuoteSel }) => void;
  /** copy 事件发生时浮框是否在开（false 不动作）。 */
  copyActive?: () => boolean;
  /** copy 命中（复制的内容不是浮框自己的输入框）→ 收起浮框。 */
  onCopyDismiss?: () => void;
}

/** 划选稳定捕获共享 hook（collector_db95bbf9 三条口径的载体）：拖选中
 *  不弹、复制不冲突、指纹防重弹。返回 registerDismissed——调用方所有
 *  收起路径（✕ / 外点 / 提交）都要报一次指纹，防残留选区「关了又弹」。 */
export function useQuoteCapture(opts: QuoteCaptureOpts): {
  registerDismissed: (sel: QuoteSel) => void;
} {
  const dismissedRef = useRef<string | null>(null);
  // latest-ref：事件回调经 oRef 取每渲染最新的 opts（match/pop/onCapture
  // 都是渲染期闭包），主 effect 只挂一次
  const oRef = useRef(opts);
  useEffect(() => {
    oRef.current = opts;
  });
  useEffect(() => {
    const ptrs = new Set<number>();
    let timer = 0;
    const tryCapture = () => {
      const o = oRef.current;
      const got = captureQuote(o.match, o.pop.current);
      if (!got) return;
      const fp = quoteFingerprint(got.sel);
      if (fp === dismissedRef.current) return; // 残留选区防重弹
      dismissedRef.current = null;
      o.onCapture(got);
    };
    const settle = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tryCapture, ms);
    };
    // pointer 按住 = 拖选进行中：选区未稳定，selectionchange 不启动计时；
    // 多点触控按 pointerId 集合跟踪，全部抬起才算停下来
    const onSelChange = () => {
      // 清空后重新划同一段也算新选区，不能沿用上次复制或关闭时的指纹。
      if (document.getSelection()?.isCollapsed) dismissedRef.current = null;
      if (ptrs.size > 0) return;
      settle(KEYBOARD_DEBOUNCE);
    };
    const onDown = (e: PointerEvent) => {
      ptrs.add(e.pointerId);
      window.clearTimeout(timer);
    };
    const onUp = (e: PointerEvent) => {
      ptrs.delete(e.pointerId);
      if (ptrs.size === 0) settle(POINTER_SETTLE);
    };
    // 纯划选复制闭环：⌘C/右键拷贝后浮框自动收起（不清选区——拷贝动作
    // 本身需要它）；复制浮框内草稿（输入框 copy）不收
    const onCopy = (e: ClipboardEvent) => {
      const o = oRef.current;
      // 如果松手后立即复制，取消尚未触发的捕获，避免复制完才弹出。
      window.clearTimeout(timer);
      if (!o.onCopyDismiss || !o.copyActive?.()) return;
      const t = e.target as Node | null;
      if (t && o.pop.current?.contains(t)) return;
      o.onCopyDismiss();
    };
    document.addEventListener("selectionchange", onSelChange);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onUp, true);
    document.addEventListener("copy", onCopy, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", onSelChange);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
      document.removeEventListener("copy", onCopy, true);
    };
  }, []);
  return {
    registerDismissed: (sel: QuoteSel) => {
      dismissedRef.current = quoteFingerprint(sel);
    },
  };
}
