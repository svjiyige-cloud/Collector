/**
 * 外部通知的展示层（2026-10-26 collector_4bd33dae）：横幅（收集箱顶部）+
 * 通知中心弹窗（读全文）+ 通知样式卡片正文（NoticeBody）。
 *
 * 设计要点：
 * - 判定单点在 lib/notice.ts（noticeOf），本文件只做展示；
 * - 横幅与卡片**按场景换形态**（用户「条目的样式也要定制，应该让系统适应
 *   场景」）：系统通知不套普通知识卡片的白底灰字，用级别语义色（error 玫红 /
 *   warn 琥珀 / info 天蓝）+ 图标 + 「系统通知 · 来源」标头，一眼可辨不是
 *   自己记的内容；
 * - 已读 = 单条回执、旧版 noticeSeen 与全部已读时间的并集（notice-read-state）。
 * - 弹窗单显规矩：通知中心是一层 Dialog，不叠第二层；**「知道了」是唯一
 *   已读动作**（2026-10-27 collector_f0e68ef7 用户定案：关闭弹窗不标已读
 *   ——「还没点知道了，横幅就没了」；单条「知道了」就地消一条、「全部
 *   知道了」批量确认后关闭。2026-11-01 collector_a79e1e8d 收口为全口径：
 *   单条直达打开也不标已读——没点「知道了」横幅绝不消失，点外部关闭/
 *   点胶囊打开中心都一样；撤销 2026-10-31 oDtopqdG 的「打开即已读」）。
 * - 单条直达（2026-10-26 collector_f149aabb「只有一个通知就直接弹窗显示它
 *   本身」）：横幅未读仅一条时点击直达该条（无「系统通知」标题/列表/已读
 *   折叠/「全部知道了」壳）；**2026-10-27 collector_959ef5cf 用户定案「不要
 *   用通知本身的样式，信息和知道了按钮放到原生弹窗就成」**——不套语义色
 *   通知卡片壳（renderNoticeCard 只服务通知中心列表/卡片）；**2026-10-29
 *   collector_43ddd685 用户定案「像我发送的消息预览弹窗靠齐。类似的都像
 *   那个靠齐」**——单条直达与通知中心统一走 ViewerDialog 三段式查看壳
 *   （components/viewer-dialog.tsx，SentPreview 同款：头部行图标+标题+meta
 *   小字+✕ / 正文 15px md / 底部动作条）。「知道了」即已读、关闭只关不标
 *   ——与中心同语义；logo 菜单「已读通知」入口是回看，恒走通知中心。
 * - 已读折叠回看（2026-10-26 collector_314937e7「已读通知全部折叠，能回看」）：
 *   已读不再凭空消失——通知中心底部折叠成「已读 N 条」可展开回看。回看入口
 *   2026-10-27 collector_7ed66fa2 起从横幅位移入 logo 分类菜单（「发给我的」
 *   上边/右侧，视分类多寡自适应）：横幅只管未读、无未读不再占位；通知中心
 *   本体常驻 Main（NoticeCenterHost），任何视图下菜单入口都能打开。
 * - 通知条目本体保留在库里（未解决），归档/分类/搜索视图照常可见、卡片是
 *   通知样式；收集箱列表不显示（横幅是专属入口）。
 * - 删除（2026-10-29 collector_3811e5de「支持直接删除某些系统通知，各个能
 *   查看的地方都要支持」）：通知中心列表（未读 + 已读回看）与单条直达弹窗
 *   都带删除，复用 confirmAndDelete 全链路（确认 + 回收站 + 墓碑 + 权限守卫）
 *   ——与分类/归档/搜索视图卡片、编辑弹窗的删除同一链路。
 * - 多选删除（2026-10-29 collector_835fe13b「系统通知这边也要支持多选删除」）：
 *   通知中心 footer「多选」进入选择模式——卡片标头行出 checkbox（未读 + 已读
 *   都可选，进入时自动展开已读折叠），footer 切「全选 / 取消 / 删除（N）」；
 *   「全选」未读优先（有未读只勾未读，未读没了才落已读，collector_667f0158
 *   ——目标集纯函数在 lib/notice-select）；
 *   批量走 confirmAndDelete(items[])（确认文案「N 条内容」）+ 逐条收拢退场。
 *   已发送消息卡多选删除（collector_1986aefd）同款交互语义；分类/归档/搜索
 *   视图的通知卡片走主界面全局多选，无需另做。
 * - 在开期间新到**排队不插队**（2026-10-29 collector_9fad8129 要求新通知
 *   能进当前弹窗；2026-11-30 collector_3a8c0371 用户实锤「我在看着系统
 *   通知，突然来了一个新的，就把我正在看的给移走了」——即时 prepend 会把
 *   正在读的卡下移，WKWebView 无 scroll anchoring 补偿不了）：openList 打开
 *   时快照；在开期间新到未读只进**队列**，标题行出「N 条新通知」入口，
 *   用户点它才合流（prepend + 滚回顶部）——新通知照常可达，但在用户主动
 *   动作前正文视口纹丝不动（队列纯函数在 lib/notice-queue）。同时应用内
 *   灵动岛胶囊让位（新卡已在眼前，不再重复滑下；系统通知照发，单条直达
 *   弹窗不抑制）。
 * - 级别筛选（2026-12-22 collector_c6d7c49c「给 collector 的系统通知增加
 *   筛选，能快速筛出不同层级的通知」）：通知中心标题行下钉一条分段控件
 *   （全部 / 紧急 / 异常 / 警告 / 提示，仅展示有未读的项），未读区与已读回看一起按级别
 *   过滤。三条语义（纯函数在 lib/notice-level.ts）——**筛选只管看得见什么**：
 *   被筛掉的未读仍是未读（标题「N 条未读」、未读清零关窗、横幅计数全走
 *   全量）；**「全部知道了」在级别筛选下只确认看得见的**（时间水位会连带
 *   盖住被筛掉的未读 → 逐条进例外集）；**多选目标集 = 当前级别的未读**
 *   （隐去的卡不参与全选与批量删除，切级别即退出多选）。筛选值属于一次
 *   面板会话：关面板即清、重开恒「全部」——带着旧筛选重开会出现「明明有
 *   未读却一条不显示」。切档时隐去的卡原位收拢、新露出的卡轻落进场
 *   （planLevelSwitch 清单），新档位没有未读就直接展开已读回看（纯回看
 *   口径，同 openCenter），并回到列表顶。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Bell, Check, ChevronDown, Trash2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import type { Item } from "@/lib/realtime";
import { cardExcerpt, reportTitle, formatDate } from "@/lib/cards";
import { RelativeTime } from "./relative-time";
import { reportTimeText } from "@/lib/report-time";
import { isMacConnectivityNotice, noticeActionsOf, noticeWantsReply, noticeContinueOf, noticeKindLabel, noticeOf, openNotices, readNotices, type NoticeItem, type NoticeLevel, type NoticeMeta } from "@/lib/notice";
import { NOTICE_LEVEL_FILTER_LABEL, countUnreadByLevel, levelAckTarget, noticeItemMatchesLevel, noticeLevelMatch, planLevelSwitch, type NoticeLevelFilter } from "@/lib/notice-level";
import { mergeNoticeThin, useNoticeThinPool } from "@/lib/notice-pool";
import { splitNoticeBody } from "@/lib/notice-body";
import { NoticeReport } from "@/features/notice/NoticeReport";
import { NoticeLevelBar } from "@/features/notice/notice-level-bar";
import { TONE } from "@/features/notice/notice-tone";
import { isAllSelected, mergeSelectAll, selectAllTarget } from "@/lib/notice-select";
import { mergeQueuedNotices, noticeQueueNext, sameNoticeIds } from "@/lib/notice-queue";
import { registerFabViewer } from "@/lib/fab-viewer";
import { islandSnapshot, islandSuppress, subscribeIsland } from "@/features/main/notice-island";
import { useSyncExternalStore } from "react";
import { useSetting } from "@/lib/settings";
import { useNoticeReadState, useNoticeReadWriter } from "@/lib/notice-read-state";
import { useT } from "@/i18n";
import { ViewerDialog } from "@/components/viewer-dialog";
import { Button } from "@unified-service/ui/components/button";
import { Checkbox } from "@unified-service/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@unified-service/ui/components/dialog";
import { UrgentGate, urgentQueue } from "@/features/notice/urgent";
import { HandoffReceipts } from "@/features/notice/handoff-receipts";
import { HandoffReport, handoffTitle } from "@/features/notice/HandoffReport";
import { ownerHandoff } from "@/lib/notice";
import { confirmAndDelete, resolveItems } from "@/features/items/actions";
import { useExitKeep } from "@/lib/enter-exit";
import { scopeItems } from "@/lib/item-scope";
import { myUid } from "@/lib/platform-auth";
import { logDiag } from "@/lib/diag";

/** 发出去的通知不弹自己（2026-11-07 collector_09ddbac6「两个通知好像重复
 *  了」）：shared-agent 完成回写一次产生两条（给用户 + 给消息发送者），发送
 *  者那条 shareToUid=成员——行 owner 是用户但**受众是对方**。通知横幅/中心/
 *  已读回看只认受众是自己的（无收件人 = 全员通知照常）；发送记录在「已发送」
 *  视图有专属入口，不在这里重复出现。NoticeBanner 与 NoticeCenterHost 两处
 *  数据面共用（scopeItems 之后）。 */
function myNoticeItems(items: Item[], uid: string | null): Item[] {
  return items.filter((it) => it.shareToUid == null || it.shareToUid === uid);
}
import { NoticeActionRow, NoticeIdInline } from "@/features/notice/notice-actions";
import { continueFromNotice, followUpFromNotice, useNoticeTargets } from "@/features/notice/notice-action-writes";
import { NoticeQuotePop } from "@/features/notice/notice-quote-pop";
import { NoticeAnnotatePop, sendNoticeAnnotation } from "@/features/notice/notice-annotate-pop";
import { NoticeDraftBlock } from "@/features/notice/notice-draft-block";
import { removeDraft, removeDraftsOfItem, restoreDraft, useNoticeDrafts, type NoticeDraft } from "@/features/notice/notice-drafts";
import { toast } from "sonner";

/** 面板内卡片退出动画时长（grid-rows 收拢 + 淡出，ms 后真移除）。 */
const EXIT_MS = 240;

/** 无暂存标注卡的稳定空数组（NoticeDraftBlock 引用稳定性用）。 */
const EMPTY_DRAFTS: NoticeDraft[] = [];

/** 无切档过渡的稳定空值（levelFx 引用稳定性用——相等即复用，不触发重渲）。 */
const EMPTY_FX: { leaving: ReadonlySet<string>; entering: ReadonlySet<string> } = {
  leaving: new Set(),
  entering: new Set(),
};

/** 级别语义色/图标（配色/图标单点，横幅与卡片共用；error 玫红 / warn 琥珀 /
 *  info 天蓝——与提醒横幅的 amber 撞色时靠图标与标头区分）。2026-12-22
 *  collector_c6d7c49c 级别筛选条起搬到 features/notice/notice-tone.ts（筛选条
 *  同用，留在这里会与它循环 import）。 */

