// ─── 主界面（点卡片 = 编辑；hover checkbox 进多选）───
// 结构：自治副作用在 use-cross-save / use-update-check / ask-banner；TopBar
// / SelectToolbar / ResolvedSection / CardGrid。IME/焦点/FLIP 注释是多轮真机实锤契约。
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowDown, ChevronDown, CircleArrowOutDownRight, FolderOpen, Inbox, ListTodo, Send } from "lucide-react";
import { toast } from "sonner";
import { isExtraMainWindow } from "@/features/main/agent-zone-off";
import { isAndroidApp, isDesktop, type Item } from "@/lib/realtime";
import { isMobileUX } from "@/lib/platform";
import { Masonry } from "@/components/masonry";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { isOthersItem, openProjectDispatchMenu, recallShares, restoreShare } from "@/features/items/share";
import { localProjectMentionsEnabled } from "@/features/items/mention-targets";
import { shareProcOf, type ShareProcPhase } from "@/features/items/share-proc";
import { JUMP_ITEM_EVENT, jumpToItemEvent } from "@/features/items/jump-item";
import {
	isSentItem,
	isRecalledSentItem,
	sentHasReplyRow,
	estimateSentCardHeight,
} from "@/features/items/sent";
import { isOffInboxItem } from "@/features/items/inbox";
import { decisionOf, openDecisionCount } from "@/lib/decision";
import { DecisionView } from "@/features/decision/DecisionView";
import { useSentHidden, useHideSent, useHideSentMany, useUnhideSent } from "@/features/items/sent-hidden";
import { SentRecalledSection, SentHiddenSection } from "@/features/items/sent-sections";
import { isAgentSource, qTokensOf } from "@/lib/cards";
import { AgentPreview } from "@/features/items/AgentPreview";
import { ReviewPreview } from "@/features/items/ReviewPreview";
import { DispatchExecutionHost } from "@/features/items/dispatch-execution";
import { SharedAgentButton, SharedAgentHost } from "@/features/items/shared-agent";
import { sharedDisplayOf } from "@/features/items/shared-in";
import { SharedGroups } from "@/features/items/SharedGroups";
// 公共项目收集箱（2026-11-14 collector_12346555 多收集箱）
import { ProjectsGroups } from "@/features/items/ProjectsGroups";
import { canViewItem, isProjectItem, setProjectArchived, useProjects, type Project } from "@/features/items/projects";
import { ThreadCard } from "@/features/items/ThreadCard";
import { SharedPreview } from "@/features/items/SharedPreview";
import { SentGroups } from "@/features/items/SentGroups";
import { SentCard } from "@/features/items/SentCard";
// 原生快捷反应（2026-11-14 collector_386a283d）：反应是消息属性（独立
// reactions 实体），不是回复条目——订阅一处、聚合表向下透传给收件卡/预览
// 与已发送卡/预览；发送者静音通知同源。
import {
  useReactionMap,
  useReactionNotify,
  useReactionRows,
  useToggleReaction,
} from "@/features/items/reactions";
import { SentPreview } from "@/features/items/SentPreview";
import { subtreeCount, withinCat, REMIND_CAT, QUESTION_CAT, LINK_CAT, EXPLORE_CAT, TODO_CAT, DECISION_CAT, SCHEDULE_CAT, isSystemCat, newItemCat } from "@/lib/cats";
// 定时任务配对（collector_63987ff1）：scheduleOrigin 读出 + 原话块点击事件
import { scheduleOriginOf } from "@/lib/schedule";
import { OPEN_SCHEDULE_ORIGIN_EVENT } from "@/features/items/ScheduleTaskCard";
import { useCatDescs } from "@/lib/category-records";
import { CategoryViewBody, CategoryViewHint } from "./CategoryViewHint";
import { archiveCategory, removeCategory } from "@/components/category-edit-sheet";
import { relayUrl } from "@/lib/relay";
import { currentTeamProfile } from "@/lib/platform-teams";
import { useLinkClick } from "@/lib/link-click";
import { readBallLook, setBallAppearance, setBallFlag } from "@/lib/floating-ball";
import { readSharedMeta } from "@/lib/shared-in";
import { accountSwitchFlagFresh, sessionScopeSwitched } from "@/lib/account-scope";
import { migrateSkipDeleteConfirmSetting, useSetting } from "@/lib/settings";
import { legacySkipDeleteConfirm } from "@/features/settings/consts";
import { useReminders } from "@/lib/remind";
import { useImageViewer } from "@/components/editor-image-view";
import { wakeImageOutbox } from "@/lib/image-outbox";
import { startImageOutbox } from "@/lib/image-outbox-tick";
import { useDataBackfills } from "./use-data-backfills";
import { usePvAgentSync } from "./use-pv-agent-sync";
import {
  LEGACY_SHARED_SEEN,
  SHARED_FOCUS_EVENT,
  isSharedInItem,
  useSharedNotify,
  useSharedTranslate,
} from "./shared-banner";
import { useSharedUpdateNotify } from "./shared-update-banner";
import { useSentTranslate } from "./use-sent-translate";
import { useAgentSentTranslate } from "@/features/items/sent-translate";
import { useSharedHiddenItems, useSharedVisibleItems, isSharedReadByMe } from "@/features/items/shared-in";
import { flushPendingSharedReads, useOptimisticSharedRead } from "@/features/items/share-read";
import { myUid } from "@/lib/platform-auth";
import { isReadonlyAuth } from "@/lib/readonly-core";
import { saveViewer, takeViewer } from "@/lib/viewer-restore";
import { useSharedHidden, useSharedRemoved, useHideSharedMany } from "@/features/items/share-hidden";
import { DeleteSharedButton, HideSharedButton, UnhideSharedButton } from "@/features/items/ShareHiddenButtons";
import { ReplySharedButton, ReplySharedHost } from "@/features/items/ReplySharedButton";
import { QuickReactionButton } from "@/features/items/reaction-button";
import { ShareThreadDialog } from "@/features/items/ShareThreadDialog";
import { MdImageViewerHost } from "@/components/md-image";
import { MdVideoViewerHost } from "@/components/md-link";
import {
  OPEN_THREAD_EVENT,
  replyRefOf,
  threadEntriesOf,
  threadIndex,
  threadRootOf,
} from "@/features/items/share-thread";
import { SharedHiddenSection } from "@/features/items/SharedHiddenSection";
import { useNoticeNotify } from "./notice-notify";
import { NoticeBanner } from "@/components/notice";
import { NoticePopup } from "./notice-popup";
import { ImpBanner } from "@/components/imp-banner";
import { ReadonlyBanner } from "./readonly-banner";
import { AgentChatPop } from "./agent-chat-pop";
import { AgentFloatWatcher } from "./agent-chat-float";
import { NoticeFocusHost } from "./notice-focus";
import { useNoticeWatchCreds } from "@/lib/notice-watch";
import { useAutoCategory } from "./use-auto-category";
import { useAutoRun } from "./use-auto-run";
import { DigestHost, useDigestTrigger } from "@/features/digest/digest-dialog";
import { RouterDailyHost } from "@/features/digest/router-daily-dialog";
import { useAskFlow, scrollToItemFlash } from "./ask-banner";
import { RemindDueHost } from "./remind-banner";
// 「稍后到…」定时取消弹窗宿主（2026-11-26 collector_a14db82e）：卡片菜单是
// 手写 DOM 回调，命令式开弹窗——宿主常驻 Main
import { DeferTimeHost } from "@/components/defer-time-dialog";
import { useQuickPerfSync } from "./use-quick-perf";
import { useWhenDefaultsSync } from "./use-when-defaults";
import { RemindExpiredSection } from "./RemindExpiredSection";
import { TodayExecSection } from "./TodayExecSection";
import { TodayOverdueSection } from "./TodayOverdueSection";
import { TodoGroupSection } from "./TodoGroupSection";
import { TodoGroupPopover } from "@/components/todo-group-popover";
import { dueOf, reminderEnded } from "@/lib/when-parse";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import { JumpBackPill } from "@/components/jump-back-pill";
import { offerJumpBack, restoreScrollTop, type JumpBackSnap } from "@/lib/jump-back";
import { fabViewerOpen } from "@/lib/fab-viewer";
import { modalVisible } from "@/lib/ui-events";
import { useOnboarding } from "./Onboarding";
import { useProfileSetup } from "./ProfileSetup";
import { useMainBoot } from "./use-main-boot";
import { cn } from "@unified-service/ui/lib/utils";
import { ImportDialog } from "@/components/import-dialog";
import { EmptyInboxIllustration } from "@/components/empty-inbox-illustration";
import { EmptyState } from "./EmptyState";
import { QueryErrorState } from "./QueryErrorState";
import { FirstLoadSkeleton } from "./FirstLoadSkeleton";
import { CategorySheets } from "./CategorySheets";
import { CatPalette } from "./CatPalette";
import { useIdlePrefetch } from "@/lib/idle-prefetch";
import { useViewNav } from "./use-view-nav";
import { useDesktopShortcuts } from "./use-desktop-shortcuts";
import { ItemCardSelectable } from "@/components/item-card";
import { useNewShortcut, matchShortcut, focusInInput } from "@/lib/new-shortcut";
import { useT } from "@/i18n";
import { useThemePreferenceBridge } from "@/features/theme/bridge";
import { UpdateDialog } from "@/features/dialogs/UpdateDialog";
import { DiagDialog } from "@/features/dialogs/DiagDialog";
import { useItems, useSyncStatus } from "@/features/items/use-items";
import {
  confirmAndDelete,
  archiveItem,
  resolveItem,
  restoreItem,
  reopenItem,
  resolveItems,
  showCardImageMenu,
  showCardImageMenuAt,
  showSharedImageMenu,
  showSharedImageMenuAt,
  openItemContextMenu,
  canPushToProject,
  openProjectPushMenu,
  copyItem,
  copyItemsBatch,
  openLocalPath,
  openExternal,
  dismissDue,
  toggleTaskLine,
  isTouch,
  pendingFirst,
  markReviewed,
  setTodayExec,
  setTodoGroup,
  clearTodoGroupSilently,
} from "@/features/items/actions";
import { TagFilterBar } from "@/features/items/TagFilterBar";
import { removeTagEverywhere, removeTagFromItem } from "@/features/items/tag-actions";
import { isTodoItem, isTodayExec, todayExecAgeDays } from "@/lib/task-list";
import {
  bucketTodoGroups,
  newTodoGroupId,
  normalizeGroupName,
  sanitizeTodoGroups,
  todoGroupOf,
  type TodoGroupDef,
} from "@/lib/todo-groups";
import { reviewPendingOf, claimedOf, personalTodoOf } from "@/lib/task-zones";
import { useResolvedIndex } from "@/features/items/use-resolved-index";
import { useCrossSave } from "./use-cross-save";
import { useDispatchBackstop } from "@/features/items/dispatch-backstop";
import { QuickEntry, type Editing } from "./QuickEntry";
import { useUpdateCheck } from "./use-update-check";
import { useLibrarySidebar } from "./WorkspaceNav";
import { TopBar } from "./TopBar";
import { SelectToolbar } from "./SelectToolbar";
import { CardGrid } from "./CardGrid";
import { TaskZones } from "./TaskZones";
import { SearchGroups } from "./SearchGroups";
import { ResolvedSection } from "./ResolvedSection";

/** flex 链 class：外层→main→分支div→列容器逐级拉伸（2026-10-07「已处理
 * 折叠时贴 FAB 上方」；2026-10-08 用户反馈撤掉 sm: 自然流——web/桌面也要
 * 贴底，只是底部让位 padding 不同端各自处理：移动端让 FAB、桌面靠 main
 * py 呼吸）。⚠️ 中间层分支 div 必须也在链上（漏了它列容器的 flex-1 接不
 * 上力、mt-auto 推不动，实测踩过） */
const COL_FLEX = "flex flex-1 flex-col";

