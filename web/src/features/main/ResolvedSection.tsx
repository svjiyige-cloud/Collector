// ─── 已完成分组（2026-09-27 待办语义：明确完成的事归这里，与归档正交——
//    归档=暂时不想看见；2026-10-27 collector_7cc53735 起「已处理」更名
//    「已完成」——resolve 带 AI 备注的条目先进 Agent 视图「待阅」区，用户
//    查阅标记完成后才进本分组，条目集 = 真完成）。默认收起，标题展开；
//    卡片可撤销（回待处理）/归档/删除，视觉降档与待处理区分。
//
//    2026-10-28 collector_2d9fe9c8 用户需求「已完成越来越多了，按日期分组；
//    更多的话就按周、月分组；不要一次性全部从服务端获取，只加载必要的部分」：
//    组内再按日期分组（今天/昨天 → 按日，往前 8 周 → 按周，再早 → 按月，
//    口径单点在 lib/resolved-groups）。**只有展开的组挂卡片**——已完成动辄
//    上千条，全量挂载是长任务；组头本身很轻（一行），可以全列出来当索引用。
//    数据侧的分页仍在（订阅窗口按需扩，footer 的「加载更早」）。 ───
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { CalendarDays, CheckCheck, ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { TagFilterBar } from "@/features/items/TagFilterBar";
import { CardGrid } from "./CardGrid";
import { useT } from "@/i18n";
import { autoExpandKeys, groupResolved, shiftDays, startOfDay, type ResolvedGroup } from "@/lib/resolved-groups";
import type { Item } from "@/lib/realtime";

/** 本地化月份（zh 自带「月」，en 为短月名）。 */
function monthName(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", { month: "short" }).format(
    new Date(ms)
  );
}

/** 组标签：今天/昨天进字典，其余按粒度组日期串。 */
function groupLabel(
  g: ResolvedGroup,
  now: number,
  locale: string,
  t: (key: string, params?: Record<string, unknown>) => string
): string {
  const d = new Date(g.start);
  if (g.kind === "day") {
    const today = startOfDay(now);
    if (g.start === today) return t("resolved.group.today");
    if (g.start === shiftDays(today, -1)) return t("resolved.group.yesterday");
    return t("resolved.group.day", {
      d: d.getDate(),
      mon: monthName(g.start, locale),
    });
  }
  if (g.kind === "week") {
    const end = new Date(shiftDays(g.start, 6));
    return t("resolved.group.week", {
      d1: d.getDate(),
      d2: end.getDate(),
      mon1: monthName(g.start, locale),
      mon2: monthName(end.getTime(), locale),
    });
  }
  return t(d.getFullYear() === new Date(now).getFullYear() ? "resolved.group.month" : "resolved.group.monthYear", {
    y: d.getFullYear(),
    mon: monthName(g.start, locale),
  });
}

/** 组内容延迟一拍挂载（同下方展开两拍：把卡片挂载的长任务挪出点击帧，
 *  组条目多时（月组可达上百张）点击反馈也不卡）。 */
