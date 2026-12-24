/**
 * 应用内新建快捷键（2026-09-27 用户需求：快捷键唤起新建弹窗，设置中可
 * 自定义）——区别于桌面全局快捷键（Rust 注册系统级，唤起的是 quick 窗）；
 * 这是页面内键盘监听，唤起新建弹窗（Editor）。
 *
 * 组合格式（settings `newShortcut`，云端同步）："n"（裸键）或
 * "mod+shift+k"（mod = Cmd/Ctrl 按平台自动映射）。默认 "n"。
 */
import { useSetting } from "@/lib/settings";

export interface ShortcutCombo {
  mod: boolean; // Cmd (mac) / Ctrl (other)
  shift: boolean;
  alt: boolean;
  key: string; // 小写单键（字母/数字/符号）
}

export function parseShortcut(s: string): ShortcutCombo {
  const parts = s.toLowerCase().split("+").map((p) => p.trim());
  return {
    mod: parts.includes("mod") || parts.includes("cmd") || parts.includes("ctrl"),
    shift: parts.includes("shift"),
    alt: parts.includes("alt") || parts.includes("option"),
    key: parts[parts.length - 1] ?? "n",
  };
}

export function formatShortcut(s: string): string {
  const c = parseShortcut(s);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const parts: string[] = [];
  if (c.mod) parts.push(isMac ? "⌘" : "Ctrl");
  if (c.shift) parts.push(isMac ? "⇧" : "Shift");
  if (c.alt) parts.push(isMac ? "⌥" : "Alt");
  parts.push(c.key.toUpperCase());
  return parts.join(isMac ? "" : "+");
}

/** 键盘事件匹配（裸键匹配忽略修饰；带 mod 的要求修饰精确）。 */
export function matchShortcut(e: KeyboardEvent, s: string): boolean {
  const c = parseShortcut(s);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (c.mod !== mod || c.shift !== e.shiftKey || c.alt !== e.altKey) return false;
  return e.key.toLowerCase() === c.key;
}

/** 焦点在输入区（编辑器/输入框）时不触发——打字优先。 */
export function focusInInput(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
    (el as HTMLElement).isContentEditable
  );
}

/** 从键盘事件录制组合（供设置面板的录制模式）。 */
export function recordShortcut(e: KeyboardEvent): string | null {
  if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return null; // 还在按修饰键
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const parts: string[] = [];
  if (mod) parts.push("mod");
  if (e.shiftKey) parts.push("shift");
  if (e.altKey) parts.push("alt");
  parts.push(e.key.toLowerCase());
  return parts.join("+");
}

export function useNewShortcut(): [string, (v: string) => void] {
  // 默认组合键 mod+i（2026-09-27 用户定：不要裸键 N——浏览列表时误触）
  return useSetting<string>("newShortcut", "mod+i");
}
