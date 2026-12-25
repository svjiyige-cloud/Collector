// ─── Jev 自动归类挂载（自治副作用，Main 组装；实现在 lib/auto-category.ts）───
// 全量条目 + 分类词表持续喂给归类器（写回前复核依赖最新数据）；网络恢复 /
// WS 重连续跑断网窗口的候选。autoCat 哑订阅焐热 useSetting 镜像（开关默认
// 开，新设备无镜像时也生效——同 use-data-backfills 的镜像焐热模式）。
import { useEffect, useMemo } from "react";
import type { Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import { attachAutoCategory, ensureAutoCategory } from "@/lib/auto-category";
import { useSetting } from "@/lib/settings";
import { JEV_ARCHIVED } from "@/lib/jev-archived";
import { isReadonlyAuth } from "@/lib/readonly-core";

export function useAutoCategory(
  items: Item[],
  resolved: Item[],
  archived: Item[],
  categories: string[]
): void {
  // jev 链路归档（2026-10-26，见 lib/jev-archived.ts）：常量恒定短路（恒零
  // hooks 调用，hook 规则安全）；恢复 = JEV_ARCHIVED 改 false。
  // 只读分享身份（2026-11-20）同样短路：后台 AI 归类是云端写 + 花钱调用
  if (JEV_ARCHIVED || isReadonlyAuth()) return;
  useSetting<boolean>("autoCat", true); // 焐热镜像（live 拉到云端值即双写）
  useSetting<number>("autoCatThreshold", 0.85); // 同（阈值可调，2026-10-07）
  const all = useMemo(
    () => [...items, ...resolved, ...archived],
    [items, resolved, archived]
  );
  useEffect(() => {
    attachAutoCategory(all, categories);
  }, [all, categories]);
  // 网络恢复/连接建立续跑（断网窗口的候选不丢——lastSeen 未推进）
  useEffect(() => {
    const retry = () => {
      ensureAutoCategory();
    };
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
