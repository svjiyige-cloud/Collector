// ─── Jev 自动归类挂载（自治副作用，Main 组装；实现在 lib/auto-category.ts）───
// 全量条目 + 分类词表持续喂给归类器（写回前复核依赖最新数据）；网络恢复 /
// WS 重连续跑断网窗口的候选。autoCat 哑订阅焐热 useSetting 镜像（开关默认
// 开，新设备无镜像时也生效——同 use-data-backfills 的镜像焐热模式）。
// 分类描述自学习（2026-10-06，lib/cat-learn.ts）同款喂入：手工样本归纳出
// 分类描述发给 jev 作依据（描述写回 settings 后 Main 的 useSetting 焐热镜像，
// classify/编辑面板读镜像）。
import { useEffect, useMemo } from "react";
import type { Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import { attachAutoCategory, ensureAutoCategory } from "@/lib/auto-category";
import { attachCatLearn, ensureCatLearn, LEARN_PROMPT_DEFAULT } from "@/lib/cat-learn";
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
  useSetting<string>("learnModel", "z-ai/glm-5.3-flash"); // 同（模型切换跨端生效）
  useSetting<string>("learnPrompt", LEARN_PROMPT_DEFAULT); // 同（自定义提示词；fallback 必须是默认全文——空串会经镜像洗掉 fallback）
  useSetting<number>("learnSamples", 10); // 同（每分类样本条数）
  useSetting<unknown[]>(`learnLog`, []); // 同（调用日志的 append 基线读镜像）
  const all = useMemo(
    () => [...items, ...resolved, ...archived],
    [items, resolved, archived]
  );
  useEffect(() => {
    attachAutoCategory(all, categories);
    attachCatLearn(all, categories);
  }, [all, categories]);
  // 网络恢复/连接建立续跑（断网窗口的候选不丢——lastSeen 未推进）
  useEffect(() => {
    const retry = () => {
      ensureAutoCategory();
      ensureCatLearn();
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
