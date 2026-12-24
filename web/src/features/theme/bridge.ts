// ─── 主题偏好桥：顶栏 AnimatedThemeToggler → localStorage ───
// vendor toggler 只写 sessionStorage（per-window，vendor 协议不动它），quick
// 小窗是独立 WebView 读不到。手势（pointer/键盘）打标 + MutationObserver 在
// class 实际变化时把偏好落到 localStorage——storage 事件跨窗口广播，quick
// 即时跟随。打标只认用户手势：系统自动跟随（偏好=跟随系统时）不会因此被
// 误冻结成显式偏好；时间窗兜底自动过期（view-transition 切换在瞬态回调里）。
import { useCallback, useEffect, useRef } from "react";

const THEME_BRIDGE_WINDOW_MS = 1000;

export function useThemePreferenceBridge() {
  const manualAt = useRef(0);
  useEffect(() => {
    const el = document.documentElement;
    const mo = new MutationObserver(() => {
      if (Date.now() - manualAt.current > THEME_BRIDGE_WINDOW_MS) return;
      const dark = el.classList.contains("dark");
      sessionStorage.setItem("theme", dark ? "dark" : "light"); // 与 vendor 写入一致（本窗）
      localStorage.setItem("collector:theme", dark ? "dark" : "light"); // 跨窗口
    });
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return useCallback(function markManualThemeToggle() {
    manualAt.current = Date.now();
  }, []);
}
