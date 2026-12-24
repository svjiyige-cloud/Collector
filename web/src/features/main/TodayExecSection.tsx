// ─── 待办视图·今日执行分组（2026-11-05 collector_6c4110af 用户需求
//    「待办支持今日执行分组吧，可以多选条目放到这个分组。另外，也要支持
//    长按单个条目放到这个分组」）：待办视图顶部的每日计划分组——组员 =
//    metadata.todayAt 标记时刻仍在今天（lib/task-list isTodayExec，跨午夜
//    自然出组回主瀑布流）。加入入口 = 长按卡片菜单（加入今日执行，actions
//    的 setTodayExec）与多选工具条批量（SelectToolbar「今日执行」）；组内
//    卡片与主瀑布流同款渲染（多选打钩/长按移出照常）。
//    结构 = RemindExpiredSection 同款：标题行即折叠开关（折叠态本地记忆，
//    默认展开——「今日」是主动规划位，与过期收纳的默认折叠相反）+ 展开两拍
//    渲染（组内可能几十条，挂载长任务挪下一帧）+ animate-section-in 进场。
//    常驻（2026-11-22 collector_deb0c827 用户实锤「待办页怎么没有今日待办
//    和其他待办分组」）：组空（跨午夜全部出组）时区块不再退场——标题行
//    恒在（计数 0），分组骨架稳定（此前用户昨天看到分组、今天整体消失，
//    被当功能坏了报障）；组员进出由 Masonry 单卡退场动画承接
//    （TodoGroupSection 自建组同款常驻语义）。
//    ⚠️ 不挂 data-zone-head：TaskZones 吸顶行分区检测扫全局 [data-zone-head]，
//    本分组不属于它的分区集（claimed/review/inbox），挂了会在吸顶行
//    显示错文案（RemindExpiredSection 同款注释）。───
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarCheck, ChevronDown } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { GridFold } from "@/components/grid-fold";
import { CardGrid } from "./CardGrid";
import { useT } from "@/i18n";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import { todayAtOf } from "@/lib/task-list";
import type { Item } from "@/lib/realtime";

export function TodayExecSection({
  items,
  children,
}: {
  /** 今日组员（Main 已滤好：视图内 + isTodayExec 命中）。 */
  items: Item[];
  children: (item: Item) => ReactNode;
}) {
  const { t } = useT();
  // 常驻（2026-11-22 collector_deb0c827 用户实锤「移动端待办页怎么没有
  // 今日待办和其他待办分组」）：此前组空（跨午夜出组/全部完成）整块退场
  // ——用户昨天看到的分组骨架今天凭空消失，被当功能坏了报障。待办视图
  // 的「今日」位是每日计划的稳定结构（TodoGroupSection 自建组同语义）：
  // 组空保留标题行（计数 0、展开体空），不瞬消不退场；组员进出由
  // Masonry 单卡退场动画承接
  // 折叠态本地记忆（默认展开）；「today」单键集合
  const [collapsed, toggle] = useCollapsedSet(collapseKey("todayExec"), []);
  const isOpen = !collapsed.has("today");
  /* 展开两拍渲染（2026-11-22 collector_f256ab85「展开时其他待办分组整组
   * 在抖」根治重写）：旧版收拢即卸载内容、展开重挂——skeleton 矮高度→
   * 内容固有高度的突变让 0fr→1fr 过渡目标中途重定向 + Masonry 重挂重算，
   * 下方分组整组抖动。新版两个不变量：
   * 1. **收拢不卸载**（everOpened 后内容恒挂载，GridFold 0fr 只是裁剪）
   *    ——再展开无重挂、无 skeleton、无 Masonry 重算，高度过渡目标恒稳。
   * 2. **committed 从「出 skeleton」改为「延迟高度过渡起点」**：首展首帧
   *    内容在 0 高度内挂载（grid 仍 0fr，长任务不卡点击帧——Chevron 即
   *    翻即是反馈），双 rAF 挂载完成后 grid 才 0fr→1fr——过渡起点 0、
   *    目标恒为内容固有高度，全程无突跳；Masonry 的挂载期列高校准也
   *    被这层 0 高度窗口吃掉。 */
  const [everOpened, setEverOpened] = useState(false);
  const [committed, setCommitted] = useState(false);
  useEffect(() => {
    if (!isOpen) {
      // 收拢复位：再展开重走「先挂载后展开」（内容已在，两拍仅 ~32ms）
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
  // 组内排序：todayAt 降序——刚放进来的排最前（规划动作的即时反馈）
  const sorted = useMemo(
    () => [...items].sort((a, b) => (todayAtOf(b.metadata) ?? 0) - (todayAtOf(a.metadata) ?? 0)),
    [items]
  );
  return (
    <section className="mt-1 flex flex-col gap-3">
      {/* 标题行即分组开关（primary 色——「今日」是主动规划位，与过期收纳的
          amber 区分）。aria-label 带计数（折叠态数字也恒显） */}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={`${t("board.todayExec")} ${items.length}`}
        onClick={() => toggle("today")}
        className={cn(
          "flex w-full items-center gap-1.5 px-0.5 py-2.5 text-xs font-medium transition-colors",
          "text-primary hover:text-primary/80"
        )}
      >
        <CalendarCheck className="size-3.5" />
        <span>{t("board.todayExec")}</span>
        <span className="tabular-nums opacity-70">{items.length}</span>
        <ChevronDown
          className={cn("ml-auto size-3.5 transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {/* 收拢容器收敛到 GridFold 单点（呼吸位配方同源）；展开条件带
          committed——首展等 0 高度内挂载完成才起过渡（见上方根治注释） */}
      <GridFold open={isOpen && committed}>
        {everOpened && (
          /* 轻落淡入与高度过渡同起点（committed 挂类触发动画，收拢复位
           * 摘类——再展开重播）；组员进出单卡的退场动画由 Masonry 退出
           * 幽灵承接（CardGrid 内部），此处不另做 */
          <div className={cn(committed && "animate-section-in")}>
            <CardGrid items={sorted}>{children}</CardGrid>
          </div>
        )}
      </GridFold>
      {/* 「其他待办」分界行（2026-11-20 collector_530dcf85 粘连修复引入；
          2026-11-20 collector_4b5d5f73 分组体系落地后移到 Main——排所有
          分组（今日 + 自建）之下、主瀑布流之上，见 Main 的 header 槽）。 */}
    </section>
  );
}
