/**
 * Android 主窗软键盘显式拉起（2026-10-25 collector_5f9283a1）。
 *
 * 为什么需要：Android WebView 只在**手势链内**的 focus 才自动弹 IME——React
 * effect / 网络回调里的 programmatic focus 能设上 DOM 焦点，键盘却不动。冷
 * 启动后第一次点 FAB 打开快速记录面板（编辑器在 effect 里 focus）就是这么丢
 * 的：面板开了、光标也在位，但软键盘不出现，第二次打开才正常（输入连接已预
 * 热）。原生 MainActivity 注入了 `__collectorIme.show()`（showSoftInput
 * flags=0，见 ImeBridge 注释），前端在 focus 之后补调一次。
 *
 * 非 Android（web / 桌面 Tauri）没有这个桥，静默 noop；浮层（悬浮球唤起的
 * 独立 WebView）不走这里——它用 CollectorBridge.keyboard（见
 * lib/floating-ball.ts 的 overlayKeyboard）。AuthGate 发码后聚焦是同一手法
 * 的内联版。
 */
export function showMainIme(): void {
	(window as unknown as { __collectorIme?: { show?: () => void } }).__collectorIme?.show?.();
}
