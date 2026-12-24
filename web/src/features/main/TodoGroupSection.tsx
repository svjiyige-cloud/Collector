// ─── 待办视图·自建分组区块（2026-11-20 collector_4b5d5f73 用户需求「待办
//    页这边允许新建分组」）：待办视图里每个用户自建分组的置顶区块——
//    结构对齐 TodayExecSection（标题行即折叠开关 + 展开两拍渲染 +
//    animate-section-in 进场），差异三点：
//    1. **常驻**：分组是持久组织结构（区别于「今日」的当日规划位）——组空
//       （最后一条移出）区块保留（只显标题行），用户建过的组不会凭空消失；
//       整组消失只在**解散**（删定义）时发生，走 useExitKeep 收拢淡出。
//    2. **收拢动画走 grid-rows 0fr↔1fr**（2026-10-29 UI 一律动画化红线 +
//       2026-10-30 collector_62480efb 呼吸位铁律）：裁剪层 -mx-2 px-2 外推
//       outset ring，纵向 padding 仅展开态挂、收拢态归零随高度过渡
//       （SentGroups/SharedGroups 同配方照抄）。
//    3. **右键解散**：标题行 onContextMenu 弹确认（删定义 + 清组员键，
//       Main 侧 onDissolve 承接）；解散是破坏性重组，确认不可省。
//    ⚠️ 不挂 data-zone-head：TaskZones 吸顶行分区检测扫全局 [data-zone-head]，
//    本分组不属于它的分区集（TodayExecSection 同款注释）。───
import { useEffect, useState, type ReactNode } from "react";
import { Layers, ChevronDown } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { GridFold } from "@/components/grid-fold";
import { CardGrid } from "./CardGrid";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import type { TodoGroupDef } from "@/lib/todo-groups";
import type { Item } from "@/lib/realtime";
import { useExitKeep } from "@/lib/enter-exit";

export function TodoGroupSection({
  def,
  items,
  dissolving,
  onDissolve,
  children,
}: {
  def: TodoGroupDef;
  /** 组员（Main 已滤好：视图内 + todoGroup 命中 + 不在今日执行组）。 */
  items: Item[];
  /** 解散中（定义已从词表摘除、滞留退场窗口内）：整块收拢淡出后由
   * Main 延迟卸载（350ms），不瞬消（动画化红线）。 */
  dissolving?: boolean;
  /** 解散分组（确认内置于此，Main 承接删定义 + 清组员键）。 */
  onDissolve: (def: TodoGroupDef, n: number) => void;
  children: (item: Item) => ReactNode;
}) {
  // 定义被删（解散）→ 整块退场；中途回升自动取消
  const { visible, leaving } = useExitKeep(!dissolving);
  // 折叠态本地记忆（默认展开；键含组 id——各组独立）
  const [collapsed, toggle] = useCollapsedSet(collapseKey("todoGroup"), []);
  const isOpen = !collapsed.has(def.id);
  /* 展开两拍渲染（2026-11-22 collector_f256ab85 展开抖动根治，与
   * TodayExecSection 同款重写）：旧版收拢即卸载、展开重挂（skeleton 矮
   * 高度→内容高度让 0fr→1fr 过渡目标中途重定向 + Masonry 重算），下方
   * 分组整组抖。新版：内容 everOpened 后恒挂载（收拢只是 GridFold 0fr
   * 裁剪），committed 改为延迟高度过渡起点——首展首帧内容在 0 高度内
   * 挂载，双 rAF 后 grid 才 0fr→1fr，过渡目标恒稳无突跳。详注见
   * TodayExecSection。 */
  const [everOpened, setEverOpened] = useState(false);
  const [committed, setCommitted] = useState(false);
  useEffect(() => {
    if (!isOpen) {
      setCommitted(false);
      return;
    }
    setEverOpened(true);
    setCommitted(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setCommitted(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOpen]);
  if (!visible) return null;
  return (
    <section
      className={cn("mt-1 flex flex-col gap-3", leaving && "banner-leave")}
      onContextMenu={(e) => {
        // 解散（确认弹窗在 Main 的 dissolveTodoGroup 内统一——浮窗 X 同链）
        e.preventDefault();
        onDissolve(def, items.length);
      }}
    >
      {/* 标题行即分组开关（muted 色——自建组是收纳位，与「今日」primary
          的主动规划位区分）；aria-label 带计数（折叠态数字也恒显） */}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={`${def.name} ${items.length}`}
        onClick={() => toggle(def.id)}
        className={cn(
          "flex w-full items-center gap-1.5 px-0.5 py-2.5 text-xs font-medium transition-colors",
          "text-muted-foreground hover:text-foreground"
        )}
      >
        <Layers className="size-3.5" />
        <span className="min-w-0 truncate">{def.name}</span>
        <span className="tabular-nums opacity-70">{items.length}</span>
        <ChevronDown
          className={cn("ml-auto size-3.5 transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {/* 收拢容器收敛到 GridFold 单点（呼吸位配方同源）；展开条件带
          committed——首展等 0 高度内挂载完成才起过渡（根治注释见
          TodayExecSection） */}
      <GridFold open={isOpen && committed}>
        {everOpened && (
          /* 轻落淡入与高度过渡同起点（committed 挂类触发，收拢复位摘类）；
           * 组员进出单卡退场动画由 Masonry 退出幽灵承接（CardGrid 内部），
           * 此处不另做；组空渲染空（常驻） */
          <div className={cn(committed && "animate-section-in")}>
            <CardGrid items={items}>{children}</CardGrid>
          </div>
        )}
      </GridFold>
    </section>
  );
}
