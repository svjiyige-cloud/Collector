// ─── 任务看板的分区零件（2026-10-28 从 TaskZones.tsx 拆出——行数守卫 550，
//    全宽 sticky + 分区折叠两轮需求后主文件超限）：ZoneHead / DoingSection /
//    ColumnScroll / ZoneScroll 都是「一个分区怎么摆」的独立形态件，与主文件
//    的分区编排/吸顶行/折叠态无共享 state，拆出零行为变化。 ───
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Inbox } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { CardGrid } from "./CardGrid";
import { hideGroupTag, type DoingZone } from "@/lib/task-zones";
import { hueStyle } from "@/features/items/TagFilterBar";
import { useT } from "@/i18n";
import type { Item } from "@/lib/realtime";

/** 状态区块头（三列/移动区块共用）：图标 + 标题 + 计数 + 项目数备注
 *  （多项目时括号备注——「进行中 5 (2)」，2026-10-14 用户需求；单项目时
 *  项目名已在标题里不赘述）。空列（zone=null）传 fallback 标题。 */
export function ZoneHead({
  zone,
  icon,
  tone,
  dim = false,
  fallback,
}: {
  zone: DoingZone | null;
  icon: ReactNode;
  tone: string;
  dim?: boolean;
  fallback?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1.5 px-0.5 text-xs font-medium", tone, dim && "opacity-50")}>
      {icon}
      <span className="min-w-0 break-all">{zone ? zone.title : (fallback ?? "")}</span>
      {zone && (
        <>
          <span className="tabular-nums opacity-70">{zone.all.length}</span>
          {/* 项目数备注（2026-10-14）：更淡一档，与计数区分 */}
          {zone.perProject.length > 1 && (
            <span className="tabular-nums text-[10px] opacity-40">({zone.perProject.length})</span>
          )}
        </>
      )}
    </div>
  );
}

/** 项目组头（进行中列/待阅列通用）：项目名 tag 色环配色 chip（项目名即
 *  tag 名，hue 口径与标签过滤条一致；通用组无 tag 语义，同为 chip 保持
 *  形态一致）+ 条数。2026-11-24 collector_b7c3d5a4 从 ReviewZone 挪入：
 *  进行中多项目列头与待阅列头同款（分组形态对齐，chip 单点共享）。 */
export function GroupHead({
  label,
  labels,
  index,
  count,
}: {
  label: string;
  labels: string[];
  index: number;
  count: number;
}) {
  return (
    <div className="flex items-center gap-1.5 px-0.5 text-xs font-medium">
      <span
        className="tag-tone min-w-0 break-all rounded-full px-1.5 py-px"
        style={hueStyle(labels, index)}
      >
        {label}
      </span>
      <span className="tabular-nums text-muted-foreground opacity-70">{count}</span>
    </div>
  );
}

/** 状态区块（桌面形态）：块头（ZoneHead + 折叠开关，块头即开关——2026-10-28
 *  collector_394ccaec）+ 内容按项目数分流。
 *  - 单项目：全宽 CardGrid 横向瀑布流（2026-11-24 collector_b35e30cb 用户
 *    定案「当只有一个项目的时候，进行中分组卡片就横向排列」）。
 *  - 多项目：**横向分列**（2026-11-24 collector_b7c3d5a4 用户定案「多项目的
 *    话，按待阅那边的样式呈现」——整宽项目块竖排被连否两次，不要再用）：
 *    与待阅 ReviewZone 多项目组同形态——ZoneScroll 横滚、每项目一列
 *    300~360px 弹性均分、列内 ColumnScroll 60svh 竖滚 + 头尾雾化、列头
 *    GroupHead 项目 chip。 */
