/**
 * 链接点击行为 —— 云端个人偏好（settings entity，跨端同步）。
 *
 * 卡片上链接行的点击动作（2026-10-01 用户定）：
 * - "copy"（默认）：点击 = 复制链接，⌘/Ctrl + 点击 = 打开
 * - "open"：点击 = 打开，⌘/Ctrl + 点击 = 复制（交换默认）
 *
 * 触屏设备（手机/平板，无修饰键）不读此偏好——点击恒为打开。
 */
import { useSetting } from "@/lib/settings";

export type LinkClickPref = "copy" | "open";

/** 链接点击偏好（云端）：[行为, 写] */
export function useLinkClick(): [LinkClickPref, (v: LinkClickPref) => void] {
  return useSetting<LinkClickPref>("linkClick", "copy");
}