export function Main() {
  const { t } = useT(); // i18n 分片 A：视图提示条/加载更多/空池文案
  // 「新窗口打开收集箱」派生窗（label main-N）打开即提示（2026-11-07
  // collector_c35eac1d「要给个提示，打开后移个位」）：新窗与主窗层叠错开
  // 40px 落位，提示一眼可挪开——主窗（label main）不弹
  useEffect(() => {
    if (isExtraMainWindow()) toast.info(t("main.extraWinHint"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 搜索防抖（2026-09-29 用户需求）：输入框即写 queryInput（回显不卡），
  // 250ms 落定后才写 query（matchQ 过滤/瀑布流重排跟着它走）——移动端每敲
  // 一个字全列表重排太重。清空（gotoView/gotoArchive 里的 setQuery("")）
  // 直接同步清两个，不等防抖窗。声明提前到 useItems 之前：搜索全局化
  // （2026-10-13）要求已处理数据参与搜索——searching 信号传进 useItems
  // 激活已处理订阅（2026-10-14 订阅分工，见 use-items 头注释）
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  // 已处理分组展开态（默认收起——完成的事不该再抢注意力）；首次展开/搜索
  // 激活已处理订阅——「打开的时候再获取」（2026-10-14 用户定案，订阅分工
  // 见 use-items 头注释），激活后单向保持（折叠不重订）
  const [resolvedOpen, setResolvedOpen] = useState(false);
  // 视图导航状态提前声明（2026-10-14）：归档订阅的激活信号要 viewArchive
  // （「没打开没显示就不订阅」——归档视图/搜索激活才建 #2 订阅）。useViewNav
  // 无前置依赖，整块上移安全；269 行 keydown 闭包引用晚绑定不受顺序影响
  const leaveViewRef = useRef<() => void>(() => {});
  leaveViewRef.current = () => {
    clearQuery();
    setActiveTags([]);
    setTodoOnly(false);
    exitSelect();
  };
  // 主窗滚动容器（2026-10-25 collector_768a7ac4「滚动条不要放到固定的 header
  // 上边，只能在下边滚」）：页面滚动容器化——header（流内）下方区域独立
  // 内滚，滚动条只画在 header 下方（此前页面级滚动条贴视口右缘从毛玻璃
  // header 上穿过）。跳转快照/恢复（jumpToItem）与视图历史栈（useViewNav
  // 记/恢复滚动位置，2026-11-04 collector_3a9c764f）都指向它的 scrollTop；
  // 声明须在 useViewNav 之前（ref 注入）。scrollIntoView 类调用自动找最近
  // 滚动祖先（data-main-scroll 供 TaskZones 等挂滚动监听）。COL_FLEX 贴底
  // 链把「外层→容器→main→分支→列容器」再接一级：容器 flex-1 拿视口剩余
  // 高，main 在容器内 flex-1——内容少时照旧拉满贴底、多时撑开内滚。
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const {
    viewArchive,
    viewCategory,
    viewShared,
    viewSent,
    viewProjects,
    viewCategoryRef,
    archiveOpenView,
    gotoArchive,
    gotoShared,
    gotoSent,
    gotoProjects,
    gotoView,
    setViewCategory,
    pushPoint,
    canNavBack,
    canNavForward,
    navBack,
    navForward,
  } = useViewNav(useCallback(() => leaveViewRef.current(), []), mainScrollRef);
  // agent 视图激活已处理订阅（2026-10-27 待阅体系，collector_7cc53735）：
  // 待阅区（resolve 带 AI 备注的条目）在 Agent 视图常驻显示——resolved 集
  //（#3 条件订阅）需要激活。判定在下方（resolvedItems/all 就绪后）经
  // state 回灌：本帧 setState 下帧生效（useItems 内单向门，激活后保持）；
  // 未激活时垫场快照可判待阅（离线冷启动也显示，激活后权威帧接管）
  const [zoneActive, setZoneActive] = useState(false);
  // 待阅全量窗口按需扩（2026-10-28 collector_2d9fe9c8「不要一次性全部从服务端
  // 获取，只加载必要的部分」）：RESOLVED_FULL=1000 的**卡片数据**扩窗只在用户
  // 真正打开待阅工作面（桌面展开待阅分区 / 移动端点开 Agent sheet）时才发——
  // 此前跟着 zoneActive 走 = 每次启动把上千条已完成整包拉下来。折叠期的**计数**
  // 不依赖这个窗口（2026-10-28 collector_9bede677：计数走 useResolvedIndex 的
  // 轻量投影订阅，一开始就是全量真值）。
  const [reviewFull, setReviewFull] = useState(false);
  const openReviewFull = useCallback(() => setReviewFull(true), []);
  // 后台空闲预取（2026-12-13 collector_b32af797「空闲时把数据拉过来，搜索
  // 快一点」）：确有窗口外缺口（#1 满窗或已解决订阅未激活）且用户 15s 无输入
  // 时一次性点火——订阅形状提前变成搜索态（#1 全量窗 + #2/#3 预激活），真去
  // 搜时零重订阅、命中即时；搜索时数据不全的场景本就「先搜现有的、后到的
  // 命中随订阅帧增量出现」（live query 天然行为），预取把「不全」的窗口压
  // 到接近零。单向信号（预取过保持全量窗，不回切）。gap/ready 取上一帧的
  // useItems 结果（ref 滞后一拍——预取 ≥15s 后才点火，一帧滞后无感）。
  const prefetchGapRef = useRef(false);
  const prefetchReadyRef = useRef(false);
  const prefetched = useIdlePrefetch(prefetchGapRef.current, prefetchReadyRef.current);
  const { items: all, resolved: resolvedItems, archived, stale, firstLoading, hasMore, loadMore, resolvedReady, error: subError } = useItems({
    resolvedActive: searching || prefetched || resolvedOpen || zoneActive,
    archivedActive: searching || prefetched || viewArchive,
    resolvedFull: reviewFull,
    searching,
    prefetch: prefetched,
  });
  prefetchGapRef.current = hasMore || !resolvedReady;
  prefetchReadyRef.current = !firstLoading && !stale;
  // 已解决索引（计数专用，无 body/title 的投影订阅）：待阅/已完成分组的计数
  // 从这里数——与卡片数据（分页窗口）解耦，见 use-resolved-index.ts 头注释
  const { rows: resolvedIndex, framed: indexFramed } = useResolvedIndex();
  const { pending: pendingSync, offline } = useSyncStatus();
  // 已读回执补发（2026-11-16 collector_65ee6562「已读了又变未读」根治）：
  // 挂起回执（点开过但 POST 未落账——断网/中转不可达期间读的）在联网/
  // 启动时补发；服务端幂等，重复无害
  useEffect(() => {
    if (!offline) void flushPendingSharedReads();
  }, [offline]);
  // 骨架兜底（2026-10-27）：迟迟连不上又没有任何本地数据时，别让骨架无限转
  const [skeletonExpired, setSkeletonExpired] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSkeletonExpired(true), 6000);
    return () => window.clearTimeout(t);
  }, []);
  const [diagOpen, setDiagOpen] = useState(false);
  // 已处理分组容器：点标题展开后滚动到分组顶（2026-09-28 用户需求）
  const resolvedRef = useRef<HTMLElement>(null);
  const toggleResolved = () => {
    const next = !resolvedOpen;
    setResolvedOpen(next);
    if (next)
      requestAnimationFrame(() =>
        // 瞬移贴顶（auto）：smooth 动画会把「内容进入视口」拖到滚动结束，
        // 用户实测感知为展开延迟（2026-09-28「点击后不会马上展开」）
        resolvedRef.current?.scrollIntoView({ behavior: "auto", block: "start" })
      );
  };
  // 卡片首图点击放大（主列表；编辑器各自的 viewer 相互独立）
  const { onContainerClick: onCardImgClick, viewer: cardImgViewer } = useImageViewer();
  const markManualThemeToggle = useThemePreferenceBridge();
  // 桌面端窗口显示 + 全局快捷键恢复（见 use-desktop-shortcuts）
  useDesktopShortcuts();

  // 跨窗保存接收 + main-ready.flag + cross-save 存档收养（见 use-cross-save）
  useCrossSave();
  // 直派占位兜底排水（2026-12-23 collector_17b46b03「一直显示派发中」）：发起
  // 窗口中途被销毁留下的占位，主窗接管补派 / 放回收集箱
  useDispatchBackstop();

  // 启动副作用（chunk 预取 / 旧 outbox 迁移 / 导航教学——见 use-main-boot）
  useMainBoot();
  // 图片上传离线队列：online/连接建立触发重传（items 传**全量**快照——含
  // 已解决/归档，否则 40 轮空转「等条目可见」2026-09-29 实锤；ref 取最新）
  const outboxItemsRef = useRef<Item[]>([]);
  outboxItemsRef.current = [...all, ...resolvedItems, ...archived];
  useEffect(() => {
    // 只读分享身份（2026-11-20）：图片重传是云端存储写，不跑
    if (isReadonlyAuth()) return;
    startImageOutbox(() => outboxItemsRef.current);
  }, []);
  // 条目池首次非空即唤醒 outbox：首挂载的 tick 常早于快照/订阅首包（空集
  // 守卫直接返回），之后若没有 online/open 事件，队列会干等到下次重开
  // （2026-11-16「关应用再开也不补传」的时序缺口，见 image-outbox）。
  const hadPool = useRef(false);
  useEffect(() => {
    if (hadPool.current) return;
    if (all.length + resolvedItems.length + archived.length > 0) {
      hadPool.current = true;
      wakeImageOutbox();
    }
  }, [all.length, resolvedItems.length, archived.length]);
  useDataBackfills(all, resolvedItems, archived); // COS 迁移 + 排版存量（后台；Jev 自动归类的挂载在 categories 声明后——见下）
  // 私有 Agent 名单镜像后台刷新（2026-11-01 三轮 @ 派活接私有 Agent）：
  // @ 候选/高亮/语音归一读镜像，这里 5min 拉一次配置保持新鲜
  usePvAgentSync();
  // 到期提醒（2026-10-03）：保留的日期时间 badge 提前通知（lib/remind，
  // 主窗统一调度防多窗重复）——提前量云端偏好 remindLead
  const [remindLead] = useSetting<number>("remindLead", 15);
  useReminders(outboxItemsRef.current, remindLead);
  // 性能模式同步（2026-10-31 collector_73156938）：quickPerf 云端偏好 → Rust
  // （false=quick 窗保活秒弹；true=闲置回收省内存）——Main 恒挂载，首帧与
  // 每次切换都推一次
  useQuickPerfSync();
  // 时间识别缺省时刻同步（2026-11-25 collector_4d1847de 续做）：云端偏好
  // whenMorningAt/whenDayAt（设置「提醒」组可调）→ when-parse 模块态
  useWhenDefaultsSync();
  // 收件系统通知（2026-10-28 @发送四连修④）：别人 @ 我的新条目即时系统通知
  // （开关 shareNotify 默认开，设置「提醒」组；幂等去重见 shared-banner.tsx）
  const [shareNotifyOn] = useSetting<boolean>("shareNotify", true);
  useSharedNotify(outboxItemsRef.current, shareNotifyOn);
  // 删除免确认偏好上云（2026-11-23 collector_27e1bed9：本机 localStorage 维度
  // 导致「web/手机勾选、桌面端删除仍确认」）：Main 常驻挂 hook 焐热镜像
  // （actions.ts 的 skipDeleteConfirm() 同步读 collector:setting: 镜像）；旧
  // 本机键一次性迁移到云端，把已勾选设备的偏好推给全端。
  useSetting<boolean>("skipDeleteConfirm", legacySkipDeleteConfirm());
  useEffect(() => {
    void migrateSkipDeleteConfirmSetting();
  }, []);
  // 原生快捷反应（2026-11-14 collector_386a283d「对消息原生支持快捷反应」）：
  // 一条常驻订阅拿全部可见反应行（服务端按 uid/audience/ownerUid/__team__ 行级
  // 裁剪），聚合表向下透传——卡片/预览只读 Map 不自建订阅。发送者收到别人对自己
  // 消息的反应时走静音通知（sound:false，开关复用 shareNotify）。
  const reactionRows = useReactionRows();
  const reactionMap = useReactionMap(reactionRows);
  const reactOnMessage = useToggleReaction();
  useReactionNotify(reactionRows, shareNotifyOn);
  // 已读消息被改版的更新系统通知（2026-11-02 collector_a656f14d「提示更
  // 新」）：幂等键 id:contentUpdatedAt（改一版响一次），开关复用 shareNotify
  useSharedUpdateNotify(outboxItemsRef.current, shareNotifyOn);
  // 通知条目到达提醒（2026-10-29 用户需求「通知要有震动铃声、一到就提醒，
  // 默认开启可调、尽量上锁屏」）：notice 条目新到达即系统通知，声音/震动
  // 子项设置自包含在本 hook（noticeNotify/noticeSound/noticeVibrate）
  useNoticeNotify(outboxItemsRef.current);
  // Android 常驻通知监听凭据桥（2026-10-29 锁屏收不到根治）：把 refresh
  // 凭据写给 Kotlin NoticeWatchService（原生轮询，WebView 冻结不影响）
  useNoticeWatchCreds();
  // 收件自动翻译（2026-10-28 collector_530cb8ce）：收到的条目后台翻成我的
  // 语言（发送侧预译文优先、本地缓存兜底——幂等见 share-translate.ts）
  useSharedTranslate(outboxItemsRef.current);
  // 日/周/月总结（2026-10-28 路由派发）：06:00 后水位到期全屏弹（月>周>日，
  // 主窗专属同 useReminders）；ready = 订阅全集就绪（防空窗误判记已弹）
  useDigestTrigger(outboxItemsRef.current, !firstLoading);
  // 应用内更新（仅桌面）：启动 5s 静默检查 + badge 提示（见 use-update-check）
  const { upd, updOpen, setUpdOpen } = useUpdateCheck();
  // 首登资料设置（2026-10-26 collector_b620918c）：从未设置过资料的账户首登
  // 弹「完善资料」（用户名/显示名/确认邮箱——用户名预填邀请时管理员指定的
  // 预设值，可改）。与更新弹窗互斥（等它关）
  const { profileSetupOpen, profileSetup } = useProfileSetup(updOpen);
  // 新人指引（2026-10-23 collector_b042e7b5；2026-10-26 按账户分源+定序）：
  // 资料设置完成后才轮到它——「设置好后，再弹新人指引」（用户需求原文）
  const { onboardingOpen, onboarding } = useOnboarding(updOpen || profileSetupOpen);
  // IME 组合期不落定 query（2026-10-14 用户实锤「中文输入法输英文还没输完
  // 搜索结果就出来了、卡片快速切换抖动」）：拼音中间态不该进 matchQ 过滤
  // （字母撞上条目英文内容即部分命中）+ 瀑布流 FLIP 重排。gate 放 effect
  // 而非 onChange 的 isComposing——compositionend 与最终 input 的先后在
  // Chrome/WKWebView 两序并存，effect gate（deps 含 composing）两序皆稳：
  // 组合期只回显不计时，组合结束最终值重跑 effect 正常防抖
  const [imeComposing, setImeComposing] = useState(false);
  useEffect(() => {
    if (imeComposing) return;
    const t = setTimeout(() => setQuery(queryInput), 250);
    return () => clearTimeout(t);
  }, [queryInput, imeComposing]);
  const clearQuery = () => {
    setQueryInput("");
    setQuery("");
  };
  const [activeTags, setActiveTags] = useState<string[]>([]);
  // 待办筛选（2026-10-18 用户需求：专门 badge 快速筛全待办条目）——与
  // activeTags 同生命周期（视图切换 leaveView 一并清）
  const [todoOnly, setTodoOnly] = useState(false);
  // 任务分区视图模式已退役（2026-10-22 用户定案「Agent 视图切换按钮不要
  // 了」）：恒自动规则——有在途条目看板、否则瀑布流（TaskZones 内判）
  // Agent 视图收起态镜像（2026-11-02 collector_da1dd60f「Agent 视图收起后，
  // 里边的 tag 也要对应收起，只显示收集箱里边的 tag」）：TaskZones 上报的
  // eff=plain 信号（工作态条目退出瀑布流）——tagCounts 据此收窄到收集箱
  // 可见条目。单一源在 TaskZones（快照/自动规则/minSm 都在那边判），这里
  // 只消费布尔值；TaskZones 卸载（搜索激活等）时保持最后值，消费点自行
  // 排除搜索口径。
  const [agentZonePlain, setAgentZonePlain] = useState(false);
  // 已处理分组的标签筛选（与首页过滤条独立——2026-09-27 用户需求）
  const [resolvedActiveTags, setResolvedActiveTags] = useState<string[]>([]);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Editing>(null);
  // ── Android「分享/打开方式」主窗链路（2026-10-27 collector_626b6070）：
  //    ShareRelayActivity 落盘 pending-share 后唤起本窗——有槽即自动开快录
  //    sheet（QuickSheet 的 useSharedFile 接力插入）。三路时机兜住前端
  //    生命周期：挂载检查（冷启动，relay 的 startActivity 广播可能早于前端
  //    ready 丢失）/ visibilitychange（后台实例被唤回前台——onNewIntent 的
  //    evaluateJavascript 事件加速之外的主信号）/ collector-shared-file
  //    事件。编辑中不抢——插完槽由 QuickSheet 消费，残留下次触发再开。
  //    恒走主窗（2026-10-28 collector_26989af6 浮层链路退役）：判断不看
  //    target——旧版残留的 target=overlay 槽一并消化（浮层已无消费方）。
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useEffect(() => {
    if (!isAndroidApp) return;
    const check = () => {
      if (editingRef.current !== null) return;
      void readSharedMeta().then((meta) => {
        if (meta && editingRef.current === null) setEditing({ mode: "new" });
      });
    };
    check();
    const onEvt = () => check();
    const onVis = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("collector-shared-file", onEvt);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("collector-shared-file", onEvt);
      document.removeEventListener("visibilitychange", onVis);
    };
    // setEditing 是 useState 的 setter 恒稳
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Agent 写入·查看为主的预览（2026-10-29 collector_ebd2b30f「Agent 写的条目
  // 点开以预览为主，而不是编辑」）：同 sentPreviewId 模式——按 id live 现查，
  // 条目删除/来源改写（不再 agent 写）时随数据自动关闭。声明在下方返回链
  // effect 之前（其 deps 要引用，避免 TDZ）
  const [agentPreviewId, setAgentPreviewId] = useState<string | null>(null);
  const agentPreviewItem =
    agentPreviewId != null
      ? [...all, ...resolvedItems, ...archived].find((x) => x.id === agentPreviewId) ?? null
      : null;
  useEffect(() => {
    if (agentPreviewId != null && (!agentPreviewItem || !isAgentSource(agentPreviewItem.source)))
      setAgentPreviewId(null);
  }, [agentPreviewId, agentPreviewItem]);
  // ── 待阅·查看为主的预览（2026-11-08 collector_ade724fd「待阅里边的那些
  //    条目大多数时候不需要编辑，点击直接查看预览即可」）：待阅卡片点开直进
  //    ReviewPreview（renderReviewCard 的 onOpen 覆写），同 agentPreviewId
  //    模式——按 id live 现查，条目删除或退出待阅（标已完成/删备注）随数据
  //    自动关闭。声明在下方返回链 effect 之前（其 deps 要引用，避免 TDZ）──
  const [reviewPreviewId, setReviewPreviewId] = useState<string | null>(null);
  // ⚠️ 查找顺序 = **待阅形态行优先**（2026-11-26 collector_e7d34efa 实锤
  //    「待阅视图最底部条目点击没反应」）：查询池里同一 id 可能有两份——
  //    all 的快照垫场**旧副本**（跨端 resolve 时本端 #1 只收 removed，快照
  //    里的 resolved:false 老行仍留在 all 的垫场基盘）与 #3 的权威新行
  //    （resolved:true + aiNote）。原实现 all 在前 → 命中旧副本，
  //    reviewPendingOf 判否 → 下方 effect 同拍把 id 清掉，弹窗连一帧都不出
  //    （点了「没反应」）。先按待阅语义找，找不到再退回任意同 id 行
  //    （兜底：条目刚好退出待阅 → effect 正常关闭）。
  const reviewPreviewItem = useMemo(() => {
    if (reviewPreviewId == null) return null;
    const pool = [...resolvedItems, ...all, ...archived];
    return (
      pool.find((x) => x.id === reviewPreviewId && reviewPendingOf(x)) ??
      pool.find((x) => x.id === reviewPreviewId) ??
      null
    );
  }, [reviewPreviewId, resolvedItems, all, archived]);
  useEffect(() => {
    if (reviewPreviewId != null && (!reviewPreviewItem || !reviewPendingOf(reviewPreviewItem)))
      setReviewPreviewId(null);
  }, [reviewPreviewId, reviewPreviewItem]);
  // Agent sheet 编辑返回链（2026-10-23 用户需求「点条目返回要回 Agent
  // Sheet」）：banner 点卡片开编辑时记 flag，编辑弹窗关闭（editing 归
  // null）即 bump reopenKey 让 AgentBanner 重开——不直接回首页。
  // 2026-10-29 collector_ebd2b30f 起 agent 条目点开先进 AgentPreview——
  // 预览关闭（agentPreviewId 归 null）同样回 Agent sheet；预览里点「编辑」
  // 时 editing 与 agentPreviewId 同批变化，本 effect 见 editing 非空不重开，
  // 编辑关闭再由 editing 归 null 触发（一链一个出口）。
  // 2026-11-11 collector_2fc0893e 补待阅预览：待阅卡点开进 ReviewPreview
  //（reviewPreviewId）不在原观测集——sheet 里读完「标记已完成」（预览随
  // 关闭）后 effect 不触发，直接落首页（用户实锤「要回到 Agent 视图」），
  // 且 flag 悬空会让下一次无关的编辑/预览关闭假重开 sheet。并入同一观测集
  const agentReturnRef = useRef(false);
  const [agentReopenKey, setAgentReopenKey] = useState(0);
  // Agent sheet 收起信号（2026-11-22 collector_bd929bfc「点已完成 sheet 先
  // 收缩后弹起，就不能固定住嘛」）：sheet 点卡片不再就地收起——预览类弹窗
  // （ViewerDialog 居中形态，ReviewPreview/AgentPreview）叠 sheet 之上，读完
  // 关掉 sheet 原样显露（固定不动）；走向是**编辑弹窗**（QuickSheet 底部
  // sheet 形态）时才 bump 本 key 收 sheet——两层底部 sheet 叠加会重现
  // collector_f108f2b6 的 IME/下拉叠层问题，编辑路径保持先收。判定时序：
  // onCardOpen 置 agentReturnRef → openItem 分流 → editing 非 null 的跳变
  // 上 bump（布尔判开，编辑对象逐帧变不重复 bump）；预览路径 editing 保持
  // null 不 bump。
  const [agentHideKey, setAgentHideKey] = useState(0);
  const editingOpen = editing !== null;
  useEffect(() => {
    if (editingOpen && agentReturnRef.current) setAgentHideKey((k) => k + 1);
  }, [editingOpen]);
  useEffect(() => {
    if (
      editing === null &&
      agentPreviewId === null &&
      reviewPreviewId === null &&
      agentReturnRef.current
    ) {
      agentReturnRef.current = false;
      setAgentReopenKey((k) => k + 1);
    }
  }, [editing, agentPreviewId, reviewPreviewId]);
  const [importOpen, setImportOpen] = useState(false);
  // ── 类别/分组（2026-09-28，独立分组维度——与 tags 多标签、归档/已处理
  //    特殊状态正交）：词表 settings 行 categories（useSetting 云端同步，空
  //    类别不消失）；触屏长按卡片弹出归类 sheet 即时写回 ──
  const [categories, setCategories] = useSetting<string[]>("categories", []);
  // 分类描述 map（2026-10-06 jev 自学习）：分类页开头描述块的编辑源 + 改名/
  // 删除时 key 联动；常驻挂载顺带焐热 useSetting 镜像（classify 读镜像发 jev）
  const [catDesc, setCatDesc] = useCatDescs();
  // Jev 自动归类挂载（词表在此声明之后才能传——见 use-data-backfills）
  useAutoCategory(all, resolvedItems, archived, categories);
  // 分类自动派发挂载（2026-10-25 collector_3fc495c1）：归类后按路由表自动
  // 起 cchive 会话执行——watcher 仅桌面端真派发，开关默认关
  useAutoRun(all, resolvedItems, archived);
  const [categorizing, setCategorizing] = useState<{
    items: Item[]; // 多选批量归类（2026-09-09）；单条 = 长按/按钮，数组一项
    anchor: HTMLElement | null; // 归类浮窗锚点（卡片/按钮），浮窗出现在其附近
  } | null>(null);
  /** 分类编辑目标（菜单项 Pencil 按钮弹出改名/删除 sheet——全端通用入口，
   *  2026-09-29 撤菜单项长按路径后唯一入口）。 */
  const [editingCat, setEditingCat] = useState<string | null>(null);
  /** 分类页内快捷删除（2026-11-23 collector_71e30c9d「不用点分类标题右侧的
   *  编辑」）：提示条垃圾桶直连 removeCategory 共享流程（确认弹窗写明范围
   *  + 回收站 + 词表/描述/条目三清，与编辑面板危险区同款）；删完回收集箱
   *  （按钮就在该分类视图里，视图随删随退）。仅自定义分类挂（系统分类不
   *  可删——词表隔离原则）。 */
  /** 整分类归档（同条追加「分类也要支持归档，整个分类归档」）：Archive 钮
   *  = archiveCategory 共享流程（批量 archived:true、词表保留——归档的是
   *  内容不是容器）；归档可逆（归档视图恢复），留在原视图看结果（池随
   *  归档清空落空态）。 */
  const subtreeItemsOf = (cat: string) =>
    [...all, ...resolvedItems, ...archived].filter((it) => {
      const c = it.category;
      return c != null && withinCat(cat, c);
    });
  const quickDeleteCategory = async (cat: string) => {
    const ok = await removeCategory({
      category: cat,
      categories,
      itemsInCat: subtreeItemsOf(cat),
      onCategoriesChange: (updater) => setCategories(updater(categories)),
      onDescChange: (updater) => setCatDesc(updater(catDesc)),
    });
    if (ok) gotoView(null);
  };
  const quickArchiveCategory = (cat: string) =>
    archiveCategory({ category: cat, itemsInCat: subtreeItemsOf(cat) });
  // 各类别条目计数（未归档全量：待处理 + 已处理——归档的不进菜单计数）。
  // 2026-10-28 collector_83a2dfd6：待办条目（isTodoItem）同口径排除——分类
  // 视图已藏（pool 过滤），计数跟随所见（菜单计数 = 含后代总数、与所见一致
  // 的既有纪律），否则菜单数字比看得见的卡片多，像丢条目（同收集箱计数先例）
  const catCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of [...all, ...resolvedItems, ...archived]) {
      const c = it.category;
      if (c && !isTodoItem(it)) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return m;
  }, [all, resolvedItems]);
  /** 分类「待处理」计数（2026-11-23 collector_25cdd546「分类没有待处理条目
   *  就在 logo 菜单折叠」）：口径 = all（未归档未解决）——已解决（待阅/已
   *  完成）与已归档不算待处理；isTodoItem 与排除口径 catCounts 对齐。logo
   *  菜单树据此把整子树无待处理的分类折叠进「暂无待处理」区。 */
  const catPendingCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of all) {
      const c = it.category;
      if (c && !isTodoItem(it)) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return m;
  }, [all]);
  /** 收集箱计数（2026-09-28 用户定）：主数 = **仅未处理**（待办视角）；
   *  总数（含已处理）括号备注——已处理为 0 时不显示，保持干净。
   *  2026-10-26 collector_abce2c27：「转为待办」条目已从收集箱隐藏（pool
   *  过滤），计数同口径排除——否则菜单计数比看得见的卡片多，像丢条目。
   *  2026-10-26 collector_4c816491 用户需求「task list 条目也是待办，不要放
   *  收集箱」：隐藏口径从 todoOf（仅标记）升为 isTodoItem 并集——task list
   *  条目同「转为待办」一样退出收集箱（Badge 能筛到的 = 收集箱藏起来的，
   *  口径归一）。外部通知（noticeOf）同理退出收集箱，计数一并排除。
   *  2026-10-28 collector_530cb8ce「发给我的条目不要直接进收集箱」：收件条目
   *  （isSharedInItem——别人的 @我/团队群发）同口径退出收集箱 + 计数，专属
   *  入口 = 收件横幅 →「发给我的」视图。
   *  2026-10-28 collector_1b50cca5（发件侧对称）：我发出去的条目（isSentItem）
   *  同口径退出收集箱 + 计数——发送后收集箱不残留「看似待办」的普通卡，
   *  专属入口 = logo 菜单「已发送」视图（消息卡 + 查看为主的预览）。
   *  2026-10-30 collector_55d00997 用户实锤「收集箱明明只有 2 个怎么显示 18」：
   *  已领取（claimedOf）条目同口径退出计数——有领取时收集箱呈看板形态，
   *  用户所认的「收集箱」= 未领取瀑布流（待处理区），计数含领取项 = 数字
   *  比看得见的多（与 taskZones 的 rest 分区同谓词）；无领取（plain 瀑布流）
   *  时 claimedOf 恒空，数值不变。 */
  const unassignedCount = useMemo(
    () =>
      all.filter(
        (it) =>
          !it.category &&
          !isTodoItem(it) &&
          !isOffInboxItem(it) &&
          !claimedOf(it)
      ).length,
    [all]
  );
  const unassignedTotal = useMemo(
    () =>
      [...all, ...resolvedItems].filter(
        (it) =>
          !it.category &&
          !isTodoItem(it) &&
          !isOffInboxItem(it) &&
          !claimedOf(it)
      ).length,
    [all, resolvedItems]
  );
  /** 收集箱菜单行可见性（zbZXajrc「收集箱空则整行退场」的「空」判定）：
   *  用**视图有无卡片**（含已领取——看板列也是收集箱视图的卡片）——
   *  计数口径 2026-10-30 收紧后不含领取项，全被领取时数字为 0 但行
   *  不能消失，否则无处回收集箱（Esc/返回键兜底不该成正路）。 */
  const inboxEntryVisible = useMemo(
    () =>
      [...all, ...resolvedItems].some(
        (it) => !it.category && !isTodoItem(it) && !isOffInboxItem(it)
      ),
    [all, resolvedItems]
  );
  /** 菜单分类项 = 词表 ∪ 实际在用的分类（2026-09-28 防丢词表：settings 行
   *  未同步/丢失时，条目身上的分类仍可从菜单到达；孤儿分类的编辑操作里
   *  词表部分天然 no-op，条目批量照常生效）。2026-10-06 子类体系：这里只
   *  出**全路径并集**——排序/空分类剪枝（含后代计数）由展示层 buildCatTree
   *  统一做（TopBar 菜单与归类浮窗同构）。 */
  const usedCategories = useMemo(() => {
    const extra = new Set<string>();
    for (const it of [...all, ...resolvedItems, ...archived]) {
      const c = it.category;
      if (c && !categories.includes(c)) extra.add(c);
    }
    return [...categories, ...extra];
  }, [categories, all, resolvedItems, archived]);
  // 菜单树滤系统分类「提醒」（2026-10-14）：logo 菜单里单独固定渲染在归档
  // 上方（TopBar），混进树里会与固定项重复；归类浮窗（CategorySheets）用
  // 未滤的 usedCategories——手动归入「提醒」照常可达
  const menuCategories = useMemo(
    () => usedCategories.filter((c) => !isSystemCat(c)),
    [usedCategories]
  );
  /** 「提醒」系统分类计数（2026-10-14）：菜单固定项用——同分类树口径
   *  （未归档全量：待处理 + 已处理）。已发送/派活条目不算（2026-10-30
   *  collector_9b609c7e「发给对方的条目就不要进提醒」：shareToUid 非空 =
   * 交代出去，写侧已清分类归属，这里兜存量——与下方 inView 提醒分支同口径）。 */
  const remindCount = useMemo(
    () =>
      [...all, ...resolvedItems].filter(
        (it) => it.category === REMIND_CAT && !it.shareToUid
      ).length,
    [all, resolvedItems]
  );
  /** 「疑问」「链接」系统分类计数（2026-10-24 collector_af9d1079 固定项）。 */
  const questionCount = useMemo(
    () => [...all, ...resolvedItems].filter((it) => it.category === QUESTION_CAT).length,
    [all, resolvedItems]
  );
  const linkCount = useMemo(
    () => [...all, ...resolvedItems].filter((it) => it.category === LINK_CAT).length,
    [all, resolvedItems]
  );
  /** 「Agent 定时/循环」系统分类计数（2026-11-02 定时任务收纳分类）：活跃
   *  定时任务数（未解决未归档——循环任务常驻此口径，一次性完成后退出）。 */
  const scheduleCount = useMemo(
    () => all.filter((it) => it.category === SCHEDULE_CAT && !it.archived).length,
    [all]
  );
  /** 「探索」系统分类计数（2026-10-26 collector_9371ff4d 固定项）。 */
  const exploreCount = useMemo(
    () => [...all, ...resolvedItems].filter((it) => it.category === EXPLORE_CAT).length,
    [all, resolvedItems]
  );
  /** 「待办」系统分类计数（2026-10-26 collector_d082e4c7 固定项）：虚拟
   *  分类口径 = isTodoItem（task list ∪ metadata.todo）。**口径 = 待办视图
   *  实际渲染的卡片数**（所见即计数）：
   *   - 未解决未归档全量（`all`）；
   *   - 加上已完成分组里**真会显示**的那些（`resolvedItems` 过 reviewPendingOf）
   *     ——2026-10-30 collector_2e201564 用户实锤「包括已完成的我数 11，
   *     菜单显示 12」：早间 dpVnCbXW 的修法（只数未解决）多砍了一刀，而真正
   *     的虚高来自**待阅**——resolve 带 AI 备注未阅的条目在已完成分组里被
   *     reviewPendingOf 滤掉（进 Agent 视图待阅区），旧公式却照样数进菜单，
   *     于是恒多出「看不见的那几条」。用户明确要连已完成一起数、且数字必须
   *     对得上卡片。
   *   - 已解决数据源是分页窗口（与已完成分组同一份数据），窗口没扩时数字
   *     与视图卡片同步口径——绝不出现「菜单比看得见的多」的错位。 */
  const todoCatCount = useMemo(
    // 2026-10-31 collector_649945ca：待办菜单计数切 personalTodoOf（个人
    // 待办单点——agent 工作态条目的 task list 不算，待阅排除内含其中）
    () => all.filter(personalTodoOf).length + resolvedItems.filter(personalTodoOf).length,
    [all, resolvedItems]
  );
  /** 「决策」系统分类计数（2026-11-23 collector_21fe5580）：待决策数
   *  （pending 且未超时——lib/decision 的 openDecisionCount 单点；已答/
   *  超时的不催看，视图里降档展示）。 */
  const decisionCount = useMemo(() => openDecisionCount(all), [all]);
  /** 分类菜单开合（提升到此处：分类视图提示条上的文件夹图标也打开它，
   *  2026-10-06 fe387de3——展开当前分类的子类、折叠同类） */
  const sidebar = useLibrarySidebar();
  const [navMenu, setNavMenu] = useState(false);
  // ── ⌘O 快速进入分类（2026-12-13 collector_b32af797）：命令面板开关 +
  //    全局快捷键。toggle 优先于 modalVisible 让位判定（面板开着时 ⌘O 再按
  //    = 关面板——面板自身是 Dialog，开着期间 modalVisible 恒真，不先判会
  //    关不掉）；其他弹窗开着时不抢键（同 ⌘[/⌘] 的 Esc 归属规矩）。logo
  //    菜单开着时按 ⌘O 顺手收掉（面板接过「找分类」的活）。──
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !(e.key === "o" || e.key === "O")) return;
      e.preventDefault();
      if (paletteOpen) {
        setPaletteOpen(false); // 开着 → 关（toggle，不走 modalVisible 判定）
        return;
      }
      if (modalVisible()) return; // 别的弹窗开着 → 让位不抢
      setNavMenu(false);
      setPaletteOpen(true);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [paletteOpen]);
  // navMenu 打开锁列表滚动（原 TopBar 锁 body——容器化后 body 本就不滚，
  // 锁滚动容器才挡得住桌面滚轮；移动端由蒙层吃触摸，见 TopBar 注释）
  useEffect(() => {
    if (!navMenu) return;
    const el = mainScrollRef.current;
    if (!el) return;
    const { overflow } = el.style;
    el.style.overflow = "hidden";
    return () => {
      el.style.overflow = overflow;
    };
  }, [navMenu]);
  // 链接点击行为（云端偏好 linkClick，设置面板改）：默认 copy——点击复制、
  // ⌘/Ctrl + 点击打开；偏好可交换默认。触屏无修饰键恒打开（不读偏好）
  const [linkClick] = useLinkClick();
  // useCallback 固定引用（2026-11-06 collector_e1808196 分类页保存卡顿）：
  // 此函数进 cardActions useMemo deps——裸声明每渲染新引用 → cardActions
  // 每渲染重建 → 全列表卡片 memo 浅比较失效（保存一次 → 数十次连环 commit
  // × 每次全卡 + 关闭态弹层子树全量 re-render）。deps 只放真实语义依赖
  //（偏好/语言，稀有变化——变化时重建一轮正是原 cardActions 注释的预期）。
  const handleUrlClick = useCallback((url: string, mod = false) => {
    // 坏链接前缀防崩（2026-11-14 collector_5d8e5f4d「点附件报错」）：卡片
    // 链接行/附件行可能拿到 img-pending:（发送方上传队列标记）或 blob:
    // （本地一次性地址，重开必失效）——relayUrl 原样透传给 opener/剪贴板
    // 都无意义，打开必报错；按形态给可读提示
    if (url.startsWith("img-pending:")) {
      toast.info(t("main.attach.pendingHint"));
      return;
    }
    if (url.startsWith("blob:")) {
      toast.info(t("main.attach.deadHint"));
      return;
    }
    const wantOpen = isTouch ? true : mod ? linkClick !== "open" : linkClick === "open";
    if (wantOpen) {
      // 打开走 relayUrl（2026-10-25 附件）：文件存储 URL 在 realtimedb 域，
      // 中转开时手机不挂梯直连不通——显示/打开是使用链路，该改写；
      // 复制分支保持原始 URL（对外分享通用，不依赖中转服务器存活）
      openExternal(relayUrl(url));
      return;
    }
    // 修饰键提示（2026-10-08 用户需求）：复制的 toast 顺带教「按住 ⌘/Ctrl
    // 点击直接打开」——组合键行为不自明，链接行上又没地方写
    const modName = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";
    void navigator.clipboard
      ?.writeText(url)
      .then(() => toast.success(t("main.urlCopied", { mod: modName })))
      .catch(() => toast.error(t("actions.copyFail")));
    // t 随语言换引用（i18n useMemo([locale])）、linkClick 是偏好值
  }, [linkClick, t]);
  // 启动对齐：云端偏好 floatingBall → 本机 ball.flag（幂等写）。必须挂
  // Main：App 壳层挂 useSetting 会让密码门期间就建立 live query——无票
  // 空转 401 退避，表象就是「ticket 服务连不上」（gate 零请求是架构红线）
  const [ballPref] = useSetting<"on" | "off">("floatingBall", "off");
  useEffect(() => {
    if (!isAndroidApp) return;
    // ⚠️ 平时只写 on：useSetting 首帧是默认值 "off"（云端未拉回），全量对齐
    // 会把 external 的 on 覆写成 off——Service 1s 采样读到「明确 off」直接自杀
    //（重装/升级后「球不见了」的根因，0.1.56 真机+模拟器双实锤）。关球走
    // 勾选 handler 的显式写；云端 off 的跨端收敛交给下次开关操作。
    // **换号例外**（2026-10-27 collector_fa1ff936「以前账户的悬浮球还在」；
    // 2026-10-30 collector_15dec082 同病复发收口）：ball.flag 是 cacheDir 里
    // 的本机文件、不随账号走——切号后文件里是上一个账号的 on，新账号偏好
    // 不是 on 时必须显式收球，否则 Kotlin Service 照常显示上一账号的球。
    // 偏好行本身已按账号隔离（lib/setting-scope.ts）。判定信号两路：会话内
    // 换域的内存标记 sessionScopeSwitched() + 跨 reload 的切换广播旗
    // accountSwitchFlagFresh()——切换的固定收尾就是立即 reload，内存标记随
    // 之归零，只认它的话收球分支在 reload 后的新上下文里恒不成立（复发根因）。
    if (ballPref === "on") void setBallFlag(true);
    else if (sessionScopeSwitched() || accountSwitchFlagFresh())
      void setBallFlag(false);
    // 外观偏好（localStorage 本地）落 ball-appearance.json 供 Service 应用
    void setBallAppearance({ ...readBallLook(), preview: false }).catch(() => {});
  }, [ballPref]);
  // 键盘起子摘焦点口（实现在 QuickEntry；工具条删除/解决链手势链内 blur 防 IME）
  const kickBlurRef = useRef(() => {});

  // 进入选择模式 = 直接勾选卡片 checkbox（hover 浮现），无独立顶栏入口
  const selecting = selection.size > 0;
  const exitSelect = () => {
    setSelection(new Set());
    // 多选退出时归类浮窗一并关（2026-09-29 用户实锤：点 ✕ 收起工具条，
    // 浮窗和 scrim 还挂着）——浮窗的目标集来自选中集，选中清了它无意义
    setCategorizing(null);
  };

  // Esc：弹层开着 → 归弹窗自关（2026-10-29 collector_e3648482「弹窗开着按
  // 返回键，应该关闭弹窗，而不是直接回到收集库」——__collectorBack 派的 Esc
  // 是广播，搜索/多选/筛选都让位，modalVisible 的真显示判定见 lib/ui-events）；
  // 搜索激活 → 清空回首页（2026-10-14 用户需求「搜索时返回则清空搜索，
  // 光标不要留在搜索框」——Android 返回键经 __collectorBack 派 Esc 同路径）；
  // 其次退出多选；最后清待办/标签筛选回收集箱一般状态（2026-10-29
  // collector_b207a8a0 用户需求「待办或 tag 选中后按返回键，就回到收集箱的
  // 一般状态」——标记 data-back-close 在 Main 的 <main> 上，back 才吞得住）。
  // 清空后 blur 搜索框：WebView 里焦点留在 text input = IME 弹着不收（光标
  // 不要留在搜索框）
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (modalVisible()) return;
      if (searching) {
        clearQuery();
        (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      if (selecting) {
        exitSelect();
        return;
      }
      if (todoOnly) setTodoOnly(false);
      if (activeTags.length > 0) setActiveTags([]);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [selecting, searching, todoOnly, activeTags]);

  // 应用内新建快捷键（2026-09-27 用户需求，设置可自定义——settings
  // `newShortcut`，默认 n）：焦点不在输入区、无弹窗/多选时唤起新建弹窗
  const [newShortcut] = useNewShortcut();
  const newShortcutRef = useRef(newShortcut);
  newShortcutRef.current = newShortcut;
  useEffect(() => {
    if (isDesktop) return; // 桌面有 quick 全局快捷键（⌘Space），应用内新建快捷键仅 web
    const h = (e: KeyboardEvent) => {
      if (editing !== null || selecting || importOpen || archiveOpenView()) return;
      if (focusInInput()) return; // 打字优先（裸键 n 在输入中不触发）
      if (!matchShortcut(e, newShortcutRef.current)) return;
      e.preventDefault(); // ref 取最新（effect 不随视图重建）
      setEditing({ mode: "new", cat: newItemCat(viewCategoryRef.current) });
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, selecting, importOpen]);
  // ── 定位跳转统一入口 + 跳回原位（2026-10-24 collector_2d9452ea「新增
  //    条目快速定位会跳脱之前的上下文——要支持一键跳回之前浏览的位置，
  //    不论之前在哪里」）：跳转前把「视图 + 搜索/筛选 + 滚动位置」快照进
  //    单槽 store（连跳只认最近一次），右下角浮「跳回原位」钮（JumpBackPill，
  //    新建保存路径停 1 分钟、其余 6s 自然消——2026-11-04 collector_3a9c764f）。
  //    同视图已在顶且无搜索/筛选 = 无上下文可丢，不浮（新条目落顶部本来就
  //    是眼前位置）。两条定位路径共用：新增条目 onCreated + 到期横幅跳转
  //    （经 useAskFlow 注入）。──
  // 提醒过期分组的跳转预展开（collector_455edd58，过期分流见下方）：latest-ref
  // 壳——jumpToItem 在前引用本 ref，过期集/展开函数由下方分流计算每渲染注入
  const remindExpiredJumpRef = useRef<{ has: (id: string) => boolean; open: () => void }>({
    has: () => false,
    open: () => {},
  });
  const jumpToItem = (id: string, cat: string | null, sent = false, select = false, long = false) => {
    const y = mainScrollRef.current?.scrollTop ?? 0;
    const trivial =
      !viewArchive && !viewShared && !sent && !viewSent && viewCategory === cat && !query.trim() &&
      activeTags.length === 0 && !todoOnly && y < 200;
    if (!trivial) {
      // 同视图定位也记历史点（2026-11-04 collector_3a9c764f「新建保存定位
      // 后，头像右侧的那个历史切换也可以显示一下，方便切回」）：gotoView
      // 对 sameView 短路（无导航不记史），但定位把滚动位置拽走同样是
      // 「离开」——先把当前位置压栈，顶栏 ←/→（canNavBack）随之显示，
      // goBack 回到跳转前视图+滚动。跨视图跳转 gotoView 自然记栈，不走这。
      if (sent ? viewSent : !viewArchive && !viewShared && !viewSent && viewCategory === cat)
        pushPoint();
      offerJumpBack({
        viewArchive,
        viewShared,
        viewSent,
        viewCategory,
        query: queryInput,
        activeTags,
        todoOnly,
        resolvedOpen,
        scrollY: y,
        // 新建保存路径停 1 分钟（2026-11-04 collector_3a9c764f「待久一些
        // （1m）」）——刚存完常要继续看新内容，回程口留久些；到期横幅/
        // 转存查看等跳转维持 6s 短停
        ...(long ? { ttlMs: 60_000 } : {}),
      });
    }
    // 发送条目（@ 即发送落 shareToUid）落「我发送的」视图——收集箱已滤
    // 它们，落点错视图 = 定位锚点永远找不到（2026-10-28 collector_b1534ce7）
    if (sent) gotoSent();
    else gotoView(cat);
    // 跳转目标在提醒过期分组里（collector_455edd58）：分组折叠时卡片不挂载，
    // 定位锚永远找不到——先展开再定位（幂等，已展开不动）。⚠️ 横幅只在首页
    // 挂着，点击发起时提醒视图未激活、remindExpiredIds 是空集——has() 里有
    // 数据兜底（collector_0ca5382b）；过期分组只在提醒视图存在，跳别的分类
    // 不该误展开（cat gate）
    if (cat === REMIND_CAT && remindExpiredJumpRef.current.has(id))
      remindExpiredJumpRef.current.open();
    // 落选中态（collector_0ca5382b「从通知横幅那边点过来……要处于选中态」）：
    // 到期横幅点过来即选中目标卡片——ring + 勾选 + 顶部工具条（处理/归类/
    // 删除）就地可操作，Esc/✕ 退出。⚠️ 不能在 gotoView 前写（onLeave 会
    // exitSelect 清多选）；也不同步写——挂 scrollToItemFlash 的 onFound，
    // 卡片真渲染出来才进多选（待办口径滤出视图等场景不落「已选 1 无卡」
    // 的悬空选择态）
    scrollToItemFlash(id, select ? { onFound: () => setSelection(new Set([id])) } : undefined);
  };
  // 横幅跳转快照（2026-10-30 collector_cb7340cd「看还有没有缺乏跳回的地方」）：
  // 收件横幅 →「发给我的」、疑问横幅「查看全部」→ 疑问分类，与定位跳转同款
  // 拽走浏览位置——跳前同样快照。降噪口径：当前位置就在收集箱顶部且无搜索/
  // 筛选 = 无上下文可丢，不浮（返回键/Esc 本就能回，跳回钮冗余）
  const jumpAway = (fn: () => void) => {
    const y = mainScrollRef.current?.scrollTop ?? 0;
    const trivial =
      !viewArchive && !viewShared && !viewSent && viewCategory === null && !query.trim() &&
      activeTags.length === 0 && !todoOnly && y < 200;
    if (!trivial)
      offerJumpBack({
        viewArchive,
        viewShared,
        viewSent,
        viewCategory,
        query: queryInput,
        activeTags,
        todoOnly,
        resolvedOpen,
        scrollY: y,
      });
    fn();
  };
  // 跳回：还原视图/搜索/筛选/已处理展开，再恢复滚动（gotoView 的 onLeave
  // 先清一遍、同批 setState 后写覆盖——最终值以快照为准；多选态不还原）。
  // viewShared/viewSent 快照落地后恢复四视图互斥族全量（2026-10-30 前
  // 只认归档/分类，从「发给我的」跳走回不去原视图）
  const restoreJumpBack = (s: JumpBackSnap) => {
    // 整批包 transition（2026-11-04 切换提速）：goto 系内部的 transition
    // 嵌套同批执行；快照的搜索/筛选/展开还原若走紧急批，会先在旧视图上
    // 白渲一帧中间态再被 transition 帧覆盖——同批 commit 一次到位。
    startTransition(() => {
      if (s.viewArchive) gotoArchive();
      else if (s.viewShared) gotoShared();
      else if (s.viewSent) gotoSent();
      else gotoView(s.viewCategory);
      setQueryInput(s.query);
      setQuery(s.query);
      setActiveTags(s.activeTags);
      setTodoOnly(s.todoOnly);
      setResolvedOpen(s.resolvedOpen);
    });
    restoreScrollTop(s.scrollY, mainScrollRef.current);
  };
  // 归档/分类视图里不触发（先切回主页）——视图导航状态已上移至 useItems 前
  // （2026-10-14 归档订阅激活信号）；useViewNav 重复声明已删
  const ask = useAskFlow(
    all,
    resolvedItems,
    archived,
    setEditing,
    viewArchive,
    viewCategory,
    searching,
    viewShared,
    viewSent,
    // 横幅跳转经 jumpAway 包装（见上）：ask flow 内 gotoView/gotoShared 只被
    // 收件横幅（→发给我的）与疑问横幅「查看全部」（→疑问分类）消费——包
    // 一层先快照再切，两条横幅跳转即接入「跳回原位」（2026-10-30 collector_cb7340cd）
    (cat: string | null) => jumpAway(() => gotoView(cat)),
    () => jumpAway(gotoShared)
    // 到期横幅跳转实参已撤（2026-11-05 collector_deadf813）：点击改弹
    // 「条目内容+顺延」弹窗（RemindDueHost），不再跳转定位选中
  );

  // ── 点开分流（2026-10-25 collector_572a5f7d）：别人的条目（发给我的，
  //    含搜索全局池/待办浮窗命中）一律进全屏只读预览；其余走 ask.openItem
  //    （疑问进 Q&A、自己的进编辑弹窗）。卡片 onOpen / 待办浮窗
  //    两入口统一走这里。2026-10-30 collector_1868b343：我发出去的条目
  //    （isSentItem）**点开进编辑**（与普通自己的条目同语义，任何视图命中
  //    都一样——发件侧是自己的内容、常要改完重发）；发件端预览（收件人/
  //    时间/译文核对/撤回）降为已发送卡片动作行的显式「查看」动作
  //    （setSentPreviewId 只剩那一个入口）。2026-10-29 collector_ebd2b30f：
  //    Agent 写的条目（isAgentSource）同样查看为主——内容是 agent 的
  //    报告/交付（md），点开是想读，**不提供编辑入口**（2026-11-08
  //    collector_4157c11b「Agent 写的条目不需要编辑」）。 ──
  const openItem = (it: Item) => {
    if (isOthersItem(it)) {
      setSharedPreviewId(it.id);
      return;
    }
    if (isAgentSource(it.source)) {
      setAgentPreviewId(it.id);
      return;
    }
    ask.openItem(it);
  };

  // ── 待办浮窗点击条目（2026-10-19）：Rust open_todo_item 已唤回主窗，这里
  //    收 todo-open-item 事件按 id 找条目走 openItem（疑问进 Q&A、其余进
  //    编辑弹窗——与点卡片同语义）。latest-ref 壳（同 liveCard 协议）：数据
  //    每帧变而监听只挂一次。 ──
  const floatOpenRef = useRef<(id: string) => void>(() => {});
  floatOpenRef.current = (id) => {
    const it = [...all, ...resolvedItems, ...archived].find((x) => x.id === id);
    if (it) openItem(it);
  };
  useEffect(() => {
    if (!isDesktop) return;
    let un: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        un = await listen<string>("todo-open-item", (e) => floatOpenRef.current(e.payload));
      } catch {
        // 非 tauri 环境静默（web 版无浮窗）
      }
    })();
    return () => un?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 整合定制卡「我的原话」块点击（2026-11-10 collector_63987ff1）：原话条
  //    目被吸收进整合卡后，编辑入口保留在原话块——卡片组件不拿全量池，事件
  //    到这按 id 现查走 openItem（用户自己的条目 → 编辑弹窗）。latest-ref 壳
  //    同 todo-open-item（监听挂一次，回调每帧新鲜）。从预览弹窗内的原话块
  //    进来时先关 AgentPreview 再开编辑（弹窗单显——ReviewPreview onEdit 同款
  //    先例，不叠第二层 Dialog）。 ──
  useEffect(() => {
    const h = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (!id) return;
      setAgentPreviewId(null);
      floatOpenRef.current(id);
    };
    window.addEventListener(OPEN_SCHEDULE_ORIGIN_EVENT, h);
    return () => window.removeEventListener(OPEN_SCHEDULE_ORIGIN_EVENT, h);
  }, []);

  // ── Agent 回答浮窗点击「打开条目」（2026-11-04 collector_734fa2c5）：Rust
  //    open_agent_item 已唤回主窗，这里收 agent-open-item（payload = 浮窗
  //    快照 {id, item}）打开条目。⚠️ 问答条目被 agent 回写答案后随即 resolve，
  //    不在主窗任何视图/条件订阅里——**直开编辑弹窗**（setEditing 拿对象，
  //    弹窗内 agent-answer-block 渲染完整问答），优先用全集里的新鲜行、
  //    找不到用浮窗快照兜底；不走红/预览分流与滚动定位（同样找不到目标）。
  //    latest-ref 壳同 todo-open-item。 ──
  const agentOpenRef = useRef<(id: string, item?: Item) => void>(() => {});
  agentOpenRef.current = (id, item) => {
    const it = [...all, ...resolvedItems, ...archived].find((x) => x.id === id) ?? item;
    if (it) setEditing({ mode: "edit", item: it });
  };
  useEffect(() => {
    if (!isDesktop) return;
    let un: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        un = await listen<{ id?: string; item?: Item }>("agent-open-item", (e) => {
          if (typeof e.payload?.id === "string" && e.payload.id)
            agentOpenRef.current(e.payload.id, e.payload.item);
        });
      } catch {
        // 非 tauri 环境静默（web 版无浮窗）
      }
    })();
    return () => un?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 分类视图过滤（2026-09-28 用户定案：归类 = 收纳；2026-10-06 子类体系）：
  // 首页只显示未分类；分类视图显示该分类**及其后代子类**（文件夹语义——
  // 菜单计数同口径含后代，所见即计数）；归档视图照旧全量归档（分组维度与
  // 归档正交——归档视图里跨分类看全部）
  // 「待办」= 虚拟系统分类（2026-10-26 collector_d082e4c7）：不是存储值，
  // 视图内容由待办口径跨分类判定，与真实分类的路径匹配并列在同一个过滤
  // 函数里（tagCounts/已处理分组/搜索之外的各视图消费点天然同口径）。
  // 2026-10-31 collector_649945ca：切 personalTodoOf（个人待办单点）——
  // agent 工作态条目（已领取/待阅）的 task list 不再命中，待办
  // 视图只见用户自己的活（「部分工作态条目混入待办中」根治）
  const inView = (it: Item) =>
    viewCategory === null
      ? !it.category
      : viewCategory === TODO_CAT
        ? personalTodoOf(it)
        : // 「决策」= 虚拟分类（2026-11-23 collector_21fe5580）：cc 提问卡片
          // （metadata.decision，lib/decision 单点判定）跨分类成立，与待办
          // 同款并列在过滤函数里；回答不 resolve（卡片无完成语义，降档
          // 展示），行被用户手动 resolve 后随已完成分组走
          viewCategory === DECISION_CAT
          ? decisionOf(it) !== null
          : // 「提醒」= 系统提醒视图：已发送/派活条目不算「我的提醒」（2026-10-30
            // collector_9b609c7e——写侧发送已清分类归属，这里兜存量行；真实分类
            // 视图不隐藏已发送条目，唯独提醒分类是提醒系统的一部分）
            viewCategory === REMIND_CAT
            ? it.category === REMIND_CAT && !it.shareToUid
            : it.category === viewCategory ||
              (it.category ?? "").startsWith(viewCategory + "/");
  // 轻量索引行的同口径视图判定（2026-10-28 collector_9bede677）：投影行没有
  // body——「待办」虚拟分类要靠正文 task list 判定，那种视图计数回落到窗口
  // 口径（见下方 doneCount 的 TODO_CAT 分支），这里只管真实分类路径
  const inViewIndex = (it: { category?: string | null; shareToUid?: string | null }) =>
    viewCategory === null
      ? !it.category
      : viewCategory === TODO_CAT || viewCategory === DECISION_CAT
        ? false
        : // 提醒分类同 inView 的已发送排除口径（2026-10-30 collector_9b609c7e）
          viewCategory === REMIND_CAT
          ? it.category === REMIND_CAT && !it.shareToUid
          : it.category === viewCategory ||
            (it.category ?? "").startsWith(viewCategory + "/");

  //（tagCounts 已挪到 pool 定义之后——统计池 = 渲染池，见 1084 附近 items
  //  定义后的注释块；这里留着 inView/todoCount 等同域消费点）
  // 待办筛选计数（2026-10-18）：当前视图内的待办条目数（与 tagCounts 同口径
  // ——卡片渲染同款检测，非 task 条目早退便宜）。2026-10-26 collector_abce2c27
  // 起口径 = task list ∪ metadata.todo 标记；2026-10-31 collector_649945ca 切
  // personalTodoOf（个人待办单点）——badge 数的/筛的 = 待办视图显示的
  const todoCount = useMemo(
    () => all.filter(inView).filter(personalTodoOf).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, viewCategory]
  );
  // 已处理分组自己的标签统计（2026-09-27 用户需求：已处理区块内可按标签筛）
  const resolvedTagCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of resolvedItems.filter(inView)) for (const t of it.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedItems, viewCategory]);
  // 已完成分组滤前条目数（2026-10-27 collector_ed6b88a7「反复折叠展开后彻底
  // 消失」）：隐藏判断用它——resolvedFiltered 是待阅/标签筛选滤后的值，滤后
  // 空 ≠ 分组该消失；搜索/归档视图分组退场（已解决进主列表/归档视图），传 0。
  // 2026-10-28 起优先取全量索引（下方 resolvedRawCount），这里只留窗口口径
  // 给索引无帧时兜底。

  // 客户端过滤（q 全文全局 + tags AND 各区独立）——个人库量级；归档视图用 archived 列表
  // title/body 兜空串：脏行（如离线队列 update-upsert 打出的半行）title/body 可为
  // null，裸 toLowerCase 会把整个 <Main> 炸白屏（2026-09-29 实锤——展示层防御
  // 同 readSnapshot 口径，脏行不参与匹配但不再致命）
  const q = query.trim().toLowerCase();
  // 分词匹配（2026-10-30 collector_13b2acd4 用户需求「搜 Agent first 不仅要
  // 精确命中，还要模糊匹配、分词匹配」）：整串连续命中（精确）优先短路；
  // 未整串命中时按空白分词 **AND**——每个 token 各自在 title/body 出现即算
  // 命中（「Agent first」能搜到标题只含 Agent、正文含 first 的条目）。单
  // token / 中文无空格 query 走整串分支行为不变。
  const qTokens = qTokensOf(q);
  const matchQ = (it: Item) => {
    if (!q) return true;
    const title = (it.title ?? "").toLowerCase();
    const body = (it.body ?? "").toLowerCase();
    if (title.includes(q) || body.includes(q)) return true;
    // 条目 id 直达（2026-11-07 collector_f6c9647e「搜索支持搜索条目 id 快速
    // 定位」）：完整 id / 短段（collector_ 前缀可省）命中即出——AI 备注与
    // MCP 交付里拿到 id 贴进搜索框就能找到那条。区分度门：query 剥前缀后
    // ≥4 位才走 id 匹配，且只在 id 的随机段（剥 collector_ 前缀）里找——
    // 防 "coll" 这类短串把全体条目（id 都带 collector_ 前缀）全命中
    const idQ = q.replace(/^collector_?/, "");
    if (idQ.length >= 4) {
      const idTail = (it.id.startsWith("collector_") ? it.id.slice("collector_".length) : it.id).toLowerCase();
      if (idTail.includes(idQ)) return true;
    }
    return qTokens.length > 1 && qTokens.every((tk) => title.includes(tk) || body.includes(tk));
  };
  // 参数类型放宽到「只要有 tags」——已完成计数的轻量索引行（无 body/title 的
  // 投影行）也走同一个筛选口径（2026-10-28 collector_9bede677）
  const matchTags = (it: { tags?: string[] | null }, active: string[]) =>
    !active.length || active.every((t) => (it.tags ?? []).includes(t));
  // 发给我的（2026-10-25 多用户）：别人 @ 我的条目（单发 shareToUid=我 或
  // 群发 __team__；ownerUid 非我——自己发的团队条目不算「发给我的」）。行级
  // 权限已在服务端隔离（订阅只推我的行），这里纯客户端过滤。未读水位 2026-10-28
  // 起上云（settings 行 shareSeenAt——成员端经 useSetting 落自己的命名空间行
  // u:<uid>:shareSeenAt，跨端「一端看过其他端不再悬浮」；进入视图时烧毁——
  // 收件人无条目 update 权，水位只在自己的偏好行）——过滤/横幅/通知三处
  // 口径单点在 shared-banner.tsx 的 sharedInItems；2026-10-29
  // collector_1a33666e 起换 useSharedVisibleItems（2026-10-30 collector_jvgkrkik
  // 软删除→**隐藏**语义升级：隐藏的收件条目退出主列表/横幅/通知/翻译/搜索，
  // 收进视图底部「已隐藏」分组——默认折叠，展开可见、可一键恢复；集合跟账号
  // 跨端，发送者那边不动）
  // ── 协作视图（发给我的/已发送/已撤回）的 pool 基座（2026-11-03
  //    collector_4dc908e1「发给团队的两条条目去哪儿了」根治）：#1 未解决全集
  //    ＋已解决窗口——协作消息是收发记录不是任务，**resolve 不该把消息从
  //    收发视图蒸发**（事故形态：定时/循环能力公告被本项目会话当「领取
  //    遗留」正常 resolve 清账 → sentItems 只取 all（未解决）→ 已发送视图
  //    整个消失，用户以为发送丢了）。两池按 resolved 语义互斥（use-items
  //    保证），直接拼接无重复；已解决窗口外的老条目受分页窗口限制与
  //    「已完成」区同款（只加载必要的部分），未解决/归档未解决条目不受影响。 ──
  const collabAll = useMemo(() => [...all, ...resolvedItems], [all, resolvedItems]);
  const sharedItems = useSharedVisibleItems(collabAll);
  // 隐藏集合本体（搜索全局池同滤用；集合里只有收件消息 id，自己的条目不受影响）
  const sharedHiddenIds = useSharedHidden();
  // 直接删除集合（2026-11-07 collector_d3eef70a）：搜索全局池同滤——删除的
  // 收件消息在全局搜索里也不再出现（hidden 同口径，比已隐藏分组更彻底）
  const sharedRemovedIds = useSharedRemoved();
  // 已隐藏收件集（视图底部「已隐藏」分组的数据源；默认折叠不占视线）
  const sharedHiddenItems = useSharedHiddenItems(collabAll);
  // 菜单「发给我的」入口计数 = 收件总量（含已隐藏——全隐起来时入口不能消失，
  // 否则「已隐藏」分组没有入口可回；未读徽标仍只数可见条目）
  const sharedEntryCount = sharedItems.length + sharedHiddenItems.length;
  // 分组内容同受当前搜索/标签筛选（搜索态查看已隐藏消息照常可筛）
  const sharedHiddenFiltered = sharedHiddenItems.filter(
    (it) => matchQ(it) && matchTags(it, activeTags)
  );
  const [sharedSeen] = useSetting<number>("shareSeenAt", LEGACY_SHARED_SEEN);
  // 本端乐观已读（2026-11-08 collector_10043d09「点了还是未读，UI 要即时
  // 变化」）：点开预览发起回执的瞬间即标——不等 POST 往返 + live 推送帧。
  // 未读计数（菜单徽标）与卡片 sharedReadState 都并入该通道，点开即时减。
  const sharedOptRead = useOptimisticSharedRead();
  // 未读 = 逐条口径（2026-11-05 collector_da60c1a4「没看的消息要能看到」）：
  // 没点开过（无回执）且晚于已读基线——单点 isSharedReadByMe。原「进视图烧
  // 水位 = 全部已读」已退役（烧了水位未读整批蒸发，逐条已读/未读标识、分组
  // 头未读计数、菜单红圈全都失去意义）；未读消退只剩点开预览回执一条路
  //（消息应用语义：没点开的一直挂着，A 端点开 B 端 live 跟随变已读）。
  const sharedUnread = sharedItems.filter(
    (it) => !isSharedReadByMe(it, myUid(), sharedSeen, sharedOptRead)
  ).length;
  // 已发送（2026-10-28 collector_b1534ce7 视图 + collector_1b50cca5 消息卡）：
  // 我发出去的条目（单发/群发、非 @agent 派活——那是任务流留在工作面）
  // ——「已发送」视图的数据面，口径单点 isSentItem（items/sent.ts——收集箱
  // 过滤/计数同源；Qgld3dEJ 首版的 shared-banner 版单点已并归此处）
  const sentItems = useMemo(() => collabAll.filter(isSentItem), [collabAll]);
  // 发件侧隐藏（2026-11-02 collector_c2a125f2「要支持隐藏，而不是删除」）
  // + 撤回落位（collector_f606093c「撤回的放已撤回折叠分组，不回收集箱」）
  // ——主列表只留可见的在发条目；隐藏的收底部「已隐藏」分组（视线收纳，
  // 对方不受影响）、撤回的（isRecalledSentItem：recalledAt 留档 + 原收件人
  // 非.agent）收底部「已撤回」分组（可一键重新发送）。菜单「已发送」入口
  // 计数维持 sentItems 总量（对称 sharedEntryCount 含隐藏——全隐/全撤回时
  // 入口不消失，分组才有入口可回）。
  const sentHiddenIds = useSentHidden();
  const sentVisibleItems = useMemo(
    () => sentItems.filter((it) => !sentHiddenIds.has(it.id)),
    [sentItems, sentHiddenIds]
  );
  const sentHiddenItems = useMemo(
    () => sentItems.filter((it) => sentHiddenIds.has(it.id)),
    [sentItems, sentHiddenIds]
  );
  // 分组内容同受当前搜索/标签筛选（搜索态查看已隐藏/已撤回消息照常可筛，
  // 对称 sharedHiddenFiltered）
  const sentHiddenFiltered = sentHiddenItems.filter(
    (it) => matchQ(it) && matchTags(it, activeTags)
  );
  // 公共收集箱（2026-11-14 collector_12346555 多收集箱；2026-11-20
  // collector_80ea40d8 频道化）：按主题共享的频道——全员开放频道人人可见，
  // 成员制频道仅创建者+成员（可见性过滤在 projectGroupsOf/canViewItem——
  // isOffInboxItem 已排除它们出首页，这里是「公共收集箱」视图的专属数据面）。
  // roster 订阅（useProjects）常驻暖缓存（右键推送菜单读 readProjectsCache）；
  // 条目池从 collabAll 滤 isProjectItem + canViewItem（圈外频道条目不进
  // 计数/搜索），搜索/标签筛选照常叠加。
  const { projects: rosterProjects, active: activeProjects } = useProjects();
  const projectItems = useMemo(
    () => collabAll.filter((it) => isProjectItem(it) && canViewItem(it, rosterProjects)),
    [collabAll, rosterProjects]
  );
  // 分组内容同受当前搜索/标签筛选（对称 sharedHiddenFiltered/sentHiddenFiltered）
  const projectFiltered = projectItems.filter(
    (it) => matchQ(it) && matchTags(it, activeTags)
  );
  // 组头「停用项目」确认（创建者/team 主）：停用 = 软归档（菜单/视图消失，
  // 条目保留）；动静大于单条，弹一次带范围的确认（sentHideGroup 同款先例）
  const projectArchiveConfirm = useCallback(
    async (project: Project, count: number) => {
      const ok = await confirmDialog({
        title: t("projects.archiveConfirmTitle", { name: project.name }),
        description: t("projects.archiveConfirmDesc", { n: count }),
        confirmText: t("projects.archiveBtn"),
      });
      if (ok) {
        setProjectArchived(project, true);
        toast.success(t("projects.archived", { name: project.name }));
      }
    },
    [t]
  );
  const recalledItems = useMemo(() => collabAll.filter(isRecalledSentItem), [collabAll]);
  const recalledFiltered = recalledItems.filter(
    (it) => matchQ(it) && matchTags(it, activeTags)
  );
  const hideSent = useHideSent();
  // 批量隐藏（2026-11-03 collector_2d96849a）：组级一键隐藏（组头 EyeOff，
  // 确认后整组收进「已隐藏」）与多选批量隐藏（SelectToolbar「隐藏」）共用
  const hideSentMany = useHideSentMany();
  const unhideSent = useUnhideSent();
  // 收件侧批量隐藏（2026-11-08 collector_6f769457「发给我的视图怎么条目
  // 无法选择了」）：「发给我的」视图接通多选后的批量动作 + 组级一键隐藏
  // 共用（hideSentMany 的收件对称面）
  const hideSharedMany = useHideSharedMany();
  // 已发送侧译文补全（2026-10-30 collector_2a9721a0）：存量/漏译的发送条目
  // 后台按收件人 lang 补 metadata.translations——收件人读到译文、发件卡亮
  // 译文标、预览核对区不再整块缺席（见 use-sent-translate.ts）
  useSentTranslate(sentVisibleItems);
  // Agent 代发行的「观看者翻译」（2026-11-09 collector_34ef273c「Agent 发给
  // 他的是英文，这没错。但有时候我也要看啊」）：agent 以我的身份建行（
  // ownerUid=我），内容常为收件人语言——我回头看对话时按**我的语言**补
  // translations[我的 uid]（ensureSharedTranslation 幂等全套复用：metadata/
  // 本地缓存/AI/跨端写回——share-tr-write 发送者写自己格已放行）。对话记
  // 录（ShareThreadDialog）agent 行译文主显消费它
  useAgentSentTranslate(sentVisibleItems);
  // 当前团队档案（2026-10-29 collector_2cafd643）：已发送视图团队组头的
  // 身份位（logo + 展示名）读这里——同步读 teams-cache（useDataBackfills
  // 挂载焐热 + 设置面板双路保鲜），null = 缓存未拉到（渲染层回落默认形态）。
  // useMemo 固定引用（2026-11-08 collector_fe804c0c）：裸调每渲染新对象会
  // 打穿 SentGroups 的 memo——团队切换走 location.reload（app-scope），
  // [viewSent] 作键安全
  const teamProfile = useMemo(
    () => (viewSent ? currentTeamProfile() : null),
    [viewSent]
  );
  // 发件端只读预览（同 sharedPreviewId 模式）：按 id live 现查，撤回发送
  //（不再是 sent 态）或删除时随数据自动关闭。2026-10-30 collector_1868b343
  // 起点开不再进预览（点卡片 = 编辑），setSentPreviewId 的唯一入口是
  // SentCard 动作行的显式「查看」
  const [sentPreviewId, setSentPreviewId] = useState<string | null>(null);
  const sentPreviewItem =
    sentPreviewId != null
      ? [...all, ...resolvedItems, ...archived].find((x) => x.id === sentPreviewId) ?? null
      : null;
  useEffect(() => {
    if (sentPreviewId != null && (!sentPreviewItem || !isSentItem(sentPreviewItem)))
      setSentPreviewId(null);
  }, [sentPreviewId, sentPreviewItem]);
  // 收件端全屏只读预览（2026-10-25 collector_572a5f7d）：别人的条目点开
  // 走全屏预览（译文优先/可切原文），不进编辑弹窗——按 id live 现查，
  // 行被撤回/删除时随数据自动关闭
  const [sharedPreviewId, setSharedPreviewId] = useState<string | null>(null);
  // 对话线程查看（2026-10-30 collector_10904915「我回复一个发送给我的条目
  // ……应该要绑到同一个会话里，然后要能方便查看整个对话过程」）：卡片「回复
  // 自 X」徽标/两个预览/已发送卡都经 openShareThread 事件（share-thread.ts）
  // 带 id 进来——这里从可见池（未解决 + 已解决 + 归档，链上节点可能已 resolve
  // 或归档）算出链根再开 ShareThreadDialog；到达时先关查看类预览弹窗（弹窗
  // 单显规矩：同一时刻只有一个弹窗）
  const [threadOpenId, setThreadOpenId] = useState<string | null>(null);
  // 线程弹窗的显式定位锚（2026-11-25 collector_b5414b59）：引用入口「回复自
  // X」点开带被引用条 id——弹窗打开直接定位到那条；null = 无显式锚，弹窗内
  // 走默认定位（未读 → 最后一条）。与 threadOpenId 成对清置。
  const [threadAnchorId, setThreadAnchorId] = useState<string | null>(null);
  // 重启/重装后恢复查看弹窗（2026-11-14 collector_85150d29）：只记查看类
  // （收件预览/已发送预览/对话记录），编辑弹窗不回放。恢复先于保存跑（数据
  // 就绪后一次性消费），之后弹窗开合才回写——否则启动首帧的全 null 会把
  // 待恢复状态先抹掉。
  const viewerRestoredRef = useRef(false);
  useEffect(() => {
    if (viewerRestoredRef.current || firstLoading) return;
    if (!all.length && !resolvedItems.length && !archived.length) return;
    viewerRestoredRef.current = true;
    const v = takeViewer(myUid());
    if (!v) return;
    const exists = [...all, ...resolvedItems, ...archived].some((x) => x.id === v.id);
    if (!exists) return;
    if (v.kind === "shared") setSharedPreviewId(v.id);
    else if (v.kind === "sent") setSentPreviewId(v.id);
    else setThreadOpenId(v.id);
  }, [firstLoading, all, resolvedItems, archived]);
  useEffect(() => {
    if (!viewerRestoredRef.current) return;
    saveViewer(
      sharedPreviewId
        ? { kind: "shared", id: sharedPreviewId }
        : sentPreviewId
          ? { kind: "sent", id: sentPreviewId }
          : threadOpenId
            ? { kind: "thread", id: threadOpenId }
            : null,
      myUid()
    );
  }, [sharedPreviewId, sentPreviewId, threadOpenId]);
  const threadPool = useMemo(
    () => [...all, ...resolvedItems, ...archived],
    [all, resolvedItems, archived]
  );
  const threadRoot = useMemo(() => {
    if (threadOpenId == null) return null;
    const byId = threadIndex(threadPool);
    const node = byId.get(threadOpenId);
    return node ? threadRootOf(node, byId) : threadOpenId;
  }, [threadOpenId, threadPool]);
  // 被回复条数（2026-10-30 collector_10904915 另一方向）：原始消息卡上的
  // 「N 条回复」入口数据源——从同一可见池反查 replyOf（链上节点可能已
  // resolve/归档，池子同口径）
  const replyCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of threadPool) {
      const ref = replyRefOf(it);
      if (ref) m.set(ref.id, (m.get(ref.id) ?? 0) + 1);
    }
    return m;
  }, [threadPool]);
  // 处理终态推导（2026-11-08 collector_5ebc340d 认领/进度可见）：我发出去的
  // 消息，线程上出现过**别人的**回复（链根相同的他人行）= 已处理。逐条预计算
  // 成布尔喂卡片/预览（组件不拿池子）；与 replyCounts 同池同生命周期（活数据，
  // 回复到达 live 翻转）。「处理中」中间态不在此——那是 metadata.shareProc
  // 落库值（gw 旁路写回，见 items/share-proc.ts），卡片直读元数据。
  // ⚠️ 2026-11-11 collector_519db411「为什么这个会话要显示已处理徽标」口径
  // 收紧：终态只在**进入过处理流程**（本行有 shareProc 落档——收件人「交给
  // Agent 处理」时写回）的线程上推导。此前「对方任意回复即已处理」把普通
  // 对话也点亮（我发给成员一句闲聊，对方回一句就亮绿色「已处理」，像系统
  // 替我确认任务完成）——状态机的主语是**处理方走 Agent 流程**，没进过
  // 流程的社交往返不该有「已处理」终态（对方回没回已由已读三态 + 「N 条
  // 回复」行表达）。落档在发送方原件上，单行判定即可，无需查全链。
  const sentProcDone = useMemo(() => {
    const byId = threadIndex(threadPool);
    const repliedRoots = new Set<string>();
    for (const it of threadPool) {
      if (!isOthersItem(it)) continue; // 自己的追问也是 replyOf 挂链，不算「对方回过」
      if (!replyRefOf(it)) continue;
      repliedRoots.add(threadRootOf(it, byId));
    }
    const done = new Map<string, boolean>();
    for (const it of threadPool) {
      if (isOthersItem(it)) continue;
      if (isSentItem(it) || isRecalledSentItem(it))
        done.set(it.id, repliedRoots.has(threadRootOf(it, byId)) && shareProcOf(it) != null);
    }
    return done;
  }, [threadPool]);
  // 收件侧处理终态推导（2026-11-09 collector_34ef273c「Agent 都已经自动回复
  // 了，预览窗内的横幅状态还是显示的处理中」）：SharedPreview 的「已交给
  // Agent 处理」横幅此前只看 metadata.shareProc 留档（claimed 恒亮）——
  // 回执到达后不退。推导口径与发送侧 sentProcDone 对称但按**收件视角**：
  // 线程上出现「我方的回复挂链」（ownerUid=我的行——owner 手动回复与 Agent
  // 自动回复都是：agent 以我的身份建行，isOthersItem 天然 mine）
  // = 处理有回执，横幅隐去（「已处理」终态不提示——回复本身就在对话里）
  const procRepliedRoots = useMemo(() => {
    const byId = threadIndex(threadPool);
    const roots = new Set<string>();
    for (const it of threadPool) {
      if (isOthersItem(it)) continue; // 发送者的追问不是处理回执
      if (!replyRefOf(it)) continue; // 不挂链的自己的普通条目无关
      roots.add(threadRootOf(it, byId));
    }
    return roots;
  }, [threadPool]);
  // 线程索引（procRepliedRoots 的查询伴生物）：收件侧处理状态逐卡/逐会话
  // 查链根（collector_7388d950）——一份 memo 共用，别在渲染回调里 O(n) 全池扫
  const threadById = useMemo(() => threadIndex(threadPool), [threadPool]);
  // 预览内会话切换序列（2026-11-11 collector_bbd8103d「预览弹窗底部中间
  // 显示左右切换按钮」）：当前预览条目所在对话的**本侧**可见条目 id（时间
  // 升序）——SharedPreview 只切对方发来的行（发给我的视角）、SentPreview
  // 只切我发出的行（已发送视角），与本侧视图的会话卡口径一致；已隐藏行
  // 不进序列（收起了就别把人再带过去），撤回行天然出局（isSentItem=false，
  // 切过去预览会被守卫 effect 立即关掉）
  const sharedNavIds = useMemo(() => {
    if (sharedPreviewId == null) return [];
    const cur = threadById.get(sharedPreviewId);
    if (!cur) return [];
    return threadEntriesOf(threadRootOf(cur, threadById), threadPool)
      .filter((it) => isOthersItem(it) && !sharedHiddenIds.has(it.id))
      .map((it) => it.id);
  }, [sharedPreviewId, threadPool, threadById, sharedHiddenIds]);
  const sentNavIds = useMemo(() => {
    if (sentPreviewId == null) return [];
    const cur = threadById.get(sentPreviewId);
    if (!cur) return [];
    return threadEntriesOf(threadRootOf(cur, threadById), threadPool)
      .filter((it) => isSentItem(it) && !sentHiddenIds.has(it.id))
      .map((it) => it.id);
  }, [sentPreviewId, threadPool, threadById, sentHiddenIds]);
  // 已隐藏分组瀑布流估算（2026-11-06 collector_15d27bc7「已隐藏的部分，也
  // 按用户分组吧」——分组渲染进了 SentHiddenSection，估算仍 Main 组装）：
  // 回复行是活数据（replyCounts），useCallback 固定引用防 Masonry 实测轮
  // 误判项集变化；徽标行退役（身份进组头），第三参不再恒真——tags 行由
  // 估算函数自判
  const sentHiddenEstimate = useCallback(
    (it: Item) => estimateSentCardHeight(it, sentHasReplyRow(it, replyCounts.get(it.id) ?? 0)),
    [replyCounts]
  );
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; anchorId?: string | null }>).detail;
      if (typeof d?.id !== "string" || !d.id) return;
      setSentPreviewId(null);
      setSharedPreviewId(null);
      setThreadOpenId(d.id);
      // 显式定位锚（collector_b5414b59 点「回复自 X」直入对话定位到 X）：
      // 引用入口带被引用条 id——清空态（会话卡头部等无锚入口）回落弹窗内
      // 默认定位（第一条未读 → 最后一条）
      setThreadAnchorId(typeof d?.anchorId === "string" && d.anchorId ? d.anchorId : null);
    };
    window.addEventListener(OPEN_THREAD_EVENT, h);
    return () => window.removeEventListener(OPEN_THREAD_EVENT, h);
  }, []);
  const sharedPreviewItem =
    sharedPreviewId != null
      ? [...all, ...resolvedItems, ...archived].find((x) => x.id === sharedPreviewId) ?? null
      : null;
  useEffect(() => {
    if (sharedPreviewId != null && !sharedPreviewItem) setSharedPreviewId(null);
  }, [sharedPreviewId, sharedPreviewItem]);
  // 转存「查看」跳转（2026-10-30 collector_9879f48b 补缺）：share.ts 模块级
  // toast action 够不到组件内的 jumpToItem，经 JUMP_ITEM_EVENT 直达
  // （ai-note-focus 同模式）；latest-ref 壳防每渲染重挂，顺手关收件预览弹窗
  // （从弹窗里转存的「查看」不被弹窗挡住定位目标）
  const jumpFnRef = useRef(jumpToItem);
  jumpFnRef.current = jumpToItem;
  const sharedPreviewCloseRef = useRef(() => {});
  sharedPreviewCloseRef.current = () => setSharedPreviewId(null);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; cat?: string | null; select?: boolean; sent?: boolean }>).detail;
      if (typeof d?.id !== "string" || !d.id) return;
      sharedPreviewCloseRef.current();
      // select（2026-11-07 collector_3d2e551b 通知「定位条目」）：跳转落
      // 选中态（到期横幅跳转同款）——通知→定位→就地控制一步到位；
      // sent（2026-11-08 collector_0a76a6c8 新建 toast「查看」action）：发送
      // 条目落「我发送的」视图（收集箱滤 shareToUid，错视图锚点找不到）
      jumpFnRef.current(d.id, d.cat ?? null, d.sent === true, d.select === true);
    };
    window.addEventListener(JUMP_ITEM_EVENT, h);
    return () => window.removeEventListener(JUMP_ITEM_EVENT, h);
  }, []);
  // ── 收件通知直达（2026-11-02 collector_d01f6aef 用户实锤「收到发我的
  //    消息通知，点击却不会自动跳转定位到对应的条目」）：SHARED_FOCUS_EVENT
  //    到达 → 打开目标条目的只读预览，**不切视图**（2026-11-20
  //    collector_701ab632 用户实锤「关闭横幅后就回到发给我的页了！不要切换
  //    页面，我都看到了，我要去那边干什么」——点开就是看这条内容，看完关
  //    弹窗留在原位；「发给我的」列表入口照旧：logo 菜单 / 多条未读横幅点
  //    击 / 更新横幅的列表跳转）。事件来源（NoticeFocusHost 同款分层）：
  //    Android MainActivity（PendingIntent extra focusShared）/ web
  //    Notification.onclick / 应用内收件横幅单条直达；桌面无回调维持点开
  //    回应用。冷启动点击常是 live init 在路上——400ms 拍轮询等数据
  //    （60s 上限，数据到即弹预览）；别的弹窗开着让位（弹窗单显）。直达
  //    不烧收件水位（2026-11-05 collector_da60c1a4 逐条已读模型：点开目标
  //    预览自然回执已读，其余没点开的保持未读——烧水位会把它们整批误标
  //    已读）。──
  const [sharedFocusId, setSharedFocusId] = useState<string | null>(null);
  // 直达时自动展开 diff（2026-11-02 collector_a656f14d 更新提示）：更新横幅/
  // 更新系统通知的点击带 diff:true——点它就是冲着「这次更新改了什么」来的，
  // 预览打开即展开变更对比（收件新到达通知不带，正文为主）
  const [sharedPreviewDiff, setSharedPreviewDiff] = useState(false);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ id?: unknown; diff?: unknown }>).detail;
      const id = d?.id;
      if (typeof id === "string" && id) {
        setSharedPreviewDiff(d?.diff === true);
        setSharedFocusId(id);
      }
    };
    window.addEventListener(SHARED_FOCUS_EVENT, h);
    return () => window.removeEventListener(SHARED_FOCUS_EVENT, h);
  }, []);
  // 调度拍（latest-ref 壳：数据与跳转函数每渲染更新，interval 闭包不滞留旧帧）。
  // 演进：2026-11-07 collector_679b6095 曾改两步「立刻切视图 + 等数据开预览」
  //（冷启动慢 init 下至少列表不落空）；2026-11-20 collector_701ab632 起
  // **只开预览不切视图**——等待期用户停在原页面（冷启动时 app 本就在加载
  // 首页，无「点击落空」感），数据一到预览即弹（60s 窗口——dev 实测 relay
  // 冷启动 init 可达 18s+，死线别在数据到达前打光）；弹窗仍等现有模态关闭
  //（modalVisible 让位，弹窗单显纪律）。
  const sharedFocusDeadlineRef = useRef(0);
  const sharedFocusTickRef = useRef<() => void>(() => {});
  sharedFocusTickRef.current = () => {
    if (!sharedFocusId) return;
    const target = outboxItemsRef.current.find((x) => x.id === sharedFocusId) ?? null;
    if (!target) {
      // 数据未到：deadline 内继续等（用户停在原页面，数据到即弹预览）
      if (Date.now() <= sharedFocusDeadlineRef.current) return;
      setSharedFocusId(null);
      return;
    }
    // 弹窗让位：现有模态关掉后再弹预览（期间目标一直在，等下一拍）
    if (modalVisible()) return;
    setSharedFocusId(null);
    // 目标出现但已不是收件条目（脏 extra/状态变化）——静默不弹（无视图
    // 可落，用户原位不动）
    if (isSharedInItem(target)) setSharedPreviewId(target.id);
  };
  useEffect(() => {
    if (!sharedFocusId) return;
    // 只等数据开预览，不切视图（collector_701ab632：看完关弹窗留在原位，
    // 原视图从未离开——⌘[ 历史栈不进「发给我的」，jumpAway 快照不需要）
    sharedFocusDeadlineRef.current = Date.now() + 60_000;
    const t = window.setInterval(() => sharedFocusTickRef.current(), 400);
    sharedFocusTickRef.current(); // 数据已到位时零延迟直达
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedFocusId]);
  // 收集箱：AI 建议置顶。2026-10-26 collector_abce2c27「转为待办 = 从收集箱
  // 隐藏」：metadata.todo 标记的条目不进收集箱 pool（只在待办 badge 筛选
  // 视图回来—— todoOnly 时不过滤，否则筛了个空气）；分类/归档/搜索视图不
  // 受影响（隐藏只管收集箱；搜索是全局的，藏起来的条目照样搜得到）。
  // 2026-10-26 collector_4c816491 用户需求「task list 条目也是待办，应该收到
  // 待办 Badge、不要放到收集箱」：过滤口径 todoOf → isTodoItem 并集——正文
  // task list 条目（Badge 本就数得到/筛得到）同「转为待办」标记一样退出
  // 收集箱，两个口径归一（Badge 筛到的 = 收集箱藏起来的，不再错位）。
  // 2026-10-28 collector_83a2dfd6 用户实锤「转为待办后怎么还在分类下」：
  // 真实分类视图同收集箱口径排除待办条目（见 pool 分类分支）——转为待办 =
  // 条目挪去待办视图，原分类不再占位（数据层 category 不动，取消待办即回
  // 原分类）；归档/搜索视图照旧全量（归档是收纳箱、搜索是全局兜底）。
  // 2026-10-26 collector_4bd33dae「外部通知收到通知横幅里」：通知条目
  // （lib/notice 的 noticeOf，路由 Agent 告警/恢复等）同口径退出收集箱
  // 列表——专属入口是顶部通知横幅（components/notice.tsx），分类/归档/
  // 搜索视图照常可见（通知样式卡片）。
  // 2026-10-28 collector_530cb8ce：收件条目（isSharedInItem）同口径退出收集箱
  // ——收到的内容不占收集箱位，横幅 →「发给我的」视图是唯一入口（同通知
  // 横幅模式；分类/归档/搜索视图照常可见）。
  // 2026-10-28 collector_b1534ce7/collector_1b50cca5：发送条目（isSentItem）
  // 同口径退出收集箱——发出去的内容不占收集箱位，「已发送」视图是专属入口
  //（同「发给我的」模式；分类/归档/搜索视图照常可见——数据还是自己的行）。
  const inboxPool = all
    .filter(inView)
    .filter((it) => !isOffInboxItem(it));

  // ── 定时任务配对（2026-11-10 collector_63987ff1「用户手写条目与路由登记
  //    的任务行互相关联，应该整合到一张卡片上显示」）：任务行
  //    metadata.scheduleOrigin ＝ 用户原话条目 id（POST /api/schedule 带
  //    originId 登记落键）。两张表：任务行 → 原话条目（renderCard 查好传入
  //    ItemCardView 换 ScheduleTaskBody 定制卡）；被吸收的原话条目 id 集
  //    （原话卡从列表退场——内容已进整合卡的原话块，点原话块可开原条目编辑）。
  //    原话不可见（删了/滤了）时任务行自动退化普通卡，原样保留 ──
  const scheduleOriginById = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of [...all, ...resolvedItems, ...archived]) {
      const origin = scheduleOriginOf(it.metadata);
      if (origin && origin !== it.id) m.set(it.id, origin);
    }
    return m;
    // 语义依赖（同 tagCounts 口径）：三池条目内容变才重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, resolvedItems, archived]);
  const originItemById = useMemo(() => {
    if (scheduleOriginById.size === 0) return new Map<string, Item>();
    const wanted = new Set(scheduleOriginById.values());
    const m = new Map<string, Item>();
    for (const it of [...all, ...resolvedItems, ...archived])
      if (wanted.has(it.id)) m.set(it.id, it);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleOriginById, all, resolvedItems, archived]);
  const scheduleAbsorbedIds = useMemo(() => {
    const s = new Set<string>();
    for (const origin of scheduleOriginById.values())
      if (originItemById.has(origin)) s.add(origin);
    return s;
  }, [scheduleOriginById, originItemById]);
  // 配对定时任务的来源条目（renderCard / AgentPreview 共用查表口径）
  const scheduleOriginOfItem = (it: Item): Item | null => {
    const origin = scheduleOriginById.get(it.id);
    return origin ? originItemById.get(origin) ?? null : null;
  };
  const pool = viewArchive
    ? archived
    : viewShared
      ? sharedItems
      : viewSent
        ? sentVisibleItems
        : viewCategory === null
        ? pendingFirst(todoOnly ? inboxPool : inboxPool.filter((it) => !isTodoItem(it) && !it.resolved))
        : // 待办/决策视图本体不能再滤（inView 本身就按各自口径判定）；真实分类
          // 视图排除待办条目（2026-10-28 collector_83a2dfd6，与收集箱同口径）
          viewCategory === TODO_CAT || viewCategory === DECISION_CAT
          ? all.filter(inView)
          : all.filter(inView).filter((it) => !isTodoItem(it) && !it.resolved);
  // ⚠️ 收集箱/真实分类瀑布流出口滤已解决（2026-11-28 用户实锤「收集箱还挂着
  // 5h 前的条目」——跨端 resolve 双份行修复 37aa9f0a 的残留缺口）：inView 首页
  // 口径只查 !category，resolved 全靠数据源保证；Android 桥（rtstore 持久缓存）
  // 的 #1（where resolved:false）行集对跨端 resolve 写会就地转 resolved:true
  // 而不按 where 移除，残留行经 all 的 live 覆盖层上屏（带「已完成」角标滞留
  // 收集箱，重启不自愈——rtstore 缓存持久）。已完成一律走 ResolvedSection
  // 分组，瀑布流出口统一滤除（与通知/待办/收发滤除同款出口收口哲学）；待办
  // （todoOnly）/决策视图维持现状（已完成待办在待办视图展示是既有口径）。
  // 搜索全局（2026-10-13 用户需求「不要局限于首页，任何分类和状态都行」）：
  // 有搜索词时 pool 换全库——未解决 + 已解决 + 归档跨分类混排（createdAt
  // 倒序，数据源本就排好），不限当前视图；卡片上分类名照常显示（来源可
  // 认），已解决/归档条目的动作按钮按状态分流（check 变撤销、归档变恢复）
  //（searching 定义在 useItems 前——搜索同时是已处理订阅的激活信号）
  const items = (searching ? [...all, ...resolvedItems, ...archived] : pool).filter((it) =>
    // 2026-10-31 collector_649945ca：待办筛选切 personalTodoOf——工作态条目
    // 不进筛选结果，回退形态自然是纯个人待办瀑布流（工作态条目不再「混入
    // 待办/收集箱」；与 inView TODO_CAT 同口径）
    matchQ(it) && matchTags(it, activeTags) && (!todoOnly || personalTodoOf(it))
  ).filter(
    (it) =>
      !sharedHiddenIds.has(it.id) &&
      !sharedRemovedIds.has(it.id) &&
      !sentHiddenIds.has(it.id)
  )
  // 配对原话条目退场（2026-11-10 collector_63987ff1）：被任务行
  // scheduleOrigin 吸收的原话不再单独占卡位（内容已进整合定制卡，点原话块
  // 可开原条目编辑）——items 是全部下游（看板/搜索分组/归档）的单一渲染池，
  // 在这滤一处全链一致
  .filter((it) => !scheduleAbsorbedIds.has(it.id));
  // viewShared 多选口径（2026-11-08 collector_6f769457）：当前渲染池滤回收件集
  //（非搜索 = sharedItems；搜索全局池混入的自己/普通条目不进多选面——全选/
  // 批量隐藏同用；量级几十条 per-render filter 可接受）
  const sharedSelectItems = items.filter(isSharedInItem);
  // 标签过滤条统计池 = 渲染池 pool（所见即所计，2026-11-02 collector_aeb6891c
  // 「收集箱明明只有一个 tag，chips 还是一大堆」根因收口）：此前在 all 上手拼
  // filter(inView) 链，比瀑布流渲染池（inboxPool 滤 notice/sharedIn/sent/
  // isTodoItem）少滤一层——待办/通知/收件/已发送条目早已退出收集箱瀑布流，
  // 它们的 tags 却仍进 chips（d0a07a6 只补了 claimed 一层，这批
  // 「退出收集箱显示」的条目照样漏）。基础池直接用 pool，瀑布流显示什么
  // chips 就统计什么——两套口径不再各自漂移（归档视图顺带修正：chips 从
  // 误统计未归档条目改为归档条目，与归档瀑布流所见一致）。搜索保持旧口径
  //（all 未解决 + inView）——既有行为不动。todoOnly 子集收口（collector_
  // s0kB2xZp）与 Agent 视图收起收窄（collector_da1dd60f）继续叠加。
  // ⚠️ deps 用语义依赖而非 pool 引用（pool 每渲染新建，引用当 deps 会让
  // memo 失效、TagFilterFold 以 counts 引用为 deps 的重测每渲染触发一轮）
  const tagCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of (searching ? all.filter(inView) : pool)
      .filter((it) => !todoOnly || personalTodoOf(it))
      .filter((it) => searching || !agentZonePlain || !claimedOf(it)))
      for (const t of it.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    all,
    archived,
    sharedItems,
    sentItems,
    viewArchive,
    viewShared,
    viewSent,
    viewCategory,
    todoOnly,
    agentZonePlain,
    searching,
  ]);
  // ── 提醒视图·过期分组（2026-10-31 collector_455edd58 用户需求「已经过期
  //    的就应该放到过期分组，默认折叠」）：dueAt 已过的未解决提醒条目从主
  //    瀑布流分出，收进底部「已过期」分组默认折叠（amber，计数恒显，折叠
  //    态本地记忆）——过期不是删除，条目仍可顺延/取消/处理。30s 自醒与
  //    RemindBanner 同拍（条目跨过到期时刻迁组；组员不变不重渲），进视图
  //    时刷新时钟（离开久了 remindNow 陈旧会误判组员）──
  const [remindNow, setRemindNow] = useState(() => Date.now());
  useEffect(() => {
    if (viewCategory !== REMIND_CAT) return;
    setRemindNow(Date.now());
    const t = setInterval(() => setRemindNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [viewCategory]);
  const remindExpiredActive =
    !viewArchive && !viewShared && !viewSent && viewCategory === REMIND_CAT && !searching;
  const remindExpired = useMemo(() => {
    if (!remindExpiredActive) return [] as Item[];
    return items
      .map((it) => ({ it, due: dueOf(it.metadata) }))
      // 已整体结束的提醒（expireAt 期限已过，2026-11-24 collector_0b862e37）
      // 不进「已过期」分组——过期分组是「拖过头待处理」，提醒完结是终态，
      // 留主瀑布流呈「已结束」badge（item-card reminderEnded 态）
      .filter((x) => x.due !== null && x.due.dueAt <= remindNow && !reminderEnded(x.it.metadata, remindNow))
      .map((x) => x.it);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remindExpiredActive, items, remindNow]);
  const remindExpiredIds = useMemo(
    () => new Set(remindExpired.map((it) => it.id)),
    [remindExpired]
  );
  const [remindExpiredCollapsed, toggleRemindExpired, openRemindExpired] = useCollapsedSet(
    collapseKey("remindExpired"),
    ["expired"]
  );
  remindExpiredJumpRef.current = {
    // ⚠️ remindExpiredIds 是视图激活态的计算（collector_0ca5382b 实锤根因）：
    // 横幅只挂首页，点击发起那一刻 viewCategory 还是 null → remindExpired 恒
    // 空集 → has() 恒 miss → 预展开从未生效，定位锚在折叠的过期分组里永远
    // 找不到。数据兜底：目标条目已过期就必落过期分组（分组计算同款 dueOf
    // 口径；进视图后 remindNow 即刷新，横幅列出的本就是过期条目）
    has: (id) => {
      if (remindExpiredIds.has(id)) return true;
      const due = dueOf(all.find((it) => it.id === id)?.metadata);
      return due !== null && due.dueAt <= Date.now();
    },
    open: () => openRemindExpired("expired"),
  };
  // ── 待办视图·今日执行分组（2026-11-05 collector_6c4110af 用户需求「待办
  //    支持今日执行分组吧，可以多选条目放到这个分组。另外，也要支持长按
  //    单个条目放到这个分组」）：组员 = metadata.todayAt 标记时刻仍在今天
  //    （lib/task-list isTodayExec 单点判定）。「待办视图」两条入口 = 顶栏
  //    待办 Badge 筛选（todoOnly）与 logo 菜单「待办」虚拟分类（TODO_CAT），
  //    组员从主瀑布流分出置顶成组（TaskZones 的 header 插槽——toolbar 之下、
  //    瀑布流之上）；加入入口 = 长按菜单/右键菜单（actions 的 setTodayExec）
  //    + 多选工具条批量（SelectToolbar「今日执行」，选中全在组内时翻转为
  //    移出）。30s 时钟随视图刷新（与提醒过期分组同拍）：盯着不动的页面跨过
  //    午夜，昨天的组员自然出组回瀑布流——「今日」不靠重进视图 ──
  const todayViewActive =
    !viewArchive && !viewShared && !viewSent && !searching && (todoOnly || viewCategory === TODO_CAT);
  const [todayNow, setTodayNow] = useState(() => Date.now());
  useEffect(() => {
    if (!todayViewActive) return;
    setTodayNow(Date.now());
    const t = setInterval(() => setTodayNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [todayViewActive]);
  const todayExecItems = useMemo(
    () => (todayViewActive ? items.filter((it) => isTodayExec(it, todayNow)) : []),
    // items 每渲染新建（渲染池直出），语义依赖同 tagCounts 口径
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayViewActive, items, todayNow]
  );
  const todayExecIds = useMemo(
    () => new Set(todayExecItems.map((it) => it.id)),
    [todayExecItems]
  );
  // ── 今日计划过期滚动分组（2026-11-22 collector_f256ab85 用户需求「归到
  //    今日执行的当天未完成，应该保留着，归到 "昨日未完成" 分组，如果还没
  //    完成，那就归到 "前日未完成"，以此类推」）：todayAt 标记天龄 ≥1 的条目
  //    按天龄分桶（虚拟分组，跨午夜随 30s 时钟整组自然下滚一位，无写路径
  //    维护）；渲染在今日执行之下、自建分组之上（TodayOverdueSection）。
  //    彻底出组 = 完成 / 用户「移出今日」删 todayAt；组员再「加入今日执行」
  //    即滚回今天（setTodayExec 现有语义）──
  const todayOverdueBuckets = useMemo(() => {
    if (!todayViewActive) return [] as { age: number; items: Item[] }[];
    const byAge = new Map<number, Item[]>();
    for (const it of items) {
      const age = todayExecAgeDays(it, todayNow);
      if (age == null || age < 1) continue;
      const arr = byAge.get(age);
      if (arr) arr.push(it);
      else byAge.set(age, [it]);
    }
    return [...byAge.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([age, its]) => ({ age, items: its }));
    // items 每渲染新建（渲染池直出），语义依赖同 todayExecItems 口径
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayViewActive, items, todayNow]);
  /** 今日计划体系内条目全集（今日 + 过期滚动）——主瀑布流排除口径：
   *  过期条目不再散回「其他待办」（collector_f256ab85「应该保留着」）。 */
  const todayPlanIds = useMemo(() => {
    const s = new Set(todayExecIds);
    for (const b of todayOverdueBuckets) for (const it of b.items) s.add(it.id);
    return s;
  }, [todayExecIds, todayOverdueBuckets]);

  // ── 待办视图·自建分组（2026-11-20 collector_4b5d5f73 用户需求「待办页
  //    这边允许新建分组，然后那个文件夹图标就改成归到某个分组」）：分组
  //    定义 = settings 行 todoGroups（useSetting 云端同步，个人偏好层）；
  //    组员 = metadata.todoGroup 命中（与「今日执行」互斥——今日优先，组员
  //    判定/互斥维护见 lib/todo-groups + actions setTodoGroup/setTodayExec）。
  //    渲染序 = 今日执行 → 自建分组（定义序）→ 其他待办分界 → 主瀑布流。
  //    解散滞留（dissolvedPending）：词表已删、区块尚渲染 350ms——退场动画
  //    窗口（TodoGroupSection useExitKeep 收拢淡出，不瞬消）──
  const [todoGroupsRaw, setTodoGroups] = useSetting<unknown>("todoGroups", []);
  const todoGroupDefs = useMemo(() => sanitizeTodoGroups(todoGroupsRaw), [todoGroupsRaw]);
  const [dissolvedPending, setDissolvedPending] = useState<TodoGroupDef[]>([]);
  const todoGroupDefsView = useMemo(() => {
    const ids = new Set(todoGroupDefs.map((d) => d.id));
    return [...todoGroupDefs, ...dissolvedPending.filter((d) => !ids.has(d.id))];
  }, [todoGroupDefs, dissolvedPending]);
  /** 分组选择浮窗开态（null = 关）：items 空数组 = 纯新建模式（「＋ 新建
   *  分组」入口）；anchor = 文件夹图标/ghost 行按钮。 */
  const [groupPicking, setGroupPicking] = useState<{
    items: Item[];
    anchor: HTMLElement | null;
  } | null>(null);
  /* 「其他待办」分界行折叠（2026-11-21 collector_7182f078「待办也打分组要能
   * 折叠，包括其他待办」）：标题行点击折叠主瀑布流（zoneItems），本地记忆
   * 默认展开（collapse-memory 单点，按团队 app 分域）。 */
  const [otherTodosCollapsed, toggleOtherTodos] = useCollapsedSet(
    collapseKey("otherTodos"),
    []
  );
  const otherTodosOpen = !otherTodosCollapsed.has("rest");

  const todoGroupBuckets = useMemo(
    // excludes 传今日计划全集（今日 + 过期滚动）：计划体系整体优先于自建
    // 分组（存量双归属兜底——写路径互斥见 setTodayExec 的 delete todoGroup）
    () => (todayViewActive ? bucketTodoGroups(items, todoGroupDefsView, todayPlanIds) : []),
    // items 每渲染新建（渲染池直出），语义依赖同 todayExecItems 口径
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayViewActive, items, todoGroupDefsView, todayPlanIds]
  );
  const todoGroupedIds = useMemo(() => {
    const s = new Set<string>();
    for (const b of todoGroupBuckets) for (const it of b.items) s.add(it.id);
    return s;
  }, [todoGroupBuckets]);
  const groupCounts = useMemo(
    () => new Map(todoGroupBuckets.map((b) => [b.def.id, b.items.length])),
    [todoGroupBuckets]
  );

  // 提醒视图的过期条目由下方「已过期」分组承接（collector_455edd58）；
  // 待办视图的今日计划条目（今日执行 + 过期滚动，collector_f256ab85）由
  // 上方分组承接（collector_6c4110af）；自建分组组员同样移出主瀑布流
  //（collector_4b5d5f73——分组即收纳位）
  const zoneItems = items
    .filter((it) => !remindExpiredIds.has(it.id))
    .filter((it) => !todayPlanIds.has(it.id))
    .filter((it) => !todoGroupedIds.has(it.id));
  /* 「其他待办」折叠可折叠性：待办视图且有剩余条目即显示分界行与折叠开关
   * ——常驻（2026-11-22 collector_deb0c827 用户实锤「待办页怎么没有今日待办
   * 和其他待办分组」）：此前还要求「今日/自建至少一组非空」，跨午夜今日
   * 出组 + 无自建组员时分界行跟着退场，整页变回纯列表——用户看到的分组
   * 骨架凭空消失被当功能坏了。分组骨架（今日常驻 + 其他待办界标）稳定
   * 存在，不随组员清空整体消失。 */
  const otherTodosFoldable = todayViewActive && zoneItems.length > 0;
  // 待阅池（2026-10-27 待阅体系，collector_7cc53735）：resolve 带 AI 备注
  //（agent 交付报告）且未标记已阅的条目——Agent 视图「待阅」分区/sheet
  // tab；只挂首页工作面（非搜索/归档/分类/共享视图，与看板同域）。数据源
  // resolvedItems：订阅未激活时是快照垫场近似（离线可见），zoneActive 激活
  // 后权威帧接管
  const reviewPending = useMemo(
    // 2026-10-31 collector_649945ca 用户需求「点击顶部待办 badge 筛选，不要
    // 显示待阅」：todoOnly 开着时待阅分区/sheet tab 一并退场——待办筛选看
    // 的是用户自己的活，Agent 交付报告（待阅）不掺和（连带 agentReviewOnly
    // 纯待阅横幅、吸顶 review 分区自然消失；zoneActivation 是单向门不受影响）
    () =>
      viewArchive || viewShared || viewSent || searching || todoOnly || viewCategory !== null
        ? []
        : resolvedItems.filter(reviewPendingOf),
    [viewArchive, viewShared, viewSent, searching, todoOnly, viewCategory, resolvedItems]
  );
  // agent 视图激活信号（上面 zoneActive 的回灌）：有领取（看板形态）或
  // 有待阅（纯待阅场景——垫场可判）即激活 resolved 订阅
  useEffect(() => {
    if (!zoneActive && (reviewPending.length > 0 || all.some(claimedOf))) setZoneActive(true);
  }, [zoneActive, reviewPending.length, all]);
  // 已处理分组：搜索全局生效（搜东西不该漏掉已解决），标签用自己的筛选态；
  // 全局搜索时已解决匹配项已进主列表（pool 全库），分组退场防重复
  // 已完成分组（2026-10-27 起改名，原「已处理」）：只收真完成——待阅条目
  //（resolve 带 AI 备注未阅）在 Agent 视图待阅区，标记完成后才进来
  const resolvedFiltered = viewArchive || searching
    ? []
    : resolvedItems.filter(inView).filter((it) => !reviewPendingOf(it)).filter((it) => matchQ(it) && matchTags(it, resolvedActiveTags));

  // ── 待阅/已完成计数（2026-10-28 collector_9bede677：全量 + 轻量，与卡片
  //    数据分离）——数字来自 useResolvedIndex 的投影订阅（全量已解决、无
  //    body/title），不再是「已加载了多少条」。#3 订阅窗口（PAGE/按需扩
  //    1000）只决定能渲染多少张卡，与计数无关。 ──
  // 待阅全量计数：与 reviewPending 同域（只首页工作面，分类/归档/共享/搜索/
  // 待办筛选视图的待阅区本就退场）
  const reviewCount = useMemo(
    () =>
      viewArchive || viewShared || viewSent || searching || todoOnly || viewCategory !== null
        ? 0 // 待阅区退场（与 reviewPending 同域）。todoOnly 同清（2026-11-01
            // collector_71a540a8 用户实锤「Agent 交付横幅点开为空」：A0NU7WV7
            // 只清了 reviewPending 漏了本计数——索引全量真值照挂 1，纯待阅
            // 横幅「Agent 交付 · N 条待阅」立着、blocks.review 却是空数组，
            // 点开 sheet 必空；归零后三计数全零横幅整体卸载）
        : indexFramed
          ? resolvedIndex.filter(reviewPendingOf).length
          : // 索引首帧未到（冷启动前几百 ms）：先用快照垫场的窗口值（离线也
            // 立即可见待阅区），权威帧到达即换成全量真值
            reviewPending.length,
    [indexFramed, viewArchive, viewShared, viewSent, searching, todoOnly, viewCategory, resolvedIndex, reviewPending.length]
  );
  // 已完成分组计数：与列表同口径（当前视图 + 已处理区标签筛选），但数字来自
  // 全量索引；搜索态分组退场（已解决进主列表）。TODO 虚拟分类要看正文
  //（投影行没有 body）→ 回落窗口口径。
  const idxView = useMemo(
    () => (viewArchive ? [] : resolvedIndex.filter(inViewIndex)),
    // inViewIndex 每渲染新建（随 viewCategory 变，闭包安全）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedIndex, viewCategory, viewArchive]
  );
  const doneCount = useMemo(() => {
    if (viewArchive || searching) return 0;
    if (!indexFramed || viewCategory === TODO_CAT) return resolvedFiltered.length;
    return idxView.filter((it) => !reviewPendingOf(it) && matchTags(it, resolvedActiveTags)).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewArchive, searching, indexFramed, viewCategory, idxView, resolvedFiltered, resolvedActiveTags]);
  // 分组是否该出现（滤前口径）：索引有帧时 = 视图内已解决总数（含待阅）
  const resolvedRawCount =
    viewArchive || searching
      ? 0
      : indexFramed && viewCategory !== TODO_CAT
        ? idxView.length
        : resolvedItems.filter(inView).length;

  // 「加载更早的已完成」按钮的出现条件（2026-10-30 collector_2e201564 用户
  // 实锤「这个待办分类下的已完成条目只有一条，展开还给我放一个加载更多，
  // 没有了还显示？」）：hasMore 是**全局窗口**口径（已解决订阅窗口被填满就
  // 为真），与当前视图无关——待办/分类视图里已完成只有 1 条时也照样挂按钮。
  // 现在按「当前视图确实还有没加载进来的已完成条目」判定（所见即可加）：
  //   - 待办虚拟分类：索引投影行没有 body（task list 判不了），标记型
  //     （metadata.todo）走索引全量 + 窗口内正文型补齐；
  //   - 首页/真实分类：doneCount 本就是索引全量真值；
  //   - 搜索：维持 hasMore（「加载更早的记录试试」是搜索的既有引导）；
  //   - 索引无帧（冷启动几百 ms）：回落旧行为（hasMore），不闪隐。
  const todoResolvedTotal = useMemo(() => {
    if (!indexFramed) return null;
    const marked = resolvedIndex.filter(
      (it) => it.metadata?.todo === true && !reviewPendingOf(it) && matchTags(it, resolvedActiveTags)
    ).length;
    const bodyOnly = resolvedItems.filter(
      (it) =>
        it.metadata?.todo !== true &&
        !reviewPendingOf(it) &&
        isTodoItem(it) &&
        matchTags(it, resolvedActiveTags)
    ).length;
    return marked + bodyOnly;
    // matchTags 每渲染新建（闭包安全）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indexFramed, resolvedIndex, resolvedItems, resolvedActiveTags]);
  const resolvedTotalForView =
    viewCategory === TODO_CAT ? todoResolvedTotal : indexFramed ? doneCount : null;
  // ── 已完成分组自动补窗与加载熔断（2026-10-31 collector_88cd4ad0 用户实锤
  //    「不就只有一个嘛，为什么还要我点击加载？展开就应该能看到」+ 点了
  //    报错死循环）──
  // 展开已完成且索引计数比窗口多出**小差量**（≤50，正常态 = 那几条排在
  // 200 窗口外的老条目）→ 自动 loadMore 一轮拉进来，所见即计数不用手点；
  // 大差量（首页几百条历史）保持显式按钮（历史翻页是主动作，与
  // resolvedFull 按需扩窗同哲学）。一轮后窗口无增长 → 熔断：陈旧投影帧/
  // WS 下行缺行等异常态下窗口永远追不上索引计数（realtimedb-ws-null-owner
  // 故障的下游症状），按钮隐藏 + 不再自动，防白点死循环；视图切换重置。
  const [loadExhausted, setLoadExhausted] = useState(false);
  const loadMarkRef = useRef<{ rendered: number; timer: number } | null>(null);
  const resolvedLenRef = useRef(0);
  resolvedLenRef.current = resolvedFiltered.length;
  const canLoadMoreRaw =
    hasMore &&
    (searching ||
      // 首页态（#1 窗口化，2026-11-23）：hasMore 的 #1 满窗分量直接出按钮——
      // 未解决条目无轻量计数索引可比对，宁多勿漏（点了无增长有熔断兜底）
      !resolvedOpen ||
      resolvedTotalForView === null ||
      resolvedFiltered.length < resolvedTotalForView);
  useEffect(() => {
    setLoadExhausted(false);
    if (loadMarkRef.current) window.clearTimeout(loadMarkRef.current.timer);
    loadMarkRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewCategory, viewArchive, viewShared, viewSent, searching]);
  // 增长即解除计时（正常拉到了——按钮按 canLoadMore 自然收敛）。增长标记
  // 按当前视图取数（2026-11-23 #1 窗口化）：首页态看 items（活跃条目进窗口），
  // 展开已完成后看 resolvedFiltered——标记口径错了会把成功拉到误判成熔断
  useEffect(() => {
    const m = loadMarkRef.current;
    if (m && (resolvedOpen ? resolvedFiltered.length : items.length) > m.rendered) {
      window.clearTimeout(m.timer);
      loadMarkRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedFiltered.length, items.length]);
  const autoLoadMore = () => {
    if (loadMarkRef.current) window.clearTimeout(loadMarkRef.current.timer);
    const timer = window.setTimeout(() => {
      // 帧已稳定（2.5s）窗口仍无增长 = 拉不到 → 熔断本视图
      const cur = resolvedOpen ? resolvedLenRef.current : items.length;
      if (cur === (loadMarkRef.current?.rendered ?? -1)) {
        setLoadExhausted(true);
        loadMarkRef.current = null;
      }
    }, 2500);
    loadMarkRef.current = { rendered: resolvedOpen ? resolvedFiltered.length : items.length, timer };
    loadMore();
  };
  const resolvedGap =
    resolvedTotalForView === null ? null : resolvedTotalForView - resolvedFiltered.length;
  useEffect(() => {
    // 只自动小差量；搜索视图维持显式引导（hasMore 无上界，自动会全量拉库）
    if (!resolvedOpen || searching || loadExhausted || !canLoadMoreRaw) return;
    if (resolvedGap === null || resolvedGap <= 0 || resolvedGap > 50) return;
    const t = window.setTimeout(autoLoadMore, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedOpen, searching, loadExhausted, canLoadMoreRaw, resolvedGap]);
  const canLoadMore = !loadExhausted && canLoadMoreRaw;

  const selectedItems = items.filter((it) => selection.has(it.id));
  const selectedItemsRef = useRef(selectedItems);
  selectedItemsRef.current = selectedItems;
  const canPushSelection = !viewArchive && !viewSent && !viewShared && !viewProjects &&
    viewCategory === null && selectedItems.length === selection.size &&
    selectedItems.every(canPushToProject);
  const allSelected = items.length > 0 && selectedItems.length === items.length;
  // 多选批量「今日执行」的双态判据（collector_6c4110af）：选中全在组内 →
  // SelectToolbar 按钮翻转为「移出今日」
  const todaySelAll =
    selectedItems.length > 0 && selectedItems.every((it) => isTodayExec(it, todayNow));

  // ── 卡片稳定回调（2026-10-14 列表渲染性能）：ItemCardSelectable 已 memo，
  //    回调 props 必须一份稳定引用贯穿渲染轮（per-item 闭包会让浅比较永远
  //    失败、全列表重渲——勾选/resolve 在 200 卡瀑布流上是秒级 long task，
  //    用户实锤「toast 出了卡片慢半拍」「勾选让所有条目跟着变动」）。
  //    latest-ref 壳：实现（ask.openItem/handleUrlClick 等源本身每渲染变）
  //    挂 ref，壳的引用永不变——卡片 memo 全效，未变卡片零重渲。
  //    已解决条目 badge 只读（dueAt 无提醒语义，不挂叉）的判断在壳内做。 ──
  const liveCard = useRef<{
    openItem: (it: Item) => void;
    categorize: (it: Item, el: HTMLElement) => void;
    imgMenuAt: (it: Item, src: string, x: number, y: number) => void;
    imgMenu: (e: React.MouseEvent, it: Item) => void;
    itemMenu: (e: React.MouseEvent, it: Item) => void;
    copy: (it: Item, withTags?: boolean) => void;
    dueDismiss: (it: Item) => void;
    toggleTask: (it: Item, line: number) => void;
    tagRemove: (it: Item, t: string) => void;
  }>(null!);
  liveCard.current = {
    openItem: (it) => openItem(it),
    categorize: (it, el) => setCategorizing({ items: [it], anchor: el }),
    imgMenuAt: (it, src, x, y) => showCardImageMenuAt(it, src, x, y),
    imgMenu: (e, it) => showCardImageMenu(e, it),
    itemMenu: (e, it) => openItemContextMenu(e, it),
    copy: (it, wt) => copyItem(it, wt),
    dueDismiss: (it) => dismissDue(it),
    toggleTask: (it, line) => toggleTaskLine(it, line),
    tagRemove: (it, t) => removeTagFromItem(it, t),
  };
  const cardActions = useMemo(
    () => ({
      onOpen: (it: Item) => liveCard.current.openItem(it),
      // 触屏长按操作菜单开关（2026-10-26 collector_abce2c27 去重后菜单不含
      // 归类——归类走卡片文件夹图标，onCategorize 恒开）
      longPressMenu: isTouch,
      onImageLongPress: isTouch ? (it: Item, x: number, y: number, src: string) => liveCard.current.imgMenuAt(it, src, x, y) : undefined,
      onCategorize: (it: Item, el: HTMLButtonElement) => liveCard.current.categorize(it, el),
      onImageClick: onCardImgClick,
      onImageContextMenu: (it: Item, e: React.MouseEvent) => liveCard.current.imgMenu(e, it),
      // 条目右键菜单（2026-10-14 db203a77：编辑/放回未评估/归档/已处理/复制）
      onItemContextMenu: (it: Item, e: React.MouseEvent) => liveCard.current.itemMenu(e, it),
      onUrlClick: handleUrlClick,
      onPathClick: openLocalPath,
      onCopy: (it: Item, wt?: boolean) => liveCard.current.copy(it, wt),
      onDueDismiss: (it: Item) => liveCard.current.dueDismiss(it),
      // 摘标签（2026-10-18 hover 卡片 tag 右侧叉号）
      onTagRemove: (it: Item, t: string) => liveCard.current.tagRemove(it, t),
      // 待办打钩（2026-10-17 用户需求「转待办后卡片直接打钩」）
      onToggleTask: (it: Item, line: number) => liveCard.current.toggleTask(it, line),
      onResolve: resolveItem,
      onReopen: reopenItem,
      onArchive: archiveItem,
      onRestore: restoreItem,
      onDelete: (it: Item) => void confirmAndDelete([it]),
      onToggle: (id: string) =>
        setSelection((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        }),
    }),
    // onCardImgClick/handleUrlClick 来自 hook/组件体（引用不稳）——变化时
    // 重建一轮可接受（网络图片查看器/链接偏好变化是稀有事件）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onCardImgClick, handleUrlClick]
  );
  // 「发给我的」视图动作集（2026-10-30 collector_deb184d9 一般卡片化）：
  // 收件只读——复制（译文态复制所见译文）/链接/路径照常，归类/归档/删除/
  // 解决等写动作不挂（别人的条目）；onOpen 直进 SharedPreview 只读预览
  //（点开即回执已读）。稳定引用同 cardActions 协议（memo 友好）；toggle
  // 是 ItemCardSelectable 必填 prop——主列表 2026-11-08 collector_6f769457
  // 起接通真多选（cardActions.onToggle），仅「已隐藏」分组保持 no-op
  //（收容区只做恢复/删除，不引入多选）。
  const sharedOpen = useCallback((it: { id: string }) => setSharedPreviewId(it.id), []);
  // 有回复的点开直接进对话记录（2026-11-11 collector_5aee1568「有回复的
  // 点开就要显示对话记录啊，没有的话，就可以显示预览嘛」）：发给我的视图
  // 有回复的点开**一律进单条预览**（2026-11-14 collector_3a79c908 用户定案
  // 「点条目应该弹这个条目的预览弹窗，点下边的『回复自』badge 才打开对话
  // 记录」——2026-11-11 collector_5aee1568 的「点开直接进对话」就此作废：
  // 对话入口收归显式徽标（卡片回复自 badge / 预览里的对话入口）。
  const sharedCardOpen = useCallback((it: { id: string }) => setSharedPreviewId(it.id), []);
  // 待阅卡点开直进查看预览（2026-11-08 collector_ade724fd）：稳定引用同款
  // 协议——ItemCardSelectable memo 不因 renderReviewCard 每渲染变而全量重渲
  const reviewPreviewOpen = useCallback((it: { id: string }) => setReviewPreviewId(it.id), []);
  const sharedCardCopy = useCallback(
    (it: Item, wt?: boolean) => liveCard.current.copy(it, wt),
    []
  );
  const sharedNoopToggle = useCallback((_id: string) => {}, []);
  // 收件/发送卡图片长按与右键菜单（2026-11-07 collector_d644013e「长按图片
  // 就要弹出操作菜单」）：只读菜单（复制图片/保存/复制链接，无移除——
  // actions.showSharedImageMenu*）；ItemCardSelectable 的手势层由此激活
  //（onImageLongPress 单独可挂，不需要条目菜单语境）
  const sharedImgLongPress = useCallback(
    (_it: Item, x: number, y: number, src: string) => showSharedImageMenuAt(src, x, y),
    []
  );
  const sharedImgContextMenu = useCallback(
    (_it: Item, e: React.MouseEvent) => showSharedImageMenu(e),
    []
  );
  // 会话卡（ThreadCard）图片长按＝SentCard 同签名（无 item 参数）——收件
  // 侧会话卡的行内首图手势（2026-11-08 collector_3ae5be5b）
  const sharedThreadImgLongPress = useCallback(
    (x: number, y: number, src: string) => showSharedImageMenuAt(src, x, y),
    []
  );
  // 已发送族消息卡（SentCard/CardSummary 签名——无 item 参数）
  const sentImgLongPress = useCallback(
    (x: number, y: number, src: string) => showSharedImageMenuAt(src, x, y),
    []
  );
  // ── 已发送视图动作集（memo 协议，2026-11-08 collector_fe804c0c「FAB 输入
  //    保存卡卡的 + 黑块」）：已发送分组 61 卡量级下，per-render 闭包 props
  //    会打穿 SentGroups/SentCard 的 memo——FAB 开 sheet（setEditing）/保存
  //    收尾（setEditing(null) + transact 乐观更新）每次 Main 重渲都全量重渲
  //    全部消息卡，真机实测保存一次 ~1.15s long task（帧洞 341ms = 黑块本体）。
  //    全部 useCallback 固定引用（liveCard latest-ref 壳借用 cardActions 同款
  //    通道；setter/导入函数恒稳定），与 sharedOpen/sharedCardCopy 同协议 ──
  // 点卡片 = 预览（collector_18e7b75b）
  const sentPreviewOpen = useCallback((it: { id: string }) => setSentPreviewId(it.id), []);
  // 动作行 Pencil = 显式编辑（走卡片打开通道——latest-ref 借 liveCard）
  const sentEditOpen = useCallback((it: Item) => liveCard.current.openItem(it), []);
  // 单卡撤回（recallShares 内置确认；2026-11-08 collector_80f3b47d 纠正
  // 误退役：撤回恢复）
  const sentRecallOne = useCallback((it: Item) => void recallShares([it]), []);
  // 单卡直接删除（2026-11-14 collector_9f9491f4「我发送的消息，允许直接删除」）：
  // 与多选删除同一条 confirmAndDelete（内置确认 + 创建者本人守卫）
  const sentDeleteOne = useCallback((it: Item) => void confirmAndDelete([it]), []);
  // 单卡隐藏：hideSent 本身 useCallback([t]) 稳定，直传即可（SentGroups
  // onHide 参数化签名收 id）
  // 线程弹窗
  const sentThreadOpen = useCallback((it: { id: string }) => setThreadOpenId(it.id), []);
  // 被回复条数（replyCounts 是 useMemo 产物，数据变化才换引用）
  const sentReplyCountOf = useCallback(
    (id: string) => replyCounts.get(id) ?? 0,
    [replyCounts]
  );
  // 处理终态逐条喂（sentProcDone 同为 useMemo 产物，见其定义处注释）
  const sentProcDoneOf = useCallback(
    (id: string) => sentProcDone.get(id) ?? false,
    [sentProcDone]
  );
  // 重新发送（「已撤回」分组的卡）
  const sentResend = useCallback((it: Item) => restoreShare(it), []);
  // 组级一键隐藏（确认弹窗内聚在此——见 SentGroups onHideGroup 注释）
  const sentHideGroup = useCallback(
    async (groupItems: Item[]) => {
      if (groupItems.length === 0) return;
      const ok = await confirmDialog({
        title: t("main.sentHideGroupConfirmTitle", { n: groupItems.length }),
        description: t("main.sentHideGroupConfirmDesc"),
        confirmText: t("main.sentHide"),
      });
      if (ok) hideSentMany(groupItems.map((it) => it.id));
    },
    [t, hideSentMany]
  );
  // 收件侧组级一键隐藏（2026-11-08 collector_6f769457「整组的那个隐藏功能
  // 怎么样？也没了？」——「发给我的」主列表组头 EyeOff，与已发送视图
  // sentHideGroup 对称）：一次收走该发送者整组、组随之消失——动静大于
  // 单卡隐藏，弹一次带范围的确认（同款先例）；隐藏非破坏（「已隐藏」
  // 分组可恢复 + toast 撤销整批兜底）
  const sharedHideGroup = useCallback(
    async (groupItems: Item[]) => {
      if (groupItems.length === 0) return;
      const ok = await confirmDialog({
        title: t("main.sharedHideGroupConfirmTitle", { n: groupItems.length }),
        description: t("main.sharedHideGroupConfirmDesc"),
        confirmText: t("main.sentHide"),
      });
      if (ok) hideSharedMany(groupItems.map((it) => it.id));
    },
    [t, hideSharedMany]
  );
  // 卡片渲染函数（搜索分组与看板两路共用）；卡片 props 逐项稳定（memo 协议
  // 见上），引用每渲染变只影响外层 map 重跑，不影响 ItemCardSelectable 浅比较
  //（任务量图标 showEffort 已随 effort 体系退役 2026-10-18）
  // ── 待办视图·分组/今日执行卡片动作（2026-11-20 collector_4b5d5f73）──
  // 稳定引用（ItemCardSelectable memo 协议同 cardActions——liveCard 壳不需要，
  // 这里只落 state/setter 与模块函数，天然稳定）
  const cardGroupAssign = useCallback((it: Item, el: HTMLButtonElement) => {
    setGroupPicking({ items: [it], anchor: el });
  }, []);
  const cardTodayToggle = useCallback((it: Item) => {
    setTodayExec([it], !isTodayExec(it));
  }, []);
  /** 新建分组（浮窗输入行）：重名归一到既有组（返回其 id）；名字非法返回
   *  null（浮窗不关）。词表乐观更新（useSetting），组 id 短随机。 */
  const createTodoGroup = useCallback(
    (name: string): string | null => {
      const nm = normalizeGroupName(name);
      if (!nm) return null;
      const exist = todoGroupDefs.find((d) => d.name === nm);
      if (exist) return exist.id;
      const def: TodoGroupDef = { id: newTodoGroupId(), name: nm, at: Date.now() };
      setTodoGroups((prev: unknown) => [...sanitizeTodoGroups(prev), def]);
      return def.id;
    },
    [todoGroupDefs, setTodoGroups]
  );
  /** 解散分组（区块右键 / 浮窗 X 同链）：确认 → 静默清组员键 + 删词表 +
   *  滞留 350ms 退场（TodoGroupSection 收拢淡出）。 */
  const dissolveTodoGroup = useCallback(
    (def: TodoGroupDef, n: number) => {
      void (async () => {
        const ok = await confirmDialog({
          title: t("board.groupDissolveTitle", { name: def.name }),
          description:
            n > 0 ? t("board.groupDissolveDesc", { n }) : t("board.groupDissolveDescEmpty"),
          confirmText: t("board.groupDissolve"),
        });
        if (!ok) return;
        clearTodoGroupSilently(items.filter((it) => todoGroupOf(it) === def.id));
        setTodoGroups((prev: unknown) => sanitizeTodoGroups(prev).filter((d) => d.id !== def.id));
        setDissolvedPending((prev) => (prev.some((d) => d.id === def.id) ? prev : [...prev, def]));
        window.setTimeout(
          () => setDissolvedPending((prev) => prev.filter((d) => d.id !== def.id)),
          350
        );
      })();
    },
    // items 每渲染新建（渲染池直出）；闭包读的是当帧视图池，解散动作瞬时
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, t, setTodoGroups]
  );
  const renderCard = (item: Item) => (
    <ItemCardSelectable
      key={item.id}
      {...cardActions}
      item={item}
      itemId={item.id}
      selected={selection.has(item.id)}
      selecting={selecting}
      // 配对定时任务（collector_63987ff1）：查到原话条目时正文换整合定制卡
      scheduleOrigin={scheduleOriginOfItem(item)}
      // 全局搜索（2026-10-13）：结果混排所有状态——已解决条目
      // check 变撤销、归档条目归档变恢复（与已处理/归档视图分流同款）
      onReopen={item.resolved ? cardActions.onReopen : undefined}
      // 发送物没有完成语义（2026-11-02 collector_824b642e「我发送的要已
      // 完成干啥」）：已发送条目在搜索全局池/分类视图仍以普通卡可见，
      // 「标记已完成」check 钮一并收口（Editor 已同口径，19194ca）
      onResolve={item.resolved || isSentItem(item) ? undefined : cardActions.onResolve}
      // 待办视图图标域（2026-11-23 collector_7277a13d「文件夹图标的行为恢复
      // 到以前的分类，新增一个分组图标承接待办分组」）：归类文件夹图标全视图
      // 恒挂（回到收集箱同款行为）；归组走独立 Layers 图标（仅待办视图）；
      // 今日执行一键钮（排「已完成」之前）。搜索态待办同挂今日执行钮 +
      // 「今日」标识（2026-11-23 collector_fe774c39：搜索结果待办组混着各处
      // 待办——今日的亮标可辨，其他时候的 hover 即可归入今日；口径与待办组
      // 分桶一致：未解决未归档的个人待办）
      onCategorize={cardActions.onCategorize}
      onTodoGroup={todayViewActive ? cardGroupAssign : undefined}
      onTodayExec={
        todayViewActive || (searching && !item.resolved && !item.archived && personalTodoOf(item))
          ? cardTodayToggle
          : undefined
      }
      todayMark={!!(searching && !item.resolved && !item.archived && personalTodoOf(item) && isTodayExec(item))}
      onArchive={item.archived ? undefined : cardActions.onArchive}
      onRestore={item.archived ? cardActions.onRestore : undefined}
    />
  );
  // 待阅卡片渲染（2026-10-27 待阅体系）：主操作 = 标记已完成（markReviewed
  // 写 metadata.reviewedAt 退出待阅）；不传 onResolve（条目已 resolved——
  // 再 resolve 无意义）与 onReopen（待阅条目不该被一键撤销回待处理，要
  // 撤销去编辑弹窗/已完成分组）。⚠️ 注释承诺过但代码没做（2026-11-08
  // collector_d75385ab 用户实锤「待阅条目里出现了撤回和恢复归档的图标」）：
  // {...cardActions} 把 onResolve/onReopen/onRestore 全带了进来——待阅卡
  // （resolved + 非 archived）上 Undo2「撤回」点了把已解决条目重开回工作面
  // 、ArchiveRestore「恢复归档」点了写 archived:false 幂等无效（UI 零反馈，
  // 用户反复点、每次无效写刷一条 opt-miss 日志）——三个动作显式置
  // undefined 收口（恢复归档去归档视图操作）。引用每渲染变同 renderCard
  // （外层 map 重跑可接受，ItemCardSelectable memo 不受影响）。
  // 2026-11-08 collector_ade724fd「点击直接查看预览即可」：onOpen 覆写为
  // reviewPreviewOpen（稳定引用，memo 协议同 cardActions）——待阅卡点开直进
  // ReviewPreview 查看预览（备注置顶全文可读），编辑降为预览里的显式动作；
  // 桌面 ReviewZone 与移动 AgentBanner 待阅 tab 同走本渲染函数，一处覆写两
  // 端生效
  const renderReviewCard = (item: Item) => (
    <ItemCardSelectable
      key={item.id}
      {...cardActions}
      item={item}
      itemId={item.id}
      selected={selection.has(item.id)}
      selecting={selecting}
      onOpen={reviewPreviewOpen}
      onMarkReviewed={markReviewed}
      onArchive={item.archived ? undefined : cardActions.onArchive}
      onResolve={undefined}
      onReopen={undefined}
      onRestore={undefined}
    />
  );
  // 移除标签（2026-10-18 hover 筛选徽章叉号）：全库摘 tag + 清两区筛选态
  // 残留（tag 没了但 active 里挂着，「清除」按钮会误判）。数据源 = 订阅
  // 全集（all+resolved+archived 合并去重）——live 真相，readSnapshot 副本
  // 低频写会漏新条目（tag-actions 注释同）
  const removeTag = (t: string) => {
    removeTagEverywhere(t, [...all, ...resolvedItems, ...archived]);
    setActiveTags((prev) => prev.filter((x) => x !== t));
    setResolvedActiveTags((prev) => prev.filter((x) => x !== t));
  };
  // 标签过滤条（搜索分组与看板两路共用的 toolbar 插槽）。todo 传进
  // TagFilterBar 而不是由 TaskZones 追加在 toolbar 尾（2026-10-22 用户实锤
  // 「待办筛选 badge 没和 tags 对齐」——追加位在「清除」之后，badge 被
  // 挤到行尾；TagFilterBar 内部恒序 chips→待办→清除，与归档视图同构）。
  // 搜索激活/分类视图不带（待办筛选是收集箱首页的入口语义）。
  // ⚠️ 没有待办条目就不显示 badge（2026-10-27 collector_8f3ee776 用户实锤
  //    「待办 Badge 不要常显，只有确实有待办条目才需要显示」）：此前只在
  //    viewCategory===null 时恒传，空库/无待办的账户首页也常挂一个 0 计数
  //    的 badge。todoOnly 开着时即使计数归零也要留着——否则用户没法把筛选
  //    关回去。
  // ⚠️ useMemo 稳定引用（2026-10-24）：TagFilterFold 的重测 effect 以
  // [counts, active, todo] 为 deps——裸对象每渲染一新引用会让每次 Main
  // 重渲都触发一轮全量重测（启动期 live 推送连发时尤甚）
  // 开启待办筛选时清掉「待办条目中不存在」的 tag 选择（2026-10-30
  // collector_45ed9aa0 同族）：tagCounts 只统计待办条目的 tags——不在集合
  // 里的 activeTags 在 chips 上不可见，留着就是一条隐藏的空筛选条件（开
  // 筛选瞬间列表筛空的困惑源）。只在 todoOnly 翻开那一刻清算一次（deps
  // 单值）；开着期间 live 推送让某 tag 掉出集合的边角不追清（「清除」可兜底）
  useEffect(() => {
    if (!todoOnly) return;
    const todoTags = new Set(
      all.filter(inView).filter(personalTodoOf).flatMap((it) => it.tags ?? [])
    );
    setActiveTags((prev) => prev.filter((t) => todoTags.has(t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todoOnly]);
  // Agent 视图收起时同款清算（2026-11-02 collector_da1dd60f，collector_
  // s0kB2xZp 同族）：tagCounts 已收窄到收集箱可见条目——还选着的 tag 若掉出
  // 收窄集合，chips 上不可见、留着就是一条隐藏的空筛选条件（收起瞬间列表
  // 突然变少的困惑源）。只在翻转那一刻清算一次（deps 单值）；开着期间
  // live 推送让某 tag 掉出集合的边角不追清（「清除」可兜底）
  useEffect(() => {
    if (!agentZonePlain) return;
    // 口径与 tagCounts 同池（pool 渲染池 + 收起收窄——2026-11-02 collector_
    // 66ts6gMj：all.filter(inView) 链含待办/通知/收件/已发送条目的 tags，
    // 清算集合比 chips 宽，掉出 chips 的选中 tag 可能漏清）
    const visibleTags = new Set(
      pool
        .filter((it) => !claimedOf(it))
        .flatMap((it) => it.tags ?? [])
    );
    setActiveTags((prev) => prev.filter((t) => visibleTags.has(t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentZonePlain]);
  // ⚠️ 2026-11-21 collector_7182f078「移除待办 badge，放到 logo 菜单底部的
  //    某个地方」：待办筛选 badge 从 tags 行整体退役（原 tagTodo 对象不再
  //    构造/传入）——入口收敛到 logo 菜单底部系统分类「待办」项（恒显，见
  //    TopBar）与桌面顶栏快捷图标。todoOnly 状态保留给视图历史栈恢复/清除键
  //    等既有链路。
  const tagToolbar = (
    <TagFilterBar
      counts={tagCounts}
      active={activeTags}
      onToggle={(t) =>
        setActiveTags(
          activeTags.includes(t) ? activeTags.filter((x) => x !== t) : [...activeTags, t]
        )
      }
      onClear={() => setActiveTags([])}
      onRemove={removeTag}
    />
  );

  // 加载更早的已处理条目（2026-10-14 订阅分工重构后只剩这一个分页位）：
  // 待处理/归档已全量常驻，分页只在已处理订阅（首次展开/搜索激活）——按钮
  // 跟着进 ResolvedSection 内部（用户需求「加载更多离已处理标题近一点」，
  // 主列表尾部那个已删）。搜索是已加载集内匹配——无结果且已处理还有未
  // 加载的更早条目时，文案顺势变成引导。
  // 出现条件见上方 canLoadMore（2026-10-30 collector_2e201564：不再只看全局
  // 窗口 hasMore，当前视图没有更多匹配的已完成条目就不出按钮）。
  const loadMoreRow = canLoadMore && (
    <div className="flex justify-center pt-5">
      <button
        type="button"
        onClick={autoLoadMore}
        className="library-load-more"
      >
        {searching && items.length === 0
          ? t("main.loadMore.none")
          : t("main.loadMore.resolved", { n: resolvedItems.length })}
      </button>
    </div>
  );

  return (
    // flex 链（COL_FLEX 注释）。壳层 h-dvh 定高（容器化，见 mainScrollRef 注释）：
    // header 流内在上、滚动容器 flex-1 在下——滚动条只画在 header 下方
    <div className="flex h-dvh flex-col">
      {/* admin 代理会话横幅（2026-11-08 调试入口）：本窗以成员身份跑时
          常驻顶部明示（谁的身份/剩余时间/退出）——绝不无声冒充 */}
      <ImpBanner />
      {/* 只读分享身份常驻横幅（2026-11-20）：说明「输入只存本机、不影响对方」，
          票过期现场提示重新输入授权码 */}
      <ReadonlyBanner />
      {/* 应用内灵动岛（2026-10-29）：notice 到达顶部胶囊滑下，fixed 浮层 */}
      <NoticePopup />
      {/* @collector 问答消费面（2026-11-04 collector_87ecdde3；同日
          collector_734fa2c5 改浮窗、collector_f2116d56 移动端适配）：桌面 =
          屏幕右上角独立置顶小窗（#/agent-float，todo-float 同款——主窗只挂
          watcher 自动 spawn/抑制）；移动端（isMobileUX：Android/iOS app，
          2026-10-22 设备形态定案口径）**完全不出现**——手机上右上角 fixed
          浮层遮挡窄屏内容，答案回写条目本身可看（无浮层 = 功能上线前的
          基线形态）；桌面 Web 浏览器 = 主窗内右上角 fixed 浮层。打开条目一律
          **直开编辑弹窗**（弹窗内 agent-answer-block 本就渲染完整问答）——
          问答条目被 agent resolve 后不在主窗任何视图/条件订阅里，openItem
          的预览分流（setAgentPreviewId/setSharedPreviewId 按 id 全集重找）与
          jumpToItem 的滚动定位都永远找不到目标＝点了没用 */}
      {isDesktop ? (
        <AgentFloatWatcher />
      ) : isMobileUX ? null : (
        <AgentChatPop onOpenItem={(it) => setEditing({ mode: "edit", item: it })} />
      )}
      {/* AI 备注直达弹窗宿主（2026-10-29 collector_dc6ef891）：「待决策」
          通知点击 → 任何视图就地弹对应条目的 AI 备注弹窗（上下文零改动，
          关闭即回原状）；全集同 outbox 口径 */}
      {/* 系统通知直达宿主（2026-10-31 collector_a52230c1「点击通知栏通知
          进应用后并没有打开系统通知弹窗」）：notice 到达提醒（Android 原生
          通知的 focusNotice extra / web 通知 onclick）→ 单条直达弹窗或通知
          中心；冷启动等数据（live init 路上），超时回落通知中心 */}
      <NoticeFocusHost items={outboxItemsRef.current} />
      <div className="collector-workspace">
      <TopBar
        sidebar={sidebar}
        viewArchive={viewArchive}
        viewCategory={viewCategory}
        viewShared={viewShared}
        viewSent={viewSent}
        sharedUnread={sharedUnread}
        sharedCount={sharedEntryCount}
        viewProjects={viewProjects}
        gotoProjects={gotoProjects}
        projectsCount={projectItems.length}
        projectsRosterCount={activeProjects.length}
        sentCount={sentItems.length}
        menuCategories={menuCategories}
        catCounts={catCounts}
        catPendingCounts={catPendingCounts}
        archivedCount={archived.length}
        unassignedCount={unassignedCount}
        remindCount={remindCount}
        questionCount={questionCount}
        scheduleCount={scheduleCount}
        linkCount={linkCount}
        exploreCount={exploreCount}
        todoCatCount={todoCatCount}
        decisionCount={decisionCount}
        noticeUnread={ask.noticeUnread}
        noticeIndicator={<NoticeBanner items={all} />}
        unassignedTotal={unassignedTotal}
        inboxEntryVisible={inboxEntryVisible}
        offline={offline}
        stale={stale}
        queryInput={queryInput}
        onImeComposing={setImeComposing}
        onClearQuery={clearQuery}
        upd={upd}
        navMenu={navMenu}
        onNavMenuChange={setNavMenu}
        gotoArchive={gotoArchive}
    canNavBack={canNavBack}
    canNavForward={canNavForward}
    onNavBack={navBack}
    onNavForward={navForward}
        gotoShared={gotoShared}
        gotoSent={gotoSent}
        gotoView={gotoView}
        onQueryInput={setQueryInput}
        onOpenDiag={() => setDiagOpen(true)}
        onImport={() => setImportOpen(true)}
        onNew={() => setEditing({ mode: "new", cat: newItemCat(viewCategory) })}
        onUpdateFound={() => {
          setDiagOpen(false);
          setUpdOpen(true);
        }}
        onEditCategory={setEditingCat}
        markManualThemeToggle={markManualThemeToggle}
      />

      {/* 滚动容器（见 mainScrollRef 注释）：overscroll-none 防滚动链把
          橡皮筋/回弹传到壳层；overflow-x-clip 同 #app 的 ICB 防撑爆口径
          （长不可断内容裁掉、不出横向滚动条）。弹层（Dialog/Sheet/FAB 均
          fixed/portal）留在容器外 */}
      <div
        ref={mainScrollRef}
        data-main-scroll
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-clip overscroll-none"
      >
      {/* 待办/标签筛选也算「返回键可退」的视图态（2026-10-29
          collector_b207a8a0 用户需求「待办或 tag 选中后按返回键，就回到
          收集箱的一般状态」）：标记在主容器上而不是下方首页分支——空池
          （筛选筛空）时走 EmptyState 分支，标记挂在那里就丢了。Esc 消费在
          Main 的 Esc 处理（清筛选）与 useViewNav（清视图）。 */}
      <main
        data-back-close={activeTags.length > 0 || todoOnly ? "" : undefined}
        className="workspace-width flex flex-1 flex-col pt-2 pb-6"
      >
        {selecting && (
          <SelectToolbar
            count={selection.size}
            // 全选口径按当前视图（2026-10-29 已发送视图多选）：已发送 = 本视图
            // 的可见在发集（sentVisibleItems——隐藏的收进分组另有恢复钮，items
            // 是全集会选进不可见条目）；其余视图维持原口径
            allSelected={
              viewSent
                ? sentVisibleItems.length > 0 &&
                  sentVisibleItems.every((it) => selection.has(it.id))
                : viewShared
                  ? sharedSelectItems.length > 0 &&
                    sharedSelectItems.every((it) => selection.has(it.id))
                  : allSelected
            }
            onToggleAll={() => {
              if (viewSent) {
                const ids = sentVisibleItems.map((it) => it.id);
                setSelection((prev) => {
                  const all = ids.length > 0 && ids.every((id) => prev.has(id));
                  if (all) {
                    const next = new Set(prev);
                    ids.forEach((id) => next.delete(id));
                    return next;
                  }
                  return new Set([...prev, ...ids]);
                });
                return;
              }
              if (viewShared) {
                // 全选口径同已发送视图（本视图可见集）：搜索全局池混入的
                // 自己/普通条目不进收件多选面（SharedGroups 滤回同款）
                const ids = sharedSelectItems.map((it) => it.id);
                setSelection((prev) => {
                  const all = ids.length > 0 && ids.every((id) => prev.has(id));
                  if (all) {
                    const next = new Set(prev);
                    ids.forEach((id) => next.delete(id));
                    return next;
                  }
                  return new Set([...prev, ...ids]);
                });
                return;
              }
              setSelection(allSelected ? new Set() : new Set(items.map((it) => it.id)));
            }}
            /* 消息流场景（已发送/发给我的）：只留批量隐藏动作——「解决/归类」
               是条目工作流动作，不套在消息流上（2026-11-08 collector_6f769457
               起「发给我的」多选接通，与已发送视图对称收口） */
            recallOnly={viewSent || viewShared}
            onResolve={
              viewSent || viewShared ? undefined : () => {
                    // 发送物没有完成语义（2026-11-02 collector_824b642e）：
                    // 批量「处理」滤出已发送条目（搜索全局池会选进来）——
                    // 已发送侧的批量动作是撤回，不是完成
                    const todo = selectedItems.filter((it) => !isSentItem(it));
                    if (todo.length > 0) resolveItems(todo);
                    kickBlurRef.current(); // 同删除：手势链内摘焦点防 IME
                    exitSelect();
                  }
            }
            onCategorize={
              viewSent || viewShared ? undefined : (anchor) => setCategorizing({ items: selectedItems, anchor })
            }
            /* 批量复制（2026-11-14 用户需求「多选复制」）：勾什么复制什么
               （只读无损，搜索全局池混入的已发送条目也照复制——toast 条数
               与勾选一致不困惑）；复制后不退出多选（可能还要接着删除/归类）。
               消息视图（recallOnly）同挂——复制所见内容是内容动作非消息动作 */
            onCopy={
              selectedItems.length > 0 ? () => copyItemsBatch(selectedItems) : undefined
            }
            /* 批量「复制并完成」（2026-11-14 用户追加）：复制在前、批量
               resolve 在后（滤已发送同批量「已解决」——发送物没有完成
               语义），收尾同款：摘焦点防 IME + 退出多选 */
            onCopyResolve={
              viewSent || viewShared ? undefined : () => {
                const todo = selectedItems.filter((it) => !isSentItem(it));
                if (todo.length === 0) return;
                copyItemsBatch(todo);
                resolveItems(todo);
                kickBlurRef.current();
                exitSelect();
              }
            }
            onPushToInbox={canPushSelection ? (anchor) => {
              openProjectPushMenu(() => selectedItemsRef.current, anchor, () => {
                kickBlurRef.current();
                exitSelect();
              });
            } : undefined}
            /* 批量「发项目」（2026-11-14 用户需求「多选条目一并发给某个项目
               处理」+「本地 agent」「立即处理」）：本地项目名单菜单（搜索 +
               计数置顶 + 折叠，share.ts openProjectDispatchMenu）→ 所选合成
               一份任务书派 Mac 本机项目会话。门 = 仅桌面 + owner
               （localProjectMentionsEnabled——@<项目名> 同款）；消息视图
               （已发送/发给我的）不挂。搜索全局池混入的已发送条目滤出派发面
               （同批量「处理」滤法——发送物没有派活语义）。确认派发瞬间收尾
               （乐观更新 2026-11-14 collector_7f4a1819）：摘焦点防 IME + 退出
               多选——条目离箱由 dispatchProjectBatch 的乐观写当场驱动，不等
               HTTP；派发失败回滚后条目回收集箱可重选。 */
            onDispatchProject={
              viewSent || viewShared || !localProjectMentionsEnabled()
                ? undefined
                : (anchor) => {
                    const todo = selectedItems.filter((it) => !isSentItem(it));
                    if (todo.length === 0) return;
                    void openProjectDispatchMenu(todo, anchor, () => {
                      kickBlurRef.current(); // 同删除链：手势链内摘焦点防 IME
                      exitSelect();
                    });
                  }
            }
            /* 批量加入/移出「今日执行」（2026-11-05 collector_6c4110af 用户
               需求「可以多选条目放到这个分组」）：只在待办视图挂（分组属于
               待办视图，收集箱/归档等场景的多选是条目工作流动作，不掺每日
               计划）；双态——选中全在组内时按钮翻转为移出（todayAll）。
               收尾同删除/处理链：摘焦点防 IME + 退出多选（组员移动可见） */
            onToday={
              todayViewActive
                ? () => {
                    if (selectedItems.length === 0) return;
                    setTodayExec(selectedItems, !todaySelAll);
                    kickBlurRef.current();
                    exitSelect();
                  }
                : undefined
            }
            todayAll={todaySelAll}
            /* 已发送视图的主动作 = 批量撤回（2026-10-30 collector_20476c75
               「只需要撤回，不需要删除」——多选删除退役）：确认内置于
               recallShares；所选滤回 sent 集（搜索全局池混入的别人/普通
               条目不该被误收回）。撤回成功收尾同删除链：摘焦点防 IME +
               退出选择模式（勾选集合里的条目已全部离开已发送视图）。
               2026-11-08 collector_80f3b47d 纠正：撤回恢复；同日
               collector_6f769457 最终定案删除亦恢复（非消息视图） */
            onRecall={
              viewSent
                ? async () => {
                    const sent = selectedItems.filter(isSentItem);
                    if (await recallShares(sent)) {
                      kickBlurRef.current();
                      exitSelect();
                    }
                  }
                : undefined
            }
            /* 多选批量隐藏（2026-11-03 collector_2d96849a「也要支持多选
               隐藏」）：勾选即意图明确，不弹确认——toast 撤销整批兜底
               （hideSentMany/hideSharedMany 内置）；收尾同撤回：摘焦点防
               IME + 退出选择（所选已全部离开主列表进「已隐藏」分组）。
               2026-11-08 collector_6f769457 起「发给我的」多选接通：批量
               隐藏是收件侧唯一多选动作（隐藏非破坏、可恢复，直接删除不
               进批量面——误勾代价不对等） */
            onHide={
              viewSent
                ? () => {
                    const sent = selectedItems.filter(isSentItem);
                    if (sent.length === 0) return;
                    hideSentMany(sent.map((it) => it.id));
                    kickBlurRef.current();
                    exitSelect();
                  }
                : viewShared
                  ? () => {
                      const shared = selectedItems.filter(isSharedInItem);
                      if (shared.length === 0) return;
                      hideSharedMany(shared.map((it) => it.id));
                      kickBlurRef.current();
                      exitSelect();
                    }
                  : undefined
            }
            onDelete={
              viewSent || viewShared
                ? undefined
                : async () => {
              if (await confirmAndDelete(selectedItems)) {
                // 手势链内摘焦点：确认弹窗关闭 + 工具条卸载会让焦点回落，
                // 踢到常驻的键盘起子隐藏 input（size-0 text input 被视为
                // 可聚焦）——同链 focus text input = Android 拉起 IME
                //（2026-09-27 真机复现「多选删除后键盘弹出」）
                kickBlurRef.current();
                exitSelect();
              }
                  }
            }
            onExit={exitSelect}
          />
        )}
        {/* 系统健康横幅（router 停滞或关闭）：全局显示，不受视图 gate
            （2026-11-13 用户定案「横幅通知是全局性的，无论是在首页，还是在
            分类页，都要显示」——此前整块跟其余横幅一起被首页 gate 收走，
            分类页系统告警不可见）；排在其余首页横幅上方，排序不变 */}
        {ask.noticeBanner}
        {ask.banner}

        {/* 标签过滤（彩色色环；TagFilterBar 组件）——主路径经 TaskZones 的
            toolbar 插槽渲染在视图切换按钮组**下边**（2026-10-13 用户定序）；
            归档视图不走 TaskZones，原位自渲染 */}
        {viewArchive && (
          <TagFilterBar
            counts={tagCounts}
            active={activeTags}
            onToggle={(t) =>
              setActiveTags(
                activeTags.includes(t) ? activeTags.filter((x) => x !== t) : [...activeTags, t]
              )
            }
            onClear={() => setActiveTags([])}
            onRemove={removeTag}
            className={cn("mb-6", selecting && "mt-2")}
          />
        )}

        {/* ⚠️ todoCount 守卫（2026-10-26 collector_abce2c27）：收集箱条目
            全被「转为待办」藏起来时不能落整页空态——空态分支不挂 TaskZones，
            待办 badge 一起消失 = 藏起来的条目无处可回（死胡同）。留一行
            CardGrid 空文案 + 顶部 badge，点 badge 即见 */}
        {/* 首屏加载态（2026-10-27 collector_44373477）：本地一行都没有 + 还没
            权威帧（新账号首登/新装设备/弱网）→ 骨架，而不是「还没有内容」的空
            态（那会被读成「本账号没数据」）。6s 兜底：连不上又没本地数据时
            退回空态 + 顶栏离线徽标，比转不完的骨架诚实 */}
        {firstLoading && !skeletonExpired && !searching ? (
          <FirstLoadSkeleton />
        ) : subError && items.length === 0 && !searching && !viewProjects ? (
          // 订阅级错误（2026-11-24 collector_f095002a）：查询被服务端拒绝且
          // 无本地数据——显示「该查询拉取失败」，不能落「账号没数据」空态
          // 或一片空白（crate 已保证连接与写路径照常）。
          <QueryErrorState error={subError} />
        ) : items.length === 0 &&
        !searching &&
        // 决策视图不落整页空态（2026-11-23 collector_21fe5580）：EmptyState
        // 的「分类空了——归类进来」对决策视图是误导（决策卡由 cc hook 登记，
        // 不是归类收纳），让它走到 DecisionView 自己的空态（hint 行 + 专属文案）
        viewCategory !== DECISION_CAT &&
        // viewProjects 不进本守卫（2026-11-16 collector_91e1b333）：公共项目
        // 视图自带创建入口（新建项目 + 直加条目），空态显示视图本体（「还没
        // 有公共项目」+ 新建钮）才是正确形态；且其数据面是 projects roster
        // 与 items 总量无关——items 全空 ≠ 没有公共项目（有桶 0 条也该显示）
        !viewProjects &&
        // 全隐起来的收件条目不能落整页空态——「已隐藏」分组还在下面（同
        // todoCount 守卫思路：藏起来的东西必须有回来的路）
        !(viewShared && sharedHiddenItems.length > 0) &&
        (viewArchive || viewShared || viewSent || resolvedFiltered.length === 0) &&
        // 仅收集箱受「转为待办」隐藏影响：全藏起来时留工具栏（badge 可点回）
        (viewArchive || viewShared || viewSent || todoCount === 0) ? (
          <EmptyState
            viewArchive={viewArchive}
            viewShared={viewShared}
            viewSent={viewSent}
            viewCategory={viewCategory}
            onBackHome={() => gotoView(null)}
            onNew={() => setEditing({ mode: "new", cat: newItemCat(viewCategory) })}
          />
        ) : viewShared ? (
          // 底部让位 FAB（2026-10-30 collector_96553e45「右下的 fab 压住第二
          // 个条目的右下部分，按钮无法点击」）：首页/分类视图靠 ResolvedSection
          // 的 pb 让位，本分支（与已发送同病）此前零让位——最后一卡右下角
          // 正好落进移动端 FAB（size-14 + bottom-6 ≈ 顶到 80px）底下，条目少
          // 时一屏出头、滚到底也露不出来。同款 4rem 让位（main py-6 24px +
          // 64px = 88px > FAB 顶，留 8px 呼吸）；桌面 sm: 撤销（无 FAB）
          <div
            data-back-close
            className="pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0"
          >
            {/* 发给我的视图提示条（2026-10-25 多用户）——logo 菜单返回首页。
                图标 = 带圈右下箭头（collector_ce231ffa 定方向 + collector_7d574c3a
                加圆圈）——与 logo 菜单「发给我的」入口图标同源（视图身份标识
                统一；收集箱 Inbox 是落库语义不混用） */}
            <p className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
              <CircleArrowOutDownRight className="size-3.5" />
              {t("main.sharedHint", { n: sharedItems.length })}
            </p>
            {/* 按发送者分组 + 可折叠（2026-10-30 collector_ea44b5b5「发给我的
                也按用户分组吧，可折叠」——与已发送视图 SentGroups 对称）：
                组头 = 发送者头像 + 展示名 + 计数 + chevron（点击收拢/展开，
                收拢态本地记忆），每组内保留一般卡片瀑布流（collector_deb184d9
                「改换一般卡片样式」的形态不动——卡壳/标题摘要体系与收集箱
                同构）；组头已表达发送者身份，卡上的「来自 X」徽标抑制
                （suppressSharedBadge）。动作面收件只读 = 转存（extraActions）+
                复制/链接/路径查看，点开进 SharedPreview 只读预览（点开即回执
                已读——对方能看到，share-read.ts）。内容译文优先（U2P0AVBK
                「翻译完成立即替换显示」保留）：有真译文时喂伪 item（译文
                作 body），一般卡片口径自然切首行标题/剩余摘要。
                图片点击放大（2026-10-30 collector_f04c7763「有图片，应该
                允许点击放大查看」）：与收集箱卡同款 onCardImgClick 委托
                （useImageViewer 全屏预览）——首版一般卡片化时漏传。 */}
            <SharedGroups
              items={items}
              onHideGroup={sharedHideGroup}
              /* 会话卡（2026-11-08 collector_3ae5be5b「同一个会话多个回复的，
                 全部组合到一起显示，以会话为单位」）：同链根多条合成一张卡，
                 行点击进该条 SharedPreview（已读/隐藏/删除动作在预览里） */
              renderThread={(threadItems) => (
                <ThreadCard
                  items={threadItems}
                  displayOf={sharedDisplayOf}
                  onThread={(it) => setThreadOpenId(it.id)}
                  onOpen={sharedOpen}
                  /* 处理状态（collector_7388d950）：会话内任一条被交给 Agent =
                     处理中（shareProc 落档）；链根上出现我方/Agent 回复 =
                     已处理（换徽标）。终态同样要求进过处理流程（线程内有
                     落档）——我手动回了一句 ≠ 已处理（collector_519db411
                     同根因收紧，口径与发送侧 sentProcDone 一致） */
                  proc={(() => {
                    const rootId = threadItems[0] ? threadRootOf(threadItems[0], threadById) : "";
                    let claimedAt: number | undefined;
                    for (const x of threadItems) {
                      const p = shareProcOf(x);
                      if (p) claimedAt = Math.max(claimedAt ?? 0, p.at);
                    }
                    if (claimedAt != null && procRepliedRoots.has(rootId))
                      return { phase: "done" as ShareProcPhase };
                    return claimedAt != null ? { phase: "claimed" as ShareProcPhase, claimedAt } : undefined;
                  })()}
                  selected={threadItems.every((it) => selection.has(it.id))}
                  selecting={selecting}
                  onToggle={() => {
                    const ids = threadItems.map((it) => it.id);
                    const select = !ids.every((id) => selection.has(id));
                    setSelection((prev) => {
                      const next = new Set(prev);
                      for (const id of ids) {
                        if (select) next.add(id);
                        else next.delete(id);
                      }
                      return next;
                    });
                  }}
                  unreadOf={(it) =>
                    !isSharedReadByMe(it, myUid(), sharedSeen, sharedOptRead)
                  }
                  onImageClick={onCardImgClick}
                  onImageLongPress={sharedThreadImgLongPress}
                  onUrlClick={handleUrlClick}
                />
              )}
            >
              {(it) => (
                <ItemCardSelectable
                  key={it.id}
                  item={sharedDisplayOf(it)}
                  itemId={it.id}
                  /* 多选（2026-11-08 collector_6f769457「发给我的视图怎么条目
                     无法选择了」）：checkbox 此前挂 noop 点了没反应——接通与
                     主列表同一 selection（批量动作 = SelectToolbar 隐藏，
                     recallOnly 模式与已发送视图对称） */
                  selected={selection.has(it.id)}
                  selecting={selecting}
                  onToggle={cardActions.onToggle}
                  onOpen={sharedCardOpen}
                  onCopy={sharedCardCopy}
                  onImageClick={onCardImgClick}
                  onImageLongPress={sharedImgLongPress}
                  onImageContextMenu={sharedImgContextMenu}
                  onUrlClick={handleUrlClick}
                  onPathClick={openLocalPath}
                  suppressSharedBadge
                  sharedReadState={isSharedReadByMe(it, myUid(), sharedSeen, sharedOptRead) ? "read" : "unread"}
                  /* 处理状态「已处理」推导（collector_7388d950）：处理中卡片直读
                     metadata.shareProc；链上出现我方/Agent 回复 = done 换徽标。
                     终态要求本行进过处理流程（落档，collector_519db411 收紧
                     ——手动回复 ≠ 已处理，口径与 sentProcDone 一致） */
                  sharedProcDone={
                    procRepliedRoots.has(threadRootOf(it, threadById)) && shareProcOf(it) != null
                  }
                  extraActions={
                    <>
                      {/* 快捷反应（2026-11-15 collector_e5ed3349「显示表情
                          图标，放到回复按钮左侧，点击直接添加表情」）：一键
                          直加 👍（不弹选择器；已反应则回显我那枚，再点取消）。
                          反应即已读——toggleReaction 内同步走 share-read 回执，
                          卡片红点/组头未读计数当场消（reactions.ts） */}
                      <QuickReactionButton
                        item={it}
                        summary={reactionMap.get(it.id)}
                        onToggle={reactOnMessage}
                      />
                      {/* 回复（2026-10-30 collector_224a60c1「成员发来的，
                          要允许设置一次性回复消息（允许图文）」）：事件到
                          ReplySharedHost 弹窗——文本 + 图片，发送 = 新建条目
                          即时 @发送 原发送者（对方「发给我的」可见） */}
                      <ReplySharedButton item={it} />
                      {/* 发给 Agent（2026-11-07 collector_89b1565d：转存退役，
                       *  收到的消息直接交给 Agent 处理——点开确认弹窗可附一句
                       *  说明，处理完给双方各发一条通知） */}
                      <SharedAgentButton item={it} />
                      {/* 隐藏（2026-10-30 collector_jvgkrkik「别人发来的，
                          不能删除，改成隐藏」）：收进视图底部「已隐藏」分组
                          （跟账号跨端），发送者那边不动；卡片退出主列表的
                          动画由 Masonry 退出幽灵承接 */}
                      <HideSharedButton item={it} />
                    </>
                  }
                />
              )}
            </SharedGroups>
            {/* 已隐藏（2026-10-30 collector_jvgkrkik）：默认折叠的收容区——
                展开后每张卡带恢复钮，一键放回上面的发送者分组。身份徽标
                arrow 变体（2026-10-30 collector_3003db0b「右下箭头 + 头像 +
                用户名」——这里没有组头、跨发送者混排，徽标是唯一身份来源，
                箭头表方向、头像 + 名字表发送者）。动作面只留恢复显示钮
                （2026-11-07 起转存退役——收到的消息走「发给 Agent」处理） */}
            <SharedHiddenSection items={sharedHiddenFiltered}>
              {(it) => (
                <ItemCardSelectable
                  key={it.id}
                  item={sharedDisplayOf(it)}
                  itemId={it.id}
                  selected={false}
                  selecting={false}
                  onToggle={sharedNoopToggle}
                  onOpen={sharedCardOpen}
                  onCopy={sharedCardCopy}
                  onImageClick={onCardImgClick}
                  onImageLongPress={sharedImgLongPress}
                  onImageContextMenu={sharedImgContextMenu}
                  onUrlClick={handleUrlClick}
                  onPathClick={openLocalPath}
                  // 2026-11-07 collector_aa1d0bfc：已隐藏区也按发送者分组了，
                  // 身份在组头——卡上成员 badge 抑制（主区 SharedGroups 的
                  // suppressSharedBadge 同款；旧 sharedBadgeArrow 箭头徽章是
                  // 跨发送者混排时代的身份来源，分组后冗余）
                  suppressSharedBadge
                  extraActions={
                    <>
                      <UnhideSharedButton item={it} />
                      {/* 直接删除（2026-11-07 collector_aa1d0bfc「已隐藏消息
                          应该允许直接删除」）：比恢复再删少一步，与主区预览的
                          删除同一条 shareRemoved 链路（确认弹窗后从一切收件
                          面消失） */}
                      <DeleteSharedButton item={it} />
                    </>
                  }
                />
              )}
            </SharedHiddenSection>
          </div>
        ) : viewSent ? (
          // 底部让位 FAB（同 viewShared 分支，2026-10-30 collector_96553e45）
          <div
            data-back-close
            className="pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0"
          >
            {/* 已发送视图提示条（2026-10-28 collector_b1534ce7 视图 +
                collector_1b50cca5 消息卡）——logo 菜单返回首页 */}
            <p className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
              <Send className="size-3.5" />
              {t("main.sentHint", { n: sentVisibleItems.length })}
            </p>
            {/* 消息卡分组（2026-10-28 collector_d4dcb084「按发送目标分组，发给
                团队的排在前边」）：组头 = 收件人头像 + 展示名 + 计数（身份信息
                在组头，卡不重复）；群发恒最前、成员组按最新发送时刻倒序；搜索
                态先滤回 sent 集（全局池混入的别人/普通条目不进分组）。
                2026-10-29 collector_4e75ae96：分组可折叠 + 收拢态本地记忆
                （SentGroups 内聚组头开关/收拢动画/localStorage）。
                2026-11-02 collector_219f7ab5 消息卡直显首图：点图放大走
                onCardImgClick（useImageViewer 全屏预览，收集箱卡同款） */}
            <SentGroups
              items={items}
              teamProfile={teamProfile}
              selection={selection}
              selecting={selecting}
              /* 点卡片 = 预览、编辑走动作行 Pencil（2026-11-07
                 collector_18e7b75b——推翻 2026-10-30 的点开即编辑）。
                 回调全稳定引用（memo 协议，2026-11-08 collector_fe804c0c） */
              onOpen={sentPreviewOpen}
              onEdit={sentEditOpen}
              onToggleSelect={cardActions.onToggle}
              onUrlClick={handleUrlClick}
              onRecall={sentRecallOne}
              onHide={hideSent}
              /* 直接删除（2026-11-14 collector_9f9491f4）：自己的已发送行可删，
                 confirmAndDelete 内置确认 + 删除守卫（只有创建者本人能删） */
              onDelete={sentDeleteOne}
              /* 组级一键隐藏（2026-11-03 collector_2d96849a「当前分组下的
                  卡片，可支持一键隐藏」）：一次收走整组、组随之消失——动静
                  大于单卡，弹一次带范围的确认（分类删除/recallShares 同款
                  先例）；隐藏本身非破坏（「已隐藏」分组可恢复 + toast 撤销
                  整批兜底）。组头隐藏钮只在主列表分组渲染（已撤回/已隐藏
                  分组的卡片本就不在主列表视野） */
              onHideGroup={sentHideGroup}
              onThread={sentThreadOpen}
              replyCountOf={sentReplyCountOf}
              procDoneOf={sentProcDoneOf}
              onImageClick={onCardImgClick}
              onImageLongPress={sentImgLongPress}
              /* 原生反应（2026-11-14 collector_386a283d）：发件侧消息卡显示
                 对方/团队的反应 chip（反应是消息属性，不是回复条目） */
              reactionMap={reactionMap}
              onReact={reactOnMessage}
            />
            {/* 已撤回（2026-11-02 collector_f606093c「要放到已撤回折叠分组，
                不要放到收集箱！」）：撤回的成员/团队消息收这里（收集箱 pool
                同谓词排除），默认折叠、展开可一键重新发送（restoreShare——
                shareToUid 恢复原收件人，对方的「发给我的」重新可见）。卡片
                保留消息形态（点开仍可编辑——改完重发是常见路径） */}
            <SentRecalledSection items={recalledFiltered.length}>
              {/* 组内瀑布流（collector_613b4da6 同款——已撤回卡无 onThread，
                  回复行不渲染，估算不带） */}
              <Masonry
                items={recalledFiltered}
                estimate={estimateSentCardHeight}
                keyOf={(it) => it.id}
              >
                {(it) => (
                  <SentCard
                    key={it.id}
                    item={it}
                    onOpen={sentEditOpen}
                    onResend={sentResend}
                    onImageClick={onCardImgClick}
                    onImageLongPress={sentImgLongPress}
                    onUrlClick={handleUrlClick}
                    /* 已撤回消息保留反应展示（只读——撤回后不能再加）：反应
                       是消息属性，卡上照常可见 */
                    reactions={reactionMap.get(it.id)}
                  />
                )}
              </Masonry>
            </SentRecalledSection>
            {/* 已隐藏（2026-11-02 collector_c2a125f2「要支持隐藏，而不是
                删除」）：主动收进视线的发送消息，展开可一键恢复显示——纯
                视线收纳，对方那边从未受影响（与收件侧「已隐藏」分组对称）。
                2026-11-06 collector_15d27bc7「已隐藏的部分，也按用户分组吧」：
                组内按收件人分组（sentGroupsOf 主列表同口径，组头可折叠）；
                身份进组头后卡上的发送徽标退役（主列表「组头已表达身份，
                卡不重复」同口径） */}
            <SentHiddenSection
              items={sentHiddenFiltered}
              teamProfile={teamProfile}
              estimate={sentHiddenEstimate}
            >
              {(it) => (
                <SentCard
                  key={it.id}
                  item={it}
                  onOpen={sentPreviewOpen}
                  onEdit={sentEditOpen}
                  onRecall={sentRecallOne}
                  onUnhide={unhideSent}
                  onThread={sentThreadOpen}
                  reactions={reactionMap.get(it.id)}
                  onReact={reactOnMessage}
                  replyCount={replyCounts.get(it.id) ?? 0}
                  procDone={sentProcDone.get(it.id) ?? false}
                  onImageClick={onCardImgClick}
                  onImageLongPress={sentImgLongPress}
                  onUrlClick={handleUrlClick}
                />
              )}
            </SentHiddenSection>
          </div>
        ) : viewProjects ? (
          // 公共项目视图（2026-11-14 collector_12346555 多收集箱）：按项目
          // 分组（组头 = 项目名 + 计数 + chevron，可折叠本地记忆）+ 顶部
          // 「新建公共项目」行内表单（owner 与成员都可建）——组件内聚在
          // ProjectsGroups。底部让位 FAB 同 viewShared/viewSent 配方。
          <div
            data-back-close
            className="pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0"
          >
            <ProjectsGroups
              items={projectFiltered}
              roster={rosterProjects}
              onAddToProject={(p) =>
                // 直接在项目下添加条目（2026-11-16 collector_91e1b333）：开
                // 新建编辑器并预填 `》项目名 ` 推送 token——保存链路零新增，
                // 》token 剥除 + shareToUid=__team__ + metadata.project 全复用。
                // 2026-11-20 collector_51c14bdd 用户定案「没必要填啊，保存后
                // 不就属于公共项目了」：撤预填 token，改 proj 隐式落桶目标
                //（编辑器干净打开 + 归属 pill 提示；保存时文本 》token 显式
                // 命中仍优先——想改投他桶照敲）
                setEditing({ mode: "new", proj: { id: p.id, name: p.name } })
              }
              onArchiveProject={projectArchiveConfirm}
            >
              {(it) => (
                <ItemCardSelectable
                  key={it.id}
                  {...cardActions}
                  item={it}
                  itemId={it.id}
                  selected={selection.has(it.id)}
                  selecting={selecting}
                  // 配对定时任务（collector_63987ff1）：归档（停用）态也保持整合卡形态
                  scheduleOrigin={scheduleOriginOfItem(it)}
                  /* 动作收窄（2026-11-23 collector_8aacf073「公共收集箱条目
                     卡片上的图标按钮有点问题」）：裸 spread 让 onReopen/onRestore
                     恒在场——未完成卡错显「撤销」、未归档卡错显「恢复到主页」；
                     改按条目状态出钮（首页 renderCard 同款口径）：未完成 =
                     「已完成」Check（完成人徽章见 item-card doneBy）、已归档 =
                     「恢复到主页」；分类（文件夹图标）本视图不需要——覆写收掉 */
                  onCategorize={undefined}
                  onReopen={it.resolved ? cardActions.onReopen : undefined}
                  onResolve={it.resolved ? undefined : cardActions.onResolve}
                  onRestore={it.archived ? cardActions.onRestore : undefined}
                  onArchive={it.archived ? undefined : cardActions.onArchive}
                />
              )}
            </ProjectsGroups>
          </div>
        ) : viewArchive ? (
          // 底部让位 FAB（2026-10-30 collector_00ef84a0「没有折叠区域的条目
          // 页也要让位」）：归档视图无 ResolvedSection（唯一让位来源缺失），
          // 同 viewShared/viewSent 的 4rem+安全区配方；桌面 sm: 撤销（无 FAB）
          <div data-back-close className="pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0">
            {/* 归档视图提示条（logo 菜单切换视图） */}
            <p className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
              <Archive className="size-3.5" />
              {t("main.archiveHint", { n: archived.length })}
            </p>
            <CardGrid items={items}>
              {(item) => (
                <ItemCardSelectable
                  key={item.id}
                  {...cardActions}
                  item={item}
                  itemId={item.id}
                  selected={selection.has(item.id)}
                  selecting={selecting}
                  // 配对定时任务（collector_63987ff1）：归档（停用）态也保持整合卡形态
                  scheduleOrigin={scheduleOriginOfItem(item)}
                  // 发送物没有完成语义（2026-11-02 collector_824b642e）：归档
                  // 视图里的已发送条目同样不出现「标记已完成」
                  onResolve={
                    item.resolved || isSentItem(item) ? undefined : cardActions.onResolve
                  }
                  onRestore={item.archived ? cardActions.onRestore : undefined}
                />
              )}
            </CardGrid>
          </div>
        ) : (
          // 瀑布流（2026-09-27 用户定案：grid 行对齐在卡片高度不一时留缺口；
          // 同日二次定案弃 CSS columns——WebKit multi-column 重绘错位 bug 会让
          // 卡片 hover 位移/选中 ring 闪画到相邻列，见 components/masonry.tsx
          // 注释与 accounts-cards 教训）：JS 分列 + 实测重排，移动端单列不变。
          // 首页（未分类）与分类视图同构渲染——分类视图多一条提示条 +
          // data-back-close（Android 返回键回首页）。flex 链中间层（COL_FLEX，
          // 漏了这层会断链，列容器的 flex-1 接不上力）
          <div data-back-close={viewCategory !== null ? "" : undefined} className={COL_FLEX}>
            {viewCategory !== null && (
              <CategoryViewHint
                cat={viewCategory}
                // 「待办」是虚拟分类（2026-10-30 collector_e206ae57）：条目不存
                // category="待办" 且 catCounts 构建时排除 isTodoItem 行——
                // subtreeCount 恒 0（用户实锤「待办 · 0 条」），改传菜单同源
                // 的活跃待办计数，提示条 = 视图实际可见数
                count={
                  viewCategory === TODO_CAT
                    ? todoCatCount
                    : // 「决策」同为虚拟分类（2026-11-23 collector_21fe5580）：
                      // catCounts 构建时排除决策行 → subtreeCount 恒 0（待办
                      // 「· 0 条」同款事故），改传菜单同源的待决策计数
                      viewCategory === DECISION_CAT
                      ? decisionCount
                      : subtreeCount(catCounts, viewCategory)
                }
                onOpenMenu={sidebar.open ? undefined : () => setNavMenu(true)}
                // 快捷删除/归档只挂自定义分类（系统分类词表隔离不可删/归档）
                onArchive={
                  isSystemCat(viewCategory) ? undefined : () => quickArchiveCategory(viewCategory)
                }
                onDelete={
                  isSystemCat(viewCategory) ? undefined : () => quickDeleteCategory(viewCategory)
                }
              />
            )}
            <CategoryViewBody cat={viewCategory} />
            <div className={COL_FLEX}>
              {/* 任务看板（2026-10-10；2026-10-14 三列化）：条目带领取/
                  进行中打标时按列路线图渲染（进行中，列内按项目分组），
                  未领取条目走下方瀑布流；无打标
                  整体回退单瀑布流原样 */}
              {/* 搜索结果分组（2026-10-16 用户需求「搜索后要对结果分组，不要
                  都聚到一个瀑布流里边」）：全库命中按 收集箱→各分类→已处理→
                  归档 分块（SearchGroups，每块独立瀑布流）；非搜索走任务看板/
                  瀑布流。children/toolbar 两路共用 */}
              {searching ? (
                <SearchGroups
                  items={items}
                  toolbar={tagToolbar}
                  emptyText={t("main.searchEmpty")}
                  emptyIcon={<Inbox className="size-7 text-muted-foreground/60" />}>
                  {renderCard}
                </SearchGroups>
              ) : viewCategory === SCHEDULE_CAT ? (
                // 系统分类「Agent 定时/循环」＝任务清单页（2026-11-10
                // collector_e8b10308「怎么还显示了 Agent 视图、顶部 tags、
                // 收集箱标题这些？！应该和分类页差不多呀，只显示归属到当前
                // 分类的条目就成」）：不走 TaskZones 的 Agent 工作面（已领取/
                // 分区、一键收起）、标签筛选行与「收集箱」分界标题——
                // 直接按当前分类条目出瀑布流，与普通分类页同构；已领取
                // 条目照常显示（只按归属过滤，不再分区）
                <CardGrid
                  items={items}
                  emptyText={t("main.emptyCat")}
                  emptyIcon={<FolderOpen className="size-7 text-muted-foreground/60" />}>
                  {renderCard}
                </CardGrid>
              ) : viewCategory === DECISION_CAT ? (
                // 决策视图（2026-11-23 collector_21fe5580 通用决策器）：
                // cc 的 AskUserQuestion 卡片等待拍板——问题 + 选项按钮组，
                // 点选即答（乐观更新 + gw /api/decision/:id/answer）。与
                // 通知不同体系（通知读报告、决策答问题），不走瀑布流/看板
                <DecisionView items={items} />
              ) : (
                <TaskZones items={zoneItems}
                  onZoneOff={setAgentZonePlain}
                  /* 今日执行分组（collector_6c4110af）：todo 视图（todoOnly
                      筛选/「待办」虚拟分类）置顶；非 todo 视图不挂（分组
                      属于待办视图，组员判定与 30s 跨日时钟见上方计算块） */
                  header={
                    todayViewActive ? (
                      <>
                        {/* 渲染序（collector_4b5d5f73；2026-11-22 collector_f256ab85
                            插入过期滚动层）：今日执行 → 过期滚动（昨日/前日/N 日前
                            未完成，天龄升序）→ 自建分组（定义序）→ 「其他待办」分界
                            → 主瀑布流 */}
                        <TodayExecSection items={todayExecItems}>
                          {renderCard}
                        </TodayExecSection>
                        {todayOverdueBuckets.map(({ age, items: oItems }) => (
                          <TodayOverdueSection key={age} age={age} items={oItems}>
                            {renderCard}
                          </TodayOverdueSection>
                        ))}
                        {todoGroupBuckets.map(({ def, items: gItems }) => (
                          <TodoGroupSection
                            key={def.id}
                            def={def}
                            items={gItems}
                            /* 解散滞留项：词表已删（dissolving）→ 区块收拢淡出 */
                            dissolving={!todoGroupDefs.some((d) => d.id === def.id)}
                            onDissolve={dissolveTodoGroup}
                          >
                            {renderCard}
                          </TodoGroupSection>
                        ))}
                        {/* 「其他待办」分界 + 主瀑布流折叠（2026-11-21
                            collector_7182f078「待办也打分组要能折叠，包括其他
                            待办」＋「不要搞专门的新建分组行，要创建，可以直接
                            在条目文件夹图标菜单那边创建」）：原常驻「＋ 新建
                            分组」行退役——新建入口收敛进条目文件夹图标弹出的
                            TodoGroupPopover 输入行。本行改为折叠开关，控制
                            下方主瀑布流（TaskZones 的 gridCollapsed）。计数与
                            下方实际可见卡片同口径：plain 流渲染全部 zoneItems
                            （含工作态接管条目——转待办 = 用户接管，照常
                            在流里）。待办视图有剩余条目即常驻（2026-11-22
                            collector_deb0c827：不再要求其他分组非空——分组
                            骨架凭空消失被用户当功能坏了报障） */}
                        {otherTodosFoldable ? (
                          <button
                            type="button"
                            aria-expanded={otherTodosOpen}
                            aria-label={`${t("board.otherTodos")} ${zoneItems.length}`}
                            onClick={() => toggleOtherTodos("rest")}
                            className="flex w-full items-center gap-1.5 px-0.5 pb-2.5 pt-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <ListTodo className="size-3.5" />
                            <span>{t("board.otherTodos")}</span>
                            <span className="tabular-nums opacity-70">
                              {zoneItems.length}
                            </span>
                            <ChevronDown
                              className={cn(
                                "ml-auto size-3.5 transition-transform",
                                otherTodosOpen && "rotate-180"
                              )}
                            />
                          </button>
                        ) : null}
                      </>
                    ) : undefined
                  }
                  toolbar={tagToolbar}
                  onAgentCardOpen={() => { agentReturnRef.current = true; }}
                  agentReopenKey={agentReopenKey}
                  agentHideKey={agentHideKey}
                  /* 待办视图「其他待办」折叠（collector_7182f078）：可折叠时
                     传布尔（主瀑布流收拢动画由 TaskZones 承接），其余视图传
                     undefined 保持原 DOM 形态 */
                  gridCollapsed={otherTodosFoldable ? !otherTodosOpen : undefined}
                  reviewItems={reviewPending}
                  reviewCount={reviewCount}
                  onReviewOpen={openReviewFull}
                  renderReview={renderReviewCard}
                  emptyText={viewCategory ? t("main.emptyCat") : t("main.emptyInbox")}
                  emptyIcon={
                    viewCategory ? <FolderOpen className="size-7 text-muted-foreground/60" /> : undefined
                  }
                  // 收集箱（未分类首页）空态插图占位（2026-11-21
                  // collector_33ba0000）；分类视图保持原小图标
                  emptyVisual={
                    viewCategory ? undefined : (
                      <EmptyInboxIllustration className="w-32 sm:w-36" />
                    )
                  }>
                  {renderCard}
                </TaskZones>
              )}
              {/* 提醒视图·过期分组（collector_455edd58）：将到来的提醒在上，
                  拖过期的收底部默认折叠；排序（dueAt 升序）在组件内 */}
              {remindExpiredActive && remindExpired.length > 0 && (
                <RemindExpiredSection
                  items={remindExpired}
                  open={!remindExpiredCollapsed.has("expired")}
                  onToggle={() => toggleRemindExpired("expired")}
                >
                  {renderCard}
                </RemindExpiredSection>
              )}
              {/* 首页·加载更早的活跃条目（2026-11-23 #1 订阅窗口化）：#1 满窗时
                  瀑布流底部出分页位——只取可见部分、滚动到尾再扩窗（与已完成
                  分组 footer 分立：本按钮只在非搜索、非归档、已完成未展开的
                  首页/分类态出现；搜索态维持显式引导走 footer） */}
              {!searching && !viewArchive && !resolvedOpen && canLoadMore && (
                <div className="flex justify-center pt-5">
                  <button
                    type="button"
                    onClick={autoLoadMore}
                    className="library-load-more"
                  >
                    <ArrowDown className="size-3.5" /> {t("main.loadMore.items")}
                  </button>
                </div>
              )}
              <ResolvedSection
                items={resolvedFiltered}
                count={doneCount}
                tagCounts={resolvedTagCounts}
                activeTags={resolvedActiveTags}
                onToggleTag={(t) =>
                  setResolvedActiveTags(
                    resolvedActiveTags.includes(t)
                      ? resolvedActiveTags.filter((x) => x !== t)
                      : [...resolvedActiveTags, t]
                  )
                }
                onClearTags={() => setResolvedActiveTags([])}
                onRemoveTag={removeTag}
                open={resolvedOpen}
                onToggle={toggleResolved}
                sectionRef={resolvedRef}
                renderCard={(item) => (
                  <ItemCardSelectable
                    key={item.id}
                    {...cardActions}
                    item={item}
                    itemId={item.id}
                    selected={false}
                    selecting={false}
                    // 配对定时任务（collector_63987ff1）：已完成分组同款整合卡
                    scheduleOrigin={scheduleOriginOfItem(item)}
                    onArchive={item.archived ? undefined : cardActions.onArchive}
                    // 恢复归档收口（2026-11-23 collector_7d1f40f5「分类页已完成
                    // 条目的取消归档按钮点了没用」）：{...cardActions} 把
                    // onRestore 裸带了进来——已完成条目基本非归档，点了写
                    // archived:false 幂等无效（UI 零反馈）；要恢复归档去归档
                    // 视图操作（待阅卡 renderReviewCard 同款收口，
                    // collector_d75385ab）
                    onRestore={undefined}
                  />
                )}
                footer={loadMoreRow}
                dataReady={resolvedReady}
                rawCount={resolvedRawCount}
              />
            </div>
          </div>
        )}
      </main>
      </div>
      </div>

      {/* 连接诊断（离线徽标点击）：换票/WS 事件环形日志 + 一键复制 */}
      {diagOpen && (
        <DiagDialog pending={pendingSync} onClose={() => setDiagOpen(false)} />
      )}
      {ask.panel}
      {/* 到期内容弹窗宿主（2026-11-05 collector_deadf813）：常驻——到期横幅
          点击与系统通知点击（collector:remind-focus）两入口共用「条目内容+
          顺延」弹窗，任何视图都能弹（横幅只挂首页）；items 与横幅同源 all */}
      <RemindDueHost items={all} />
      {/* 稍后定时取消弹窗宿主（2026-11-26 collector_a14db82e）：卡片菜单的
          「稍后到… / 调整取消时间」入口，任何视图都能开 */}
      <DeferTimeHost />
      {/* 通知中心宿主（collector_7ed66fa2）：常驻——logo 菜单「已读通知」
          入口任何视图都能开（横幅只在首页） */}
      {ask.noticeCenter}
      {/* 日/周/月总结弹窗宿主（2026-10-28）：常驻——起床触发与回看入口共用 */}
      <DigestHost items={outboxItemsRef.current} />
      {/* 路由日报回看（2026-11-16 collector_153cb313）：顶栏快捷菜单打开 */}
      <RouterDailyHost />
      {/* 发给我的·全屏只读预览（collector_572a5f7d）：openItem 分流进来；
          live 按 id 现查，撤回/删除随数据消失 */}
      {sharedPreviewItem && (
        <SharedPreview
          key={sharedPreviewItem.id}
          item={sharedPreviewItem}
          autoDiff={sharedPreviewDiff}
          /* 会话内切换（collector_bbd8103d）：同对话对方发来的多条间 ‹ n/N › */
          threadIds={sharedNavIds}
          onThreadNav={(id) => setSharedPreviewId(id)}
          /* 原生反应（2026-11-14 collector_386a283d）：chip 行 + 表情入口，
             反应是消息属性、不进对话记录 */
          reactions={reactionMap.get(sharedPreviewItem.id)}
          onReact={reactOnMessage}
          procReplied={
            procRepliedRoots.has(
              threadRootOf(
                sharedPreviewItem,
                threadIndex(threadPool),
              ),
            )
          }
          /* 链上可见总条数（collector_5aee1568）：>1 时预览里补「查看对话
             记录」入口（链根行此前无任何对话入口） */
          threadCount={
            threadEntriesOf(
              threadRootOf(sharedPreviewItem, threadIndex(threadPool)),
              threadPool,
            ).length
          }
          onClose={() => {
            setSharedPreviewId(null);
            setSharedPreviewDiff(false);
          }}
        />
      )}
      {/* 一次性回复弹窗宿主（2026-10-30 collector_224a60c1）：卡片 Reply 钮
          与 SharedPreview 的「回复」按钮经 openReplyShared 事件到这——
          「发给我的」视图只在 Main 渲染，一个宿主覆盖全部入口。2026-11-06
          collector_8c679943 单壳双栏：左栏被回复原文按 id 从可见池 live
          现查（threadPool 同口径），撤回/删除随数据消失 */}
      <ReplySharedHost pool={threadPool} />
      {/* md 图片点击放大·全局宿主（2026-11-09 collector_a09eb85b「所有有
          图片的地方点击后都要能放大查看」）：MdImg 组件级 onClick 派发事件
          到这统一开 LightboxImage——译文分支/通知正文等漏包容器委托的
          md 渲染面自动获得点击放大（挂 Main：全部 md 弹窗族都在 Main 树内） */}
      <MdImageViewerHost />
      {/* 视频全屏播放·全局宿主（2026-11-14 collector_5d8e5f4d「视频文件
          单独渲染 + 全屏播放」）：MdVideoThumb/卡片视频缩略经事件到这开
          控件播放层（Esc 只关播放层，同图片放大宿主口径） */}
      <MdVideoViewerHost />
      {/* 发给 Agent 确认弹窗宿主（2026-11-07 collector_89b1565d）：收件卡
          的 Bot 钮与 SharedPreview 的按钮经 openSharedAgent 事件到这——
          可附一句说明（可不写），确认即派活，处理完给双方各发通知 */}
      <SharedAgentHost pool={threadPool} />
      <DispatchExecutionHost pool={threadPool} />
      {/* 对话线程查看弹窗（2026-10-30 collector_10904915）：整段分享往来
          按时间铺开（谁说的/何时/回复的是哪条），底部可直接续话；数据从
          threadPool 派生（share-thread.ts 的链聚合），链中间缺环也不断链 */}
      {threadRoot != null && (
        <ShareThreadDialog
          key={threadRoot}
          rootId={threadRoot}
          /* 显式定位锚（collector_b5414b59）：引用入口带被引用条 id，打开
             直接滚到它；无锚走弹窗内默认（未读 → 最后一条） */
          anchorId={threadAnchorId}
          pool={threadPool}
          onClose={() => {
            setThreadOpenId(null);
            setThreadAnchorId(null);
          }}
        />
      )}
      {/* 已发送·查看为主的预览（2026-10-28 collector_1b50cca5；2026-10-30
          collector_1868b343 降为卡片动作行「查看」的显式入口——点卡片本身进
          编辑）；live 按 id 现查，撤回发送（不再是 sent 态）随数据消失；编辑
          动作关预览再开编辑弹窗（弹窗单显规矩） */}
      {sentPreviewItem && (
        <SentPreview
          key={sentPreviewItem.id}
          item={sentPreviewItem}
          replyCount={replyCounts.get(sentPreviewItem.id) ?? 0}
          /* 会话内切换（collector_bbd8103d）：同对话我发出的多条间 ‹ n/N › */
          threadIds={sentNavIds}
          onThreadNav={(id) => setSentPreviewId(id)}
          /* 原生反应（2026-11-14 collector_386a283d）：发件侧看得见对方/团队
             的反应，自己也能在消息上加一枚 */
          reactions={reactionMap.get(sentPreviewItem.id)}
          onReact={reactOnMessage}
          onEdit={(it) => {
            setSentPreviewId(null);
            setEditing({ mode: "edit", item: it });
          }}
          onClose={() => setSentPreviewId(null)}
        />
      )}
      {/* Agent 写入·查看为主的预览（2026-10-29 collector_ebd2b30f）：openItem
          分流进来；编辑入口已退役（2026-11-08 collector_4157c11b「Agent 写的
          条目不需要编辑」），预览关闭经 Agent 返回链重开 Agent sheet（从
          Agent sheet 进来时） */}
      {agentPreviewItem && (
        <AgentPreview
          key={agentPreviewItem.id}
          item={agentPreviewItem}
          // 配对原话（collector_63987ff1）：整合任务行的预览顶部也带「我的原话」
          origin={scheduleOriginOfItem(agentPreviewItem)}
          onClose={() => setAgentPreviewId(null)}
        />
      )}
      {/* 待阅·查看为主的预览（2026-11-08 collector_ade724fd）：待阅卡点开直进
          （renderReviewCard 的 onOpen 覆写）；live 按 id 现查，标已完成/删备注
          退出待阅随数据消失。编辑动作关预览再走 openItem 标准分流（疑问进
          Q&A、其余进编辑弹窗——弹窗单显） */}
      {reviewPreviewItem && (
        <ReviewPreview
          key={reviewPreviewItem.id}
          item={reviewPreviewItem}
          onClose={() => setReviewPreviewId(null)}
        />
      )}
      {/* 应用内更新（桌面）：changelog 弹窗 + 立即更新（预下载过即秒装）。
          指引/资料设置开着时压住更新弹窗（走完才轮到它——弹窗单显） */}
      {updOpen && !onboardingOpen && !profileSetupOpen && (
        <UpdateDialog onClose={() => setUpdOpen(false)} />
      )}
      {/* 首登资料设置（完善资料，见 ProfileSetup.tsx）——先于新人指引（定序） */}
      {profileSetup}
      {/* 新人指引（首次进入，见 Onboarding.tsx） */}
      {onboarding}
      {/* 卡片首图放大 */}
      {cardImgViewer}
      {/* 批量导入（web/桌面；移动端无入口——顶栏按钮 hidden sm:） */}
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
      {/* ⌘O 快速进入分类（2026-12-13 collector_b32af797）：cmdk 命令面板，
          数据面与 logo 菜单同源（视图/系统分类/自建分类三组）；复用 vendor
          Command 套件——键盘导航/模糊筛选白送 */}
      <CatPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        menuCategories={menuCategories}
        catCounts={catCounts}
        counts={{
          unassignedCount,
          archivedCount: archived.length,
          remindCount,
          questionCount,
          linkCount,
          exploreCount,
          todoCatCount,
          decisionCount,
          scheduleCount,
          sharedCount: sharedEntryCount,
          sentCount: sentItems.length,
        }}
        viewCategory={viewCategory}
        viewArchive={viewArchive}
        viewShared={viewShared}
        viewSent={viewSent}
        viewProjects={viewProjects}
        gotoView={gotoView}
        gotoArchive={gotoArchive}
        gotoShared={gotoShared}
        gotoSent={gotoSent}
        gotoProjects={gotoProjects}
      />
      {/* 归类浮窗 + 分类编辑（见 CategorySheets）；新建分类的父上下文 =
          当前分类视图（子类优先，2026-10-06 fe387de3） */}
      <CategorySheets
        categorizing={categorizing}
        editingCat={editingCat}
        archivedItems={archived}
        resolvedItems={resolvedItems}
        categories={categories}
        menuCategories={usedCategories}
        catCounts={catCounts}
        unassignedCount={unassignedCount}
        inInboxView={!viewArchive && viewCategory === null}
        parentContext={!viewArchive ? viewCategory : null}
        allItems={all}
        viewCategoryRef={viewCategoryRef}
        onCategoriesChange={(updater) => setCategories(updater(categories))}
        onDescChange={(updater) => setCatDesc(updater(catDesc))}
        onCategorized={gotoView}
        onExitSelect={exitSelect}
        onCloseCategorizing={() => setCategorizing(null)}
        onCloseEditing={() => setEditingCat(null)}
        setViewCategory={setViewCategory}
      />
      {/* 待办分组选择浮窗（2026-11-20 collector_4b5d5f73）：待办视图卡片
          文件夹图标 / 多选 / 「＋ 新建分组」ghost 行弹出——归入/移出/新建
          （重名归一）/解散同窗（确认在 dissolveTodoGroup 内统一） */}
      <TodoGroupPopover
        target={groupPicking}
        defs={todoGroupDefs}
        counts={groupCounts}
        onAssign={(gid, gname) => {
          const its = groupPicking?.items ?? [];
          if (its.length > 0) setTodoGroup(its, gid, gname);
        }}
        onCreate={createTodoGroup}
        onDissolve={(def) => dissolveTodoGroup(def, groupCounts.get(def.id) ?? 0)}
        onClose={() => setGroupPicking(null)}
      />

      {/* 移动端快录入口 + 键盘起子 + 编辑挂载（见 QuickEntry）；分类视图下
          长按 FAB = 新建到该分类 + toast（tap 恒收集箱——2026-10-06 二轮定案） */}
      <QuickEntry
        editing={editing}
        setEditing={setEditing}
        fabHidden={selection.size > 0 || categorizing !== null}
        fabAbove={ask.askOpen}
        kickBlurRef={kickBlurRef}
        // 新建不定位，toast 带「查看」action（2026-11-08 collector_0a76a6c8
        // 「在非首页的地方新建条目，就不要定位到首页的那个条目了，toast
        // 提示就好。其他地方也不要定位，统一 toast 提示。然后这个 toast
        // 提示里边放一个可跳转的 action」——推翻 2026-10-13「始终定位到它」
        // 与 2026-10-28 桌面弹窗同款定位）：保存后原地不动，toast「已保存」
        // + 点「查看」才经 jumpToItemEvent 跳（跳回原位快照由 jumpToItem
        // 承担，1 分钟回程口不变）。发送条目不在此 toast——Editor/QuickSheet
        // 的发送 toast 自带同款 action（避免双 toast）。
        // ⚠️ 阅读场景开着时连 toast 都不出（2026-10-29 collector_2b47b496
        // 「这种场景记录完后……收起编辑 sheet 即可」）
        onCreated={(id, cat, sent) => {
          if (fabViewerOpen() || ask.askOpen) return;
          if (sent) return;
          toast.success(t("main.savedToast"), {
            action: {
              label: t("main.savedJump"),
              onClick: () => jumpToItemEvent(id, cat),
            },
          });
        }}
      />

      {/* 跳回原位浮钮（2026-10-24 collector_2d9452ea）：定位跳转拽走浏览
          位置后右下角浮现，点击还原快照的视图 + 滚动位置；新建保存路径停
          1 分钟、其余 6s 不点自然消（2026-11-04 collector_3a9c764f） */}
      <JumpBackPill onBack={restoreJumpBack} />

    </div>
  );
}
