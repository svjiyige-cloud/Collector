// 从 use-items.ts 抽离（2026-11-23：行数守卫 550 拆分，纯搬家零行为变化；
// use-items.ts 尾部 re-export 保持既有 import 路径兼容）。
// ─── 同步状态（SDK 内建离线队列的消费面，2026-09-24 起）───
// 待推数与连接状态都由 SDK 持有（持久 mutation 队列 + 断线重连），UI 只订阅。
// 顶栏图标位不显示待同步数字（2026-10-08 用户三轮定案收口：「能不能稳定
// 一点」→「离线积压显示就好」→「其实也不需要看到同步了几个，只要确保有网
// 会同步即可」）——数字曾在 0↔N 边界抖动致图标反复切换，且断网保存/
// 有网自动补推本就是 SDK 队列内建行为无需 UI 呈现；图标位收敛两态：离线
// CloudOff（amber）/在线 FileClock。pending 仅诊断面板（DiagDialog，主动
// 查看处）消费，如实反映队列长度。
import { useEffect, useState } from "react";
import { db } from "@/lib/realtime";

export function useSyncStatus(): { pending: number; offline: boolean } {
  const [pending, setPending] = useState(db.pendingMutations());
  const [offline, setOffline] = useState(db.getStatus() !== "open");
  useEffect(() => {
    const unQ = db.onQueueChange(setPending);
    const unS = db.onStatus((s) => setOffline(s !== "open"));
    return () => {
      unQ();
      unS();
    };
  }, []);
  return { pending, offline };
}
