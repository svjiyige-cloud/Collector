// ─── 后台空闲预取（2026-12-13 collector_b32af797 用户需求「按需订阅首次
//     搜索要等全量——空闲时把所需数据拉过来，搜索快一点；搜索时数据不全
//     就先搜现有的，后到的命中慢慢显示」）───
// 数据面现状：#1 活跃订阅带 limit 窗口（只取可见 + 滚动加载），搜索态才
// 去 limit 全量重订阅——首次搜索要等全量 init 帧，体感「慢半拍」。本 hook
// 在**用户 15s 无输入**（指针/键盘/滚轮/触摸都算输入）且确有窗口外缺口
// （#1 满窗或已解决订阅未激活）时一次性点火，Main 把信号接进 useItems 的
// prefetch——订阅形状提前变成搜索态，真去搜时零重订阅、命中即时。
// 单向：预取过保持全量窗（来回切窗口形状只会制造重订阅 churn）。离线不
// 点火（订阅空转拿不到 init），恢复后下一轮 idle 重试。
import { useEffect, useState } from "react";
import { db } from "@/lib/realtime";

const IDLE_MS = 15_000;

/** 空闲预取信号（单向 true 后恒真）。
 * @param hasGap 确有窗口外数据可拉（Main 传 hasMore || !resolvedReady——
 *   数据全在窗口内时预取无事可做，不点火不折腾）。
 * @param ready 数据面已就绪（首帧已到——骨架期不算空闲预取的时机）。 */
export function useIdlePrefetch(hasGap: boolean, ready: boolean): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (done || !ready || !hasGap) return;
    let timer: number | undefined;
    const fire = () => {
      // 离线/未连上不点火：重新武装等下一轮（连接恢复后 15s 无输入即再试）
      if (db.getStatus() !== "open") {
        arm();
        return;
      }
      setDone(true);
    };
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fire, IDLE_MS);
    };
    // 任何用户输入都重置空闲计时（capture 级：输入框里的键击也计入）
    const events: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "wheel",
      "touchstart",
    ];
    for (const ev of events)
      window.addEventListener(ev, arm, { passive: true, capture: true });
    arm();
    return () => {
      window.clearTimeout(timer);
      for (const ev of events)
        window.removeEventListener(ev, arm, { capture: true });
    };
  }, [done, ready, hasGap]);
  return done;
}
