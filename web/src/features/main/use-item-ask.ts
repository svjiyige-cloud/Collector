// ─── 疑问 AI 问询挂载（自治副作用，Main 组装；实现在 lib/ask.ts）───
// 全量条目持续喂给问询 watcher（「疑问」分类且无 ask 档案 → 后台问询写回）；
// 网络恢复 / WS 重连清失败冷却续跑断网窗口的候选。
import { useEffect, useMemo } from "react";
import type { Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import { attachItemAsk, ensureItemAsk } from "@/lib/ask";

export function useItemAsk(items: Item[], resolved: Item[], archived: Item[]): void {
  const all = useMemo(() => [...items, ...resolved, ...archived], [items, resolved, archived]);
  useEffect(() => {
    attachItemAsk(all);
  }, [all]);
  useEffect(() => {
    const retry = () => ensureItemAsk();
    window.addEventListener("online", retry);
    const un = db.onStatus((s) => {
      if (s === "open") retry();
    });
    return () => {
      window.removeEventListener("online", retry);
      un();
    };
  }, []);
}
