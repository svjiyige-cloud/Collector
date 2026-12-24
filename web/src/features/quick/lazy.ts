// quick-sheet（移动端快录 BottomSheet）整树 TipTap → lazy 拆包；触屏设备
// 必用，空闲预取保首开即就绪（见 Main 挂载 effect）。Main（FAB）与 Android
// 浮层入口（#/overlay）两个消费方共享同一 lazy 定义。
import { lazy } from "react";

export const QuickSheet = lazy(() =>
  import("@/components/quick-sheet").then((m) => ({ default: m.QuickSheet }))
);
