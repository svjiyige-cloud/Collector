// ─── Agent sheet 渲染件（2026-10-27 从 AgentBanner.tsx 抽出——行数守卫
//    550 行上限，语义边界天然：高度估算 / tab 容器 / 项目分组渲染）：
//    横幅与 sheet 骨架留在 AgentBanner（打开态、tab 回落、拖拽收起），
//    这里只放可独立测试的渲染单元 ───
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { hideGroupTag, type DoingBlock } from "@/lib/task-zones";
import { estimateCardHeight } from "@/lib/cards";
import type { Item } from "@/lib/realtime";

/** tab 内容高度粗估（2026-10-27 collector_525b1869 高度锚定）：
 *  estimateCardHeight 同源量级估算（瀑布流分列共用），误差被 svh 上限吸收
 *  ——要的只是「三个 tab 里最高的那个有多高」量级，不是精确布局。
 *  ⚠️ 恒按全量 blocks 估（与组头全量计数同口径）——懒挂载只影响实际
 *  内容高，不影响锚定目标。 */
const CARD_GAP = 12; // 卡片间 gap-3
const GROUP_HEAD = 32; // sticky 项目组头行 + 上下间隙量级
export const estListH = (list: Item[]) =>
  list.reduce((h, it) => h + estimateCardHeight(it) + CARD_GAP, 0);
export const estBlocksH = (blocks: DoingBlock[]) =>
  blocks.reduce((h, b) => h + GROUP_HEAD + estListH(b.items), 0);

// ── 组级懒挂载（2026-10-30 collector_b9e707f6 重做）──
// 沿革：2026-10-27 collector_537a366c「tab 内条目过多首次切换还是慢」做了
// TabBody 全局 limit + 滚动触底补批 + sliceBlocks 按预算截块；2026-10-30
// 待阅按项目分组（collector_2ec35afc）+ 组可折叠后暴露两个实锤病灶——
// ①折叠组内容收拢后，列表尾部那个「还有更多」的全局 spinner 落到折叠组
// 正下方，limit<total 恒真 → 永久空转（「一直转，不会停」）；②截块把预算
// 外的组整组吞掉、组头计数跟着预算走，越滚越涨（「计数不对，得不断往下滑
// 计数才会增加」）。现实现 = **计数与挂载分离**（用户原话「一开始就显示
// 全量计数，条目本身可以懒加载」）：组头恒渲染、计数恒全量；卡片按组懒挂
// ——组尾哨兵（spinner 本体）进预取带补一批（IntersectionObserver，observe
// 初次必回报当前状态——本来就在屏内的组首批立刻挂）；折叠组哨兵不渲染 =
// 不挂不补，展开重建哨兵即恢复；折叠大组后下方小组的哨兵进屏自然补位
// 挂卡（不用把折叠组的 245 张卡全挂完才轮到它们）。滚动触底加载 = 走到的
// 组自己的哨兵进带，各管各的，不再有全局尾部 spinner。
const FIRST_BATCH = 12; // 组首次进加载带的首批卡片
const BATCH = 24; // 哨兵在带内时的补挂步长
const TAIL_PX = 600; // 组尾哨兵预取带（距视口下缘开始预挂）

/** 滚动容器 ref 通道：AgentGroup 的哨兵 IO 以**本容器为 root**——
 *  rootMargin 扩的是 root 矩形、管不到中间滚动容器（本 div 的
 *  overflow-y-auto）的裁剪；root=viewport 时折叠带内的哨兵被容器裁剪
 *  恒 false、600px 预取带静默失效（2026-10-30 collector_b9e707f6 浏览器
 *  实测抓到），必须 root=容器本身 margin 才作用在容器的可视边界上。 */
const TabScrollCtx = createContext<React.RefObject<HTMLDivElement | null>>({
  current: null,
});

/** tab 内容容器：滚动区外壳（高度锚定/下拉手势经 props 传入；
 *  data-agent-tab 供高度锚定棘轮定位激活面板）。卡片懒挂载在 AgentGroup
 *  组级自理——这里不再有全局分帧 / 首帧整 tab 骨架 / 尾部 spinner。 */
export function TabBody({
  tab,
  children,
  ...rest
}: { tab: string; children?: ReactNode } & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "children"
>) {
  const ref = useRef<HTMLDivElement | null>(null);
  return (
    <TabScrollCtx.Provider value={ref}>
      <div {...rest} ref={ref} data-agent-tab={tab}>
        {children}
      </div>
    </TabScrollCtx.Provider>
  );
}

/** 未进视野组的骨架占位（同卡片形状——组头之下不是空白，也撑起哨兵的
 *  初始位置让它可被观察）。 */
function GroupSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      {[88, 124].map((h, i) => (
        <div
          key={i}
          className="animate-pulse rounded-4xl bg-muted/60"
          style={{ height: h }}
        />
      ))}
    </div>
  );
}

/** sheet 内单个项目分组：sticky 组头（可折叠，**计数恒全量**）+ 组内全宽
 *  竖排卡片流（懒挂载；2026-10-23 从 AgentBanner 内联抽出——已领取/
 *  待阅三 tab 复用；2026-10-26 tab 化后组头统一贴顶，叠粘形态随分区子标题
 *  退役）。折叠（2026-10-30 collector_2ec35afc 用户需求「分组标题……可
 *  折叠」）：组头即开关，组内容 grid-rows 0fr↔1fr 可插值高度收拢（notice
 *  单条消卡同款配方）+ 负 margin 补容器 gap。 */
