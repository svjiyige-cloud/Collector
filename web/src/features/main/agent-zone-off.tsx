// ─── Agent 视图一键收起（2026-10-31 collector_f4daabe8 用户需求「桌面端要
//     允许把 Agent 视图收起来（一键收起），显示核心的收集箱内容。一般就
//     显示收集箱，只有有已领取时才展开 Agent 视图」）：TaskZones 的收纳
//     状态 hook + 吸顶行按钮，从主文件拆出（行数守卫）。
//     收起语义是**快照**不是布尔：收起时拍下当前 Agent 面（已领取 ∪
//     待阅）条目 id 集落 localStorage（collapse-memory 同款团队分域/
//     失败静默口径）——这批条目还在（子集关系成立）就一直收着（刷新/重启
//     都记得），快照外出现新条目（新领取/新交付待阅）自动解除收起
//     重新展开：保留「有已领取才展开」的自动规则与 Agent 新活动的可见性
//     （新交付要能打扰到用户），同一批活长期挂着时不反复打扰。Agent 面
//     清空时快照自动清理（收起失去意义）。
//     只作用桌面（调用方 minSm gate）：移动端 AgentBanner 横幅形态本就收
//     着，且按钮只挂 sm+——移动端没有按钮，绝不能被收起盖住（防收起后
//     无展开入口死锁）。 ───
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelTopClose, PanelTopOpen } from "lucide-react";
import type { Item } from "@/lib/realtime";
import { claimedOf } from "@/lib/task-zones";
import { clearAgentZoneOff, readAgentZoneOff, storeAgentZoneOff } from "@/lib/collapse-memory";
import { useT } from "@/i18n";

/** 托盘「新窗口打开收集箱」的派生窗（Rust label main-2/main-3…，模块加载
 *  即同步可知）：新窗口的语义就是**看收集箱**（collector_f314f67a 原话
 *  「打开一个新窗口（主界面，显示收集箱），默认收起 Agent 视图」；当日
 *  Rust 侧误判「Agent 视图是横幅不落盘、天然收起」——桌面端实为有在途
 *  条目自动展开的看板，collector_c35eac1d「新窗口打开收集箱，要收起 Agent
 *  视图啊！不是说了嘛」）。新窗初始收起 = 会话级内存快照（不落盘：收起档
 *  在 localStorage 跨窗共享，落盘会把主窗的展开态盖掉——主窗上下文原样
 *  保留是本功能的另一半语义）。 */
const IS_EXTRA_MAIN = (() => {
  try {
    const label = (
      globalThis as {
        __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
      }
    ).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
    return !!label && /^main-\d+$/.test(label);
  } catch {
    return false;
  }
})();

/** 是否「新窗口打开收集箱」的派生窗（main-N）——新窗默认收起 Agent 视图
 *  （useAgentZoneOff）与打开提示（Main 挂载 toast）共用。 */
export function isExtraMainWindow(): boolean {
  return IS_EXTRA_MAIN;
}

/** Agent 视图收纳状态（TaskZones 消费）：offActive = 收起生效（eff 按
 *  plain 渲染）；collapse/expand = 两个动作；flip = 收起↔展开翻转计数
 *  （做分支进场动画 key，见下）；agentCount = Agent 面条目总数（跨区
 *  去重，展开按钮计数）。 */
