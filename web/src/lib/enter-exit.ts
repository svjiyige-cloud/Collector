/**
 * 出现/消失动画基建（2026-10-29 collector_70f721df 用户定案「以后都要
 * 动画化」）：条件渲染的瞬时 mount/unmount 是「突兀」的根源——本文件提供
 * **延迟卸载** hook，配套动画类在 index.css（.banner-enter/.banner-leave/
 * .animate-section-in 等）。
 *
 * 使用模式（横幅/浮钮类「有内容才渲染」组件）：
 * 1. `const { visible, leaving } = useExitKeep(hasContent)`；
 * 2. `if (!visible) return null`（原来是 `if (!hasContent)`）；
 * 3. 容器 class 挂 `leaving ? "banner-leave" : "banner-enter"`——进场动画
 *    在 mount 时播一次，退场由 CSS transition 收拢（高度/边距/内边距全收，
 *    下方内容平滑合缝），ms 后真正卸载。
 *
 * active 中途回升（撤销/他端又推来）自动取消退场——不做半途反转动画，
 * 直接回常态（罕见路径，保持简单）。
 */
import { useEffect, useRef, useState } from "react";

/** 「挂载后才从无到有」的进场脉冲（2026-11-26 collector_a14db82e）：active 在
 * 组件挂载之后由 false 翻 true 的**那一帧**起返回 true，并持续 ms（动画播完
 * 才摘类——keyframes 类中途被摘动画即取消）；挂载时就为 true（列表首帧 /
 * 切视图整卡新挂载——所有卡片同时在落位，再各自展开只会互相挤抖）或一直
 * 为 false → 恒 false。
 *
 * ⚠️ 必须渲染期就能给出 true：等 effect 里再置位，首帧是「完整态」、下一帧
 * 才跳回起点播展开——先闪一下再收拢重放。所以上一拍 active 记在 ref 里、
 * **只在 effect 里追平**（render 期写 ref 在被丢弃的渲染 / 连续两次渲染下
 * 会把这一拍吃掉；useExitKeep 的 phase 同款纪律）。 */
export function useEnterPulse(active: boolean, ms = 300): boolean {
  const prev = useRef(active);
  const [hold, setHold] = useState(false);
  const turning = active && !prev.current;
  useEffect(() => {
    if (turning) {
      prev.current = true;
      setHold(true);
      const t = window.setTimeout(() => setHold(false), ms);
      return () => window.clearTimeout(t);
    }
    prev.current = active;
    if (!active) setHold(false); // 脉冲期间又翻回 false（撤销等）：脉冲作废
  }, [active, ms]);
  return turning || hold;
}

/** active=false 后保持渲染播退场再卸载；ms 与 CSS 侧动画时长对齐。 */
export function useExitKeep(active: boolean, ms = 240): { visible: boolean; leaving: boolean } {
  // phase: off（不渲染）→ on（常态）→ leaving（退场中，仍渲染）→ off。
  // ⚠️ visible 只由 phase 派生、phase 只在 effect/timeout 里翻转（2026-10-31
  // collector_0d757178 通知中心已读收起「先上去后下去」根因）：原实现
  // `visible = active || leaving` 在 active 翻 false 而 leaving 尚未置 true 的
  // 首帧（渲染先于 effect）= false——内容先摘一帧、effect 随后又挂回，
  // Android WebView 慢渲染下肉眼可见「塌掉再弹回」。派生滞后一拍后首帧
  // 恒定可见，退场只在 timeout 后一次摘除。
  const [phase, setPhase] = useState<"off" | "on" | "leaving">(active ? "on" : "off");
  // ⚠️ deps 只认 active/ms——phase 绝不能进（进了会让 setPhase("leaving") 的
  // 重渲染清掉退场定时器 → 组件卡在退场态永不卸载；旧实现同坑的根因）
  useEffect(() => {
    if (active) {
      setPhase("on"); // 激活 / 回升取消退场（on→on 同值 bail out）
      return;
    }
    setPhase((p) => (p === "on" ? "leaving" : p)); // off 保持（从未 active 过不渲染）
    const t = window.setTimeout(() => setPhase("off"), ms);
    return () => window.clearTimeout(t);
  }, [active, ms]);
  return { visible: phase !== "off", leaving: phase === "leaving" };
}
