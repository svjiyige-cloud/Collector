// ─── 桌面端窗口与全局快捷键恢复 ───
// 首帧渲染完成后再显示窗口（tauri.conf visible:false），避免 WebView 原生
// 白底闪现；启动时恢复自定义全局快捷键（云端偏好，localStorage 离线缓存
// 兜底；云端值晚到时 localWins 翻转、effect 重跑幂等替换注册）——quick 与
// main 双槽各自恢复（2026-09-27）。
import { useEffect } from "react";
import { isDesktop } from "@/lib/realtime";
import { useMainShortcutPref, useShortcutPref } from "@/lib/shortcut-pref";

export function useDesktopShortcuts() {
  const [shortcutPref] = useShortcutPref();
  const [mainShortcutPref] = useMainShortcutPref();

  // 首帧渲染完成后再显示窗口——经 Rust show_main_once 记账（2026-10-19）：
  // WebView 重载（内容进程崩溃恢复）会重跑本 effect，无条件 show() 会把
  // 托盘/待办浮窗模式下刻意隐藏的主窗拉起来（quick 保存链路撞上内存压力
  // 诱发重载时表象即「保存后主窗弹出来」）。首帧显示只许发生一次，重载只
  // 恢复页面；命令缺席（异常环境）时 Rust 的 3s 启动兜底仍会显窗。
  useEffect(() => {
    if (!isDesktop) return;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("show_main_once"))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isDesktop || !shortcutPref) return;
    const parts = shortcutPref.split("+");
    const key = parts.pop()!;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("set_shortcut", { which: "quick", mods: parts, key });
      } catch {
        // 恢复失败保持默认
      }
    })();
  }, [shortcutPref]);

  useEffect(() => {
    if (!isDesktop || !mainShortcutPref) return;
    const parts = mainShortcutPref.split("+");
    const key = parts.pop()!;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("set_shortcut", { which: "main", mods: parts, key });
      } catch {
        // 恢复失败保持默认（⌥⌘Space）
      }
    })();
  }, [mainShortcutPref]);
}