/** 通知样式卡片正文（item-card 在 noticeOf 命中时替换 ItemCardBody）——
 *  级别图标 + 「系统通知 · 来源」标头 + 标题 + 摘要 + 提示行（actions 槽保留
 *  已处理/归档/删除等卡片动作；点击卡片仍走原有 onClick = 打开编辑看全文）。 */
export function NoticeBody({
  item,
  notice,
  actions,
}: {
  item: NoticeItem;
  notice: NoticeMeta;
  actions?: ReactNode;
}) {
  const { locale, t } = useT();
  const tone = TONE[notice.level];
  const Icon = tone.icon;
  // 通知正文里的 ISO UTC 时刻按**读者本地时区**渲染（2026-10-26
  // collector_997d6d9a：路由告警等 Agent 写入的正文带 Z 时刻，同一份通知
  // 印尼/美国用户各看各的钟点）。摘要只取核心段（详情折叠，
  // 2026-12-01 collector_w09khsry）——卡片速览不该拿详情占版面。
  // useMemo：临时对象每次渲染新建会击穿 cards.ts 的 item 引用缓存
  // （stabilizeItems 保证 item 引用随内容变，这里跟它一起变即可）。
  const excerpt = useMemo(
    () => cardExcerpt({ ...item, body: reportTimeText(splitNoticeBody(item.body).core) }),
    [item]
  );
  return (
    <div className="flex flex-col gap-2">
      <div className={cn("flex items-center gap-1.5 text-[11px] font-medium tracking-wider", tone.text)}>
        <Icon className="size-3.5 shrink-0" />
        <span>{t("notice.center")} · {noticeKindLabel(notice.kind, t)}</span>
        <span className="ml-auto font-normal tracking-normal normal-case text-muted-foreground">
          <RelativeTime ms={item.createdAt} locale={locale} />
        </span>
      </div>
      <div className="text-sm leading-snug font-medium">{reportTitle(item)}</div>
      {excerpt && (
        <p className="line-clamp-4 text-xs leading-relaxed whitespace-pre-line text-muted-foreground">
          {excerpt}
        </p>
      )}
      <div className="mt-0.5 flex items-center gap-2 pt-1 text-[11px]">
        <span className="text-muted-foreground">{t("notice.details")}</span>
        {actions && <span className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</span>}
      </div>
    </div>
  );
}

// 外部打开通道（logo 菜单「已读通知」入口用，lib/main-ime.ts showMainIme 同款
// 模块级模式）：NoticeCenterHost 常驻 Main，注册先于任何菜单点击。
let openCenterExternal: (() => void) | null = null;
let openSingleExternal: ((item: Item) => void) | null = null;

/** 打开通知中心（未读优先展示；无未读直接展开已读回看区）。 */
export function openNoticeCenter(): void {
  openCenterExternal?.();
}

/** 单条直达（collector_f149aabb）：未读仅一条时横幅点击弹通知本体，不走
 *  通知中心的列表壳。 */
export function openNoticeSingle(item: Item): void {
  openSingleExternal?.(item);
}

/** 顶栏未读入口。单条直达全文，多条进通知中心，已读可从快捷菜单回看。 */
export function NoticeBanner({ items: rawItems }: { items: Item[] }) {
  const { t } = useT();
  // 账户数据域硬闸（2026-10-30 collector_3c040276「切到 dierbo 竟弹了主账户
  // 的通知」）：通知是个人数据——横幅只认「我拥有的 ∪ 发给我的」，任何来源
  // 混进来的跨账户行（快照垫场/rtstore 缓存/换号窗口期的旧池）在这里一次
  // 拦死。use-items 出口已 scopeItems，这里幂等兜底（every 短路零开销）。
  // 发出去的（shareToUid=成员）随后滤掉（myNoticeItems，collector_09ddbac6）。
  // 瘦订阅并入（2026-12-11 事故驱动）：未读通知不等全量同步——重连期全量
  // init 挤中转要 11 分钟，瘦池（水位后新条目）秒级先到，横幅/通知中心立即可用。
  const thin = useNoticeThinPool();
  const items = useMemo(
    () => myNoticeItems(scopeItems(mergeNoticeThin(thin, rawItems)), myUid()),
    [thin, rawItems]
  );
  const { seenSet, effReadBefore } = useNoticeReadState();
  // 未读列表（lib/notice 的 openNotices 单点：跳过已读（seen 例外集 ∪
  // noticeReadBefore 时间水位——FIFO 挤出复活的根治，见 lib/notice.ts）；
  // 退出横幅唯一路径是用户点「知道了」——恢复压告警的隐式压制已撤）
  const unread = useMemo(
    () => openNotices(items.filter((it) => !it.resolved && !it.archived), seenSet, effReadBefore),
    [items, seenSet, effReadBefore]
  );
  // 应用内灵动岛让位（2026-10-29 用户定案「先弹应用内灵动岛，等它消失了
  // 才浮现通知横幅」）：胶囊**展示期**抑制横幅（灵动岛是更强的即时提醒，
  // 同屏重复）；胶囊超时/被点击收回后横幅照常浮现——横幅退场唯一路径是
  // 未读被「知道了」清零（2026-11-01 collector_a79e1e8d「没点知道了怎么能
  // 移除横幅」推翻旧「点击胶囊 → 抑制锁定到未读归零」：点开看了 ≠ 确认过，
  // 关掉通知中心未读还在，横幅就得在）。单例快照订阅（notice-popup.ts）
  // ——与组件挂载时序解耦
  const island = useSyncExternalStore(subscribeIsland, islandSnapshot, islandSnapshot);
  const yielded = island.shown;
  // 延迟卸载，让未读入口淡出。
  const { visible, leaving } = useExitKeep(unread.length > 0 && !yielded);
  // 退场快照：markSeen 即时生效会让 unread 变空，退场期间渲染冻结在退出
  // 前的内容（标题/级别色不闪变）
  const lastUnread = useRef(unread);
  if (unread.length > 0) lastUnread.current = unread;
  const shown = unread.length > 0 ? unread : lastUnread.current;
  if (!visible) return null;
  // 横幅按最高级别着色（error 压过 warn 压过 info）
  const top = shown.reduce<NoticeLevel>(
    (acc, x) => (TONE[x.notice.level].rank > TONE[acc].rank ? x.notice.level : acc),
    "info"
  );
  const tone = TONE[top];
  const label = shown.length === 1 ? reportTitle(shown[0]!.it) : t("topbar.quick.notices");
  return (
    <button
      type="button"
      title={label}
      disabled={leaving}
      aria-label={`${label} · ${shown.length}`}
      onClick={() => (shown.length === 1 ? openNoticeSingle(shown[0]!.it) : openNoticeCenter())}
      className={cn("library-notice", tone.text, leaving && "is-leaving")}
    >
      {top === "error" ? <AlertTriangle /> : <Bell />}
      <span>{shown.length > 99 ? "99+" : shown.length}</span>
    </button>
  );
}

/** 通知中心弹窗宿主（常驻 Main，collector_7ed66fa2）：持有已读水位与面板
 *  开态——NoticeBanner 与 logo 菜单入口都经 openNoticeCenter() 打开它，
 *  菜单在任何视图可达（横幅只在首页）。 */
export function NoticeCenterHost({ items: rawItems }: { items: Item[] }) {
  // 账户数据域硬闸（同 NoticeBanner）：通知中心/已读回看同样只认本账户；
  // 发出去的（shareToUid=成员）随后滤掉（myNoticeItems，collector_09ddbac6）。
  // 瘦订阅并入（同 NoticeBanner，2026-12-11）：未读列表不等全量同步；已读
  // 回看里的水位前行仍走全量池（rawItems），瘦池只增不减不破坏回看语义。
  const thin = useNoticeThinPool();
  const items = useMemo(
    () => myNoticeItems(scopeItems(mergeNoticeThin(thin, rawItems)), myUid()),
    [thin, rawItems]
  );
  const [single, setSingle] = useState<Item | null>(null);
  const [sound] = useSetting<boolean>("noticeSound", true);
  const uid = myUid();
  const queue = useMemo(() => urgentQueue(items, uid), [items, uid]);
  return <HandoffReceipts>
    <NoticePanel items={items} single={single} setSingle={setSingle} />
    <UrgentGate queue={queue} suspend={!!single && !!ownerHandoff(single)} sound={sound} onOpen={openNoticeSingle} />
  </HandoffReceipts>;
}

