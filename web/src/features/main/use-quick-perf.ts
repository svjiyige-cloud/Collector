// ─── 性能模式同步（2026-10-31 collector_73156938 用户定案「设置里加性能
//    模式，开了之后才考虑性能、资源占用；默认关掉，只考虑用户体验」）───
// 云端偏好 quickPerf（默认 false）→ Rust 侧 QuickPerf state：
// - false（默认）：quick 窗闲置**不回收**，WebView 保活常驻——唤起恒走
//   warm 路径（native show）秒弹，代价一个隐藏进程的内存；
// - true：维持 2026-10-14 QuickIdle 行为（闲置 10 分钟销毁回收，下次
//   快捷键冷建加载渲染，稍慢但省内存）。
// 同步通道：前端 invoke set_quick_perf（Rust 读不到云端 settings，只在
// 值变化与 Main 挂载时各推一次；idle 计时到点才消费，boot 时序无竞态）。
import { useEffect } from "react";
import { isDesktop } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";

/** Main 挂载：quickPerf 变化（含首帧初始值）即推 Rust。仅桌面。 */
export function useQuickPerfSync() {
  const [perf] = useSetting<boolean>("quickPerf", false);
  useEffect(() => {
    if (!isDesktop) return;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("set_quick_perf", { on: perf }))
      .catch(() => {
        /* 非 tauri 环境（web dev）静默 */
      });
  }, [perf]);
}
