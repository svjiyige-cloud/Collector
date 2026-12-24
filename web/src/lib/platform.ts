/** 平台判定（从 realtime.ts 抽出，供 diag 等模块无环引用）。 */
/** Android（Tauri WebView 的 UA 恒含 "Android"）。 */
export const isAndroid = /android/i.test(navigator.userAgent);
/** iOS（Tauri WebView 的 UA 恒含 "iPhone"/"iPad"；桌面 Safari 访问 web 版
 *  同样命中，须再验 internals 才算 app——同 isAndroidApp 的坑）。 */
export const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
/** 桌面 Tauri：注意 Android/iOS WebView 里同样有 __TAURI_INTERNALS__，必须排除。 */
export const isDesktop =
  "__TAURI_INTERNALS__" in globalThis && !isAndroid && !isIOS;
/** Windows 桌面（2026-10-26 Windows 端支持）：WebView2 的 UA 含 "Windows"。
 *  与 isAndroid/iOS 同口径只看 UA——web 版在 Windows 浏览器里访问同样命中，
 *  凡「按运行平台分流」的判断都必须叠加 isDesktop。 */
export const isWindows = /windows/i.test(navigator.userAgent);
/** macOS 桌面 app：Dock 图标、⌘/⌥ 符号等 macOS 专属 UI 的 gate。UA 正向
 *  匹配（不能用 !isWindows——Linux 桌面会误判成 mac）。 */
export const isMacDesktop =
  isDesktop && /macintosh|mac os x/i.test(navigator.userAgent);

/** 只有主窗及其副本使用覆盖式标题栏。调试窗保留原生标题和身份提示。 */
export const isDesktopMain = isDesktop && /^main(?:-\d+)?$/.test(
  (globalThis as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? ""
);
export const isMacMain = isMacDesktop && isDesktopMain;

/** 修饰键展示前缀（文案里的 ⌘N / Ctrl+N）：macOS 用符号、Windows 用
 *  Ctrl+——i18n 文案统一写 `{mod}N`，调用点传本常量，勿再硬编码 ⌘。 */
export const modPrefix = isWindows ? "Ctrl+" : "⌘";
/** Android Tauri app：Android 浏览器访问 web 版的 UA 同样含 "Android"，须再验 internals。 */
export const isAndroidApp = "__TAURI_INTERNALS__" in globalThis && isAndroid;
/** iOS Tauri app（2026-10-25 iPhone 端支持）：同款双验。 */
export const isIOSApp = "__TAURI_INTERNALS__" in globalThis && isIOS;

/** 触屏（手机/平板 WebView）：无 hover——多选 checkbox 常显、hover 控件降级
 *  为常显半透明，不靠 hover 浮现。dev 可用 ?touch=1 强制（模块加载时求值，
 *  CDP 的 setEmulatedMedia 会在 reload 后被清、加载后设又太晚——死结，URL
 *  参数是唯一可靠通路，桌面测触屏行为全靠它）。 */
export const isTouch =
  (import.meta.env.DEV &&
    typeof location !== "undefined" &&
    new URLSearchParams(location.search).has("touch")) ||
  (typeof matchMedia !== "undefined" && matchMedia("(hover: none)").matches);

/** 移动 UX 形态（2026-10-22 用户需求 collector_9dd0b241「web 对齐桌面」）：
 *  「走底部 sheet」的交互按**设备形态**而不是触屏与否分流——桌面 Chrome 触
 *  屏/窄窗仍该用桌面的 Editor 弹窗，Android/iOS WebView 才是 sheet。isTouch
 *  只管 hover 类视觉降级（与设备无关）；进 sheet 还是弹窗看这里。dev 的
 *  ?touch=1 是「模拟手机」意图，跟着算移动 UX。 */
export const isMobileUX = isAndroidApp || isIOSApp || (import.meta.env.DEV && isTouch);
