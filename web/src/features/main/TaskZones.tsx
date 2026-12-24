// ─── 首页任务看板（2026-10-10）：agent（MCP）领取/打标后，用户打开首页
//    即见实时演变的任务视图。无任何打标时回退单瀑布流（原首页形态，不给
//    日常使用加噪音）；分区逻辑纯函数在 lib/task-zones.ts。
//    视图史：2026-10-13 手动「Agent 视图/一般视图」切换 → 2026-10-22 用户
//    定案「切换按钮不要了」退役，恒自动规则（有在途条目 → 看板，否则单瀑布
//    流）；同日两级分列退役（「待处理和进行中分列就不要了，改成已领取」），
//    claim 即唯一工作态；2026-10-21 移动端改横幅 + 底部 sheet（AgentBanner），
//    桌面看板；2026-11-23 暂停中分区随暂停体系退役（collector_7ade9688）───
import { cloneElement, isValidElement, useEffect, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BookOpenCheck, ChevronDown, Inbox, ListChecks } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { CardGrid } from "./CardGrid";
import { GridFold } from "@/components/grid-fold";
import { tagsRowShell } from "@/components/tags-row";
import { ReviewZone } from "./ReviewZone";
import { AgentBanner } from "./AgentBanner";
import { agentBlocks, effectiveZoneMode, taskZones, KanbanCtx, type ZoneMode } from "@/lib/task-zones";
import { DoingSection, RestZones } from "./zone-parts";
import { AgentZoneOffButton, useAgentZoneOff } from "./agent-zone-off";
import { setTodoViewOn } from "@/features/items/actions";
import type { Item } from "@/lib/realtime";
import { useT } from "@/i18n";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";

