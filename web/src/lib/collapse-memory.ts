// ─── 折叠态本地记忆（2026-10-30 collector_4c1e8848 用户需求「Agent 视图中的
//     折叠态要保留啊！本地记忆！」）：Agent 视图的折叠开关（分区集 +
//     项目分组）落 localStorage——刷新、切视图、重开应用都保留用户上次的
//     收纳形态，不再每次回到默认（待阅分区默认折叠、组默认全展开）。
//
//     口径与已发送/发给我的分组记忆（SentGroups/SharedGroups 的
//     `collector:sentCollapsed:<appId>`）同源：
//     - 键按**团队 app 分域**（组键是项目名 / 成员 uid，换团队不继承别处
//       的折叠记忆）
//     - 集合语义 = 「折叠中的键」，默认值随视图给（缺省值只在从未存过时
//       生效；一旦用户动过开关就以存储为准，含「全部展开」= 空集）
//     - 读写失败（隐私模式 / 配额）静默——本次会话内折叠照常可用，只丢
//       记忆
import { useCallback, useEffect, useRef, useState } from "react";
import { currentAppId } from "@/lib/app-scope";

/** 折叠集合的存储键：`collector:collapse:<name>:<团队 appId>`。 */
export function collapseKey(name: string): string {
  return `collector:collapse:${name}:${currentAppId()}`;
}

/** 读折叠集合。没存过 / 坏值 → null（调用方回落自己的默认折叠集，
 *  与「用户主动全部展开 = 空集」区分开）。 */
export function readCollapsedSet(key: string): Set<string> | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!Array.isArray(raw)) return null;
    return new Set(raw.filter((k): k is string => typeof k === "string"));
  } catch {
    return null;
  }
}

/** 受控折叠集合 + 自动持久化。
 *  - 初始值：存档优先，没存过用 defaults（如桌面待阅分区的「默认折叠」）
 *  - 首帧不写盘：没动过开关就不落存档，将来默认值调整对老用户仍生效
 *  - toggle 参数是**单个组键**（分区键 / 项目组键同为字符串）
 *  - open = 幂等展开单个键（程序化用——跳转定位目标落在折叠分组时预展开；
 *    已展开不动，不产生多余渲染/写盘） */
export function useCollapsedSet(key: string, defaults: readonly string[] = []) {
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => readCollapsedSet(key) ?? new Set(defaults),
  );
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify([...collapsed]));
    } catch {
      /* 配额 / 隐私模式：本次会话内折叠照常可用 */
    }
  }, [key, collapsed]);
  const toggle = useCallback((k: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }, []);
  const open = useCallback((k: string) => {
    setCollapsed((prev) => {
      if (!prev.has(k)) return prev;
      const next = new Set(prev);
      next.delete(k);
      return next;
    });
  }, []);
  return [collapsed, toggle, open] as const;
}

// ─── Agent 视图一键收起快照（2026-10-31 collector_f4daabe8 用户需求「桌面
//     端要允许把 Agent 视图收起来（一键收起），显示核心的收集箱内容。
//     一般就显示收集箱，只有有已领取时才展开 Agent 视图」）：收起不是简
//     单布尔——拍下收起时刻 Agent 面（已领取 ∪ 待阅）的条目 id
//     快照落 localStorage，这批条目还在（子集关系成立）就保持收着，快照
//     外出现新条目（新领取/新交付）由消费方（agent-zone-off.tsx）自动解
//     除收起重新展开——「有已领取才展开」的自动语义保留，同一批活挂着
//     不反复打扰。Agent 面清空时快照同样由消费方清理。 ───

/** Agent 视图收起快照键：`collector:agentZoneOff:<团队 appId>`（按团队
 *  分域，与折叠集合同口径）。 */
export function agentZoneOffKey(): string {
  return `collector:agentZoneOff:${currentAppId()}`;
}

/** 读收起快照（收起时刻的 Agent 面条目 id 集）。没存过 / 坏值 → null。 */
export function readAgentZoneOff(): Set<string> | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(agentZoneOffKey()) ?? "null");
    if (!raw || typeof raw !== "object" || !Array.isArray((raw as { ids?: unknown }).ids)) return null;
    return new Set((raw as { ids: unknown[] }).ids.filter((x): x is string => typeof x === "string"));
  } catch {
    return null;
  }
}

/** 写收起快照（收起动作时调用）。读写失败静默——本次会话内收起照常
 *  可用，只丢跨会话记忆（与折叠集合同口径）。 */
export function storeAgentZoneOff(ids: Iterable<string>): void {
  try {
    localStorage.setItem(agentZoneOffKey(), JSON.stringify({ ids: [...ids] }));
  } catch {
    /* 配额 / 隐私模式 */
  }
}

/** 清收起快照（手动展开 / 自动解除时调用）。 */
export function clearAgentZoneOff(): void {
  try {
    localStorage.removeItem(agentZoneOffKey());
  } catch {
    /* 隐私模式 */
  }
}