export function AgentGroup({
  block: b,
  children,
  open: openProp,
  onToggle,
}: {
  block: DoingBlock;
  children: (item: Item) => ReactNode;
  /** 受控展开态（2026-10-30 collector_4c1e8848 折叠态本地记忆：折叠集提到
   *  AgentBanner 统一持有并落 localStorage；缺省回落内部自持，旧调用兼容）。 */
  open?: boolean;
  onToggle?: () => void;
}) {
  const [innerOpen, setInnerOpen] = useState(true);
  const open = openProp ?? innerOpen;
  const toggle = () => {
    if (openProp === undefined) setInnerOpen((v) => !v);
    onToggle?.();
  };
  const total = b.items.length;
  // 组级挂载窗口：0 = 未进过视野（骨架占位）。more 随折叠关——折叠组
  // 不挂不补（哨兵不渲染），展开重建哨兵即恢复。
  const [limit, setLimit] = useState(0);
  const more = open && limit < total;
  const tailRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useContext(TabScrollCtx);
  useEffect(() => {
    const el = tailRef.current;
    if (!el || !more) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting))
          setLimit((l) => Math.min(total, l === 0 ? FIRST_BATCH : l + BATCH));
      },
      // root = tab 滚动容器（见 TabScrollCtx 注释）；拿不到时回落 viewport
      { root: scrollRef.current, rootMargin: `${TAIL_PX}px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [more, total, scrollRef]);
  return (
    <div className="flex flex-col gap-2">
      {/* 项目组头 sticky 粘顶（KanbanColumn 同款配方）。⚠️ 2026-10-22 用户实锤
          「粘顶项目条没有紧贴上边，滑动的时候感觉上边有空隙」两层根因：
          ①实色 bg-popover 原先挂在内层文字行上——外层 pt 的透明带
          让滚过的内容从标题条上方露出，背景上提到 sticky 外层整体
          实色；②sticky top:0 的约束线在容器 **pt-1.5 之下** 6px——
          `-top-1.5` 抵消（KanbanColumn 的 -top-2 抵 py-2 同款），
          pt-1.5 补偿文字位置，粘顶线起即无缝遮底。
          ⚠️ 渐变尾巴已撤（2026-10-30 collector_71f1d3bd，与桌面 ReviewZone
          同根因）：横贯全宽的半透明渐变带叠在卡片上会把首卡上边框/左右
          边框上段雾化截断（「条目四周被搞坏」）；改底缘 hairline 分界，
          卡片从组头下缘完整出现。 */}
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="sticky -top-1.5 z-10 -mx-4 border-b border-border/40 bg-popover px-4 pb-0.5 pt-1.5 text-left"
      >
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <span className="min-w-0 break-all">{b.label}</span>
          {/* 计数恒全量（collector_b9e707f6「一开始就显示全量计数，条目本身
              可以懒加载，两者分离」）：挂载窗口只管卡片，不动计数 */}
          <span className="tabular-nums opacity-70">{total}</span>
          <ChevronDown className={cn("ml-auto size-3.5 shrink-0 opacity-50 transition-transform", open && "rotate-180")} />
        </div>
      </button>
      {/* 组内全宽竖排卡片流（不分列不瀑布流——sheet 全宽下竖排即
          正确形态，与看板列内一致）。hideGroupTag（2026-10-22）：
          组头已表达项目归属，与分组同名的 tag 不再重复显示 */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 -mb-2"
        )}
      >
        {/* 呼吸位打在裁剪层本身（2026-10-30 collector_62480efb「分组可折叠就
            裁卡片两边」）：卡片壳的「边框」是 outset ring（box-shadow 1px）+
            阴影，裁剪层贴齐卡片时左右两侧整圈被切——overflow 裁剪边 = 裁剪层
            自己的 padding box，**内层垫 div 推不动裁剪边**（SentGroups 首版
            无效写法的教训），必须 -mx-2 px-2 打在本层把裁剪边外推 8px（视觉
            位置不变）。纵向 padding 会顶住 0fr 收拢（实测残留 py 高度），
            只在展开态挂、收拢态归零随高度一起过渡（outset-ring-clipped 同
            款坑，SettingsEntry 滚动层同配方）。 */}
        <div
          className={cn(
            "min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
            open ? "py-1.5" : "py-0",
          )}
        >
          <div className="flex flex-col gap-3">
            {total > 0 && limit === 0 && <GroupSkeleton />}
            {limit > 0 &&
              b.items.slice(0, limit).map((it) => (
                <div key={it.id} className="flex flex-col gap-1.5">
                  {children(hideGroupTag(it, b.label))}
                </div>
              ))}
            {/* 组尾哨兵 = spinner：进预取带补一批；折叠/挂满时不渲染——
                折叠组下方永远不会有悬空转圈（collector_b9e707f6 ①），
                小组挂满即消失、大组哨兵被补挂推到折叠带外自然不可见 */}
            {more && (
              <div
                ref={tailRef}
                className="flex shrink-0 items-center justify-center py-3 text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
