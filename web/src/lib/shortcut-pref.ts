import { useEffect } from "react";
import { useSetting } from "@/lib/settings";

/**
 * 全局快捷键偏好 —— 云端同步（个人偏好跟人走，换机器不用重录）。
 *
 * 合并语义「最后录制赢」（value = { name, ts }）：
 * - 读：本机缓存 ts > 云端 ts（离线录制还没上云）→ 本机赢并补推云端；否则云赢
 * - 写（录制成功）：云端 + 本机缓存双写——断网时本机已生效，缓存兜底下次补推
 *
 * 双快捷键（2026-09-27）：quick（唤起快捷输入，settings `shortcut`）与
 * main（唤起主界面，settings `mainShortcut`，默认 ⌥⌘Space）各自独立偏好，
 * 实现共用本模块（settingsKey/localKey 参数化）。
 *
 * localStorage `collector:shortcut` 从「主存储」降级为离线缓存（旧值是裸串
 * "super+Space"，容错解析为 ts=0）。本机注册失败（被其他 app 占用）不影响偏好值，
 * 回退逻辑仍在 Rust 侧（⌘Space → ⌥Space）。
 */
export interface ShortcutPref {
  name: string;
  ts: number;
}

function parseLocal(localKey: string): ShortcutPref | null {
  try {
    const raw = localStorage.getItem(localKey);
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as ShortcutPref;
      if (v?.name) return { name: v.name, ts: v.ts ?? 0 };
    } catch {
      /* 旧版裸串 */
    }
    return { name: raw, ts: 0 };
  } catch {
    return null;
  }
}

function writeLocal(localKey: string, name: string) {
  try {
    localStorage.setItem(localKey, JSON.stringify({ name, ts: Date.now() }));
  } catch {
    /* ignore */
  }
}

function useShortcutPrefImpl(
  settingsKey: string,
  localKey: string
): [string | null, (name: string) => void] {
  const [cloud, setCloud] = useSetting<ShortcutPref | null>(settingsKey, null);
  const local = parseLocal(localKey);
  const localWins = local !== null && (cloud === null || local.ts > cloud.ts);
  const pref = localWins ? local : cloud;
  const set = (name: string) => {
    writeLocal(localKey, name);
    setCloud({ name, ts: Date.now() });
  };
  // 离线录制的补推（本机赢时把值送上云，云端到达后 localWins 翻转即停）
  useEffect(() => {
    if (localWins && local) setCloud(local);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localWins]);
  return [pref?.name ?? null, set];
}

/** 快捷输入小窗的全局快捷键偏好（⌘Space 唤起 quick）。 */
export function useShortcutPref(): [string | null, (name: string) => void] {
  return useShortcutPrefImpl("shortcut", "collector:shortcut");
}

/** 主界面的全局快捷键偏好（2026-09-27，默认 ⌥⌘Space）。 */
export function useMainShortcutPref(): [string | null, (name: string) => void] {
  return useShortcutPrefImpl("mainShortcut", "collector:mainShortcut");
}
