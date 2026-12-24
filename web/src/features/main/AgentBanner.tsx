// ─── 移动端 Agent 横幅 + 任务 sheet（2026-10-21 用户需求 cgxE7Amo「把
//    移动端的 Agent 视图隐起来，缩成居中的横幅……点击后自下而上的 sheet，
//    按项目分组」）：移动端（<sm）工作态全宽区块退役，换成居中横幅（前缀
//    绿色慢闪指示点）+ 底部 sheet——已领取条目按项目分组，组内全宽竖排
//    卡片流（不分列不瀑布流）；与分组同名的 tag 不再显示（2026-10-22
//    用户需求——hideGroupTag）。**tab 分组（2026-10-26 collector_acd8a832
//    用户需求「改竖向排列为 tab 分组，条目多的话查看更方便」）**：各区从
//    竖排改为 tab 切换——tab 条固定（滚动区外），各 tab 内容区独立滚动；
//    计数进 tab 文案（claimedN/reviewN）。数据 = TaskZones 传入的订阅集合
//    ——MCP 写入经 live query 推送横幅计数与 sheet 内容实时刷新。桌面
//    （sm+）看板不走本组件。2026-11-23 暂停 tab 随暂停中体系退役
//    （collector_7ade9688）——横幅配色收敛两态：有已领取恒绿（活跃工作
//    态）、纯待阅 sky 蓝（与待阅 tab 同色，交付等翻阅是信息态，collector_
//    6ZLWdS6Q）。───
//    待阅 tab（2026-10-27 collector_7cc53735 待阅体系）：resolve 带 AI 备注
//    （agent 交付报告）的条目第三态——sky 色 BookOpenCheck，卡片带「标记
//    已完成」按钮（renderReview）；纯待阅横幅「Agent 交付 · N 条待阅」───
//    tab 体验三连（2026-10-27 collector_525b1869）：①高度锚定——内容区
//    minHeight = 三个 tab 内容估高的最大值（上限实测可用视口），条目最多
//    的 tab 定高（一般即满屏），切 tab sheet 高度恒定不跳变；②切换提速
//    ——面板 keepMounted 常驻（Base UI 默认卸载非激活侧，每次切换整面板
//    重挂卡片，待阅数百条必卡），内容按「到访过」懒渲染；③切换轻震
//    navigator.vibrate(10) ───
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Bot, BookOpenCheck, ChevronDown, ListChecks, X } from "lucide-react";
import { Sheet, SheetContent } from "@unified-service/ui/components/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@unified-service/ui/components/tabs";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import { KanbanCtx, type AgentBlocks } from "@/lib/task-zones";
import type { Item } from "@/lib/realtime";
import { useCatPopoverOpen } from "@/components/category-popover";
import { SlowBlink } from "@/components/slow-blink";
import { useT } from "@/i18n";
import { registerFabViewer, onFabViewerChange, fabViewerOthersOpen } from "@/lib/fab-viewer";
// 渲染件 2026-10-27 抽到 agent-sheet-tabs（行数守卫；语义边界：估算/分帧/
// 项目分组）。hideGroupTag 随 AgentGroup 一起过去，这里不再需要。
import { AgentGroup, TabBody } from "./agent-sheet-tabs";
// 手势与高度锚定 2026-10-29 抽出（行数守卫；语义边界：下拉收起/估高/棘轮）
import { useAgentSheetShell } from "./use-agent-sheet";

