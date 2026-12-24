// ─── 分类自动派发挂载（自治副作用，Main 组装；实现在 lib/auto-run.ts）───
// 全量条目持续喂给派发器（写前复核依赖最新数据）；网络恢复 / WS 重连续跑
// 离线窗口的派发。两个 useSetting 哑订阅焐热镜像——派发器非 React 侧读
// localStorage 镜像（开关默认关，每台新设备也要先拉到云端值才有意义）：
//   autoRunEnabled = 用户确认开关（**默认关**，自动派活是外部副作用）
//   autoRunRoutes  = 路由表 [{cat,cwd,device?}]（分类前缀 → 项目目录）
// watcher 内部还会再判 isDesktop（手机/web 只读不派发）。
import { useEffect, useMemo } from "react";
import type { Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import { attachAutoRun, ensureAutoRun } from "@/lib/auto-run";
import { useSetting } from "@/lib/settings";
import { JEV_ARCHIVED } from "@/lib/jev-archived";
import { isReadonlyAuth } from "@/lib/readonly-core";

export function useAutoRun(
  items: Item[],
  resolved: Item[],
  archived: Item[]
): void {
  // jev 链路归档（2026-10-26，见 lib/jev-archived.ts）：常量恒定，短路后本
  // hook 恒零 hooks 调用——符合 hook 规则；恢复 = JEV_ARCHIVED 改 false。
  // 只读分享身份（2026-11-20）：自动派活是外部副作用（真会派 cchive 会话），
  // 看别人的库绝不能触发
  if (JEV_ARCHIVED || isReadonlyAuth()) return;
  useSetting<boolean>("autoRunEnabled", false); // 焐热镜像
  useSetting<unknown[]>("autoRunRoutes", []); // 同
  const all = useMemo(
    () => [...items, ...resolved, ...archived],
    [items, resolved, archived]
  );
  useEffect(() => {
    attachAutoRun(all);
  }, [all]);
  // 网络恢复/连接建立续跑（离线窗口的候选/失败条目补派）
  useEffect(() => {
    const retry = () => ensureAutoRun();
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