export function DoingSection({
  zone,
  zoneKey,
  icon,
  tone,
  children,
  collapsed,
  onToggle,
}: {
  zone: DoingZone;
  /** 分区键（claimed 等）——折叠开关形态作 data-zone-head 滚动锚 */
  zoneKey?: string;
  icon: ReactNode;
  tone: string;
  children: (item: Item) => ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const single = zone.perProject.length === 1;
  const labels = zone.perProject.map((b) => b.label);
  return (
    <section className="flex flex-col gap-3">
      {onToggle ? (
        <button
          type="button"
          data-zone-head={zoneKey}
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="flex w-full items-center py-0.5 text-left"
        >
          <ZoneHead zone={zone} icon={icon} tone={tone} />
          <ChevronDown className={cn("ml-auto size-3.5 shrink-0 text-muted-foreground/60 transition-transform", !collapsed && "rotate-180")} />
        </button>
      ) : (
        <ZoneHead zone={zone} icon={icon} tone={tone} />
      )}
      {!collapsed && (
      single ? (
        // 单项目：项目名已并入大标题，一块直接铺，不加块小标题。hideGroupTag
        //（2026-10-22）：大标题已带项目名，同名 tag 不再重复显示。横排多列
        //（collector_b35e30cb——竖向单列只归多项目分列的列内形态）
        <CardGrid items={zone.perProject[0].items.map((it) => hideGroupTag(it, zone.perProject[0].label))}>{children}</CardGrid>
      ) : (
        // 多项目：横向分列（collector_b7c3d5a4）——待阅 ReviewZone 多项目组
        // 同形态：每项目一列（300~360 弹性均分，1-2 列 cap 360 居中不拉长、
        // 4+ 列才横滚）、列内 ColumnScroll 竖排卡片 + 头尾雾化、列头 GroupHead
        // chip（项目名配色与 tag 过滤条同口径）。进场轻落淡入（动画化纪律）。
        <div className="animate-section-in">
          <ZoneScroll>
            {zone.perProject.map((b, i) => (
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
      ))}
    </section>
  );
}

/** 看板列滚动体（从 KanbanColumn 抽出，2026-10-23 区块多列化复用）：
 *  max-h 60svh 列内滚动 + 头尾雾化渐隐（可滚提示）+ 裁剪呼吸。 */
export function ColumnScroll({ children }: { children: ReactNode }) {
  // 头尾阴影显隐（scrollTop 驱动；内容增删时重测）
  const [edge, setEdge] = useState<{ top: boolean; bottom: boolean }>({ top: false, bottom: false });
  const scrollRef = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setEdge((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);
  useEffect(() => {
    // 双 rAF：布局落定后测（首帧 scrollHeight 未定型会误判无溢出）
    const r1 = requestAnimationFrame(() => requestAnimationFrame(measure));
    return () => cancelAnimationFrame(r1);
  }, [children, measure]);
  // 边界滚动手动接力（2026-11-14 collector_62fd6263 二次实锤「连续滚动还是
  // 没有实现，固死了」）：只靠 CSS overscroll-y-auto 在这套 WebView 里不生效
  // ——滚轮到了列内边界后事件既不链到页面也不继续，整页纹丝不动。这里在
  // DOM 层兜：命中边界的那个方向，手动把 delta 写给 `[data-main-scroll]`
  // （页面滚动容器）并 preventDefault 防双滚；列内还能滚时什么都不做，原生
  // 行为不变。非 passive 监听（要能 preventDefault），只绑这一个容器。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const dy = e.deltaY;
      if (!dy) return;
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if ((dy < 0 && atTop) || (dy > 0 && atBottom)) {
        const page = el.closest<HTMLElement>("[data-main-scroll]");
        if (!page) return;
        const before = page.scrollTop;
        page.scrollTop = before + dy;
        if (page.scrollTop !== before) e.preventDefault();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  return (
    <div className="relative">
      <div
        ref={scrollRef}
        onScroll={measure}
        className="no-sb -mx-1.5 flex max-h-[60svh] flex-col gap-3 overflow-y-auto overscroll-y-auto px-1.5 py-2"
      >
        {children}
      </div>
      {/* 头尾雾化渐隐条（可滚提示，2026-10-14 用户反馈「模糊感太差、
          感知不到能滚」）：h-3 纯色渐变 → 2.5rem 双层雾化（index.css 的
          .kanban-fade*：backdrop-blur 真模糊滚动内容 + 这里的实色渐变
          层增强对比）；**opacity 过渡替代条件渲染**——滚到边平滑收起、
          内容不满两侧皆隐。z-10 盖卡片但不盖 sticky 项目标题（z-20 实色
          底浮在雾上，「雾中锚点」而非被糊掉的残影） */}
      <div className={cn("kanban-fade kanban-fade-top absolute inset-x-0 top-0 z-10", !edge.top && "kanban-fade-off")}>
        <div className="absolute inset-0 bg-gradient-to-b from-background via-background/60 to-transparent" />
      </div>
      <div className={cn("kanban-fade kanban-fade-bottom absolute inset-x-0 bottom-0 z-10", !edge.bottom && "kanban-fade-off")}>
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/60 to-transparent" />
      </div>
    </div>
  );
}

/** 分区内项目列的横滚容器（2026-10-23 用户定案「横向滚动不要出现滚动
 *  滚动条！加边缘氛围就好」）：no-sb 隐藏滚动条，可滚侧渐隐氛围条提示
 *  （quick-toolbar 右缘渐隐同款思路，双向）；滚动/resize/列集变化重测。 */
export function ZoneScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
    setEdge((p) => (p.left === left && p.right === right ? p : { left, right }));
  }, []);
  useEffect(() => {
    const r1 = requestAnimationFrame(() => requestAnimationFrame(measure));
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(r1);
      window.removeEventListener("resize", measure);
    };
  }, [measure, children]);
  return (
    <div className="relative">
      <div
        ref={ref}
        onScroll={measure}
        className="no-sb -mx-1.5 flex items-start gap-5 overflow-x-auto px-1.5 pb-1"
      >
        {children}
      </div>
      {/* 渐隐条同步外扩 -mx-1.5（quick-toolbar 2026-10-21 同款实锤：滚动
          容器外扩 6px，遮罩挂父边缘会内缩 6px——卡片从缝里露出「没贴住
          边缘」） */}
      {edge.left && (
        <div className="pointer-events-none absolute inset-y-0 -left-1.5 z-10 w-8 bg-gradient-to-r from-background to-transparent" />
      )}
      {edge.right && (
        <div className="pointer-events-none absolute inset-y-0 -right-1.5 z-10 w-8 bg-gradient-to-l from-background to-transparent" />
      )}
    </div>
  );
}

/** 未进看板分区的条目（看板下方瀑布流）。任务量分组（大/中/小/未评估）
 *  已随 effort 体系退役（2026-10-18 用户定案「移除大中小任务体系」——所有
 *  领取的任务必须处理，不允许按任务量搁置分档），分组退化为单瀑布流。
 *  （2026-10-31 从 TaskZones.tsx 拆入——行数守卫 550。） */
export function RestZones({
  items,
  collapsed,
  onToggle,
  children,
  emptyText,
  emptyIcon,
  emptyVisual,
}: {
  items: Item[];
  /** 收集箱折叠态（2026-10-28 collector_394ccaec「点击 sticky 的分组标题行
   *  可以折叠」）：标题行即开关（与 Agent 分区同款 chevron）；折叠时内容
   *  不挂载、标题行（data-zone-head 锚）保留。移动端无标题行（hidden
   *  sm:flex）→ 调用方传 collapsed 时按 minSm gate（移动端恒展开防死锁）。 */
  collapsed?: boolean;
  onToggle?: () => void;
  children: (item: Item) => ReactNode;
  /** 空态占位（2026-11-21 collector_46edc4bb 复测实锤）：收集箱空但库里
   *  有待阅/领取条目时恒 agent 形态，收集箱区由本组件渲染——此前空时
   *  整块 return null，首页「空得没占位」、插图丢失。配置了 emptyText
   *  就保留分界外壳渲染 CardGrid 空态（收集箱=插图 emptyVisual / 分类=
   *  emptyIcon 小图标，透传自 TaskZones）。未配置 → 维持原隐形行为。 */
  emptyText?: string;
  emptyIcon?: ReactNode;
  emptyVisual?: ReactNode;
}) {
  const { t } = useT();
  if (items.length === 0 && !emptyText) return null;
  // 与 Agent 分区的分界（2026-10-23 用户反馈「Agent 区和收集箱的条目没有
  // 明显分界，混在一起」）：分隔线 + muted 标题行（ZoneHead 同形态）——
  // 上面的分区列是 Agent 工作面，这里起是普通收集箱
  return (
    <div className="mt-6 border-t border-border/60 pt-5 sm:mt-6 sm:border-t sm:border-border/60 sm:pt-5 max-sm:mt-0 max-sm:border-0 max-sm:pt-0">
      {/* 移动端不显示收集箱标题与分隔线（2026-10-23 用户定案「移动端不要
          显示收集箱标题，也不需要上边的分隔线」——桌面保持分界；桌面是
          折叠开关（2026-10-28 collector_394ccaec）。
          空态不挂标题行（2026-11-21 collector_46edc4bb）：占位文案已表达
          「收集箱还是空的」，计数 0 + 折叠开关没有服务对象 */}
      {items.length > 0 && (
        <button
          type="button"
          data-zone-head="inbox"
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="mb-3 hidden w-full items-center gap-1.5 px-0.5 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground sm:flex"
        >
          <Inbox className="size-3.5" />
          {t("cat.inbox")}
          <span className="tabular-nums opacity-70">{items.length}</span>
          <ChevronDown className={cn("ml-auto size-3.5 transition-transform", !collapsed && "rotate-180")} />
        </button>
      )}
      {items.length === 0 ? (
        <CardGrid items={items} emptyText={emptyText} emptyIcon={emptyIcon} emptyVisual={emptyVisual}>
          {children}
        </CardGrid>
      ) : (
        !collapsed && <CardGrid items={items}>{children}</CardGrid>
      )}
    </div>
  );
}
