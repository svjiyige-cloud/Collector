/**
 * quick 窗「外部启动器保持」修饰键偏好（2026-11-28 collector_424c7b6e 用户
 * 需求「按 ⌘Space 唤起 uTools 时不要隐藏 quick，保持住——剪贴板选完直接粘
 * 回来；快捷键可多个、亦可自定义」）。
 *
 * quick 失焦瞬间按住这里配置的任一修饰键（⌘Space/⌥Space 唤起启动器的那一
 * 刻修饰键还按着）→ 不隐藏，保持可见等焦点回来；前台切到普通应用时 Rust
 * 观察者自动收起（desktop/src-tauri/src/quick_keep.rs）。空数组 = 行为关闭
 * （失焦照旧隐藏）。
 *
 * 存储：云端 settings entity（个人偏好跨端同步，useSetting 实时生效——主窗
 * 设置改动 WS 即推到 quick 窗）。
 */
import { useSetting } from "@/lib/settings";

/** 修饰键 id 与 Rust quick_mods_held 返回口径一致（mod 在 mac = ⌘） */
export const QUICK_KEEP_MOD_CHOICES = [
  { id: "mod", sym: "⌘" },
  { id: "alt", sym: "⌥" },
  { id: "ctrl", sym: "⌃" },
  { id: "shift", sym: "⇧" },
] as const;

export const DEFAULT_QUICK_KEEP_MODS: string[] = ["mod"];

/** 保持修饰键偏好（云端）：[已选 id 列表, 写] */
export function useQuickKeepMods(): [string[], (v: string[]) => void] {
  return useSetting("quickKeepMods", DEFAULT_QUICK_KEEP_MODS);
}
