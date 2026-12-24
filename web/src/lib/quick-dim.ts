/**
 * quick 面板失焦透明度 —— quick 置顶常驻，焦点不在它上面时整体降为半透明
 * （透出底下内容）。数字 = 失焦时面板的不透明度百分比。
 *
 * 存储：云端 settings entity（个人偏好跨端同步，useSetting 实时生效）。
 */
import { useSetting } from "@/lib/settings";

export const DEFAULT_QUICK_DIM = 85;
export const QUICK_DIM_MIN = 5;
export const QUICK_DIM_MAX = 90;

/** 透明度偏好（云端）：[百分比, 写] */
export function useQuickDim(): [number, (v: number) => void] {
  return useSetting("quickDim", DEFAULT_QUICK_DIM);
}