/** sm 断点监听（web/桌面三列看板 vs 移动端区块竖排的形态分流）。 */
function useMinSm(): boolean {
  const [min, setMin] = useState(
    () => typeof matchMedia !== "undefined" && matchMedia("(min-width: 640px)").matches
  );
  useEffect(() => {
    const mq = matchMedia("(min-width: 640px)");
    const on = () => setMin(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return min;
}

export function TaskZones({
  items,
  children,
  emptyText,
  emptyIcon,
  emptyVisual,
  toolbar,
  header,
  onAgentCardOpen,
  agentReopenKey,
  agentHideKey,
  reviewItems,
  reviewCount,
  onReviewOpen,
  renderReview,
  onZoneOff,
  gridCollapsed,
}: {
  items: Item[];
  children: (item: Item) => ReactNode;
  /** 无打标回退单流时的空态占位（透传 CardGrid，语义同原首页）。 */
  emptyText?: string;
  emptyIcon?: ReactNode;
  /** 大尺寸插图占位（2026-11-21 collector_33ba0000：收集箱空态插图），
   *  透传 CardGrid；传了则不再渲染 emptyIcon 的小图标底盒。 */
  emptyVisual?: ReactNode;
  /** 顶部过滤条插槽（标签行）：渲染在分区内容之上；无分区回退时渲染在
   *  瀑布流上方（原位）。 */
  toolbar?: ReactNode;
  /** toolbar 之下的前置分组插槽（2026-11-05 collector_6c4110af）：待办视图
   *  的「今日执行」分组——渲染在标签行之下、瀑布流/分区之上。todo 视图
   *  （todoOnly 筛选/「待办」虚拟分类）条目全是个人待办，taskZones 恒 null
   *  走下方回退流分支；主分支同样渲染（防御性同构，不依赖该前提）。 */
  header?: ReactNode;
  /** AgentBanner 点卡片开编辑的回调（Main 记「从 Agent sheet 打开」，
   *  编辑关闭后经 agentReopenKey 重开 sheet——2026-10-23 用户需求）。 */
  onAgentCardOpen?: () => void;
  /** AgentBanner 重开信号（变化即开）。 */
  agentReopenKey?: number;
  /** AgentBanner 收起信号（变化即收，2026-11-22 collector_bd929bfc）：
   *  点卡走向编辑弹窗（QuickSheet 底部 sheet）时 bump；预览类弹窗不 bump。 */
  agentHideKey?: number;
  /** 待阅池（2026-10-27 collector_7cc53735 待阅体系）：resolve 带 AI 备注的
   *  条目（resolved 集，Main 过滤好传入）——Agent 视图「待阅」分区/sheet
   *  tab；非空时即使无领取也走 agent 形态（纯待阅场景）。 */
  reviewItems?: Item[];
  /** 待阅计数（2026-10-28 collector_9bede677：**全量真值**，来自
   *  useResolvedIndex 的投影订阅——与卡片数据（分页窗口）解耦；缺省回落
   *  已加载条数）。 */
  reviewCount?: number;
  /** 待阅工作面打开信号（桌面展开待阅分区 / 移动端点开 Agent sheet）：
   *  Main 据此才把已解决订阅扩到全量窗口（不打开就不拉全库）。 */
  onReviewOpen?: () => void;
  /** 待阅卡片渲染（带「标记已完成」按钮的 ItemCardSelectable——与 children
   *  分开：动作面不同，onResolve 不适用已 resolve 条目）。 */
  renderReview?: (item: Item) => ReactNode;
  /** 收起态信号上报（2026-11-02 collector_da1dd60f 用户需求「Agent 视图
   *  收起后，里边的 tag 也要对应收起，只显示收集箱里边的 tag」）：eff 收成
   *  plain（工作态条目退出瀑布流）时回调 true——Main 据此把 tagCounts 收窄
   *  到收集箱可见条目（chips 集合 ⊆ 瀑布流所见，点出来的组合永远有结果）。
   *  TaskZones 是 eff 判定的单一源（快照/自动规则/minSm 都在这），Main 只
   *  消费布尔值不复制判定。 */
  onZoneOff?: (plain: boolean) => void;
  /** 主瀑布流收拢（2026-11-21 collector_7182f078「待办也打分组要能折叠，
   *  包括其他待办」）：待办视图「其他待办」分界行折叠时 true——回退流分支
   *  的 CardGrid 包一层 grid-rows 0fr↔1fr 收拢容器（呼吸位 -mx-2 px-2 打在
   *  裁剪层本身，TodoGroupSection 同配方）。false/undefined = 恒展开。 */
  gridCollapsed?: boolean;
}) {
  const zones = taskZones(items);
  const { t } = useT();
  const minSm = useMinSm();
  // 分区折叠态（2026-10-28 collector_394ccaec 用户需求「点击 sticky 的分组
  // 标题行，可以进行折叠」）：claimed/review/inbox 分区统一折叠
  // 开关——吸顶行当前分区标题与流内分区标题行同拍 toggle（ReviewZone 受控
  // 并入本状态）。折叠只作用桌面分支（移动端走 AgentBanner，RestZones
  // 调用点按 minSm gate 恒展开防无入口死锁）。
  // ⚠️ 2026-10-30 collector_4c1e8848「折叠态要保留，本地记忆」：折叠集落
  // localStorage（collapse-memory 单点，按团队 app 分域）——刷新/重启后
  // 仍是用户上次的收纳形态；从没动过开关才用下面的默认。
  // 默认值沿革：2026-10-27 collector_36c525ae 桌面待阅默认折叠 → 2026-10-31
  // collector_1665e7bf 少量（≤REVIEW_FEW_MAX）默认展开 → **2026-11-05
  // collector_58dc44a0 用户定案「待阅区块不用默认折叠了」：默认恒展开**，
  // 不再多寡分流（历史两版都留在注释里给未来翻案线索）；手动收起仍是
  // 用户主动收纳动作，本地记忆照旧尊重（首帧不写盘：从没动过开关的存量
  // 用户自动吃到新默认展开）。REVIEW_FEW_MAX 退役删除。
  // 默认只在首帧求值（useCollapsedSet 的 useState initializer）；自动展开经
  // 下方 reviewOpen effect 走既有 onReviewOpen 拉全量路径（幂等，与手动点
  // 开同款）——存档展开态的冷启动也靠它补拉卡片。
  const [collapsed, toggleZone] = useCollapsedSet(collapseKey("agentZones"));
  // Agent 视图一键收起（2026-10-31 collector_f4daabe8，快照语义/自动解除/
  // 动画 flip 见 agent-zone-off.tsx 头注释）：桌面收起看板回收集箱瀑布流，
  // 快照外新领取/新交付自动重新展开
  const zoneOff = useAgentZoneOff(items, reviewItems);
  // 待阅展开（无论吸顶行还是流内标题点开、或**存档里本来就是展开态**的冷
  // 启动）都要拉全量卡片：Main 的 openReviewFull 幂等，展开期间随渲染兜底
  // 调用——旧版只在点击那一下发信号，持久化的展开态会缺卡片数据。
  const reviewOpen = !collapsed.has("review");
  useEffect(() => {
    if (reviewOpen) onReviewOpen?.();
  }, [reviewOpen, onReviewOpen]);
  const openReview = reviewOpen ? onReviewOpen : undefined;
  // ── tags 行渲染形态（2026-11-21 collector_0297dc85 第 4 次裁切实锤根治）──
  // 沿革：sticky 置顶时代（2026-10-23 定案「分区标题和 tags 放到同一行」）
  // 在 WKWebView 上连吃四轮「chips/badge 四周被裁断」：重挂 key（bYMOmQ7p
  // 治 stuck 偏移半埋）、去负 margin（J7PN7lxe 治 padding 区直切）两代补丁
  // 后仍复发——sticky 合成层的层边界不随行内容折叠/展开/计数推送的尺寸
  // 变化重解，越界内容被硬切（像素级实锤：末 chip/badge 右帽零曲率垂直切
  // 断；Blink 不复现）。根治 = 行不再 sticky：桌面（minSm）portal 到 Main
  // 头部固定槽 [data-tags-row-slot]（TopBar 之下、滚动容器之上）——恒在
  // 滚动区外，sticky/z-30/全宽背景罩全部不再需要（内容永不从行下经过），
  // 该 bug 类整体失效而不是再打补丁。移动端维持原位流内（随内容滚动）。
  // ⚠️ 按 minSm JS 分流而非 CSS 显隐双渲染：display:none 里的 TagFilterFold
  // 会把全零 offsetTop 测成「一行装得下」，foldMemo 被假结论污染。槽在
  // Main 的 JSX 里先于本组件出现（同一次提交挂载）；useLayoutEffect 抓槽
  // 在首帧 paint 前完成，portal 晚一帧的闪现不可见。槽缺失回落流内兜底。
  const [tagsSlot, setTagsSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setTagsSlot(document.querySelector<HTMLElement>("[data-tags-row-slot]"));
  }, []);
  const pinned = minSm && !!tagsSlot;
  // 待办视图信号（2026-11-20 collector_b9439e8c）：header 插槽挂载 = Main
  // 传了 TodayExecSection（Main 只在 todayViewActive 时传）——写进 actions
  // 菜单域的模块信号，「稍后」菜单项不进待办视图。卸载/离开待办视图复位。
  // ⚠️ 不从 Main 直接接（并行分组改造期间的文件归属约定），本推导与
  // todayViewActive 严格同值。
  useEffect(() => {
    setTodoViewOn(!!header);
    return () => setTodoViewOn(false);
  }, [header]);
  // 吸顶行右侧随滚动显示**当前分区标题**（流内分区标题只作分区起始锚，
  // 不 sticky）——滚动检测比对各 [data-zone-head] 与滚动容器顶的位置，最
  // 后一个越过的即当前（行固定在头部后，分区标题越过滚动容器顶沿 = 视觉
  // 上被行区压过，判定时刻与 sticky 时代等价）。
  const [curZone, setCurZone] = useState<string | null>(null);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const scrollerEl = document.querySelector<HTMLElement>("[data-main-scroll]");
        const line = scrollerEl ? scrollerEl.getBoundingClientRect().top + 1 : 57;
        let cur: string | null = null;
        for (const h of document.querySelectorAll<HTMLElement>("[data-zone-head]"))
          if (h.getBoundingClientRect().top <= line) cur = h.dataset.zoneHead ?? null;
        setCurZone((prev) => (prev === cur ? prev : cur));
      });
    };
    // 滚动体 = 主窗内滚容器（2026-10-25 容器化后 window 不滚，元素的 scroll
    // 事件也不冒泡到 window——须直接挂容器；找不到时回落 window 兜底）
    const scroller = document.querySelector<HTMLElement>("[data-main-scroll]") ?? window;
    scroller.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, []);
  // 待阅非空时即使 zones 为 null（无领取）也走 agent 形态——纯待阅
  // 场景（agent 全部交付完、用户还没查阅）待阅区是唯一 Agent 视图内容。
  // 2026-10-28 起判据含全量计数（reviewCount）：卡片窗口还没装到待阅条目时
  // 也要把这个工作面立起来（展开即触发扩窗，见 onReviewOpen）。
  const hasReview = (reviewCount ?? 0) > 0 || !!reviewItems?.length;
  // 注：--zonebar-h（2026-10-30 collector_2ec35afc 待阅分组组头 sticky 用）随
  // 2026-11-15 collector_0036cbb7 待阅改横向列（组头不再是滚动 sticky，而是
  // 列内固定列头）已无消费者，toolbar 高度写 CSS 变量的 ResizeObserver 一并
  // 退役。
  // 收起生效判定（hooks 区先行——下方 eff 复用；上报 effect 必须在条件
  // return 之前，hooks 顺序恒定）：与下方 autoEff/eff 完全同一套输入
  //（hasReview / effectiveZoneMode / zoneOff.offActive / minSm），单一逻辑
  // 不复制两份口径。仅收起**生效**的那一帧起上报 true（快照外新条目出现
  // 时 offActive 当帧即 false，chips 同帧放开——与瀑布流同步无滞后帧）。
  const zoneOffPlain =
    (hasReview ? "agent" : effectiveZoneMode(items)) === "agent" && zoneOff.offActive && minSm;
  useEffect(() => {
    onZoneOff?.(zoneOffPlain);
  }, [zoneOffPlain, onZoneOff]);
  // tags 行外壳（tagsRowShell，顶部贴顶配方见组件注释）
  // 无打标回退流的行内容：toolbar display:contents 打散（chips 直接参与
  // 行 flex，换行点 chip 粒度，badge 恒跟最后一枚 chip 尾部——2026-10-18
  // 用户反馈「待办 badge 放 tags 后边，别重新占一行」）
  const plainTagsInner = isValidElement(toolbar)
    ? cloneElement(toolbar as ReactElement<{ className?: string }>, { className: "contents" })
    : toolbar;
  // 行的实际挂载点：桌面 = 头部固定槽（见上方根治注释）；移动/槽缺失 = 流内
  const mountTagsRow = (inner: ReactNode) =>
    pinned && tagsSlot ? createPortal(tagsRowShell(inner, pinned), tagsSlot) : tagsRowShell(inner, pinned);
  if (!zones && !hasReview) {
    const grid = (
      <CardGrid items={items} emptyText={emptyText} emptyIcon={emptyIcon} emptyVisual={emptyVisual}>
        {children}
      </CardGrid>
    );
    return (
      <>
        {mountTagsRow(plainTagsInner)}
        {header}
        {/* 主瀑布流收拢（gridCollapsed，见 props 注释）：grid-rows 0fr↔1fr
            可插值高度 + 呼吸位 -mx-2 px-2 打在裁剪层本身（GridFold 单点，
            卡片壳 outset ring 不被切）。⚠️ 仅待办视图传该 prop 才包容器——
            其余视图（收集箱/分类/搜索）维持原 DOM 形态，不加多余布局层与
            padding */}
        {gridCollapsed === undefined ? grid : <GridFold open={!gridCollapsed}>{grid}</GridFold>}
      </>
    );
  }
  // 兜底（纯待阅）：zones null 时下游引用（cols/rest）不炸——空分区形态
  const z = zones ?? { claimed: null, rest: items };
  // 待阅非空强制 agent 形态（effectiveZoneMode 只看活跃集，感知不到待阅）
  const autoEff: ZoneMode = hasReview ? "agent" : effectiveZoneMode(items);
  // 收起覆盖（2026-10-31 collector_f4daabe8，仅桌面）：Agent 视图收起时按
  // plain 单瀑布流渲染（与无打标回退同形态——收集箱为主；工作态条目随
  // plain 口径隐藏，2026-10-31 collector_02777440，展开口在吸顶行）；
  // 快照外新条目出现时 offActive 当帧即 false，自动回到展开
  //（2026-11-02 collector_da1dd60f：判定提升为上方 zoneOffPlain 单点，
  //  Main 的 tagCounts 收窄读同一信号——瀑布流藏掉的条目 chips 同步不再计）
  const eff: ZoneMode = zoneOffPlain ? "plain" : autoEff;
  // 列序（2026-10-22 两级分列退役后单一工作态；2026-11-23 暂停列随暂停
  // 体系退役）：已领取。列标题色彩：已领取白（2026-10-23 用户定案「已领取
  // 用白色，不要绿色」）——色彩只上 ZoneHead，项目名恒 muted 中性
  const claimedCol = {
    key: "claimed",
    zone: z.claimed,
    label: t("board.claimed"),
    icon: <ListChecks className="size-3.5" />,
    tone: "text-foreground",
  };
  const cols = [claimedCol];
  // 待阅分区 JSX：多列看板与单列退化两分支同一段渲染（排已领取之后
  // ——更近终态；受控折叠并入 collapsed 集，吸顶行/流内标题同一开关）
  const reviewZone = hasReview && reviewItems && renderReview ? (
    <ReviewZone
      items={reviewItems}
      count={reviewCount}
      onOpen={openReview}
      open={!collapsed.has("review")}
      onToggle={() => toggleZone("review")}
    >
      {renderReview}
    </ReviewZone>
  ) : null;
  // 非空列数（单列退化判定：仅一列有内容时不套看板框架，该列全宽瀑布流）
  // ——2026-11-24 collector_b7c3d5a4 随「多列看板」死分支删除而退役：cols 恒
  // 单列，判定恒 1，桌面走唯一形态（分列与否由 DoingSection 内部按项目数分）
  // 看板形态的行内容：分区标题（行首）+ 收起钮 + chips 容器（sm:ml-auto
  // 靠右——打散后子项各自参与外层 flex，ml-auto 无从挂，包常规流容器；
  // 移动端靠左：分区标题 hidden sm:flex 移动端不渲染，右贴失去对位对象
  //——2026-10-26 collector_f9bce357「tags 行和待办 Badge 在同一行整体靠右」
  // 的 sm+ 口径保持）
  const kanbanTagsInner = (
    <>
        {/* 当前分区标题（2026-10-23 用户定案「分区标题和 tags 放到同一行」
            ——标题**行首**（左侧阅读位，2026-10-23 实锤「怎么到右侧去了？！」
            首版 ml-auto 右侧被否），tags 组靠右；滚动进入哪个分区就显示哪个
            （流内标题只作起始锚）；plain 分支无分区不显示 */}
        {/* 完整信息与流内 ZoneHead 一模一样（2026-10-23 用户实锤「计数丢了？！
            要和之前一模一样」）：名 + 计数 + 多项目括号备注 */}
        {/* 点击折叠（2026-10-28 collector_394ccaec「点击 sticky 的分组标题行，
            可以进行折叠」）：吸顶标题即当前分区的折叠开关（chevron 表态），
            与流内分区标题行同拍 toggle；待阅展开顺带拉全量（openReview） */}
        {eff !== "plain" && curZone && (
          <button
            type="button"
            aria-expanded={!collapsed.has(curZone)}
            onClick={() => {
              toggleZone(curZone);
              if (curZone === "review") openReview?.();
            }}
            className={cn("hidden shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium sm:flex",
            curZone === "claimed" ? "text-foreground" : curZone === "review" ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground")}>
            {curZone === "claimed" ? <ListChecks className="size-3.5" /> : curZone === "review" ? <BookOpenCheck className="size-3.5" /> : <Inbox className="size-3.5" />}
            <span>{curZone === "claimed" ? t("board.claimed") : curZone === "review" ? t("board.review") : t("cat.inbox")}</span>
            {curZone === "claimed" && z.claimed && (
              <>
                <span className="tabular-nums opacity-70">{z.claimed.all.length}</span>
                {z.claimed.perProject.length > 1 && (
                  <span className="tabular-nums text-[10px] opacity-40">({z.claimed.perProject.length})</span>
                )}
              </>
            )}
            {curZone === "review" && reviewItems && (
              <span className="tabular-nums opacity-70">
                {reviewCount ?? reviewItems.length}
              </span>
            )}
            {curZone === "inbox" && (
              <span className="tabular-nums opacity-70">{z.rest.length}</span>
            )}
            <ChevronDown className={cn("size-3.5 opacity-50 transition-transform", !collapsed.has(curZone) && "rotate-180")} />
          </button>
        )}
        {/* 一键收起/展开 Agent 视图（2026-10-31 collector_f4daabe8）：排在
            分区标题之后（标题保持行首阅读位）——agent 形态显「收起」、
            收起态（eff=plain）显「Agent 视图 · N」展开口；autoEff=agent
            才挂（有看板可收/可展开），仅桌面（minSm gate + 按钮 hidden
            sm:flex 双保险——移动端 AgentBanner 横幅形态本就收着，且无
            此按钮即无展开入口，绝不给移动端） */}
        {minSm && autoEff === "agent" && (
          <AgentZoneOffButton
            off={zoneOff.offActive}
            count={zoneOff.agentCount}
            onCollapse={zoneOff.collapse}
            onExpand={zoneOff.expand}
          />
        )}
        {/* chips 靠右（标题行首的对称位）：不再 contents 打散（打散后子项
            各自参与外层 flex，ml-auto 无从挂），包一层常规流容器 sm:ml-auto。
            移动端靠左（2026-10-26 collector_f9bce357「tags 行和待办 Badge
            在同一行整体靠右」）：分区标题 hidden sm:flex 移动端不渲染，
            右贴失去对位对象、独占一行还贴右缘——ml-auto/justify-end 只在
            sm+ 生效（桌面多行 chips 右缘与标题行对称不变） */}
        <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 sm:ml-auto sm:justify-end">
          {toolbar}
        </div>
    </>
  );
  return (
    <>
      {mountTagsRow(kanbanTagsInner)}
      {header}
      {eff === "plain" ? (
        // 一般视图：单瀑布流。2026-10-31 collector_02777440 用户需求「桌面端
        // 的一般视图里不要包括工作态条目，已领取和待阅只在 Agent 视图
        // 显示」——与移动端（RestZones）同口径：工作态条目（claimedOf）
        // 退出瀑布流，改渲染 z.rest；Agent 面经吸顶「Agent 视图 · N」
        // 展开口（zoneOff 收起态）或看板分区（自动规则）回看。待阅本就只在
        // agent 分支的 ReviewZone（已完成分组已滤 reviewPendingOf），plain
        // 形态零出现；搜索视图是全局兜底不受此口径影响。收集箱可能因此为空
        //（收起后全被领取），补 emptyText 占位防一片空白。
        // key + animate-section-in（2026-10-31 collector_f4daabe8）：收起/
        // 展开切换的进场轻落淡入——zoneOff.flip 只在收起态翻转时 +1（初次
        // 挂载与 autoEff 自然变化不播，见 agent-zone-off.tsx）
        <div key={`p${zoneOff.flip}`} className={zoneOff.flip > 0 ? "animate-section-in" : undefined}>
          <CardGrid items={z.rest} emptyText={emptyText} emptyIcon={emptyIcon} emptyVisual={emptyVisual}>
            {children}
          </CardGrid>
        </div>
      ) : minSm ? (
        // 桌面唯一形态（两级分列退役后 cols 恒单列，原「多列看板」分支
        // nonEmptyCols>=2 永不达已删——2026-11-24 collector_b7c3d5a4 顺手
        // 清理，其内联项目列形态与 DoingSection 新多项目分列重复漂移）：
        // 分区竖排（进行中 → 待阅 → 收集箱瀑布流）。进行中块内容形态由
        // DoingSection 内部按项目数分流——单项目全宽横向瀑布流
        //（2026-10-14 用户需求「只有进行中的话就横向瀑布流排列」）；多项目
        // 横向分列（2026-11-24 collector_b7c3d5a4，与待阅同形态）。
        // KanbanCtx：块内卡片隐藏状态徽标与多选 checkbox（块/列头已表达）
        <>
        <KanbanCtx.Provider value={true}>
          {/* 包层 = 收起/展开切换的进场动画挂点（同 plain/多列分支，key 随
              zoneOff.flip 翻转重挂播 animate-section-in；块级 margin 折叠
              透传，包层不改变原布局） */}
          <div key={`s${zoneOff.flip}`} className={zoneOff.flip > 0 ? "animate-section-in" : undefined}>
          {cols.map(({ key, zone, icon, tone }) =>
            zone ? (
              <div key={key} className="mb-7">
                <DoingSection
                  zone={zone}
                  zoneKey={key}
                  icon={icon}
                  tone={tone}
                  children={children}
                  collapsed={collapsed.has(key)}
                  onToggle={() => toggleZone(key)}
                />
              </div>
            ) : null,
          )}
          {/* 待阅分区（2026-10-27）：单列退化/纯待阅形态同样全宽瀑布流 */}
          {reviewZone}
          </div>
        </KanbanCtx.Provider>
        <RestZones items={z.rest} collapsed={collapsed.has("inbox")} onToggle={() => toggleZone("inbox")} emptyText={emptyText} emptyIcon={emptyIcon} emptyVisual={emptyVisual}>{children}</RestZones>
        </>
      ) : (
        // 移动端（2026-10-21 用户需求 cgxE7Amo「把移动端的 Agent 视图隐起
        // 来」）：原「待处理/进行中」全宽区块退役，缩成居中横幅
        // （绿色慢闪指示点）→ 点击弹自下而上 sheet——已领取条目按项目
        // 分组、组内全宽竖排卡片流（AgentBanner）；卡片状态徽标/checkbox
        // 不显示（sheet 包 KanbanCtx，组头已表达状态）。无领取条目横幅
        // 自适应不渲染。数据经 live query 订阅推送——MCP 写入横幅计数与
        // sheet 内容实时刷新。未领取瀑布流（RestZones）保留原样。
        // 待阅（2026-10-27）：resolved 集（resolve 清了归属键，与活跃 items
        // 分开传入）进 AgentBanner 的待阅 tab
        <>
          {/* 前置分组插槽（2026-11-22 collector_deb0c827「移动端待办页没有
              今日待办和其他待办分组」）：移动端 agent 形态此前整段漏挂
              header——位置对齐桌面分支，tags 行之下、AgentBanner 之前 */}
          {header}
          <AgentBanner
            blocks={agentBlocks(items, reviewItems)}
            onCardOpen={onAgentCardOpen}
            reopenKey={agentReopenKey}
            hideKey={agentHideKey}
            reviewCount={reviewCount}
            onReviewOpen={onReviewOpen}
            renderReview={renderReview}
          >
            {children}
          </AgentBanner>
          {/* 主瀑布流收拢（gridCollapsed，「其他待办」分界行折叠）：与回退流
              分支同款 GridFold 包裹，移动端 agent 形态下开关同样生效 */}
          {gridCollapsed === undefined ? (
            <RestZones items={z.rest} emptyText={emptyText} emptyIcon={emptyIcon} emptyVisual={emptyVisual} >{children}</RestZones>
          ) : (
            <GridFold open={!gridCollapsed}>
              <RestZones items={z.rest} emptyText={emptyText} emptyIcon={emptyIcon} emptyVisual={emptyVisual} >{children}</RestZones>
            </GridFold>
          )}
        </>
      )}
    </>
  );
}