export function useAgentZoneOff(items: Item[], reviewItems?: Item[]) {
  // Agent 面条目 id 集（已领取 ∪ 待阅）——快照比对基准 + 计数
  const agentIds = useMemo(() => {
    const s = new Set<string>();
    for (const it of items) if (claimedOf(it)) s.add(it.id);
    for (const it of reviewItems ?? []) s.add(it.id);
    return s;
  }, [items, reviewItems]);
  const [offSnapshot, setOffSnapshot] = useState<Set<string> | null>(() => {
    // 存档优先（用户在主窗的收起记忆，新窗沿用一致）；无档的新窗口默认
    // 收起（collector_c35eac1d）：拍当前 Agent 面全集为**内存**快照——快照
    // 比对/自动解除规则照常，但不落 localStorage（不盖主窗的展开态）
    const saved = readAgentZoneOff();
    if (saved) return saved;
    return IS_EXTRA_MAIN && agentIds.size > 0 ? new Set(agentIds) : null;
  });
  // 收起生效 = 有快照、Agent 面非空、且当前 Agent 面 ⊆ 快照（全是收起时
  // 看过的那批）。快照外新条目出现的那一帧即按展开渲染（offActive 直接
  // false），effect 补清存档——渲染期判定优先，不给「新领取了还收着」留
  // 一帧。
  const offActive =
    offSnapshot !== null && agentIds.size > 0 && [...agentIds].every((id) => offSnapshot.has(id));
  useEffect(() => {
    if (offSnapshot && !offActive) {
      // 快照外出现新条目 / Agent 面清空：收起失去意义，清存档（此后恒按
      // 自动规则渲染）。手动展开（expand）同路径直接清。
      clearAgentZoneOff();
      setOffSnapshot(null);
    }
  }, [offSnapshot, offActive]);
  // 新窗口默认收起的晚到兜底：挂载时订阅首帧未到（agentIds 空）内存快照
  // 拍不出来——数据首次到位的**那一刻**补拍（仅一次；此后快照自动解除/
  // 手动展开都不重拍，别把用户刚展开的又收回去）。挂载时已有 localStorage
  // 存档的不动（useState initializer 已处理）。
  const extraInitRef = useRef(false);
  useEffect(() => {
    if (!IS_EXTRA_MAIN || extraInitRef.current || agentIds.size === 0) return;
    extraInitRef.current = true;
    if (readAgentZoneOff() == null) setOffSnapshot(new Set(agentIds));
  }, [agentIds]);
  const collapse = useCallback(() => {
    storeAgentZoneOff(agentIds);
    setOffSnapshot(new Set(agentIds));
  }, [agentIds]);
  const expand = useCallback(() => {
    clearAgentZoneOff();
    setOffSnapshot(null);
  }, []);
  // 收起↔展开切换的进场动画 key（UI 一律动画化规矩）：只在 offActive
  // **翻转**时 +1——TaskZones 拿去当分支根 key（重挂 → animate-section-in
  // 轻落淡入）；初次挂载不翻（n=0，无动画类），autoEff 的自然变化（无领取
  // ↔ 有领取）也不掺和（Masonry/分区自身机制接管）。渲染期比较 ref：
  // StrictMode 双渲染第二次 v 已更新不会重复 +1。看板↔瀑布流是异构树，
  // 退场无法收拢插值——只做进场（与分区折叠现状同款）。
  const flipRef = useRef<{ v: boolean | null; n: number }>({ v: null, n: 0 });
  if (flipRef.current.v === null) flipRef.current.v = offActive;
  else if (flipRef.current.v !== offActive) {
    flipRef.current.v = offActive;
    flipRef.current.n += 1;
  }
  return { offActive, agentCount: agentIds.size, collapse, expand, flip: flipRef.current.n };
}

/** 吸顶行的一键收起/展开按钮：agent 形态显「收起」（PanelTopClose），
 *  收起态显「Agent 视图 · N」（PanelTopOpen，计数 = Agent 面条目数）。
 *  仅桌面渲染——调用方 autoEff/minSm gate + 自身 hidden sm:flex 双保险。 */
export function AgentZoneOffButton({
  off,
  count,
  onCollapse,
  onExpand,
}: {
  off: boolean;
  count: number;
  onCollapse: () => void;
  onExpand: () => void;
}) {
  const { t } = useT();
  return off ? (
    <button
      type="button"
      aria-expanded={false}
      onClick={onExpand}
      title={t("board.agentViewExpandTitle")}
      className="agent-view-control hidden shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground sm:flex"
    >
      <PanelTopOpen className="size-3.5" />
      <span>{t("board.agentView")}</span>
      {count > 0 && <span className="tabular-nums opacity-70">{count}</span>}
    </button>
  ) : (
    <button
      type="button"
      aria-expanded
      aria-label={t("board.agentViewCollapseTitle")}
      onClick={onCollapse}
      title={t("board.agentViewCollapseTitle")}
      className="agent-view-control hidden shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground sm:flex"
    >
      <PanelTopClose className="size-3.5" />
      <span>{t("board.agentView")}</span>
    </button>
  );
}
