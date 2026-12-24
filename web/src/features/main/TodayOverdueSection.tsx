// ─── 待办视图·今日计划过期滚动分组（2026-11-22 collector_f256ab85 用户需求
//    「如果归到今日执行的当天未完成，那应该保留着，归到 "昨日未完成" 分组，
//    如果还没完成，那就归到 "前日未完成"，以此类推」）：今日执行（todayAt
//    标记）跨午夜不再散回主瀑布流——按标记天龄（lib/task-list
//    todayExecAgeDays）逐日收纳：1 = 昨日未完成、2 = 前日未完成、n = n 日前
//    未完成。虚拟分组：渲染侧按 Main 的 30s 跨日时钟实时分桶，跨午夜整组
//    自然下滚一位（昨日 → 前日），无写路径维护；彻底出组只有完成或用户
//    「移出今日」删 todayAt。组内条目再「加入今日执行」即滚回今天（现有
//    setTodayExec 语义，无需另做入口）。
//    形态：amber 过期收纳调（RemindExpiredSection 同调，与「今日」primary
//    的主动规划位区分）+ 默认折叠（标题行恒显计数，collapse-memory 按
//    天龄键各自记忆）+ GridFold 收拢容器。**空桶不渲染**（Main 侧分桶后
//    map，区别于「今日」位的常驻骨架——过期组是被动滚出来的，有条目才
//    有意义）。内容恒挂载（GridFold 哲学）：挂载发生于条目进桶时刻（折叠
//    态 0 高度内完成），展开只是高度过渡 0fr→1fr，目标恒为内容固有高度
//    ——不瞬跳不抖（今日执行组展开抖动事故的反面教材，见
//    TodayExecSection 修复注释）。───
import { useMemo, type ReactNode } from "react";
import { CalendarClock, ChevronDown } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { GridFold } from "@/components/grid-fold";
import { CardGrid } from "./CardGrid";
import { useT } from "@/i18n";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import { todayAtOf } from "@/lib/task-list";
import type { Item } from "@/lib/realtime";

/** 天龄 → 分组标题（1/2 固定文案，n≥3 模板；词表见 board.*Unfinished）。 */
function overdueTitle(t: (k: string, v?: Record<string, unknown>) => string, age: number): string {
  if (age === 1) return t("board.yesterdayUnfinished");
  if (age === 2) return t("board.dayBeforeUnfinished");
  return t("board.daysAgoUnfinished", { n: age });
}

export function TodayOverdueSection({
  age,
  items,
  children,
}: {
  /** 标记天龄（≥1；Main 分桶直传，跨午夜 +1 后整组换 key 重挂）。 */
  age: number;
  /** 该天龄的组员（Main 已滤好：视图内 + todayExecAgeDays === age）。 */
  items: Item[];
  children: (item: Item) => ReactNode;
}) {
  const { t } = useT();
  // 折叠态本地记忆（默认折叠——过期收纳语义；键含天龄：滚到新天龄是新组）
  const [collapsed, toggle] = useCollapsedSet(collapseKey("todayOverdue"), [
    String(age),
  ]);
  const isOpen = !collapsed.has(String(age));
  // 组内排序：todayAt 降序（同今日执行——当天晚标记的排最前）
  const sorted = useMemo(
    () => [...items].sort((a, b) => (todayAtOf(b.metadata) ?? 0) - (todayAtOf(a.metadata) ?? 0)),
    [items]
  );
  return (
    <section className="mt-1 flex flex-col gap-3">
      {/* 标题行即分组开关（amber 过期收纳调，RemindExpiredSection 同调）。
          ⚠️ 不挂 data-zone-head：TaskZones 吸顶行分区检测扫全局
          [data-zone-head]，本分组不属于它的分区集（TodayExecSection 同款注释） */}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={`${overdueTitle(t, age)} ${items.length}`}
        onClick={() => toggle(String(age))}
        className={cn(
          "flex w-full items-center gap-1.5 px-0.5 py-2.5 text-xs font-medium transition-colors",
          "text-amber-600 hover:text-amber-500 dark:text-amber-400 dark:hover:text-amber-300"
        )}
      >
        <CalendarClock className="size-3.5" />
        <span>{overdueTitle(t, age)}</span>
        <span className="tabular-nums opacity-70">{items.length}</span>
        <ChevronDown
          className={cn("ml-auto size-3.5 transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {/* GridFold 收拢容器（呼吸位配方单点）；内容恒挂载（组件常驻期间
          不卸载），展开即平滑高度过渡 */}
      <GridFold open={isOpen}>
        <div className="animate-section-in">
          <CardGrid items={sorted}>{children}</CardGrid>
        </div>
      </GridFold>
    </section>
  );
}