export function AgentBanner({
  blocks,
  children,
  onCardOpen,
  reopenKey,
  hideKey,
  reviewCount: reviewCountProp,
  onReviewOpen,
  renderReview,
}: {
  /** 双态项目分组（lib/task-zones 的 agentBlocks——已领取 + 待阅两侧均按
   *  项目分组，通用组排最后；待阅分组 2026-10-30 collector_2ec35afc）。 */
  blocks: AgentBlocks;
  /** 卡片渲染函数（与 TaskZones 同一份 children——props 逐项稳定，memo 协议）。 */
  children: (item: Item) => ReactNode;
  /** 点卡片通知 Main 记「从 Agent sheet 打开」（2026-10-23 用户需求「点条目
   *  返回要回 Agent Sheet，不要直接到首页」：编辑关闭后 Main 经 reopenKey
   *  重开本 sheet）。⚠️ 2026-11-22 collector_bd929bfc 起点卡片**不再收本
   *  sheet**——预览类弹窗（ViewerDialog 居中形态）叠 sheet 之上，读完标记
   *  已完成 sheet 原样显露（「固定住」）；编辑弹窗（QuickSheet 底部 sheet
   *  形态）由 Main 判定走向后经 hideKey 收本 sheet（两层底部 sheet 的
   *  IME/下拉叠层问题见 collector_f108f2b6）。 */
  onCardOpen?: () => void;
  /** 变化即重开 sheet（跳过首渲染；Main 在编辑/预览弹窗关闭时 bump）。 */
  reopenKey?: number;
  /** 变化即收起 sheet（跳过首渲染；Main 判定点卡走向是编辑弹窗时 bump——
   *  QuickSheet 是底部 sheet 形态，叠本 sheet 会重现 Etez6TFV 的两层问题）。 */
  hideKey?: number;
  /** 待阅计数（2026-10-28 collector_9bede677：**全量真值**，来自 Main 的轻量投影订阅——与卡片数据解耦；缺省回落已加载条数）。 */
  reviewCount?: number;
  /** sheet 打开信号：Main 据此才把已解决订阅扩到全量窗口（不打开就不拉）。 */
  onReviewOpen?: () => void;
  /** 待阅卡片渲染（2026-10-27 待阅体系）：带「标记已完成」按钮——与
   *  children 分开（动作面不同：onResolve 不适用已 resolve 条目）。 */
  renderReview?: (item: Item) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // 归类浮窗开态（见 Sheet 上的 disablePointerDismissal 注释）
  const catPopoverOpen = useCatPopoverOpen();
  // 上层弹窗开态（fab-viewer 栈，排除自身）：预览/备注/通知等查看类弹窗
  // 叠本 sheet 之上打开期间（2026-11-22 collector_bd929bfc sheet 不再收起），
  // 点其蒙层不得被 Base UI 判成「点 sheet 外部」误收 sheet——与归类浮窗
  //（collector_387b6d4d）同款防护；栈变化经 onFabViewerChange 订阅。
  const viewerAbove = useSyncExternalStore(
    onFabViewerChange,
    () => fabViewerOthersOpen("agent-sheet"),
    () => false,
  );
  // 打开 sheet = 用户要看 agent 工作面（含待阅）：通知 Main 扩全量窗口。
  // 挂 latest-ref 壳：Main 每次渲染新建回调，直接进 deps 会每渲染重跑。
  const onReviewOpenRef = useRef(onReviewOpen);
  onReviewOpenRef.current = onReviewOpen;
  useEffect(() => {
    if (open) onReviewOpenRef.current?.();
  }, [open]);
  // Agent sheet 的 FAB（2026-10-29 collector_ebd2b30f 用户需求「Agent 视图
  // 那边也有放个 fab，方便即时记录」）：sheet 打开期间注册查看类弹窗
  //（fab-viewer）——FAB 提层到 sheet 之上（z-60 > 蒙层 50），边看边记。
  // float 形态（右缘中点沉入，ask 面板/总结月报同款）：底部 sheet 恒铺到
  // 屏幕底缘，右下原位必落在 sheet 内容上（挡 tab 条/卡片又易误触），几何
  // 上恒等价于「长弹窗盖住右下 FAB 区」的自动让位形态（collector_b60fcf91），
  // 直接静态标注。
  // ⚠️ keep:false（2026-11-22 collector_f108f2b6，弹窗单显）：FAB 开快录
  // 时先收本 sheet——两层 sheet 叠着时下拉编辑面板会露出一大片白色 Agent
  // sheet，且 IME 弹收 resize 会让背后 sheet 同步重锚高（大列表 reflow 撞
  // 键盘动画 = 编辑面板闪一下）。收起后经 onCardOpen 走 Main 的返回链，
  // 编辑关闭自动重开本 sheet（与「点卡片开编辑」同一条链）——记完回来继续看
  // 的语义不变。
  const onCardOpenRef = useRef(onCardOpen);
  onCardOpenRef.current = onCardOpen;
  useEffect(() => {
    if (!open) return;
    return registerFabViewer(
      "agent-sheet",
      () => {
        setOpen(false);
        onCardOpenRef.current?.(); // 标记「从 Agent 视图打开」→ 编辑关闭后重开
      },
      { float: true, keep: false }
    );
  }, [open]);
  // tab 受控（2026-10-27 起；点击横幅回落已领取 tab）；用户手动点 tab 后
  // 不被横幅点击抢（横幅点击只 setOpen，live 计数变化不动它）。review
  // （2026-10-27 待阅体系）第二 tab
  const [tab, setTab] = useState<"claimed" | "review">("claimed");
  // 组级折叠态（2026-10-30 collector_4c1e8848「Agent 视图中的折叠态要保留，
  // 本地记忆」）：键 `<tab>:<项目组键>`——三个 tab 各自记忆（同一项目在待阅
  // 收起来不影响已领取里的展开），集合经 collapse-memory 落 localStorage
  // （按团队 app 分域），默认全展开。组头开关 → AgentGroup 受控。
  const [collapsedGroups, toggleGroup] = useCollapsedSet(
    collapseKey("agentSheetGroups"),
  );
  const { t } = useT();
  const claimedCount = blocks.claimed.reduce((n, b) => n + b.items.length, 0);
  const reviewCount = reviewCountProp ?? blocks.review.reduce((n, b) => n + b.items.length, 0); // 全量真值优先（首帧前回落已加载条数）
  // 激活 tab 不渲染时（该侧清空）回落到仍存在的分区——tab 恒指真实
  // 存在的分区（条目全 resolve/标记完成，用户停在已消失的 tab）
  const activeTab =
    tab === "claimed" && claimedCount === 0
      ? "review"
      : tab === "review" && reviewCount === 0
        ? "claimed"
        : tab;
  // 编辑关闭后重开（2026-10-23）：reopenKey 变化（跳过首渲染）。
  // hideKey 收起（2026-11-22 collector_bd929bfc）：Main 判定点卡走向是编辑
  // 弹窗（QuickSheet 底部 sheet 形态）时 bump——两层底部 sheet 叠加的
  // IME/下拉问题见 collector_f108f2b6，编辑路径保持先收；预览路径
  //（ViewerDialog 居中形态）不 bump，sheet 固定不动。
  // ⚠️ 本组件所有 hooks 必须在下方 `if (...) return null` 之前——顺序恒定
  //（2026-10-27 顺手修正：原 dragY 组挂在条件 return 之后，claimed 1→0
  // 跳变会少调 hooks 炸 Rules of Hooks，见下）
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) {
      firstKey.current = false;
      return;
    }
    setOpen(true);
  }, [reopenKey]);
  const firstHide = useRef(true);
  useEffect(() => {
    if (firstHide.current) {
      firstHide.current = false;
      return;
    }
    setOpen(false);
  }, [hideKey]);
  // ── 下拉收起 + 高度锚定（2026-10-29 抽到 use-agent-sheet——行数守卫
  //    超限拆分，逻辑原文搬移零改动；手势区/估高/棘轮语义见该文件）──
  const { sheetRef, headerTouch, listTouch, contentRef, anchorH } =
    useAgentSheetShell({ open, close: () => setOpen(false), blocks, activeTab });
  // ── 切换提速（2026-10-27 collector_525b1869「切换有点慢，尤其是
  //    待阅」）──根因 = Base UI Panel 默认卸载非激活侧，每次切换整面板
  // 重挂全部卡片（待阅可达数百条）。面板 keepMounted 常驻只切 hidden；内容
  // 按「到访过」懒渲染——sheet 打开只挂激活侧（不预挂全量，打开不因待阅
  // 堆积变慢），首次切到的 tab 挂一次，之后常驻（切回即显，滚动位置也随
  // 面板保留）。到访记账在 open/activeTab 变化时落（渲染条件另含
  // activeTab === v 兜底，不依赖 effect 时序）。
  const [visited, setVisited] = useState<Partial<Record<"claimed" | "review", boolean>>>({});
  // 面板 keepMounted 常驻（2026-10-27 collector_525b1869），首挂全量卡片
  // 交给 TabBody（骨架 → 首批 → 滚动补批，单帧工作量恒定）——2026-10-27
  // collector_537a366c「tab 内条目过多时首次切换还是慢」：挂多少卡片，
  // 面板切回就是多少整树 layout，窗口化后切回不再有几百毫秒。到访记账
  // **不再随关闭重置**（2026-11-19 collector_5cf54126 用户实锤「弹窗关闭后
  // 感觉 Agent 视图是重新拉起的，就不能保持吗」）：sheet 关闭走 SheetContent
  // keepMounted DOM 常驻——到访过的面板、各组懒挂载窗口（limit）、滚动位置
  // 全程保留，点卡片开编辑（先收本 sheet 弹窗单显）返回重开 = 原位原滚动
  // 回来，不再骨架→首批→归零地「重新拉起」。数据照常 live 推送（blocks 是
  // props），保持的是挂载状态不是数据快照。
  useEffect(() => {
    if (open) setVisited((v) => (v[activeTab] ? v : { ...v, [activeTab]: true }));
  }, [open, activeTab]);
  // 自适应门槛：已领取/待阅全清空——横幅与 sheet 整体卸载（sheet 开着
  // 也一并收起，条目没了没有可看的）。纯待阅仍出横幅（2026-10-27 起：
  // 撤掉会让这些条目在移动端无入口）
  if (claimedCount === 0 && reviewCount === 0) return null;
  // 横幅文案的项目口径：只算已领取条目对应的项目（2026-10-24 collector_14bdf7e1
  // 用户定案「项目数应该只显示领取条目所对应的项目数」）；纯待阅显示待阅
  // 条数（agentReviewOnly，2026-10-27 待阅体系——agent 交付报告等翻阅）
  const projLabels = [...new Set(blocks.claimed.map((b) => b.key))];
  // 横幅两态配色（collector_9e27b642「只剩待阅要用蓝色」定案收窄；amber
  // 暂停态随暂停体系退役 2026-11-23）：有已领取恒绿（活跃工作态）；纯待阅
  // = sky 蓝，与待阅 tab 同色（交付等翻阅是信息态）。走到这里两计数已非
  // 全零（全零上方已 return）
  const bannerTone = claimedCount > 0 ? "green" : "sky";
  const toneBorder =
    bannerTone === "sky"
      ? "border-sky-600/25 bg-sky-500/[0.06] hover:bg-sky-500/10"
      : "border-emerald-600/25 bg-emerald-500/[0.06] hover:bg-emerald-500/10";
  const toneDot = bannerTone === "sky" ? "bg-sky-500" : "bg-emerald-500";
  return (
    <>
      {/* 横幅配色（2026-10-27）：两态 bannerTone（绿=有已领取工作态 /
          sky=纯待阅，collector_9e27b642；amber 暂停态随暂停体系退役 2026-11-23） */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        // 关闭态灰圈（2026-10-24 collector_c39bc865「从 Agent 视图返回时横幅
        // 外圈变灰，自动聚焦了」）：Sheet 关闭 Base UI 把焦点还给最后交互的
        // trigger 位置——banner 按钮被聚焦画 outline——outline-hidden 吞掉
        //（forced-colors 下浏览器仍保留，无障碍不伤；弹窗面板聚焦白圈同款配方）
        className={`mx-auto mb-6 flex w-fit max-w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm outline-hidden transition-colors ${toneBorder}`}
      >
        {/* 指示点：慢闪（用户明确「慢闪」；颜色随横幅形态——绿=工作中 /
            sky=交付待翻阅）。2026-10-31 耗电第三刀：
            原 ping-wide 无限动画让合成器恒 60fps 产帧（前台耗电主体），
            换 JS 低频两态慢闪（slow-blink.tsx，~1fps 级，视觉等价呼吸灯） */}
        <SlowBlink className={`size-1.5 shrink-0 rounded-full ${toneDot}`} periodMs={2800} />
        <span className="min-w-0 truncate font-medium">
          {claimedCount > 0 ? (
            projLabels.length === 1 ? (
              t("board.agentWorking", { label: blocks.claimed[0]?.label ?? "" })
            ) : (
              t("board.agentWorkingMany", { n: projLabels.length })
            )
          ) : (
            t("board.agentReviewOnly", { n: reviewCount })
          )}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {/* disablePointerDismissal（2026-10-30 collector_387b6d4d）：归类浮窗
          （z-[56] 叠在本 sheet 之上）DOM 在 sheet 的 Popup 之外，点浮窗会被
          Base UI 判「点外部」误收 sheet——浮窗开态暂禁 outside-dismiss，关了
          恢复（点蒙层收起照旧；下拉手势/✕ 关闭不受影响）。
          2026-11-22 collector_bd929bfc 扩到 fab-viewer 栈上的查看类弹窗
          （预览/备注/通知等）：sheet 点卡片不再收起后它们叠本 sheet 之上
          打开，点其蒙层同样会被判「点 sheet 外部」误收——栈里有非本 sheet
          的注册者即暂禁（viewerAbove），全关恢复 */}
      <Sheet open={open} onOpenChange={setOpen} disablePointerDismissal={catPopoverOpen || viewerAbove}>
        {/* KanbanCtx（2026-10-23 用户需求「不需要左上角的 checkbox」）：
            sheet 分组语境同看板列——组头/分区标题已表达状态，卡片不显示
            多选 checkbox */}
        <KanbanCtx.Provider value={true}>
        <SheetContent
          ref={sheetRef}
          side="bottom"
          showCloseButton={false}
          // 关闭 DOM 常驻（2026-11-19 collector_5cf54126「弹窗关闭后 Agent
          // 视图就不能保持吗」）：点卡片开编辑（先收本 sheet）返回重开、
          // 下拉收起再点横幅——都原位回来：挂载窗口/滚动位置/到访面板全
          // 保留，不再骨架→首批「重新拉起」（quick-sheet keepMounted 同款
          // 先例；live 推送照常更新常驻树，卡片 memo 协议照常生效）
          keepMounted
          // 条目多时直接扩展到全屏（2026-10-23 用户需求）：max-h 放开到
          // svh（内容少时仍自适应高度，多时顶满全屏内滚）；svh 随视口收缩
          // 让位（键盘/系统栏），内容区自管滚动；safe-area 底距。
          // ⚠️ 顶部不再用 pt-[env(safe-area-inset-top)] 硬留状态栏空白
          //（2026-10-27 collector_537a366c 用户实锤「手柄上边太多空白了，
          // 往下拉还不会收」——那块空白在 sheet 内、又不属于手势区：看着
          // 像可抓的顶部，抓着却没反应）：改成 max-h 直接让出状态栏高度，
          // sheet 顶沿（圆角）落在状态栏下方，手柄紧贴顶沿，空白回到蒙层
          // 上（点蒙层即关）。拖动由 inline transform 驱动（见上 drag 组）
          className="max-h-[calc(100svh_-_env(safe-area-inset-top))] gap-0 rounded-t-3xl px-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
          onClickCapture={(e) => {
            // 点卡片本体通知 Main 记「从 Agent sheet 打开」（2026-10-23 返回
            // 链）。⚠️ 2026-11-22 collector_bd929bfc 起不再就地收本 sheet：
            // 用户实锤「点已完成 sheet 先收缩后弹起，就不能固定住嘛」——预览
            // 类弹窗（ViewerDialog 居中形态）叠 sheet 之上，读完关掉 sheet
            // 原样显露；走向是编辑弹窗（QuickSheet 底部 sheet 形态）时 Main
            // 经 hideKey 收本 sheet（两层底部 sheet 叠加的 IME/下拉问题，
            // collector_f108f2b6）。checkbox/链接/按钮等局部操作照旧不触发
            //（打钩写回后卡片还在 sheet 里）。capture 阶段先行——卡片内
            // 子级的 stopPropagation 拦不住捕获
            const t = e.target as HTMLElement;
            if (t.closest("[data-item-id]") && !t.closest("button, a, [role=checkbox]")) {
              onCardOpen?.();
            }
          }}
        >
          {/* 顶部手势带（2026-10-27 collector_537a366c）：手柄上方的空档
              也是可抓区——原来只有 4px 手柄和标题行能拖，用户按直觉抓顶部
              空白拉不动 */}
          <div className="shrink-0 pt-2.5" {...headerTouch}>
            {/* drag handle（底部 sheet 视觉惯例；下拉手势区之一） */}
            <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/25" />
          </div>
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-5 pb-1.5 pt-3"
            {...headerTouch}
          >
            {/* 标题「Agent 视图」（2026-10-24 collector_b11473dd 起）——右侧
                计数总览 2026-10-26 collector_acd8a832 移进 tab 文案（标题行
                只剩标题本体）。图标 Bot（collector_c9712991「不要和已领取的
                图标用一样的」——tab 是 ListChecks，标题行换 Agent 语义的
                Bot 区分层级） */}
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Bot className="size-4 text-muted-foreground" />
              {t("board.agentView")}
            </span>
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
          {/* tab 分组（2026-10-26 collector_acd8a832 用户需求「Agent sheet
              改竖向排列为 tab 分组，条目多的话查看更方便；标题右侧计数移到
              tab」）：各区改为 tab 切换——tab 条固定在滚动区外（不随内容滚
              走），各 tab 内容区独立滚动；计数进 tab 文案（claimedN/reviewN），
              双 sticky 分区子标题退役（tab 即分区标识，组头回到单层贴顶）。
              空侧 tab 不渲染。tab 图标沿用分区子标题旧口径：ListChecks=已
              领取（collector_c9712991 与标题 Bot 分层）、BookOpenCheck=待阅。
              受控 value（2026-10-27）。切换轻震（2026-10-27 collector_
              14SNwCMb）：10ms 轻档（保存震动 20ms 之半——tab 是高频轻动作），
              系统关震动/不支持静默。（暂停 tab 已随暂停中体系退役 2026-11-23） */}
          <Tabs
            value={activeTab}
            onValueChange={(v) => {
              if (v === activeTab) return;
              navigator.vibrate?.(10);
              setTab(v as "claimed" | "review");
            }}
            className="min-h-0 flex-1 gap-3"
          >
            <div className="shrink-0 px-4 pt-1.5">
              <TabsList className="w-full">
                {claimedCount > 0 && (
                  <TabsTrigger value="claimed">
                    <ListChecks />
                    {t("board.claimedN", { n: claimedCount })}
                  </TabsTrigger>
                )}
                {reviewCount > 0 && (
                  <TabsTrigger
                    value="review"
                    className="hover:text-sky-700 dark:hover:text-sky-300 data-active:text-sky-600 dark:data-active:text-sky-400"
                  >
                    <BookOpenCheck className="text-sky-600 dark:text-sky-400" />
                    {t("board.reviewN", { n: reviewCount })}
                  </TabsTrigger>
                )}
              </TabsList>
            </div>
            {/* 高度锚定容器（2026-10-27 collector_525b1869「高度不要跳变，
                以条目最多的那个容器高度为准」）：minHeight = anchorH（各
                tab 估高最大值、上限可用视口）——sheet 高度不随切 tab 跳变；
                面板在容器内 flex-1 各自内滚。测高落地前（首帧）undefined
                回落自适应，同帧 useLayoutEffect 补上（不闪） */}
            <div
              ref={contentRef}
              className="flex min-h-0 flex-1 flex-col"
              style={anchorH != null ? { minHeight: anchorH } : undefined}
            >
            {claimedCount > 0 && (
              <TabsContent
                value="claimed"
                keepMounted
                className="flex min-h-0 flex-1 flex-col"
              >
                {(visited.claimed || activeTab === "claimed") && (
                  <TabBody
                    tab="claimed"
                    /* 滚动链放开（2026-11-14 collector_62fd6263「滚到分组
                       顶/底就彻底动不了，其实想继续滚页面」）：本容器是
                       分组内的局部滚动区，`overscroll-none` 会连滚动链一起断，
                       到达边界后页面完全不动。改 `overscroll-y-auto`——边界处
                       滚动继续传递给页面；页面根的橡皮筋仍由全局 * 的
                       overscroll-behavior:none 兜住，不会出现 bounce。 */
                    className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-auto px-4 pb-2 pt-1.5"
                    {...listTouch}
                  >
                    {blocks.claimed.map((b) => (
                      <AgentGroup
                        key={b.key}
                        block={b}
                        open={!collapsedGroups.has(`claimed:${b.key}`)}
                        onToggle={() => toggleGroup(`claimed:${b.key}`)}
                      >
                        {children}
                      </AgentGroup>
                    ))}
                  </TabBody>
                )}
              </TabsContent>
            )}
            {reviewCount > 0 && renderReview && (
              <TabsContent
                value="review"
                keepMounted
                className="flex min-h-0 flex-1 flex-col"
              >
                {/* 待阅（2026-10-27；2026-10-30 collector_2ec35afc 起按项目
                    分组——AgentGroup 复用：sticky 组头可折叠 + hideGroupTag）。
                    卡片自带「标记已完成」按钮（renderReview），点完就地退出
                    待阅（live 推送计数递减）。懒挂载/全量计数组级自理
                    （collector_b9e707f6，见 agent-sheet-tabs） */}
                {(visited.review || activeTab === "review") && (
                  <TabBody
                    tab="review"
                    className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-auto px-4 pb-2 pt-1.5"
                    {...listTouch}
                  >
                    {blocks.review.map((b) => (
                      <AgentGroup
                        key={b.key}
                        block={b}
                        open={!collapsedGroups.has(`review:${b.key}`)}
                        onToggle={() => toggleGroup(`review:${b.key}`)}
                      >
                        {renderReview}
                      </AgentGroup>
                    ))}
                  </TabBody>
                )}
              </TabsContent>
            )}
            </div>
          </Tabs>
        </SheetContent>
        </KanbanCtx.Provider>
      </Sheet>
    </>
  );
}
