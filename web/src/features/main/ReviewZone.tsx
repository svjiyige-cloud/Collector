// ─── 待阅分区（2026-10-27 collector_7cc53735 待阅体系，原内联在 TaskZones）：
//    resolve 带 AI 备注（交付报告）的条目——用户查阅后经卡片上的「标记已完成」
//    按钮（renderReview 提供，写 metadata.reviewedAt）退出待阅进已完成分组。
//    标题 sky 色（BookOpenCheck）与已领取（白）区分——交付
//    报告等待翻阅的语义。
//
//    2026-10-27 collector_36c525ae 用户需求「待阅的条目太多了，在桌面端默认
//    折叠，移动端没事儿」：待阅动辄几十上百条，默认收起，标题行恒在（计数
//    可见），点开才挂卡片。移动端不受影响（走 AgentBanner 的待阅 tab，本就
//    点开才见）。
//
//    2026-10-30 collector_2ec35afc 用户需求「待阅条目太多了，按项目分组吧，
//    分好组后条目内就不要重复显示项目 tag 了。分组标题 sticky 贴顶（上边
//    不要留间隙），可折叠」：组键 = router.project → doneBy（完成项目沉淀，
//    2026-11-22 collector_26f6b5c2）→ tags 字典序首兜底（reviewGroupKeysOf，
//    resolve 清归属键后的跨 resolve 信号）；hideGroupTag
//    滤掉与组名同名的项目 tag（与已领取分组同款——分组已表达归属，
//    tag 冗余）。
//
//    2026-11-15 collector_0036cbb7 用户需求「待阅这边的分组，为什么不横向
//    排列呢？！像项目分组那样啊！」：项目分组改**横向列**——与
//    已领取看板的项目列同形态（ZoneScroll 横滚 + 每项目一列 300~360px +
//    列内 ColumnScroll 60svh 竖滚），替代原先「sticky 组头 + 全宽瀑布流」
//    的纵向堆叠。组头随之退役 sticky 与组级折叠（列形态下项目名恒在列顶
//    可见，折叠只剩空列反而更差；分区级折叠仍由 TaskZones 的 collapsed 集
//    统一持有）。单项目组保留全宽瀑布流（窄列靠左留白更差——纯待阅场景
//    只有一个组时常见）。原生组头版的任务记忆键 agentReviewGroups 随之
//    停用（存量数据无害，保留只读痕迹）。GroupHead（列头项目 chip）
//    2026-11-24 collector_b7c3d5a4 挪至 zone-parts 导出共享——进行中
//    多项目列头与待阅列头同款同源。 ───
import { useEffect, useState, type ReactNode } from "react";
import { BookOpenCheck, ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { CardGrid } from "./CardGrid";
import { ColumnScroll, GroupHead, ZoneScroll } from "./zone-parts";
import { useT } from "@/i18n";
import { hideGroupTag, reviewBlocks } from "@/lib/task-zones";
import type { Item } from "@/lib/realtime";

export function ReviewZone({
  items,
  count,
  onOpen,
  open,
  onToggle,
  children,
}: {
  items: Item[];
  /** 待阅计数（2026-10-28 collector_9bede677：**全量真值**，来自 Main 的
   *  轻量投影订阅——与卡片数据（分页窗口）解耦，不再带「+」表达下限；
   *  缺省回落已加载条数）。 */
  count?: number;
  /** 展开信号：Main 据此拉全量待阅卡片数据（不展开就不拉全库）。 */
  onOpen?: () => void;
  /** 受控折叠（2026-10-28 collector_394ccaec「点击 sticky 的分组标题行可以
   *  折叠」）：open 态由 TaskZones 的 collapsed 集统一持有——吸顶行标题/
   *  本标题行/纯待阅形态同一个开关；缺省回落内部自持（旧调用兼容）。 */
  open?: boolean;
  onToggle?: () => void;
  children: (item: Item) => ReactNode;
}) {
  const { t } = useT();
  // 非受控回落（受控时 TaskZones 初始 collapsed 含 review = 默认折叠语义平移）
  const [innerOpen, setInnerOpen] = useState(false);
  const isOpen = open ?? innerOpen;
  const toggle = () => {
    const next = !isOpen;
    if (open === undefined) setInnerOpen(next);
    onToggle?.();
    if (next) onOpen?.();
  };
  /* 展开两拍渲染（ResolvedSection 2026-10-27 collector_5298b023 同款修法）：
   * open 翻转的首拍只翻 Chevron + 出加载行，卡片挂载的长任务挪到下一帧——
   * 条目多时点击反馈也零延迟；双 rAF 保证中间真有一帧 paint。 */
  const [committed, setCommitted] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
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
  const showSkeleton = isOpen && !committed;
  // 项目分组（collector_2ec35afc）：字典序组序、通用组排最后（blocksOf 内核）
  const blocks = reviewBlocks(items);
  const labels = blocks.map((b) => b.label);
  return (
    <section className="flex flex-col gap-3">
      {/* 标题行即分区开关（data-zone-head 保留：吸顶行当前分区检测靠它） */}
      <button
        type="button"
        data-zone-head="review"
        aria-expanded={isOpen}
        title={isOpen ? t("board.reviewCollapse") : t("board.reviewExpand")}
        onClick={toggle}
        className={cn(
          "flex w-full items-center gap-1.5 px-0.5 py-2.5 text-xs font-medium transition-colors",
          "text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300"
        )}
      >
        <BookOpenCheck className="size-3.5" />
        <span>{t("board.review")}</span>
        <span className="tabular-nums opacity-70">{count ?? items.length}</span>
        <ChevronDown className={cn("ml-auto size-3.5 transition-transform", isOpen && "rotate-180")} />
      </button>
      {showSkeleton ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t("board.reviewLoading")}
        </div>
      ) : (
        /* 挂载即轻落淡入（2026-10-29 collector_70f721df 动画化） */
        isOpen && blocks.length > 0 && (
          blocks.length === 1 ? (
            /* 单项目组：全宽瀑布流（同单列分区 DoingSection 的形态——窄列
               靠左留一大片白更差；纯待阅场景只有一组时常见） */
            <div className="animate-section-in flex flex-col gap-2">
              <GroupHead label={blocks[0].label} labels={labels} index={0} count={blocks[0].items.length} />
              <CardGrid items={blocks[0].items.map((it) => hideGroupTag(it, blocks[0].label))}>
                {children}
              </CardGrid>
            </div>
          ) : (
            /* 多项目组：横向列（2026-11-15 collector_0036cbb7）——与已领取/
               已领取看板的项目列同形态：ZoneScroll 横滚、每项目一列
               300~360px 弹性均分、列内 ColumnScroll 60svh 竖滚；列头 = 项目
               名 chip + 计数（恒在列顶，无需 sticky） */
            <div className="animate-section-in">
              <ZoneScroll>
                {blocks.map((b, i) => (
                  <div
                    key={b.key}
                    className="flex min-w-[300px] max-w-[360px] flex-1 basis-0 flex-col gap-2"
                  >
                    <GroupHead label={b.label} labels={labels} index={i} count={b.items.length} />
                    <ColumnScroll>
                      {b.items.map((it) => children(hideGroupTag(it, b.label)))}
                    </ColumnScroll>
                  </div>
                ))}
              </ZoneScroll>
            </div>
          )
        )
      )}
    </section>
  );
}