function GroupCards({
  items,
  renderCard,
  loadingText,
}: {
  items: Item[];
  renderCard: (item: Item) => ReactNode;
  loadingText: string;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setReady(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);
  if (!ready)
    return (
      <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        {loadingText}
      </div>
    );
  return (
    // 挂载即轻落淡入（2026-10-29 collector_70f721df「以后都要动画化」）：
    // 组展开的卡片群不瞬现
    <div className="animate-section-in">
      <CardGrid items={items}>{renderCard}</CardGrid>
    </div>
  );
}

export function ResolvedSection({
  items,
  count,
  tagCounts,
  activeTags,
  onToggleTag,
  onClearTags,
  onRemoveTag,
  open,
  onToggle,
  sectionRef,
  renderCard,
  footer,
  dataReady,
  rawCount,
}: {
  items: Item[];
  /** 已完成**全量计数**（2026-10-28 collector_9bede677：来自 Main 的轻量投影
   *  订阅，与卡片数据的分页窗口解耦）——标题行右侧数字用它；缺省回落已加载
   *  条数。注意组头里的每日本/每周条数仍是已加载到的条数（卡片按需挂载）。 */
  count?: number;
  tagCounts: [string, number][];
  activeTags: string[];
  onToggleTag: (t: string) => void;
  onClearTags: () => void;
  onRemoveTag: (t: string) => void;
  open: boolean;
  onToggle: () => void;
  sectionRef: RefObject<HTMLElement | null>;
  renderCard: (item: Item) => ReactNode;
  /** 展开态底部插槽：「加载更早的已完成」分页按钮（2026-10-14 用户需求
   * 「加载更多离已处理标题近一点」——分页位随订阅分工重构进了已处理分组
   * 内部，主列表尾部那个已删；间距保留 pt-5）。 */
  footer?: ReactNode;
  /** 已完成订阅是否已拉到权威帧（激活=首次展开/搜索）。未激活且垫场为空
   * （新设备无快照）时**仍要渲染标题行**——分组是「打开时再获取」的唯一
   * 入口，藏了就死锁；激活且确认 0 条才整体隐藏。 */
  dataReady?: boolean;
  /** 滤前条目数（2026-10-27 collector_ed6b88a7「反复折叠展开后彻底消失」）：
   *  整体隐藏的判断改用它——items 是待阅/标签筛选滤后的值，滤后空 ≠ 分组
   *  该消失（展开入口是断线/切号竞态空帧期的唯一自愈通道，藏死 = 用户再也
   *  打不开）；本账户真没有任何已解决（滤前 0 + 权威帧）才整体隐藏。 */
  rawCount: number;
}) {
  const { t, locale } = useT(); // i18n 分片 A：分组标题
  /* 展开两拍渲染（2026-10-27 collector_5298b023 用户需求「点开要等很久才
   * 有响应，UI 要即时反应，整一个加载态」）：open 翻转的首拍只渲染标题行
   * 反馈（Chevron 旋转 + spinner 行）——把整页卡片挂载的长任务从点击的
   * 同一帧挪到下一拍，点击反馈零延迟；双 rAF 保证中间真有一帧 paint。
   * 顺带覆盖「首次展开订阅未到」的空白窗口：此前数据往返期间内容区
   * 一片空白毫无过渡。每次展开都走（重开时 items 更大，挂载成本照在）；
   * 确认空集（0 条且权威帧）短路直渲染，空分组不闪加载态。 */
  const [committed, setCommitted] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCommitted(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setCommitted(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [open]);
  /* 数据未到期间**持续**加载态（2026-10-30 collector_7810693f 用户需求
   * 「首次展开会有一种跳变感，加上加载态嘛，如果一下数据没到的话」）：
   * committed 两拍只保证点击帧不被挂载长任务卡住，此前两拍一过 skeleton
   * 就撤——首次展开订阅数据还在路上时内容区一片空白，数据到达后整片
   * 突现（跳变感的来源）。现在 items 为空且未确认真空（!dataReady）就
   * 保持 spinner，数据到达（items 非空）后经 animate-section-in 淡入。
   * 有垫场快照（离线/冷启动）items 非空，照旧两拍后直渲染（本地优先
   * 不阻塞）；真空集短路保留（0 条 + 权威帧不闪 loading）。 */
  const showSkeleton =
    open && !(items.length === 0 && dataReady) && (!committed || items.length === 0);
  // 日期分组（粒度口径见 lib/resolved-groups）：组头恒列出（索引），卡片只在
  // 展开的组里挂载
  const groups = useMemo(() => groupResolved(items), [items]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // 新出现的组自动展开：首屏按条数预算展开前几组（一屏的量）；之后「新的一
  // 天」只补开最顶那组。已见过的组（用户手动折叠过的）不再自动抢开。
  const seenRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const top = groups[0];
    if (!top || seenRef.current.has(top.key)) return;
    seenRef.current.add(top.key);
    setExpanded((prev) => (prev.size === 0 ? autoExpandKeys(groups) : new Set(prev).add(top.key)));
  }, [groups]);
  /* 组头展开即锚定屏首（2026-10-30 collector_214924ce 用户需求「已完成分组
   * 展开的时候要把分组的头放到屏首，不用手动滚上去」）：展开的组内容挂在
   * 组头下方，点击时组头多在视口中下部——不滚的话首屏只有一两行内容、组
   * 日期标签被挤到边角。展开即把组头推到 sticky 顶栏下沿（scroll-mt 让位，
   * 同 2026-09-28 已完成 section 整体展开的先例：瞬移不等 smooth——动画
   * 会让「内容进入视口」被感知为展开延迟）。仅用户点击展开时滚（自动展开
   * 的首屏预算组不抢视口）；折叠不滚。副作用放 updater 外（StrictMode
   * updater 双调纪律）。 */
  const toggleGroup = (key: string, header?: HTMLElement | null) => {
    const willOpen = !expanded.has(key);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    if (willOpen && header) requestAnimationFrame(() => header.scrollIntoView({ block: "start", behavior: "auto" }));
  };
  const now = Date.now();
  // 空集整体隐藏（2026-10-30 collector_00ef84a0「没有已完成折叠区也要让位
  // FAB」）：标题行不渲染，但底部让位保留——本组是收集箱/分类/待办视图唯
  // 一的 FAB 让位来源（pb 4rem+安全区，见下），整个 return null 会让最后
  // 一卡的右下角正好落进 FAB 底下无法操作。纯 spacer 无可见内容，「隐藏」
  // 语义不变；桌面 sm: 归零（无 FAB）。mt-auto 保持与正常态同款贴底行为。
  if (rawCount === 0 && dataReady && !open)
    return (
      <div
        aria-hidden
        className="mt-auto h-[calc(4rem+env(safe-area-inset-bottom))] sm:h-0"
      />
    );
  return (
    /* scroll-mt：sticky 顶栏（h-14 + 安全区 + 边框）让出贴顶空间，
       滚动后标题正好贴在顶栏下沿——减去 pt-10（mt-auto 布局把间距
       从 margin 挪进了 padding，scrollIntoView 落点是 section 顶）。
       mt-auto：flex 列容器里把本组推到底部（见 Main 注释），展开态/内容
       超长时自动归零，pt-10 即原 mt-10。
       pb（2026-10-07 用户定案「折叠时贴 FAB 上面一点点」）：内容少时本组
       被 mt-auto 推到视口底，移动端底部让出 FAB 区（4rem + 安全区，加
       main 的 py-6 共 88px ≈ FAB 顶 80px + 8px 呼吸）不覆盖悬浮球；
       2026-10-08 用户反馈「web/桌面折叠后应该放下面一点」——桌面无 FAB
       归零即可（贴底 + main py 呼吸） */
    <section
      ref={sectionRef}
      className={cn(
        "mt-auto scroll-mt-[calc(1rem+env(safe-area-inset-top)+1px)] pt-10 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0"
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="library-completed mb-4 flex w-full items-center gap-2 text-sm font-medium transition-colors"
      >
        <CheckCheck className="size-4" />
        <span>{t("resolved.title")}</span>
        {(count ?? items.length) > 0 && (
          <span className="tabular-nums opacity-70">{count ?? items.length}</span>
        )}
        <ChevronDown
          className={cn("ml-auto size-4 transition-transform", open && "rotate-180")}
        />
      </button>
      {showSkeleton ? (
        /* 加载态占位（首拍/订阅未到）：轻量一行，让「点了」有即时视觉反馈 */
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("resolved.loading")}
        </div>
      ) : open && (
        /* resolved-dim：标题转灰的降档（见 index.css）——不能用容器
           opacity：合成降档会把标签 tag-tone 彩色一起冲掉（2026-09-27
           用户定：可以暗一点，但颜色要保留）；animate-section-in 展开
           进场（2026-10-29 动画化） */
        <div className="animate-section-in resolved-dim">
          {/* 分组内标签筛选（2026-09-27 用户需求：统计/筛选独立于首页，
              只作用于已处理条目） */}
          <TagFilterBar
            counts={tagCounts}
            active={activeTags}
            onToggle={onToggleTag}
            onClear={onClearTags}
            onRemove={onRemoveTag}
            className="mb-4"
          />
          <div className="flex flex-col gap-5">
            {groups.map((g) => {
              const isOpen = expanded.has(g.key);
              return (
                <section key={g.key} className="flex flex-col gap-3">
                  {/* 组头即开关：日期 + 条数 + chevron；比分区标题轻一档。
                      scroll-mt = 顶栏高（h-14）+ 边框 + 安全区——组头锚定
                      屏首时贴 sticky 顶栏下沿（与外层标题行同停点口径） */}
                  <button
                    type="button"
                    onClick={(e) => toggleGroup(g.key, e.currentTarget)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-1.5 scroll-mt-[calc(3.5rem+1px+env(safe-area-inset-top))] px-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <CalendarDays className="size-3.5" />
                    <span>{groupLabel(g, now, locale, t)}</span>
                    <span className="tabular-nums opacity-70">{g.items.length}</span>
                    <ChevronDown
                      className={cn("ml-auto size-3.5 transition-transform", isOpen && "rotate-180")}
                    />
                  </button>
                  {isOpen && (
                    <GroupCards items={g.items} renderCard={renderCard} loadingText={t("resolved.loading")} />
                  )}
                </section>
              );
            })}
          </div>
          {footer}
        </div>
      )}
    </section>
  );
}
