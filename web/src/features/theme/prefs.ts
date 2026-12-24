// ─── 主题偏好协议 ───
// 协议同 AnimatedThemeToggler / index.html 阻塞脚本：sessionStorage "theme" 存
// "light"/"dark"，无值 = 跟随系统（「系统」段 = 删键回到 !stored 分支）。
// 偏好同时写 localStorage "collector:theme"（"system" 也写）：sessionStorage 是
// per-window 的，quick 小窗（独立 WebView）与后续会话只认 localStorage——
// storage 事件跨窗口广播，常驻的 quick 即时跟随（读取顺序见 index.html）。
export type ThemePref = "light" | "dark" | "system";

export function readThemePref(): ThemePref {
  // 手动偏好只认 sessionStorage（重启回跟随系统——localStorage 仅是运行期
  // 跨窗口广播总线，启动即清，见 index.html）
  const v = sessionStorage.getItem("theme");
  return v === "dark" || v === "light" ? v : "system";
}

// 系统深浅的权威源：Android 壳的 __collectorSystemTheme 桥（原生 uiMode，
// 见 MainActivity.pushSystemTheme）——WebView 的 prefers-color-scheme 会
// 冻结在 WebView 创建时刻，系统深浅切过后读到旧值（2026-11-12
// collector_e26f198f）。无桥环境（web/桌面）回落 matchMedia。
export function systemDark(): boolean {
  try {
    const bridge = (
      window as unknown as { __collectorSystemTheme?: { isDark?: () => boolean } }
    ).__collectorSystemTheme;
    if (bridge && typeof bridge.isDark === "function") return Boolean(bridge.isDark());
  } catch {
    // 桥异常（非 Android/被移除）→ 走 matchMedia
  }
  return matchMedia("(prefers-color-scheme: dark)").matches;
}
