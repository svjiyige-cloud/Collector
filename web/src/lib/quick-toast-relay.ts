import { toast } from "sonner";

/**
 * quick 窗 toast 全局转发（2026-11-07 collector_b5fe21d1「quick 窗的输入
 * 如果触发了 toast，那不要放到 quick 窗内，应该放到屏幕右上角。专门做一
 * 个全局性的 toast 渠道吧，quick 窗隐藏后，就可以把 toast 发到那边」）。
 *
 * 桌面 quick 窗（#/quick hash + tauri 环境，含 ⌘N 派生多窗）安装：patch
 * sonner 单例的**显示类方法**（本窗一切 toast——quick-capture 保存/发送、
 * write-guard 只读拦截、rt-bridge 保存失败、image-menu 复制结果等共享模
 * 块在 quick 窗内的调用，一网打尽）→ invoke pop_toast，由 Rust 弹屏幕右
 * 上角的全局 toast 浮窗（components/toast-float.tsx）。安装后本窗不再渲
 * 染 ThemedToaster（main.tsx 按 quickToastRelayInstalled 摘除），不会双显。
 *
 * 覆盖面：info/success/error/warning/message/loading 方法形态的调用；裸
 * toast() 经 ESM 绑定无法拦截（quick 窗可达路径已全部改为方法形态——
 * quick-capture 的 onBlocked 即）；toast.promise/custom 本窗无调用点，不
 * 拦（原样进 store，无 Toaster 渲染即无显示，无伤）。
 *
 * 浏览器 dev（#/quick 直开无 tauri）：不安装，本地 ThemedToaster 照常显
 * 示——组件级验证不受影响。主窗/待办浮窗/agent 浮窗不受影响。
 */
const installed = (() => {
  if (!window.location.hash.startsWith("#/quick")) return false;
  if (!("__TAURI_INTERNALS__" in globalThis)) return false;

  const forward = (kind: string, ...args: unknown[]) => {
    const msg = args[0];
    const opts = args[1] as { description?: string } | undefined;
    let text = typeof msg === "string" ? msg : String((msg as { message?: string })?.message ?? msg ?? "");
    if (opts?.description) text += `\n${opts.description}`;
    if (!text) return;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("pop_toast", { kind, text }))
      .catch(() => {});
  };

  const KINDS = ["info", "success", "error", "warning", "loading", "message"] as const;
  const obj = toast as unknown as Record<string, unknown>;
  for (const k of KINDS) {
    if (typeof obj[k] !== "function") continue;
    // kind 归一：sonner 的 message≈info；loading 无 dismiss 链路，按 info 展示
    //（quick 窗无 loading 调用点，防御性兜底）
    const kind = k === "message" || k === "loading" ? "info" : k;
    obj[k] = (...args: unknown[]) => forward(kind, ...args);
  }
  return true;
})();

/** main.tsx 据此摘除 quick 窗的 ThemedToaster（patch 后 sonner store 无消费者，
 *  不渲染避免误解与开销） */
export const quickToastRelayInstalled = installed;