function NoticePanel({items, single, setSingle}: {
  items: Item[]; single: Item | null; setSingle: (item: Item | null) => void;
}) {
  const [confirmUrgent, setConfirmUrgent] = useState("");
  const { locale, t } = useT();
  const { seenSet, effReadBefore, markSeen, advanceReadBefore } = useNoticeReadWriter(items);
  // 未读列表（lib/notice 的 openNotices 单点：跳过已读（seen 例外集 ∪
  // noticeReadBefore 时间水位——FIFO 挤出复活的根治，见 lib/notice.ts）；
  // 退出横幅唯一路径是用户点「知道了」——恢复压告警的隐式压制已撤）
  const unread = useMemo(
    () => openNotices(items.filter((it) => !it.resolved && !it.archived), seenSet, effReadBefore),
    [items, seenSet, effReadBefore]
  );
  // 面板内列表：打开时快照（移除仍走显式动作，见 collector_9fad8129 快照
  // 语义保留在**移除**侧）。**新增侧 2026-11-30 collector_3a8c0371 起排队
  // 不插队**：在开期间新到的未读只进 queued（下方 effect），标题行出
  // 「N 条新通知」入口（headerExtra，不在正文流里），用户点它才合流——
  // prepend 不再把正在读的卡下移
  //（WKWebView 无 CSS scroll anchoring，滚动位置补偿不了，「把我在看的给
  // 移走了」的根因）。
  const [openList, setOpenList] = useState<Item[] | null>(null);
  // 待合流的新到未读（面板在开期间；从 live unread 重算，别端已读/删除自然
  // 掉出——见 lib/notice-queue 头注释）
  const deletedInPanel = useRef(new Set<string>());
  const [queued, setQueued] = useState<Item[]>([]);
  // 单条直达弹窗的条目（与 openList 互斥：任一打开时另一个必为 null）
  // 本次打开面板时是否带着未读（未读清零即关窗的基线，见下方 effect）
  const openedWithUnread = useRef(false);

  // ── 级别筛选状态（2026-12-22 collector_c6d7c49c，语义见文件头「级别筛选」
  //    与 lib/notice-level.ts）──
  // 筛选值属于一次面板会话：关面板即清（下方 effect）、重开恒「全部」。
  const [levelFilter, setLevelFilter] = useState<NoticeLevelFilter>("all");
  // 切档过渡（EXIT_MS 后清空）：leaving = 原位收拢退场中的未读卡 id；
  // entering = 已读回看里新露出、挂载时要播进场动画的卡 id（未读卡恒带
  // 进场类，挂载即播，不必记）。seq/定时器管连点：后一次切档接管清场。
  const [levelFx, setLevelFx] = useState<{ leaving: ReadonlySet<string>; entering: ReadonlySet<string> }>(EMPTY_FX);
  const levelSeqRef = useRef(0);
  const levelTimerRef = useRef(0);
  // 已读折叠区这次展开不吃「滚到已读区头」 effect（切档回顶优先，见 switchLevel）
  const skipFoldScrollRef = useRef(false);

  // 新到通知进**队列**（collector_3a8c0371）：unread 是 live 重算（items /
  // noticeSeen 一变即变），面板还没有的未读只算入 queued，不碰 openList——
  // 用户点入口才合流（mergeQueued）。相等判定保引用，避免每个 live 帧造新
  // 数组触发重渲。面板关闭时清空。
  useEffect(() => {
    if (openList === null) {
      deletedInPanel.current.clear();
      setQueued((prev) => (prev.length > 0 ? [] : prev));
      return;
    }
    // 撤销或服务端拒绝后，已展示过的通知按时间归位，不冒充「新通知」。
    const missing = noticeQueueNext(openList, unread.map((x) => x.it));
    const restored = missing.filter((it) => deletedInPanel.current.has(it.id));
    if (restored.length) {
      setOpenList((prev) => prev && [...prev, ...noticeQueueNext(prev, restored)]
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)));
    }
    const next = restored.length ? missing.filter((it) => !deletedInPanel.current.has(it.id)) : missing;
    setQueued((prev) => sameNoticeIds(prev, next) ? prev : next);
  }, [unread, openList]);

  // 标题行新到入口的进出场动画（CLAUDE.md「UI 一律动画化」）：退场期间渲染
  // 冻结在合流前的计数（点入口 → queued 清空，入口淡出、新卡进场同步播）。
  const { visible: queuedPillVisible, leaving: queuedPillLeaving } = useExitKeep(
    queued.length > 0
  );
  const queuedFrozenN = useRef(0);
  if (queued.length > 0) queuedFrozenN.current = queued.length;

  /** 点「N 条新通知」入口：新到（newest first）prepend 到列表顶部并滚回
   *  顶部展示它们——这是用户主动动作，位移符合预期；在此之前视口纹丝不动。 */
  const listTopRef = useRef<HTMLDivElement>(null);
  const mergeQueued = () => {
    if (queued.length === 0) return;
    setOpenList((prev) => (prev ? mergeQueuedNotices(queued, prev) : prev));
    setQueued([]);
    // 合流后回顶（commit 后下一帧瞬移）。⚠️ 不用 scrollIntoView（2026-11-30
    // collector_10502b68「点 badge 后卡片上移、footer 下多空行」）：它的滚动
    // 链会滚**每一个可滚祖先**——footer 的 80vh 避让底板让壳恒虚高成暗滚动
    // 容器，scrollIntoView 把壳一起滚了（内容整体上移 + footer 与底缘露空隙）。
    // 回顶语义只需要滚正文滚动区，scrollTop 直设零滚动链。
    requestAnimationFrame(() => {
      const scroller = listTopRef.current?.closest<HTMLElement>("[data-ime-body]");
      if (scroller) scroller.scrollTop = 0;
    });
  };

  // ── 面板内卡片退出动画（2026-10-29 collector_70f721df「以后都要动画化」）──
  // exiting = 退出中的 id（未读区卡片原位收拢）；readExit = 已读区被删除
  // 条目的原位插回（entry + 点击时索引——乐观移除后 readList 已没有它）。
  // beginExit 统一时序：立即进退出态，EXIT_MS 后真摘（openList filter +
  // 清标记）。定时器挂 ref 随卸载清理。
  const [exiting, setExiting] = useState<Set<string>>(new Set());
  // byFilter = 级别筛选切档时隐去的卡（2026-12-22 collector_c6d7c49c）：与删除
  // 退场走同一条原位插回通道，区别在退场期间整卡 inert（不可点）且切档时
  // 整组重算；删除退场的条目不受切档影响。ord = 该行在全量已读序列里的
  // 位次（同索引多条插回时的先后依据，见 mergedRead）。
  const [readExit, setReadExit] = useState<
    Map<string, { entry: { it: Item; notice: NoticeMeta }; index: number; byFilter?: boolean; ord?: number }>
  >(new Map());
  const exitTimers = useRef(new Map<string, number>());
  useEffect(
    () => () => {
      for (const t of exitTimers.current.values()) window.clearTimeout(t);
      window.clearTimeout(levelTimerRef.current);
    },
    []
  );
  // 关面板：筛选值与过渡标记随面板会话清空——带着旧筛选重开会出现「标题
  // 写着 N 条未读、列表却一条没有」。
  useEffect(() => {
    if (openList !== null) return;
    setLevelFilter((f) => (f === "all" ? f : "all"));
    setLevelFx((f) => (f === EMPTY_FX ? f : EMPTY_FX));
    window.clearTimeout(levelTimerRef.current);
    setReadExit((prevMap) =>
      [...prevMap.values()].some((e) => e.byFilter)
        ? new Map([...prevMap].filter(([, e]) => !e.byFilter))
        : prevMap
    );
  }, [openList]);
  const beginExit = (id: string) => {
    if (exiting.has(id)) return;
    setExiting((prev) => new Set(prev).add(id));
    const t = window.setTimeout(() => {
      exitTimers.current.delete(id);
      setExiting((p) => {
        const x = new Set(p);
        x.delete(id);
        return x;
      });
      setOpenList((p) => (p ? p.filter((x2) => x2.id !== id) : p));
    }, EXIT_MS);
    exitTimers.current.set(id, t);
  };

  // ── 跨端已读/删除跟随（2026-12-04 collector_3424efcc 第三轮「Mac 点了
  //    知道了，移动端通知中心里那条还挂着」根治）──
  // openList 是打开时快照 + 在开期间只经「N 条新通知」合流（新到排队不
  // 插队，collector_3a8c0371）；移除侧此前只走**本机**显式动作（点「知道
  // 了」/删除）。别端点「知道了」后 live unread（seen/readBefore 跨端同步
  // 即重算）已把该条掉出，但快照不跟随 = 卡永远挂在面板里——用户三轮实锤
  // 的病灶（横幅/系统通知栏/前台 heads-up 前两轮已治，这是通知中心本体）。
  // 修法：live unread 每变一次，把 openList 里已**不再是未读**的卡走
  // beginExit 收拢退场（与本机点「知道了」同一条动画路径）；退出中
  // （exiting）的不动（动画在播，beginExit 亦有防重入）。别端删除/归档同
  // 理掉出（items live）。全部掉出 → unreadLeft 清零 → 上方 yx7w5QV9
  // 「未读清零即关窗」自动接管，与本机点完最后一条同拍。
  const unreadIds = useMemo(() => new Set(unread.map((x) => x.it.id)), [unread]);
  useEffect(() => {
    if (openList === null) return;
    for (const it of openList) {
      if (!unreadIds.has(it.id)) beginExit(it.id);
    }
  }, [unreadIds, openList]); // beginExit：exiting 防重入，闭包恒稳无陷阱

  // 已读回看列表（collector_314937e7）：lib/notice 的 readNotices 单点（logo
  // 菜单计数同口径，已读 = seen 例外集 ∪ 时间水位）——面板正在展示的除外
  // （防双份）；单条「知道了」后条目从未读区消失、落进这里，关掉面板也
  // 留得住（水位在 settings，本体在库里）。
  // readAll = 全量（筛选条「有无通知」与切档退场清单的底）；readList = 当前
  // 级别档位下展示的（collector_c6d7c49c 级别筛选，未读区与已读区一起过滤）。
  const readAll = useMemo(
    () => readNotices(items, seenSet, effReadBefore, new Set((openList ?? []).map((x) => x.id))),
    [items, seenSet, effReadBefore, openList]
  );
  const readList = useMemo(
    () => (levelFilter === "all" ? readAll : readAll.filter((x) => x.notice.level === levelFilter)),
    [readAll, levelFilter]
  );
  // 已读区渲染序列：readList 原序 + 被删除条目按点击时索引插回原位（收拢
  // 动画期间原位渐隐；乐观移除后 readList 已没有它）。双份防御：live 推迟
  // 导致条目仍在 readList 时不插回。
  // 同索引多条（级别切档时相邻几张一起隐去，前面的存活条数相同——删除退场
  // 不会同索引）：按 ord（全量序列位次）倒序处理，列表里靠下的先插回，靠上
  // 的后插才能落回它上面（splice 同位后插者在前；实测不倒序会把第二张排到
  // 第一张上面）。
  const mergedRead = useMemo(() => {
    if (readExit.size === 0) return readList;
    const out = [...readList];
    const gone = [...readExit.values()].sort((a, b) => b.index - a.index || (b.ord ?? 0) - (a.ord ?? 0));
    for (const g of gone) {
      if (out.some((x) => x.it.id === g.entry.it.id)) continue;
      out.splice(Math.min(g.index, out.length), 0, g.entry);
    }
    return out;
  }, [readList, readExit]);
  // ── 通知动作目标定点订阅（2026-11-06 collector_fa11ca0d 实锤）──
  // schedule 类动作的目标条目（定时任务条目）等待下轮的常态是 resolved，
  // 不在宿主活跃池里（已解决订阅还是条件激活 + 分页的）——按**展示中**
  // 通知（未读快照 ∪ 单条直达 ∪ 已读回看）的 targetIds 定点订阅一份
  // （useNoticeTargets 的 id $in live query），面板全关时 ids 空 = 订阅暂停。
  const targetsOpen = openList !== null || single !== null;
  const actionTargetIds = useMemo(() => {
    if (!targetsOpen) return [] as string[];
    const shown = single
      ? [single]
      : [...(openList ?? []), ...mergedRead.map((x) => x.it)];
    const ids = new Set<string>();
    for (const it of shown) for (const a of noticeActionsOf(it)) if (a.targetId) ids.add(a.targetId);
    return [...ids];
  }, [targetsOpen, single, openList, mergedRead]);
  // 双通道并集（2026-11-06 collector_1gof11aw 真机实锤）：定点订阅
  // （上方 acrMaHNg 段）之外，宿主活跃池补漏——移动端出现「$in 定点帧未达
  // → chips 恒灰点不了」而通知本体正是从池里渲染出来的（池必有行）。定点
  // 订阅优先（resolved 目标只有它能解），池兜底（帧在途/抖动丢失时目标照常
  // 解析，chips 立即可点）。两通道都是 Map<id, Item>，取并集零成本。
  const subTargets = useNoticeTargets(actionTargetIds);
  const actionTargets = useMemo(() => {
    if (subTargets.size === 0)
      return items.length > 0 ? new Map(items.map((x) => [x.id, x] as const)) : subTargets;
    const merged = new Map(subTargets);
    for (const it of items) if (!merged.has(it.id)) merged.set(it.id, it);
    return merged;
  }, [subTargets, items]);
  // 解析遥测（collector_1gof11aw）：面板开着且有动作目标时，2.5s 后两通道
  // 仍未解出 = 真机灰态签名——一条 info 进 deviceLog（仅缺失时记，每次开
  // 面板至多一条，不刷屏），下次报障直接有答案。⚠️ 池引用高频更新，定时器
  // 不能挂 items/subTargets 依赖（会被每帧重置永不发）——ref 发射时读最新。
  // ⚠️ 2026-11-24 collector_1a698fcb 实锤「同一条日志每 10s 刷一次」：
  // actionTargetIds 随通知列表重渲换引用，effect 反复重挂 → 原「每次开面板
  // 至多一条」并未生效（连接抖动期 sub=0 时尤其吵）。补签名去重：同一批
  // 缺失 id 只在「本面板会话内首次」记一条，集合变了才再记；关面板重置。
  const targetsProbeRef = useRef({ sub: subTargets, pool: items });
  targetsProbeRef.current = { sub: subTargets, pool: items };
  const missLoggedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!targetsOpen) {
      missLoggedRef.current = null;
      return;
    }
    if (actionTargetIds.length === 0) return;
    const t = window.setTimeout(() => {
      const { sub, pool } = targetsProbeRef.current;
      const poolIds = new Set(pool.map((x) => x.id));
      const missing = actionTargetIds.filter((id) => !sub.has(id) && !poolIds.has(id));
      if (missing.length === 0) return;
      const sig = missing.join(",");
      if (missLoggedRef.current === sig) return; // 同一批缺失已记过：不刷屏
      missLoggedRef.current = sig;
      logDiag(
        "notice-target-miss",
        `通知动作目标双通道未解析（sub=${sub.size} pool=${poolIds.size}）：${sig}`,
      );
    }, 2500);
    return () => window.clearTimeout(t);
  }, [targetsOpen, actionTargetIds]);
  // 折叠区展开态；打开面板时定初值（openCenter）——纯回看场景直接展开
  const [showRead, setShowRead] = useState(false);
  // 折叠区展开/收起动画（延迟卸载：收起先淡出再摘内容）。⚠️ 不做高度动画
  // （2026-10-31 collector_7c45b522「已读通知展开的时候整个系统弹窗都在
  // 抖动」）：本弹窗高度随内容自适应（超长才内滚 max-h 85svh），grid-rows
  // 0fr→1fr 过渡会把弹窗高度逐帧顶高 = 整窗抖动（WebView 逐帧改布局必
  // 撕裂，memory 同源先例）——已读区改**纯淡入淡出 + 高度一帧到位**，展开
  // 内容超过上限后自然只剩滚动高度变化，弹窗尺寸稳定。
  const { visible: readFoldVisible, leaving: readFoldLeaving } = useExitKeep(showRead);
  // 展开即滚到已读区头（collector_7c45b522 下半句「展开的时候放到上边来，
  // 刚开始就不用手滚了」）：折叠区在列表底部，不滚的话展开的内容还在
  // 视口外。commit 后下一帧瞬移（ResolvedSection 展开滚动先例 behavior:auto
  // ——smooth 动画拖慢「内容进入视口」的感知）。多选 enterSel 的自动展开
  // 走同一 effect。
  const readFoldRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showRead) return;
    // 切档自动展开这一次让位给切档回顶（switchLevel）：同一帧两处滚动写入
    // 会打架——回顶才是「换了一份列表从头看」的本意
    if (skipFoldScrollRef.current) {
      skipFoldScrollRef.current = false;
      return;
    }
    // 滚到已读区头 = 正文滚动区内对齐（⚠️ 不用 scrollIntoView——滚动链会连
    // 壳一起滚，见 mergeQueued 处 collector_10502b68 注释）：目标顶相对滚动
    // 容器的偏移直设 scrollTop，只动正文区
    const id = requestAnimationFrame(() => {
      const el = readFoldRef.current;
      const scroller = el?.closest<HTMLElement>("[data-ime-body]");
      if (!el || !scroller) return;
      scroller.scrollTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    });
    return () => cancelAnimationFrame(id);
  }, [showRead]);

  // ── 已读回看增量渲染（2026-11-14 用户实锤「系统通知弹窗移动端滚动
  //    不了」：已读区累积 217 张完整通知卡一次进 DOM = 91605px 滚动内容，
  //    Android WebView 超长滚动层光栅化爆预算——滚动手势不再移动内容
  //    （「滚动不了」）；桌面 Chrome 无层高限看不出问题）──展开先挂最近
  //    READ_PAGE 张，哨兵进入提前量（rootMargin）即补一批；面板重开 /
  //    折叠态切换时水位重置。已读卡的 NoticeActionRow 定点订阅目标集
  //    （actionTargetIds）只算「展示中」——slice 后天然只含挂载的卡，
  //    订阅面同步瘦身。未读列表不设限（横幅在管，常态个位数）。
  const READ_PAGE = 20;
  const [readLimit, setReadLimit] = useState(READ_PAGE);
  const hasMoreRead = mergedRead.length > readLimit;
  // 面板重开 / 折叠态切换 / 切级别档位都换了一份列表 → 分页水位回第一批
  useEffect(() => {
    setReadLimit(READ_PAGE);
  }, [showRead, openList === null, levelFilter]);
  // 哨兵 IO 走 callback ref（元素挂载即 observe / 卸载即断开）而非
  // effect+deps：面板关了重开时 showRead 残留 true、hasMoreRead 恒 true，
  // deps 全无变化 → effect 不重跑 → 新一层面板哨兵无人观察（dev 实测
  // monkey-patch IO 证实 observe 从未发出）。ref 回调跟 DOM 生命周期走，
  // 哨兵只在 hasMoreRead 时渲染，补完自动卸载收尾。
  const readMoreIoRef = useRef<IntersectionObserver | null>(null);
  const readMoreTeardownRef = useRef<(() => void) | null>(null);
  // ── 补页静止门 + IO 退役为兜底（2026-11-16 collector_88001eaa「系统通知
  //    弹窗一下滑到底部，卡片内容疯狂闪动」）──两层病灶：
  //    ① 快速甩到底时哨兵 800px 提前量在**滚动进行中**连续命中，每批同步
  //    挂 READ_PAGE 张完整 md 通知卡 = ~200ms 主线程长帧（dev 帧记录实测：
  //    每批内容 +5900~7000px 伴随一帧 200ms）；弹窗滚动是 takeOverScroll
  //    的 JS scrollTop 逐帧驱动（合成器 hit-test 失效的兜底路径，无原生
  //    滚动可托底），长帧期间滚动冻结、帧后大跳，WebView 呈现层再叠撕裂
  //    ——快速甩动连吃数批即「疯狂闪动」。修法：滚动进行中**先挂起**，
  //    静止 ≥READ_IDLE_MS 再补页（挂载长帧落在停手后，无感）。
  //    ② Chromium 对 fixed 弹窗内滚动区的 IO 交叉计算同样失效（与 hit-test
  //    同源，dev 实测：哨兵物理在提前量内——甚至视口内——IO 恒报 false；
  //    仅滚动进行中偶发给出正确值；同位置新插元素对照复现）。2026-11-14
  //    上线时「滚动能加载」恰好只验证了这条半瞎路径。修法：命中检测脱离
  //    IO——scroll/静止后**同步读 rect**（布局几何正确）判提前量；IO 保留
  //    为其他环境/未来修复的兜底快路径（fire 走同一静止门，无害）。
  //    滚动活动监听挂**滚动容器**（从哨兵向上找第一个 overflow-y 可滚祖先）
  //    而非哨兵自己：scroll 的 target 是 scroller、wheel/touchmove 冒泡路径
  //    是「手势 target → 其祖先链」——哨兵是 scroller 的后代，事件路径根本
  //    不经过它；挂 scroller 才全通道覆盖（含 takeOverScroll glide 的逐帧
  //    scrollTop——scroll 事件照发）。──
  const READ_IDLE_MS = 250;
  const readActiveAtRef = useRef(0);
  const readPageDeferRef = useRef(0);
  const observeReadMore = useCallback((el: HTMLDivElement | null) => {
    readMoreIoRef.current?.disconnect();
    readMoreIoRef.current = null;
    readMoreTeardownRef.current?.();
    readMoreTeardownRef.current = null;
    if (readPageDeferRef.current) {
      window.clearTimeout(readPageDeferRef.current);
      readPageDeferRef.current = 0;
    }
    if (!el) return;
    let host: HTMLElement | null = el.parentElement;
    while (host) {
      const oy = getComputedStyle(host).overflowY;
      if (oy === "auto" || oy === "scroll") break;
      host = host.parentElement;
    }
    // 哨兵接近判定：同步读 rect（布局几何可靠——IO 的交叉计算在 fixed
    // 弹窗滚动区是坏的，见上方注释②）
    const near = () => el.getBoundingClientRect().top < window.innerHeight + 800;
    const maybePage = () => {
      // 滚动静止判定：距最后一次滚动活动不足阈值 = 还在滚，挂起等复查
      //（定时器到点重验，滚个不停就顺延到静止；静止是必然终态——
      // wheel/touchmove 停发、glide 停帧、scroll 停发）
      if (performance.now() - readActiveAtRef.current < READ_IDLE_MS) {
        if (!readPageDeferRef.current)
          readPageDeferRef.current = window.setTimeout(
            () => {
              readPageDeferRef.current = 0;
              maybePage();
            },
            READ_IDLE_MS + 50
          );
        return;
      }
      if (!near()) return;
      setReadLimit((l) => l + READ_PAGE);
      // 补页后哨兵若仍在提前量内（一批不足 800px 的短卡流）主动复查连补；
      // 哨兵卸载（hasMoreRead 耗尽/面板关）即 isConnected 断，循环自然终止。
      // 复查走统一入口：用户恰好又开滚则自动顺延，不漏补。
      requestAnimationFrame(() => {
        if (!el.isConnected) return;
        if (near()) maybePage();
      });
    };
    const scheduleIdleCheck = () => {
      if (!readPageDeferRef.current)
        readPageDeferRef.current = window.setTimeout(
          () => {
            readPageDeferRef.current = 0;
            maybePage();
          },
          READ_IDLE_MS + 50
        );
    };
    const markActive = () => {
      readActiveAtRef.current = performance.now();
      scheduleIdleCheck();
    };
    if (host) {
      host.addEventListener("scroll", markActive, { passive: true });
      host.addEventListener("wheel", markActive, { passive: true });
      host.addEventListener("touchmove", markActive, { passive: true });
      readMoreTeardownRef.current = () => {
        host?.removeEventListener("scroll", markActive);
        host?.removeEventListener("wheel", markActive);
        host?.removeEventListener("touchmove", markActive);
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) maybePage();
      },
      // 提前量 800px：新一批在进入视口前已挂载，追加无「突然出现」观感
      //（正常环境下的快路径兜底——见上方注释②）
      { rootMargin: "800px 0px" }
    );
    io.observe(el);
    readMoreIoRef.current = io;
    // 挂载即查一次：覆盖「初始已接近」（短列表展开即近/IO 半瞎环境）
    maybePage();
  }, []);

  // ── 级别筛选（2026-12-22 collector_c6d7c49c「给 collector 的系统通知增加
  //    筛选，能快速筛出不同层级的通知」；语义与纯函数见 lib/notice-level.ts、
  //    文件头「级别筛选」）───
  // 面板内未读（不含退出中）= 「N 条未读」与未读清零关窗的口径（**不随筛选
  //    变**——被筛掉的未读仍是未读）；
  // visibleUnread = 当前档位看得见的未读 = 多选池、全选目标、「全部知道了」
  //    目标的同一份口径（levelAckTarget）。
  const panelUnread = useMemo(() => levelAckTarget(openList ?? [], "all", exiting), [openList, exiting]);
  const visibleUnread = useMemo(
    () => (levelFilter === "all" ? panelUnread : panelUnread.filter((it) => noticeItemMatchesLevel(it, levelFilter))),
    [panelUnread, levelFilter]
  );
  // 筛选条各档未读数：面板未读 ∪ 排队新到（与标题「N 条未读」同源，四个
  // 级别之和恒等于「全部」）
  const levelCounts = useMemo(
    () => countUnreadByLevel(queued.length > 0 ? [...panelUnread, ...queued] : panelUnread),
    [panelUnread, queued]
  );
  // 面板里一条通知都没有（未读快照与已读回看都空）→ 筛选条整条收起
  const hasAnyNotice = (openList?.length ?? 0) > 0 || readAll.length > 0;
  /** 切档：隐去的卡原位收拢、新露出的卡进场；新档位没有未读就直接展开
   *  已读回看（纯回看口径同 openCenter）；列表回顶。 */
  const switchLevel = (next: NoticeLevelFilter) => {
    if (next === levelFilter) return;
    // 多选属于一次筛选视图：切档即退出——隐去的卡不能带着勾选被批量删掉
    exitSel();
    // 退场清单（纯函数 planLevelSwitch）：切换前在屏上、新档位下要隐去的。
    // 未读区「在屏上」= 匹配当前档位 ∪ 上一轮还在退场中（连点收敛）；已读区
    // 只管折叠区**已挂载**的那一段（没挂出来的无退场可言），但行取全量
    // readAll——退场索引才算得上「新列表里的位次」（把它前面新露出的行
    // 也数进去）。
    const prev = levelFilter;
    const prevLeaving = levelFx.leaving;
    const unreadPlan = planLevelSwitch(
      (openList ?? []).map((it) => ({ id: it.id, notice: noticeOf(it) })),
      next,
      (r) => noticeLevelMatch(r.notice?.level ?? "info", prev) || prevLeaving.has(r.id)
    );
    // 已读区「在屏上」= 折叠区**已挂载**的那一段（收起时一张都没挂出来，不造
    // 退场项）∪ 上一轮还在退场中的（连点收敛：新档位不要它就继续收拢）
    const renderedRead = new Set<string>(showRead ? readList.slice(0, readLimit).map((x) => x.it.id) : []);
    for (const [id, e] of readExit) if (e.byFilter) renderedRead.add(id);
    const readPlan = planLevelSwitch(
      readAll.map((x, ord) => ({ id: x.it.id, notice: x.notice, entry: x, ord })),
      next,
      (r) => renderedRead.has(r.id)
    );
    const leaving = new Set(unreadPlan.leaving.map((l) => l.row.id));
    const entering = new Set(readPlan.entering.map((r) => r.id));
    setLevelFx({ leaving, entering });
    // 已读区退场项整组重算写回（上一轮的筛选退场项先摘——还在退场的若新
    // 档位不要它会按新索引重新入组；删除退场的条目原样保留）
    const dropFilterExits = (m: typeof readExit) =>
      [...m.values()].some((e) => e.byFilter) ? new Map([...m].filter(([, e]) => !e.byFilter)) : m;
    const gone = readPlan.leaving;
    setReadExit((prevMap) => {
      const m = dropFilterExits(prevMap);
      for (const g of gone)
        m.set(g.row.id, { entry: g.row.entry, index: g.index, byFilter: true, ord: g.row.ord });
      return m;
    });
    // 过渡标记 EXIT_MS 后清（与卡片收拢同拍）；连点时后一次接管清场
    const seq = ++levelSeqRef.current;
    window.clearTimeout(levelTimerRef.current);
    if (leaving.size > 0 || entering.size > 0 || gone.length > 0) {
      levelTimerRef.current = window.setTimeout(() => {
        if (levelSeqRef.current !== seq) return;
        setLevelFx(EMPTY_FX);
        setReadExit(dropFilterExits);
      }, EXIT_MS);
    }
    setLevelFilter(next);
    if (unreadPlan.shown.length === 0 && !showRead) {
      skipFoldScrollRef.current = true;
      setShowRead(true);
    }
    // 回顶：换档 = 换一份列表，从头看（位移由用户主动切档触发——与合流新到
    // 同理；不用 scrollIntoView，理由见 mergeQueued）
    requestAnimationFrame(() => {
      const scroller = listTopRef.current?.closest<HTMLElement>("[data-ime-body]");
      if (scroller) scroller.scrollTop = 0;
    });
  };

  // 当前级别的最后一条退出时，沿用切档逻辑清掉多选、同步已读区和滑块。
  // 全量清零仍由原有的关窗逻辑处理，避免退出期间展开已读区。
  useLayoutEffect(() => {
    if (levelFilter !== "all" && levelCounts.all > 0 && !levelCounts[levelFilter]) switchLevel("all");
  }, [levelCounts, levelFilter]);

  /** 关闭通知中心（X / esc）：只关面板不标已读——「知道了」是唯一已读动作
   *  （2026-10-27 collector_f0e68ef7 用户实锤「部分条目我还没点知道了呢，
   *  怎么横幅就没了」；此前关闭即把展示过的全部标已读，替用户消了没确认
   *  的通知）。批量确认走「全部知道了」按钮（ackAll）。 */
  const closeCenter = () => {
    exitSel();
    setOpenList(null);
  };

  /** 「全部知道了」：显式批量确认——面板内未读全部标已读再关闭（推进
   *  noticeReadBefore 时间水位，旧回执自动退出查询范围）。
   *  级别筛选下只确认**看得见的**（collector_c6d7c49c）：时间水位是「≤ 某时刻
   *  全部已读」的口径，会连带盖住被筛掉的其他级别未读——改走单条「知道了」
   *  同款的例外集（逐 id），其他级别的未读原样留着。 */
  const ackAll = () => {
    if (levelFilter === "all") {
      if (openList?.length)
        advanceReadBefore(Math.max(...openList.map((it) => it.createdAt ?? 0)));
    } else if (visibleUnread.length > 0) {
      markSeen(visibleUnread);
    }
    exitSel();
    setOpenList(null);
  };

  // ── 多选删除（2026-10-29 collector_835fe13b「系统通知这边也要支持多选
  //    删除」）── footer「多选」进入选择模式：**只覆盖未读通知**（2026-11-09
  //    collector_81ca16a1 用户定案「多选未读的那些通知啊！不要勾选已读
  //    （折叠）的那些」——旧版进入时自动展开已读折叠区、已读也可勾，用户
  //    明确否掉）：未读卡片出 checkbox，已读回看不参与（不展开、不渲染
  //    checkbox、不进可选池）；footer 切「全选 / 取消 / 删除（N）」，全选 =
  //    全部未读。没有未读时「多选」入口不出现（无可多选对象）。批量走
  //    confirmAndDelete(items[])（确认文案「N 条内容」）。交互语义对齐
  //    已发送消息卡多选删除（collector_1986aefd）；
  //    分类/归档/搜索视图的通知卡片走主界面全局多选，无需另做。面板关闭 /
  //    全部知道了时退出选择模式（选择态属于一次面板会话）。
  const [selMode, setSelMode] = useState(false);
  const [selIds, setSelIds] = useState<Set<string>>(new Set());
  // 可选池 = **当前级别档位看得见的未读**（visibleUnread；已读回看不参与
  // 多选，readList 已排除面板展示中的条目，无双份）。级别筛选下隐去的未读
  // 不进池（collector_c6d7c49c）：全选与批量删除只作用于看得见的卡，切档
  // 即退出多选（switchLevel）——不存在「勾着却看不见」的选中项。
  const selPool = useMemo(() => visibleUnread, [visibleUnread]);
  const enterSel = () => {
    setSelMode(true);
    setSelIds(new Set());
  };
  const exitSel = () => {
    setSelMode(false);
    setSelIds(new Set());
  };
  const toggleSel = (id: string) =>
    setSelIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  // 全选目标 = 当前档位下全部看得见的未读（2026-11-09 collector_81ca16a1：已读
  // （折叠）部分一律不进多选——目标集/覆盖判定/补齐合并三函数在
  // lib/notice-select（纯函数，scripts/smoke-notice-select.mjs 同款代码单测）；
  // 手动多勾不影响「已全选」态，全选为补齐合并不冲掉已手动勾上的条目。
  const selTarget = useMemo(() => selectAllTarget(visibleUnread), [visibleUnread]);
  const allSel = isAllSelected(selTarget, selIds);
  const toggleAllSel = () => {
    if (allSel) return setSelIds(new Set());
    setSelIds(mergeSelectAll(selIds, selTarget));
  };

  /** 关闭单条直达弹窗：只关不标已读；确认走卡片的「知道了」（onAck）。 */
  const closeSingle = () => { setConfirmUrgent(""); setSingle(null); };

  // 单通知正文容器 + 续做留痕（2026-11-23 collector_1bc72435 选中文本追加
  // 指令）：正文里拖选一段 → 选区旁浮出指令输入框（NoticeQuotePop），提交
  // 连同引用片段 resume 派回原会话。仅 continueSession 留痕在的通知渲染。
  const singleBodyRef = useRef<HTMLDivElement>(null);

  // 查看类弹窗 FAB 提层注册（2026-10-28 collector_a68efd75 用户需求「查看
  // 通知的时候也要显示右下 fab，方便边看边记录」）：通知中心与单条直达
  // 任一开着 → QuickEntry 的 FAB 提层到弹窗之上。点 FAB **不关本弹窗**
  // （默认 keep，2026-10-29 collector_2b47b496 实锤「按下 fab 就不应该把
  // 预览弹窗给关掉，我还要继续看」）——快录 sheet 叠在最上层，收起即回来
  const noticeOpen = openList !== null || single !== null;
  useEffect(() => {
    if (!noticeOpen) return;
    return registerFabViewer("notice", () => {
      setSelMode(false); // 关面板即清选择态（setter 恒稳，旧闭包无陷阱）
      setSelIds(new Set());
      setOpenList(null);
      setSingle(null);
    });
  }, [noticeOpen]);

  // 应用内灵动岛让位（2026-10-29 collector_9fad8129）：通知中心列表在开时，
  // 新到通知排队进面板（上方队列 effect）——到达胶囊不再重复滑下（同一事件
  // 双呈现，且胶囊 z-60 浮在弹窗上方挡内容）；系统通知/铃声/震动照发。
  // 单条直达弹窗**不**抑制——它只展示一条，胶囊仍是进中心的通道。
  const centerOpen = openList !== null;
  useEffect(() => {
    if (!centerOpen) return;
    islandSuppress(true);
    return () => islandSuppress(false);
  }, [centerOpen]);

  /** 打开通知中心：以当前未读起底（在开期间新到经上方合流 effect 即时进
   *  列表，不再是死快照）；无未读（纯回看）时直接展开已读区。筛选恒从
   *  「全部」起（关面板时的清空 effect 之外再钉一道，不依赖 effect 时序）。 */
  const openCenter = () => {
    setSingle(null); // 与单条直达互斥
    exitSel(); // 选择态属于上一次面板会话，重开即清
    setLevelFilter("all");
    openedWithUnread.current = unread.length > 0;
    setOpenList(unread.map((x) => x.it));
    setShowRead(unread.length === 0);
  };

  // ── 未读清零即关窗（2026-11-23 collector_27e1bed9 用户需求「如果所有未读
  //    通知都没了（点知道了或直接删掉），就应该直接关闭整个系统通知弹窗」）──
  // 计数取面板内**未在退出中**的未读卡 + 排队中的新到（collector_3a8c0371
  // 起新到不再自动插进列表，但仍算面板内未读——未看的新通知还在，就不该
  // 被「最后一条知道了」连带关掉）：最后一条「知道了」/删除一触发即清零，
  // 等它的收拢动画播完（EXIT_MS，与卡片退场同拍）再关整个弹窗（含已读折叠
  // 区）。期间新到的未读进队列使计数回正 → 定时器随依赖变化取消，不到
  // 「全没了」就不关。纯回看打开（logo 菜单「已读通知」入口、无未读基线）
  // 不参与——那里本来就没有未读，关掉就没得看了。
  // 计数恒走**全量未读**（panelUnread，不随级别筛选变——被筛掉的未读仍是未读）
  const displayedUnread = panelUnread.length;
  const unreadLeft = displayedUnread + queued.length;
  useEffect(() => {
    if (openList === null || !openedWithUnread.current || unreadLeft > 0) return;
    const t = window.setTimeout(() => {
      openedWithUnread.current = false;
      closeCenter();
    }, EXIT_MS + 40);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openList, unreadLeft]);

  /** 单条直达（横幅未读仅一条）：直接弹通知本体，不带中心壳（无「系统
   *  通知」标题/列表/已读折叠/「全部知道了」——collector_f149aabb）。
   *  打开**不**标已读（2026-11-01 collector_a79e1e8d 用户实锤「我没点通知
   *  里的知道了，怎么能移除通知横幅呢？！必须要我点了才行！」——推翻
   *  2026-10-31 collector_1ee0d70c 的「打开即已读」：点开看了 ≠ 确认过，
   *  尤其点外部关闭（3wpS3sk0）随手一划就把未读消了；oDtopqdG 的跨端诉求
   *  正路 = 点「知道了」写云端已读回执，他端横幅/灵动岛/:notice 服务
   *  同步消，链路本就通）。「知道了」是唯一已读动作，全口径（中心列表与
   *  单条直达一致，dG2cIil4 边界不再分）。 */
  const openSingle = (item: Item) => {
    setOpenList(null); // 与通知中心互斥
    setConfirmUrgent("");
    setSingle(item);
  };

  // 注册外部打开入口（无依赖数组：每渲染重注册，闭包常新；host 卸载时清空）
  useEffect(() => {
    openCenterExternal = openCenter;
    openSingleExternal = openSingle;
    return () => {
      if (openCenterExternal === openCenter) openCenterExternal = null;
      if (openSingleExternal === openSingle) openSingleExternal = null;
    };
  });

  /** 面板内单条「知道了」：就地标已读 + 从面板移除，落进已读折叠区（不彻底消失）。
   *  移除带收拢动画（2026-10-29 collector_70f721df「点击知道了，卡片消失
   *  有点突兀」）：水位即时写（跨端横幅同步消失），**面板内**的移除延迟
   *  EXIT_MS——卡片原位 grid-rows 收拢 + 淡出后再摘 DOM；期间条目仍在
   *  openList，readList 的「面板展示中排除」口径自然不双份在场。 */
  const ackInList = (it: Item) => {
    markSeen([it]);
    beginExit(it.id);
  };

  /** 删除落地的面板内退场（deleteNotice / deleteSelected 共用）：未读区
   *  beginExit 原位收拢；已读区乐观移除后按点击时的索引插回原位渐隐
   *  （readExit，live 重算的 readList 已没有它），EXIT_MS 后清插回标记。
   *  连带清该通知的暂存标注（划选添注 collector_8833a99b）——通知条目没
   *  了标注无所指，留着只会变「来源已不在」的死行。 */
  const removeWithAnim = (it: Item) => {
    if (openList && unreadIds.has(it.id)) deletedInPanel.current.add(it.id);
    removeDraftsOfItem(it.id);
    const idx = readList.findIndex((r) => r.it.id === it.id);
    if (idx >= 0)
      setReadExit((prev) =>
        new Map(prev).set(it.id, { entry: readList[idx]!, index: idx })
      );
    beginExit(it.id);
    window.setTimeout(
      () =>
        setReadExit((prev) => {
          const n = new Map(prev);
          n.delete(it.id);
          return n;
        }),
      EXIT_MS
    );
  };

  /** 删除通知条目（2026-10-29 collector_3811e5de「支持直接删除某些系统
   *  通知，各个能查看的地方都要支持」）：复用 confirmAndDelete 全链路
   *  （确认弹窗 + skipDeleteConfirm 偏好 + 回收站 30 天 + 墓碑 + 权限守卫）
   *  ——与分类/归档/搜索视图卡片上的删除按钮同一链路。删后从面板快照移除
   *  （openList 是打开时的快照，live query 的移除管不到它）；已读回看的
   *  readList 直接由 items 驱动，删除落地自动跟随。删除同样走收拢动画。 */
  const deleteNotice = async (it: Item): Promise<boolean> => {
    const ok = await confirmAndDelete([it]);
    if (ok) removeWithAnim(it);
    return ok;
  };

  /** 多选批量删除（collector_835fe13b）：勾选的未读 + 已读一次确认批量删
   *  （confirmAndDelete 多条形态，确认文案「N 条内容」），逐条收拢退场；
   *  完成后退出选择模式。 */
  const deleteSelected = async () => {
    const targets = selPool.filter((x) => selIds.has(x.id));
    if (targets.length === 0) return;
    const ok = await confirmAndDelete(targets);
    if (!ok) return;
    exitSel();
    for (const it of targets) removeWithAnim(it);
  };

  // ── 一键清除 Mac 连接状态通知（2026-11-24 collector_a0310092「系统通知
  //    要支持一键清除 mac 断线、恢复通知」；2026-12-01 collector_ceeec522 扩围
  //    把「云端 Agent 转 hk103 本机处理」转移通知一并纳入——同因 Mac 断线，
  //    成批堆积）── router 巡检的「Mac 隧道中断/已恢复」+ cchive-agent 的
  //    Mac 离线转移通知：判定单点 lib/notice.ts isMacConnectivityNotice（未读
  //    + 已读回看都清）；footer 按钮只在这类通知存在时出现（常态零占位），走
  //    confirmAndDelete 确认（「N 条内容」）+ 逐条收拢退场（removeWithAnim
  //    覆盖未读区/已读区）。
  const macConnectivityTargets = useMemo(() => items.filter(isMacConnectivityNotice), [items]);
  const clearMacNotices = async () => {
    if (macConnectivityTargets.length === 0) return;
    const ok = await confirmAndDelete(macConnectivityTargets);
    if (!ok) return;
    for (const it of macConnectivityTargets) removeWithAnim(it);
  };

  // ── 划选标注·暂存与发送（2026-12-05 collector_8833a99b「通知弹窗允许划选
  //    添注，单个或批量发送到原会话继续执行」）─── 划选捕获在 NoticeAnnotatePop
  //    （挂面板底部，「标注」默认只存不发——进本机暂存区 notice-drafts，可
  //    连续标多张卡）；卡上 NoticeDraftBlock 呈现暂存标注（单条发送/移除）；
  //    footer「发送标注（N）」批量派回各通知原会话（continueSession 链——
  //    resume / 仅项目路标开新会话 / 无路标落收集箱追问兜底，逐条串行防同
  //    会话乱序，silent 压逐条 toast 由这里汇总）。
  const drafts = useNoticeDrafts();
  // 稳定引用分组（NoticeDraftBlock 的幽灵行 diff 需要——数组身份每帧变会
  // 反复跑 effect）；模块级 EMPTY_DRAFTS 常量兜无标注卡。
  const draftsByItem = useMemo(() => {
    const m = new Map<string, NoticeDraft[]>();
    for (const d of drafts) {
      const arr = m.get(d.itemId);
      if (arr) arr.push(d);
      else m.set(d.itemId, [d]);
    }
    return m;
  }, [drafts]);
  /** 标注来源通知解析：宿主池 → 未读快照 → 已读回看（通知被别端删除时
   *  找不到 = 该标注无从发送，批量汇总里如实报数不清失）。 */
  const findDraftItem = (id: string): Item | null =>
    items.find((x) => x.id === id) ??
    openList?.find((x) => x.id === id) ??
    mergedRead.find((r) => r.it.id === id)?.it ?? null;
  /** 单条标注发送（卡上标注块的发送钮）——**乐观发送**（2026-12-09
   *  collector_e093193b「怎么一直在转啊。不是说要乐观更新，离线优先嘛」）：
   *  派发是数秒~分钟级 HTTP（Mac 离线时还要吃退避重试 2s/6s/15s），同步等
   *  = 转圈到失败——useNoticeConfirm / markNoticeContinueSent 同款纪律：
   *  点击当帧移出暂存区（收拢退场照播），派发后台跑；失败原对象放回
   *  （restoreDraft，进场动画照播）+ 错误 toast 由 continueFromNotice 单条
   *  口径发；排队 waiting-mac 也算成功（任务已入队）。inflight 防重：退场
   *  动画窗口里幽灵行的发送钮仍可点，同 id 在途直接吞（双派 = 同一任务
   *  起两个会话）。 */
  const draftInflight = useRef<Set<string>>(new Set());
  const sendOneDraft = (d: NoticeDraft): Promise<boolean> => {
    if (draftInflight.current.has(d.id)) return Promise.resolve(false);
    const it = findDraftItem(d.itemId);
    if (!it) {
      toast.error(t("notice.noSource"));
      return Promise.resolve(false);
    }
    draftInflight.current.add(d.id);
    removeDraft(d.id);
    return sendNoticeAnnotation(it, d.note, d.quote)
      .then((ok) => {
        if (!ok) restoreDraft(d);
        return ok;
      })
      .finally(() => draftInflight.current.delete(d.id));
  };
  /** 批量发送全部暂存标注（footer「发送标注（N）」）——乐观同上（点击即清
   *  暂存块，后台逐条串行：同一原会话的多条标注按顺序送达，mid-turn 依次进
   *  ——并行派发会乱序），silent 压掉逐条 toast，完成后汇总；失败/来源缺失
   *  的原对象放回暂存区可重试。快照发送：异步窗口里新标的 draft 不在本轮
   *  列表，不会被误移除。 */
  const sendAllDrafts = () => {
    if (drafts.length === 0) return;
    const list = drafts;
    for (const d of list) removeDraft(d.id);
    void (async () => {
      let sent = 0;
      let failedN = 0;
      let missingN = 0;
      for (const d of list) {
        const it = findDraftItem(d.itemId);
        if (!it) {
          missingN++;
          restoreDraft(d);
          continue;
        }
        const cont = noticeContinueOf(it);
        const ok = cont
          ? await continueFromNotice(it, d.note, cont, d.quote, { silent: true })
          : await followUpFromNotice(it, d.note, d.quote, { silent: true });
        if (ok) sent++;
        else {
          restoreDraft(d);
          failedN++;
        }
      }
      if (sent > 0) toast.success(t("notice.sent", { n: sent }));
      if (failedN > 0) toast.error(t("notice.failed", { n: failedN }));
      if (missingN > 0) toast.warning(t("notice.missing", { n: missingN }));
    })();
  };

  /** 面板内单条通知卡片：read = 已读回看（弱化、无「知道了」）；未读的
   *  「知道了」就地消一条（ackInList）。单条直达弹窗 2026-10-27 起原生
   *  化，不再复用本卡片（onAck 参数随之退役）。leaving = 退出中（收拢
   *  动画：grid-rows 0fr↔1fr 可插值高度过渡，「查看原文就地展开」同款
   *  先例；-mb-3 补容器 gap-3，下方卡片平滑合缝）。enter = 进场动画
   *  （animate-section-in 轻落淡入，动画只在挂载时播一次——面板打开全体
   *  未读卡与在开期间新合流的卡共用；已读回看区不传，折叠区容器已整体
   *  动画）。inert = 级别切档时被筛掉的卡的退场态（2026-12-22
   *  collector_c6d7c49c）：收拢期间不可点、不进无障碍树——它已经不是当前
   *  视图里的东西，「知道了」/删除都不该落在它身上。 */
  const renderNoticeCard = (
    it: Item,
    n: NoticeMeta,
    read: boolean,
    leaving = false,
    enter = false,
    inert = false
  ) => {
    const tone = TONE[n.level];
    const handoff = n.level === "urgent" ? ownerHandoff(it) : null;
    const Icon = tone.icon;
    return (
      <div
        key={it.id}
        aria-hidden={inert || undefined}
        className={cn(
          "grid transition-[grid-template-rows,opacity,margin-bottom] duration-200 ease-out",
          enter && "animate-section-in",
          leaving ? "grid-rows-[0fr] opacity-0 -mb-3" : "grid-rows-[1fr]",
          inert && "pointer-events-none"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <article className="notice-item" data-read={read || undefined} data-selected={(selMode && selIds.has(it.id)) || undefined}>
            <div className="notice-meta">
              {/* 多选模式的勾选框（collector_835fe13b）：内联在标头行级别图标
                  前——通知卡外层收拢动画 wrapper 有 overflow-hidden，出界贴纸
                  形态（item-card/SentCard）会被裁，内容流内嵌零遮挡；退出中
                  （leaving）的卡片不再渲染（正在消失，不可勾）；**已读回看
                  不参与多选**（2026-11-09 collector_81ca16a1） */}
              {selMode && !read && !leaving && (
                <Checkbox
                  checked={selIds.has(it.id)}
                  onCheckedChange={() => toggleSel(it.id)}
                  aria-label={t("notice.select")}
                  className="size-4 shrink-0"
                />
              )}
              <Icon className={cn("size-3.5 shrink-0", tone.text)} />
              <span className={cn("text-[11px] font-medium tracking-wider", tone.text)}>
                {noticeKindLabel(n.kind, t)}
              </span>
              {/* 通知 id 显示 + 一键复制（2026-11-06 collector_752af424「每个
                  通知都要有一个 id，能随时复制」）——mono 小字不抢级别色标头 */}
              <NoticeIdInline id={it.id} />
              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                <RelativeTime ms={it.createdAt} locale={locale} />
              </span>
            </div>
            <h3 className="notice-title">{reportTitle(it)}</h3>
            {n.level === "urgent" && !selMode &&
              <button className="my-2 rounded-lg bg-muted px-3 py-1.5 text-xs text-primary hover:bg-primary/10"
                onClick={() => openNoticeSingle(it)}>{t("notice.view")}</button>}
            <div data-nq-body={it.id}>
              {handoff ? <HandoffReport note={handoff.note} title="" quick={noticeWantsReply(it)}
                body={it.body ?? ""} attachTitle={it.title} /> : <NoticeReport text={it.body ?? ""} title={it.title} />}
            </div>
            {/* 暂存标注块（划选添注）：引用片段缩略 + 批注 + 单条发送/移除；
                无暂存零渲染零占位（未读/已读回看卡同挂——已读区也能补标注） */}
            <NoticeDraftBlock
              drafts={draftsByItem.get(it.id) ?? EMPTY_DRAFTS}
              onSend={sendOneDraft}
              onRemove={(d) => removeDraft(d.id)}
            />
            <NoticeActionRow
              key={handoff?.key ?? it.id}
              item={it}
              targets={actionTargets}
              className="notice-actions"
              read={read}
              onNavigate={() => setOpenList(null)}
              trailing={
                <>
                  <button type="button" className="notice-delete ml-auto" aria-label={t("common.delete")} title={t("common.delete")}
                    onClick={() => void deleteNotice(it)}>
                    <Trash2 size={15} />
                  </button>
                  {!read && (
                    <button type="button" className="notice-ack" onClick={() => ackInList(it)}>
                      <Check size={14} />{t("remind.gotIt")}
                    </button>
                  )}
                </>
              }
            />
          </article>
        </div>
      </div>
    );
  };

  if (openList === null && single === null) return null;

  // 单条直达弹窗（collector_f149aabb；2026-10-27 collector_959ef5cf 原生化；
  // 2026-10-29 collector_43ddd685 套查看壳）：三段式查看弹窗（ViewerDialog，
  // 「已发送」预览同款）——级别图标 + 可见标题 + 来源/时间 meta 小字、正文
  // 15px md、底部动作条（删除在左 ghost 红、主按钮「知道了」在右——位次同
  // AiNoteBadge 弹窗 ByhGKFgB 定案）。不套语义色通知卡片壳（级别色在头部
  // 图标上）。「知道了」= 标已读 + 关闭；删除（collector_3811e5de 各查看位
  // 都要能删）确认后关弹窗；关闭（✕/esc/点外部）只关不标已读——「知道了」
  // 是唯一已读动作（dG2cIil4 + collector_a79e1e8d 全口径）。
  if (single !== null) {
    // 快照升真身（2026-12-22 collector_f2c39629）：系统通知点击零等待直弹的
    // 是 {id,title,body,at} 快照（features/main/notice-focus 的 snapItem），没有
    // continueSession/actions/tags——在它上面回复/追问会丢路标，只能落条交
    // 路由按内容猜项目。池里同 id 真条目一到就用真身渲染（同 id 同正文，不打
    // 扰阅读；级别色、动作 chip、续做/回复路标随之到位）。
    const live = items.find((x) => x.id === single.id) ?? single;
    const n = noticeOf(live);
    const urgent = n?.level === "urgent" ? ownerHandoff(live) : null;
    const subject = urgent ? handoffTitle(reportTitle(live)) : null;
    const tone = n ? TONE[n.level] : TONE.info;
    return (
      <ViewerDialog
        className={cn("notice-dialog notice-single", urgent && "notice-handoff")}
        /* 不顶缘锚定＝垂直居中（2026-12-22 collector_9e1885c0 用户实锤「从手机
           顶部通知栏那边点进来，弹了个弹窗，但是没有居中啊！」）：12-20 改版
           （595c5518）给本弹窗加了 anchorTop，Android 窄屏再被 css/notices.css
           压到 top:4svh——内容只有半屏高时整张贴顶、下方空一大片。单条是
           固定内容查看弹窗，按壳的口径保持居中（顶缘锚定只给高度会骤变的
           通知中心）；「详情/回复行」展开时上下缘对称涨落，与其他居中查看
           弹窗一致。⚠️ css/notices.css 窄屏段的 top:4svh 只能挂在
           .notice-center 上——落到单条会连同 translateY(-50%) 顶出屏外 */
        focusTitle
        icon={tone.icon}
        iconCls={tone.text}
        title={subject?.heading ?? reportTitle(live)}
        meta={
          n ? (
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>
                {urgent ? <><b className="handoff-level">{t("notice.level.urgent")}</b>{subject?.ref} </> : noticeKindLabel(n.kind, t)} · {formatDate(live.createdAt, locale)}
              </span>
              {/* 通知 id 显示 + 一键复制（2026-11-06，与通知中心卡同款） */}
              <NoticeIdInline id={live.id} />
            </span>
          ) : undefined
        }
        onClose={closeSingle}
        /* 点弹窗外部关闭（2026-10-31 collector_5d1f40dd）：查看类轻弹窗的
           自然关法；「知道了」仍是唯一已读动作（关闭只关不标，dG2cIil4），
           拖选保护由 Base UI intentional 模式兜住（ViewerDialog prop 注释） */
        dismissOnOutside
        footer={urgent ? (
          <>
            <Button variant="ghost" onClick={closeSingle}>{t("notice.later")}</Button>
            <Button variant="ghost" onClick={() => {
              if (confirmUrgent !== urgent.key) return setConfirmUrgent(urgent.key);
              const group = items.filter(it => it.ownerUid === myUid() && !it.shareToUid && !("projectId" in it && it.projectId) &&
                noticeOf(it)?.level === "urgent" && ownerHandoff(it)?.key === urgent.key);
              if (group.length) resolveItems(group);
              closeSingle();
            }}>{confirmUrgent === urgent.key ? t("notice.confirmResolved") : t("notice.resolve")}</Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              className="mr-auto text-destructive"
              onClick={() => void deleteNotice(live).then((ok) => ok && setSingle(null))}
            >
              {t("common.delete")}
            </Button>
            <Button
              onClick={() => {
                markSeen([live]);
                setSingle(null);
              }}
            >
              {t("remind.gotIt")}
            </Button>
          </>
        )}
      >
        <div ref={singleBodyRef}>
          {urgent ? <HandoffReport key={urgent.key} note={urgent.note} title={reportTitle(live)}
            quick={noticeWantsReply(live)} body={live.body ?? ""} attachTitle={live.title} />
            : <NoticeReport key={live.id} text={live.body ?? ""} title={live.title} />}
        </div>
        {/* 选中文本追加指令（2026-11-23 collector_1bc72435）：正文拖选一段
            → 选区旁浮出指令输入框，连同引用片段提交（fixed 浮层不占布局）；
            有续做留痕 resume 派回原会话，无留痕走「追问」落收集箱由路由派发
            （2026-11-23 collector_ea1562f4） */}
        <NoticeQuotePop item={live} cont={noticeContinueOf(live)} bodyRef={singleBodyRef} />
        {/* 可操作 Action（2026-11-06 collector_752af424）：正文下、footer
            动作条上方（周期输入行内联展开不撑 footer；无 actions 零渲染；
            targets 定点订阅同卡片区，collector_fa11ca0d） */}
        <NoticeActionRow
          key={urgent?.key ?? live.id}
          item={live}
          targets={actionTargets}
          className="notice-actions"
          onNavigate={() => setSingle(null)}
        />
      </ViewerDialog>
    );
  }

  // 通知中心（2026-10-29 collector_43ddd685 套查看壳）：与单条直达同款
  // 三段式壳——头部「系统通知」+ ✕、正文列表内滚、底部「全部知道了」
  // Button。全部已读时不显示按钮（2026-10-27 用户需求「通知全部已读，
  // 就不要显示这个按钮」）；关闭（✕/esc）只关不标已读不变。多选模式
  // （collector_835fe13b）下 footer 整体切换：全选在左（mr-auto）、
  // 取消 + 删除（N）在右；有通知（未读或已读任一）才显示 footer。
  return (
    <ViewerDialog
      className="notice-dialog notice-center"
      open={openList !== null}
      icon={Bell}
      title={t("notice.center")}
      /* 未读余量（2026-11-30 collector_c96a68e7「标题右侧显示还剩下几条未读」）：
         标题文字紧右侧的小药丸，点「知道了」/删除一条即减一（unreadLeft = 面板
         未在退出的未读 + 排队新到）；未读清零即关窗（yx7w5QV9），0 时零渲染
         不闪「0 条未读」。纯回看打开（无未读）自然不出现。 */
      titleExtra={
        unreadLeft > 0 ? (
          <span className="notice-unread">
            {t("notice.unread", { n: unreadLeft })}
          </span>
        ) : undefined
      }
      /* 级别筛选条（2026-12-22 collector_c6d7c49c「给 collector 的系统通知增加
         筛选，能快速筛出不同层级的通知」）：钉在标题行下、不随列表滚动；面板
         里没有未读时整条收起（NoticeLevelBar 自管进出场）。 */
      toolbar={
        <NoticeLevelBar
          hasAny={hasAnyNotice}
          value={levelFilter}
          counts={levelCounts}
          onChange={switchLevel}
        />
      }
      onClose={closeCenter}
      /* 在开期间新到 → 标题行「N 条新通知」入口（collector_3a8c0371：新到
         不插队；入口在头部行内，不改正文布局——出现/消失不动正在读的内容）。
         点它合流 + 回顶，位移由用户主动触发。 */
      headerExtra={
        queuedPillVisible && queuedFrozenN.current > 0 ? (
          <button
            type="button"
            onClick={mergeQueued}
            title={t("notice.viewNew")}
            className={cn(
              "flex shrink-0 items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300",
              queuedPillLeaving ? "pill-leave" : "animate-pill-in"
            )}
          >
            <Bell className="size-3.5 shrink-0" />
            {t("notice.new", { n: queuedFrozenN.current })}
          </button>
        ) : undefined
      }
      /* 点弹窗外部关闭（2026-10-31 collector_5d1f40dd）同单条直达；关闭不
         标已读、选择态清空（closeCenter）与 ✕/Esc 同路 */
      dismissOnOutside
      /* 顶缘锚定：已读折叠区展开/收起让弹窗高度在 85svh↔小卡间骤变，
         居中锚定会上下缘同时反向大移（Android 呈现「先上去后下去」，
         collector_0d757178）；顶缘钉住后只剩底缘单方向收放 */
      anchorTop
      footer={
        selMode ? (
          <>
            <Button
              variant="ghost"
              className="mr-auto"
              disabled={selPool.length === 0}
              onClick={toggleAllSel}
            >
              {allSel ? t("board.deselectAll") : t("board.selectAll")}
            </Button>
            {/* 取消 + 删除绑成一组（窄屏折行时不被拆散，见下方常规态注释） */}
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={exitSel}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={selIds.size === 0}
                onClick={() => void deleteSelected()}
              >
                {selIds.size > 0 ? t("notice.removeCount", { n: selIds.size }) : t("common.delete")}
              </Button>
            </div>
          </>
        ) : selPool.length > 0 || macConnectivityTargets.length > 0 || drafts.length > 0 ? (
          <>
            {/* 左组（mr-auto）：一键清除 Mac 断线通知 + 批量发送暂存标注——
                两枚 ghost 都常态零占位（各自条件渲染），包成一组不与右侧主
                操作拆散折行（collector_a8a41d06 窄屏折行纪律同款）。
                - Mac 断线清除（collector_a0310092 / sbO6Ihp0 扩围）：这类存在
                  才出；纯回看打开 footer 也渲染——已读区里的断线通知同样可清。
                - 发送标注（N）（划选添注 collector_8833a99b「仅标注，后边批量
                  发」的批量出口）：有暂存标注才出；乐观发送（点击即清暂存，
                  后台逐条串行派发，完成汇总 toast——collector_e093193b）。 */}
            <div className="mr-auto flex flex-wrap items-center gap-2">
              {macConnectivityTargets.length > 0 && (
                <Button
                  variant="ghost"
                  className="text-muted-foreground"
                  onClick={() => void clearMacNotices()}
                >
                  {t("notice.clearMac", { n: macConnectivityTargets.length })}
                </Button>
              )}
              {drafts.length > 0 && (
                <Button
                  variant="ghost"
                  className="text-emerald-700 dark:text-emerald-400"
                  onClick={sendAllDrafts}
                >
                  {t("notice.sendNotes", { n: drafts.length })}
                </Button>
              )}
            </div>
            {/* 多选 + 全部知道了绑成不拆的一组（2026-11-26 collector_a8a41d06
                「批量移除断线通知的那个按钮在移动端溢出弹窗了」）：footer 行
                flex-wrap（ViewerDialog）按**项**折行；右侧组窄屏折行恒为
                「左组（独占一行靠左）→ 多选 + 全部知道了（下一行靠右）」，
                宽屏同行不变 */}
            <div className="flex items-center gap-2">
              {selPool.length > 0 && (
                <Button variant="ghost" onClick={enterSel}>
                  {t("notice.multi")}
                </Button>
              )}
              {/* 按当前档位看得见的未读出按钮与计数（级别筛选下隐去的未读不在
                  「全部」之内——collector_c6d7c49c）：筛选档位确认文案点明只动
                  这一级，其他级别的不受影响 */}
              {visibleUnread.length > 0 && (
                <Dialog key={levelFilter}>
                  <DialogTrigger render={<Button />}>{t("notice.markAll")}</DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>{t("notice.confirmAll")}</DialogTitle>
                      {/* 整句走模板串：JSX 多行文本会在换行处并出一个空格
                          （「『异常』 未读通知」里多一下） */}
                      <DialogDescription>
                        {levelFilter === "all"
                          ? t("notice.move", { n: visibleUnread.length })
                          : t("notice.moveLevel", { n: visibleUnread.length, level: t(NOTICE_LEVEL_FILTER_LABEL[levelFilter]) })}
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose render={<Button variant="secondary" />}>{t("common.cancel")}</DialogClose>
                      <Button onClick={ackAll}>{t("notice.confirmRead")}</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}
            </div>
          </>
        ) : undefined
      }
    >
      <div ref={listTopRef} className="flex flex-col gap-3">
        {/* 未读区按级别档位过滤（collector_c6d7c49c）：档位下隐去的卡——切档
            退场期（levelFx.leaving）原位收拢、整卡 inert，退场完不再渲染。
            进场类恒带（与在展示的未读卡同一个类不增不减）：切档瞬间被隐去
            又因连点展回的卡，类没被摘过就不重播进场动画。 */}
        {openList?.map((it) => {
          const n = noticeOf(it);
          if (!n) return null;
          if (!noticeLevelMatch(n.level, levelFilter)) {
            return levelFx.leaving.has(it.id) ? renderNoticeCard(it, n, false, true, true, true) : null;
          }
          return renderNoticeCard(it, n, false, exiting.has(it.id), true);
        })}
        {/* 划选标注浮框（collector_8833a99b）：划中哪张卡的正文（data-nq-body
            归属）就给哪张卡添注——「标注」暂存 /「发送」立即派回原会话。
            portal 到 body，放哪都行；多选模式抑制（checkbox 操作与划选互扰，
            selMode 下划选不弹浮框）。 */}
        {!selMode && <NoticeAnnotatePop items={items} />}
        {openList !== null && !hasAnyNotice && (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("notice.empty")}</p>
        )}
        {/* 当前级别档位一条都没有（其他级别可能还有未读——它们仍在，只是被
            筛掉；标题「N 条未读」与筛选条徽标照常显示）。等切档退场收拢完
            再出，免得与正在消失的卡同屏互相打架 */}
        {openList !== null && levelFilter !== "all" && visibleUnread.length === 0 && readList.length === 0 &&
          levelFx.leaving.size === 0 && mergedRead.length === 0 && (
            <p className="animate-section-in py-6 text-center text-sm text-muted-foreground">
              {t("notice.noLevel", { level: t(NOTICE_LEVEL_FILTER_LABEL[levelFilter]) })}
            </p>
          )}
        {/* 折叠区在「有已读可看」或「已读卡正在切档退场」时渲染（后者：readList
            已空但 mergedRead 还插着退场项——按 readList 判会瞬摘，收拢动画没了） */}
        {(readList.length > 0 || mergedRead.length > 0) && (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => setShowRead((v) => !v)}
              className={cn(
                "outline-hidden flex items-center gap-1 self-start rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                readList.length === 0 && "pointer-events-none opacity-0 transition-opacity duration-200"
              )}
            >
              {/* 展开箭头旋转过渡（单图标 + rotate，替代两图标瞬换） */}
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 transition-transform duration-200",
                  !showRead && "-rotate-90"
                )}
              />
              {t("notice.readCount", { n: readList.length })}
            </button>
            {/* 折叠展开/收起：纯淡入淡出（高度一帧到位——不做 grid 高度动画
                的理由见 showRead 声明处注释，collector_7c45b522 整窗抖动）；
                展开内容 animate-section-in 轻落淡入，收起延迟卸载期间淡出 */}
            {readFoldVisible && (
              <div
                ref={readFoldRef}
                className={cn(
                  "transition-opacity duration-200",
                  readFoldLeaving ? "opacity-0" : "opacity-100"
                )}
              >
                <div className="animate-section-in flex flex-col gap-3">
                  {/* 已读卡：切档新露出的（levelFx.entering）挂载时播进场动画
                      （折叠区整体进场动画只覆盖「展开」这条路）；切档隐去的
                      （readExit.byFilter）原位收拢、整卡 inert */}
                  {mergedRead.slice(0, readLimit).map(({ it, notice }) =>
                    renderNoticeCard(
                      it,
                      notice,
                      true,
                      readExit.has(it.id),
                      levelFx.entering.has(it.id),
                      readExit.get(it.id)?.byFilter === true
                    )
                  )}
                  {/* 增量哨兵（2026-11-14）：进入提前量即补一批；文案带剩余
                      数——回看量级（数百条）让用户知道还有多少没挂出来 */}
                  {hasMoreRead && (
                    <div
                      ref={observeReadMore}
                      className="py-1 text-center text-xs text-muted-foreground"
                    >
                      {t("notice.more", { n: mergedRead.length - readLimit })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ViewerDialog>
  );
}
