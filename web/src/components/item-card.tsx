/**
 * 条目卡片展示组件（2026-09-27 抽出）——主页 Masonry 列表与导入弹窗预览
 * 共用同一份渲染：标题（title 空则 body 首行兜底）/首图/摘要/链接行/标签
 * 色环/日期与 source。展示原子（CardImage/CommandBlock/…）在 card-blocks.tsx，
 * 展示逻辑在 lib/cards.ts（纯函数）。
 *
 * 卡片渲染与原始输入解耦（产品原则）：这里只做「一眼抓重点」的信息组织，
 * 不改数据；导入预览 = 所见即所得（同一渲染器渲染将要入库的条目）。
 */
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";
import { Card, CardContent } from "@unified-service/ui/components/card";
import { Badge } from "@unified-service/ui/components/badge";
import { Checkbox } from "@unified-service/ui/components/checkbox";
import { Archive, ArchiveRestore, Ellipsis, Calendar, CalendarCheck, CalendarOff, CalendarX, Check, CheckCheck, CircleArrowOutDownRight, CornerUpLeft, ExternalLink, FileText, FolderClosed, FolderOpen, KeyRound, Layers, Paperclip, RefreshCw, Repeat, Route, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { reportCardContent, cardTitle, cardExcerptParts, cardTitleRest, isSingleLineBody, singleLineTitleSource, firstImage, titleZoneLink, firstAttachment, firstPath, firstCommand, firstFence, linkCardOf, secretKeyOf, maskKeyToken, shortenPath, listExcerpt, agentSourceName, isAgentSource } from "@/lib/cards";
import { isTodayExec, taskListExcerpt } from "@/lib/task-list";
import { LINK_PLACEHOLDER } from "@/lib/path-link-strip";
import { relayUrl } from "@/lib/relay";
import { UploadChip } from "@/components/upload-chip";
import { pendingDeadReason } from "@/lib/image-outbox";
import { dueOf, expireOf, formatWhen, recurringOf, recurringLabel, reminderEnded } from "@/lib/when-parse";
// 定时/循环任务徽标（2026-11-07 collector_1e3c5c3d）：卡片上直出「循环 +
// 下次执行」，不用点开才知道下一轮什么时候跑
import { scheduleCycleLabel, scheduleOf } from "@/lib/schedule";
import { claimedOf, useKanbanView } from "@/lib/task-zones";
import { openCardActionMenu, openItemLongPressMenu, deferHoldOn, openExternal, routeNowBadgeOn, releaseRouteNow } from "@/features/items/actions";
// 「稍后」徽标（2026-11-17 collector_2540a4e9；2026-11-26 collector_a14db82e 抽成
// 组件——定时取消直显时刻、到点自切「已到期」、进出场收拢动画）
import { DeferBadge, DeferRow } from "./defer-badge";
import { useEnterPulse, useExitKeep } from "@/lib/enter-exit";
import { DISPLAY_SLOTS, displayOf, displayOrder, type DisplaySlot } from "@/lib/card-display";
import { ASK_CATEGORY, readAsk } from "@/lib/ask";
import { VoiceFixBadge, VoiceFixErrorBadge, VoiceFixTrigger } from "@/components/voice-fix-badge";
import { acceptAutoCat, copyItemRich, dismissAutoCat, pendingCatOf } from "@/features/items/actions";
import { JEV_ARCHIVED } from "@/lib/jev-archived";
import { openShareThread, replyRefOf, replyTargetLabelOf } from "@/features/items/share-thread";
import { sharedUpdatedOf } from "@/features/items/share-update";
import { cn } from "@unified-service/ui/lib/utils";
import { isTouch, modPrefix } from "@/lib/platform";
import { recentlyOverlayClosed } from "@/lib/ui-events";
import type { Item } from "@/lib/realtime";
import { fitTitleLine, whenFontReady, type FittedTitle } from "@/lib/title-fit";
import { CardKind } from "./card-kind";
import { CardImage, CommandBlock, CopyButton, ExcerptText, FenceBlock, LinkHead, TitleText, hueStyle } from "./card-blocks";
import { MdVideoThumb } from "./md-link";
import { TaskListView } from "./task-list-view";
// 待办浮窗入口（2026-10-19）：图标与 isDesktop 单独成行
import { PictureInPicture2 } from "lucide-react";
import { isDesktop } from "@/lib/platform";
import { MetaInfoSpot } from "./meta-spot";
import { useT } from "@/i18n";
// AI 备注徽标（collector_cbab5fac 2026-10-24）：卡片标签行点开直达备注弹窗
import { AiNoteBadge } from "./ai-note-block";
import { AgentBadge } from "./agent-badge";
// Agent 探索徽标（2026-10-26 collector_9371ff4d）：探索分类条目 / 已写回
// 成果的条目，标题下独立一行，点开看云端 Agent 的探索成果
import { ExploreBadge } from "./explore-badge";
// 路由徽标（2026-10-26 collector_17cfb158）：路由 Agent 留箱（无法确定归属）
// 的条目标路由图标，点击手动指定项目派发
import { RouteBadge } from "./route-assign";
// 用户指示行内条（2026-10-29 collector_d15cffcf）：用户留的继续指示
// （metadata.resumeNote）——卡片标题下直显内容，点开看全文
import { ResumeNoteBadge } from "./resume-note-badge";
import { useRouteEdit } from "@/lib/route-edit";
import { routeBadgeOf } from "@/lib/route-mark";
import { FollowUpThread } from "./follow-up-card";
import { noticeFollowUpOf } from "@/lib/review-follow-up";
import { noticeOf } from "@/lib/notice";
import { NoticeBody } from "./notice";
// 发送徽标（2026-10-28 collector_1b50cca5）：我发出去的条目在分类/搜索/归档
// 视图仍是普通卡——标「发给 X」让它在任何视图可辨认（收集箱里已进「已发送」
// 消息视图，到不了这里的标签行）
import { isSentItem } from "@/features/items/sent";
import { SentBadge } from "@/features/items/SentBadge";
import { shareProcOf, shareProcPhaseOf } from "@/features/items/share-proc";
import { ProcBadge } from "@/features/items/ProcBadge";
// 收件徽标（2026-10-30 collector_deb184d9「发给我的消息改换一般卡片样式」）：
// 收到的条目沿用一般卡片时标「来自 X」——谁发的一眼可辨（与「发给 X」对称，
// violet 区分方向）
import { isSharedInItem, sharedSenderOf } from "@/features/items/shared-in";
import { isProjectItem } from "@/features/items/projects";
import { runningExecution } from "@/lib/agent-execution";
import { isAdmin } from "@/lib/platform-auth";
import { RunningAgent } from "./running-agent";
import { chooseDirectProject, readMembersCache, memberDisplayName } from "@/features/items/share";
import { MemberAvatar } from "@/components/member-avatar";
// 配对定时任务定制卡（2026-11-10 collector_63987ff1）：任务行 + 用户原话
// 整合成一张定制卡——正文整体替换（NoticeBody 同款模式）
import { ScheduleTaskBody } from "@/features/items/ScheduleTaskCard";
import { RelativeTime } from "./relative-time";
import { TaskStatus } from "./task-status";

export { CopyButton } from "./card-blocks"; // 历史接口（import-dialog 等引用本文件）


/** 条目内容（扁平，无边框壳）：标题/首图/摘要/链接行/标签——导入预览
 *  直接用（2026-09-27 用户定：预览不要框框套框框，扁平化展示）。 */
export function ItemCardBody({
  item,
  onImageClick,
  onImageContextMenu,
  onUrlClick,
  onPathClick,
  onDueDismiss,
  onToggleTask,
  onTagRemove,
  actions,
  more,
  className,
  suppressSharedBadge,
  sharedBadgeArrow,
  sharedReadState,
  sharedProcDone,
  todayMark,
}: {
  item: Pick<Item, "id" | "title" | "body" | "tags"> & Partial<Pick<Item, "createdAt" | "source" | "category" | "metadata" | "inProgress" | "archived" | "claimed" | "resolved" | "ownerUid" | "shareToUid">>;
  onImageClick?: (e: React.MouseEvent) => void;
  /** 首图右键菜单（复制图片/复制链接/移除）。 */
  onImageContextMenu?: (e: React.MouseEvent) => void;
  onUrlClick?: (url: string, mod?: boolean) => void;
  /** 本地路径点击（桌面 = opener 打开；web/移动 = 调用方决定，通常复制）。 */
  onPathClick?: (path: string) => void;
  /** 摘掉本条目的一个标签（hover tag 右侧叉号，2026-10-18）。 */
  onTagRemove?: (t: string) => void;
  /** 抑制「来自 X」徽标（2026-10-30 collector_ea44b5b5「发给我的」分组视图
   *  专用——组头已表达发送者身份，卡上不重复；搜索/分类等普通场景不传）。 */
  suppressSharedBadge?: boolean;
  /** 收件徽标「右下箭头 + 头像 + 用户名」变体（2026-10-30 collector_3003db0b
   *  「已隐藏那边条目的 Badge，改成右下箭头 + 头像 + 用户名」——已隐藏分组
   *  无组头、跨发送者混排，徽标是唯一身份来源：箭头表「收到」方向（与
   *  「发给我的」入口图标同源，collector_ce231ffa 图标语义表），头像 + 名字
   *  表发送者，不再带「来自」前缀文案。与 suppressSharedBadge 互斥（调用方
   *  只会传其一）。 */
  sharedBadgeArrow?: boolean;
  /** 收件已读/未读标识（2026-11-05 collector_da60c1a4「发给我的条目，已读
   *  的话要有所标示」）：unread = 红点「未读」（与菜单徽标/分组头未读红圈
   *  同色系，注意力给没看过的）；read = muted「已读」（双勾，低调——看过的
   *  不需要再抢视线）。不传（其他视图/普通条目）不渲染。判定在调用方
   *  （Main，逐条口径单点 shared-in.ts 的 isSharedReadByMe），卡片只管展示。 */
  sharedReadState?: "unread" | "read";
  /** 收件侧处理状态「已处理」推导（2026-11-09 collector_7388d950「交给
   *  Agent 处理的当时卡片上就要带徽标，处理完了再换成另一个」）：处理中
   *  （claimed）卡片直读 metadata.shareProc；「已处理」（done）需要线程池
   *  推导（我的/Agent 的回复挂链）——判定在调用方（Main 的
   *  procRepliedRoots），卡片只管展示。不传 = 只看落档 claimed。 */
  sharedProcDone?: boolean;
  /** 「今日」执行标识（2026-11-23 collector_fe774c39 搜索结果待办）：搜索
   *  结果的待办组混着各处待办，今日执行组员亮「今日」徽标一眼可辨。判定
   *  在调用方（Main：搜索态 + personalTodoOf + isTodayExec），卡片只管
   *  展示；待办视图不传（自有今日分组，不重复标）。 */
  todayMark?: boolean;
  /** 待办打钩（2026-10-17 用户需求）：点击卡片上的 checkbox 翻转 body 对应
   *  行的 `[ ]` ↔ `[x]`（line = taskListExcerpt 的原始行下标）；不传则待办
   *  条目按普通列表摘要渲染（导入预览只读场景）。参数类型统一收宽 Item
   *  （actions.toggleTaskLine 同签名，层级间无逆变摩擦）。 */
  onToggleTask?: (item: Item, line: number) => void;
  /** 取消日期时间识别（点 badge 右侧叉——恰巧包含的数字串不是真时间）；
   *  已解决条目不传（无提醒语义，badge 只读展示）。 */
  onDueDismiss?: () => void;
  /** meta 行左侧动作槽（2026-09-27 用户定：复制/归档/删除放卡片内最下
   *  一行，从左到右——不悬浮）。 */
  actions?: ReactNode;
  more?: ReactNode;
  className?: string;
}) {
  // 待办列表截断行标记（2026-10-18 用户反馈「省略行可以再近一些——省略号
  // 本身就加了视觉间距」）：渲染后测每行文本 span 的 scrollWidth > clientWidth
  // 给 li 挂 data-trunc——按钮用 group-data 变体再收 2px。⚠️ 截断用
  // hover 中的 tag（摘标签叉号定位用，2026-10-18）：hover 谁、右缘叉摘谁
  const [hoverTag, setHoverTag] = useState<string | null>(null);
  // truncate（标准 overflow）而非 line-clamp-1：-webkit-line-clamp 的裁剪
  //（task 行渲染与截断检测已抽 TaskListView 共享——待办浮窗复用同款，
  //  2026-10-19 用户定案「现有的显示和一些逻辑直接复用」）
  const { t, locale } = useT(); // i18n 分片 A：徽标/due badge/时间随语言
  const followUp = useMemo(() => noticeFollowUpOf(item), [item]);
  // 通知背景里的图片、链接、代码和待办不能提升为这条追问的内容或操作。
  const content = useMemo(() => followUp ? { title: followUp.topic, body: "" } : reportCardContent(item), [followUp, item]);
  const img = firstImage(content.body);
  const fence = firstFence(content.body);
  const link = linkCardOf(content); // 链接主体条目 → 书签式渲染（2026-10-08）
  // 链接行只收「标题区」的链接（2026-11-14 collector_56721fae 用户定案「只有
  // 出现在标题和标题下灰字、用链接占位省略时，才需要在灰字下渲染链接」）——
  // 正文深处（摘要可见窗之外）的 URL 是内容本身，不提升为链接行
  const url = link ? undefined : titleZoneLink(content);
  // 附件行（2026-10-25 collector_3f7a574b）：团队协作传的文件是
  // `[文件名](…/files/…)`，卡片显示文件名而不是存储 URL
  const attachment = link ? undefined : firstAttachment(content.body);
  const path = firstPath(content.body);
  const cmd = firstCommand(content.body);
  const tags = (item.tags ?? []).slice(0, 4);
  const due = dueOf(item.metadata); // 开头识别的日期时间（lib/when-parse）
  const rec = recurringOf(item.metadata); // 循环（定期）提醒——到期自动滚下一周期
  // 提醒已整体结束（expireAt 期限已过，2026-11-24 collector_0b862e37「7 天后
  // 过期」）：滚动停、横幅/推送不再弹——badge 呈「已结束」终态（灰化 +
  // CalendarOff），仍可点 ✕ 清（取消记忆）
  const dueEnded = due !== null && reminderEnded(item.metadata);
  const dueExpireAt = dueEnded ? expireOf(item.metadata) : null;
  // 定时/循环 Agent 任务（metadata.schedule，调度体系在管）：卡片直出
  // 「循环 · 下次执行」，无需点开预览（collector_1e3c5c3d）。
  const sched = scheduleOf(item.metadata);
  const schedLabel = sched
    ? sched.recurring
      ? scheduleCycleLabel(sched, locale)
      : t("card.sched.oneTime")
    : "";
  let schedText = "";
  if (sched) {
    if (item.archived === true) schedText = t("card.sched.stopped", { label: schedLabel });
    else if (sched.status === "running") schedText = t("card.sched.running", { label: schedLabel });
    else if (sched.status === "done") schedText = t("card.sched.done", { label: schedLabel });
    else if (sched.status === "failed") schedText = t("card.sched.failed", { label: schedLabel });
    else if (sched.dueAt != null)
      schedText = t("card.sched.next", {
        label: schedLabel,
        when: formatWhen(sched.dueAt, new Date(), locale),
      });
    else schedText = schedLabel;
  }
  // 疑问条目的 AI 解答徽标（lib/ask 同源判定）
  // 徽标口径 = 有实际解答轮次：askAuto 关闭态 sweep/quick 写的空 rounds
  // 骨架占位（挡旧版端自动问询，lib/ask.ts）不是解答，不亮徽标
  const askBadge =
    item.category === ASK_CATEGORY && (readAsk(item)?.rounds.length ?? 0) > 0;
  // 语音渠道 / AI 整理标记（2026-10-07 用户需求「渠道能看出是语音记录的」
  // +「AI 优化后条目要有变化」）：标签行小徽标，与 AI 解答徽标同区
  const voiceMark = item.source === "quick-voice";
  // Agent 写入徽标（2026-10-13 用户需求「Agent 写的条目必须加以标识」）：
  // MCP add_items 的 source 一律带 agent: 前缀（agent 自报名/项目名缀后）；
  // 存量 "mcp" 值同徽标兜底——机器写与人记一眼可辨
  const agentMark = isAgentSource(item.source);
  // AI 备注徽标（2026-10-13 用户需求「我得在条目上看到图标，一眼知道是
  // Agent 写的」）：agent 经 update_items ai_note 标注过的条目在卡片上一眼
  // 可辨——内容在编辑弹窗（AiNoteBlock 有 ✨ 标头），列表只标「有」
  const aiNoteMark = !!(
    (item.metadata as { aiNote?: unknown } | null | undefined)?.aiNote
  );
  // 整理失败标记（2026-10-08 用户需求「出问题闪亮图标换成 X，点击看详情」）
  const fixErr = !!((item.metadata as { voiceFixErr?: unknown } | null | undefined)?.voiceFixErr);
  // 整理无改动标记（2026-10-08 用户定案「结果与识别一致换绿色」）
  const fixNoop =
    (item.metadata as { voiceFix?: { noop?: unknown } } | null | undefined)?.voiceFix?.noop ===
    true;
  const fixMark = !!((item.metadata as { voiceFix?: unknown } | null | undefined)?.voiceFix);
  // 进行中/待处理徽标已退役（2026-10-22 用户定案「待处理和进行中标记
  // 也不要了」）：状态由 Agent 横幅 + sheet（按项目分组）与桌面看板列
  // 标题表达，卡片上不再重复标记。暂停中徽标已随暂停中体系退役
  // （2026-11-23 collector_7ade9688）。
  // 路由 Agent 留箱标记（2026-10-26 collector_17cfb158）：unrouted（无法确定
  // 归属）/manual（手动指定待派发）出徽标，dispatched 不出
  const routeBadge = routeBadgeOf(item);
  // 「稍后」标记（2026-11-17 collector_2540a4e9）：`/稍后` 指令/菜单标的
  // 收集箱条目不被路由器自动分拣——徽标即标识，点击解除（下轮巡检进分拣，
  // 中途可菜单放回）。口径 = deferHoldOn（2026-11-26 collector_a14db82e：有
  // 标记 **且** 仍处在等待分拣阶段——进行中/已派发/已解决/已发送不再出，
  // 用户实锤「都进进行中了，挂什么稍后徽标？」）。退场不瞬时摘（UI 一律
  // 动画化）：useExitKeep 延迟卸载，徽标与它独占的标签行一起收拢淡出
  const deferLive = deferHoldOn(item);
  const deferKeep = useExitKeep(deferLive, 260);
  // 进场脉冲：卡片挂好之后才从无到有的那一拍起 300ms 内为 true（列表首帧
  // 就带着的不播——见 useEnterPulse）
  const deferEnter = useEnterPulse(deferLive, 300);
  // 「已提交路由」标记（2026-12-13 collector_4d4fcfc4）：routeNow 置位且仍在
  // 等待分拣阶段（routeNowBadgeOn——路由器健康时徽标只活几秒，SSE 秒级收走；
  // router 休眠/挂了它是「提交了但没人接」的唯一现场指示）。点击 = 撤回提交
  // （toast 带撤销）。退场不瞬时摘（UI 一律动画化）：useExitKeep + pill-leave
  useRouteEdit(item.id, item.metadata?.routeNow === true);
  const routeNowLive = routeNowBadgeOn(item);
  const run = !routeNowLive && runningExecution(item);
  const routeNowKeep = useExitKeep(routeNowLive, 220);
  // 发送标记（2026-10-28 collector_1b50cca5「至少我要知道当时是发给谁的」）：
  // 我发出去的条目在收集箱已隐藏（进「已发送」消息视图），但分类/搜索/归档
  // 视图仍是普通卡——标签行标「发给 X」保持可辨认
  const sentMark = isSentItem(item);
  // 收件标记（2026-10-30 collector_deb184d9）：别人的 @我/群发条目（分类/
  // 搜索视图里仍是普通卡）——「来自 X」徽标让方向可辨（发送者档案回落链
  // 见 shared-in.ts；名字未命中快照时渲染层兜「团队成员」）。「发给我的」
  // 分组视图抑制（collector_ea44b5b5）：组头已表达发送者身份，卡上不重复
  const sharedMark = !suppressSharedBadge && isSharedInItem(item as Item);
  const sharedFrom = sharedMark ? sharedSenderOf(item.ownerUid) : null;
  // 「已更新」徽标（2026-11-02 collector_a656f14d「卡片上也要能看到有更新的
  // 指示」）：发给我的条目被发送者编辑过、且编辑时刻晚于我的已读回执——
  // amber 提示。**不随 suppressSharedBadge 抑制**（组头抑制的是重复的发送者
  // 身份，更新是内容状态——分组视图里也要亮）
  const sharedEdited = isSharedInItem(item as Item) && sharedUpdatedOf(item as Item) != null;
  // 收件侧处理状态（2026-11-09 collector_7388d950）：交给 Agent 处理的当时
  // 卡片就带「处理中」徽标（metadata.shareProc live 推送），处理完（我的/
  // Agent 的回复挂链，Main procRepliedRoots 推导喂入）换成「已处理」。发送
  // 侧同款徽标在 SentCard——两侧语义一致
  const sharedProcClaim = isSharedInItem(item as Item) ? shareProcOf(item as Item) : null;
  const sharedProc = isSharedInItem(item as Item)
    ? shareProcPhaseOf(item as Item, sharedProcDone ?? false)
    : null;
  // 回复自 X（2026-10-30 collector_10904915）：这条是对哪条消息的回复——
  // 收件侧（对方回我的）、分类/搜索视图都能一眼看出；点击开整段对话
  //（事件到 Main 的 ShareThreadDialog 宿主，卡片不需要拿到全量池）
  const replyTo = replyRefOf(item as Item) ? replyTargetLabelOf(item as Item) : null;
  // 完成人（2026-11-23 collector_8aacf073「已完成要绑定团队成员，要能看到
  // 是谁标记的」）：仅公共收集箱行出徽章（个人库自己标自己没信息量）；
  // resolvedBy uid → 成员缓存解析头像+别名，缓存 miss 落 resolvedByName
  // 名字快照（actions.resolvedByMeta 写入），双 miss 不出徽标
  const doneBy = (() => {
    if (item.resolved !== true || !isProjectItem(item as Item)) return null;
    const meta = (item.metadata as Record<string, unknown> | null) ?? {};
    const uid = typeof meta.resolvedBy === "string" ? meta.resolvedBy : null;
    if (!uid) return null;
    const m = readMembersCache()?.members.find((x) => x.account_id === uid);
    const name =
      (m ? memberDisplayName(m) : "") ||
      (typeof meta.resolvedByName === "string" ? meta.resolvedByName : "");
    if (!name) return null;
    return { name, avatarUrl: m?.avatar_url ?? null };
  })();
  // ── 槽位节点（2026-10-25 collector_160f5769 AI 排版槽位体系）──
  // 默认路径（无 metadata.display）按既有顺序渲染，行为零变化；有 display
  // 时按 displayOrder 排布内容块。标题、徽标/标签行、meta/按钮行是固定
  // chrome 不参与重排（多选勾选、归档/删除按钮的位置不能漂移）。
  const display = displayOf(item.metadata);
  const bodyText = content.body ?? "";
  // 图片与代码块按实际内容顺序显示（2026-09-29 用户定）：谁在原文先出现
  // 谁先渲染（AI 显式排了这两个槽位时以 AI 为准，见 displayOrder）
  const fenceFirst = fence
    ? !img || bodyText.indexOf(fence.code) <= bodyText.indexOf(img)
    : false;
  // 标题刀口（2026-10-27 用户实锤 collector_b6dac6ce「应该先填满标题，然后
  // 放不下的再放摘要」）：接入 @chenglou/pretext——按 canvas 真实字宽逐行断行，
  // 第一行即标题、剩余进灰字（lib/title-fit）。prepare 结果按 (font,text) 缓存，
  // resize 只重跑 layout（pretext 热路径）。
  // 回退：pretext 不可用/首帧未测时用 cards.ts 的实测宽预算刀口（titleW）。
  // LinkHead（书签头）标题区被 logo 让位 ~52px，仍恒窄档 28。
  // 只对单行长文形态测（其余形态不走宽度刀口，省掉每卡一个 ResizeObserver）。
  const singleLineBody = isSingleLineBody(content);
  // 标题源全文（渲染期现算，进 effect deps）：编辑保存后同一条目 id 不变、
  // 正文已变——测量必须跟内容走，否则 fitted 留着旧标题（2026-10-27
  // collector_88349f48/collector_cac2c6e4 用户实锤「修改了，但显示标题那边
  // 没跟着变化」）。
  const titleSource = singleLineTitleSource(content);
  const titleBoxRef = useRef<HTMLDivElement | null>(null);
  const [titleBoxW, setTitleBoxW] = useState<number | undefined>(undefined);
  const [fitted, setFitted] = useState<FittedTitle | null>(null);
  useLayoutEffect(() => {
    // 非单行形态 / 书签头：清掉可能残留的旧 fitted（单行→多行切换时若只
    // return 不清，卡片会一直画切换前的标题）。同值 bail out，不引起重渲。
    if (!singleLineBody || link || !titleSource) {
      setFitted((prev) => (prev === null ? prev : null));
      return;
    }
    const el = titleBoxRef.current;
    if (!el) return;
    const full = titleSource;
    let alive = true;
    const measure = () => {
      if (!alive) return;
      const cs = getComputedStyle(el);
      const fs = Number.parseFloat(cs.fontSize) || 16;
      const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const lh = Number.parseFloat(cs.lineHeight) || Math.round(fs * 1.5);
      const w = el.clientWidth;
      if (w > 0) setTitleBoxW(Math.floor(w / (fs / 2)));
      setFitted(fitTitleLine(full, w, font, lh));
    };
    measure();
    // 字体就绪后重测：首次测量可能落在 fallback 字体上（unicode-range 子集
    // 只有真正用到该文本时才加载，document.fonts.ready 等不到）
    void whenFontReady(
      `${getComputedStyle(el).fontWeight} ${getComputedStyle(el).fontSize} ${getComputedStyle(el).fontFamily}`,
      full
    ).then(measure);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      alive = false;
      ro?.disconnect();
    };
  }, [singleLineBody, link, item.id, titleSource]);
  const titleW = link ? 28 : titleBoxW;
  const titleText = fitted?.title ?? cardTitle(content, titleW);
  const restText = fitted ? fitted.rest : cardTitleRest(content, titleW);
  const titleNode = link ? (
    <LinkHead title={cardTitle(content, titleW)} url={link.url} host={link.host} onUrlClick={onUrlClick} />
  ) : (titleText || img) ? (
    <div ref={titleBoxRef} title={followUp ? titleText : undefined} className="collection-title line-clamp-2 text-base font-semibold">
      <TitleText line={titleText} />
    </div>
  ) : null;
  // 摘要分段渲染（2026-10-27 collector_b51030ed）：引用行（`> …`）套引用
  // 样式而不是露出原始 `>` 符号；无引用时为原纯文本，零视觉变化
  const excerptParts = cardExcerptParts(content);
  const hasExcerpt = excerptParts.length > 0;
  const titleRestNode =
    !hasExcerpt && restText ? (
      <div className="line-clamp-2 text-sm text-muted-foreground">{restText}</div>
    ) : null;
  const commandNode = cmd ? <CommandBlock cmd={cmd} /> : null;
  const imageNode = img ? (
    <CardImage src={img} onClick={onImageClick} onContextMenu={onImageContextMenu} />
  ) : null;
  // 视频附件缩略位（2026-11-14 collector_5d8e5f4d 追加需求「视频在卡片上
  // 直接渲染，像图片那样有画面」）：视频附件占媒体位（首帧缩略 + 播放钮，
  // 点击进全屏播放宿主）——不与首图争位，跟在图后
  const videoNode = attachment?.video ? (
    <MdVideoThumb src={attachment.url} label={attachment.name} />
  ) : null;
  const fenceNode = fence ? <FenceBlock lang={fence.lang} code={fence.code} /> : null;
  // 待办列表（2026-10-17 用户需求「转待办后卡片直接打钩」）：渲染全部项
  // （打钩是主诉求，3 项摘要不够用；上限防超长卡，超出底注计数）。checkbox
  // 点击 stopPropagation 不进编辑；行号写回用 taskListExcerpt 的原始下标
  //（渲染文本是清洗过的，不能反向匹配）。渲染本体 = TaskListView（与待办
  // 浮窗共用同款）。
  const tasksExcerpt = onToggleTask ? taskListExcerpt(content) : null;
  const taskNode = tasksExcerpt ? (
    <TaskListView
      item={item}
      tasks={tasksExcerpt}
      onToggle={(it, line) => onToggleTask?.(it as typeof item, line)}
    />
  ) : null;
  const listEx = listExcerpt(content);
  const listNode = listEx && !tasksExcerpt ? (
    // 黑点用 before 伪元素自绘（2026-09-27 用户实锤「没看到黑点」：
    // Tailwind preflight 下 list-disc 的 ::marker 渲染不可靠），颜色降档
    //（muted 60%）不抢正文。有序列表（2026-09-28 用户定：显示也应有序）
    //——项文本自带原序号，不画黑点不缩进
    <ul className="space-y-0.5 text-sm text-muted-foreground">
      {listEx.items.map((li, i) => (
        <li
          key={i}
          className={cn(
            "relative line-clamp-1",
            listEx.ordered
              ? "pl-0"
              : "pl-3 before:absolute before:top-[0.65em] before:left-0.5 before:size-1 before:rounded-full before:bg-muted-foreground/60 before:content-['']"
          )}
        >
          {li}
        </li>
      ))}
    </ul>
  ) : null;
  // AI 摘要/要点替代自动摘要与列表（同一段内容不显示两遍）；AI 在 order
  // 里显式点名则尊重 AI（要保留就保留）。待办打钩块永不被替代（功能性）。
  const aiReplaced = !!(display?.highlight || display?.bullets?.length);
  const excerptNode =
    hasExcerpt && (!display || display.order?.includes("excerpt") || !aiReplaced) ? (
      <div className="line-clamp-2 text-sm text-muted-foreground">
        <ExcerptText parts={excerptParts} />
      </div>
    ) : null;
  const listSlotNode =
    listNode && (!aiReplaced || display?.order?.includes("list")) ? listNode : null;
  // 链接行 max-w-full 不可省（2026-10-25 collector_5f9283a1）：w-fit 按内容
  // 撑宽，长 URL 没有断行点 → 链接行能宽到 700px+，把文档内容顶出屏幕；
  // Android WebView 随即把**布局视口**撑到内容宽（实测 809px，clientWidth
  // 仍是 360），fixed 的顶栏搜索框 / 右下 FAB 全部按 809 排版跑到屏幕外。
  // max-w-full 钉住后内层 truncate 才真的生效。路径行同病同治。
  // 附件行（文件名 + 纸夹）：有附件时链接行只显示「另一个」URL（同一 URL
  // 不重复铺两行）。点击/长按沿用 onUrlClick（复制 / ⌘点击打开，见 Main）。
  // pending（img-pending: 标记，2026-11-14 collector_5d8e5f4d）：附件还在
  // 发送方设备上传队列——降饱和样式 + 「待同步」标注，点击给提示不崩
  // （视频附件另有缩略位，不在这行重复）
  const attachNode = attachment && !attachment.video ? (
    <a
      href={attachment.url}
      title={attachment.url}
      data-link-own=""
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (attachment.pending) {
          // 本机队列里已判死（本地数据丢失）→ 说真话，别再让用户等自动重试
          const dead = pendingDeadReason(attachment.url.slice("img-pending:".length));
          toast.info(
            dead === "blob-missing" ? t("main.attach.lostHint") : t("main.attach.pendingHint")
          );
          return;
        }
        onUrlClick?.(attachment.url, e.metaKey || e.ctrlKey);
      }}
      className={cn(
        "flex w-fit max-w-full items-center gap-1 text-xs hover:underline",
        attachment.pending ? "cursor-help text-muted-foreground/80 no-underline!" : "text-primary"
      )}
    >
      <Paperclip className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{attachment.name}</span>
      {attachment.pending && (
        <UploadChip marker={attachment.url} fallbackTag={t("main.attach.pendingTag")} />
      )}
    </a>
  ) : null;
  const linkNode = url && url !== attachment?.url ? (
    <a
      href={url}
      title={url}
      data-link-own=""
      onClick={(e) => {
        // data-link-own：偏好语义自管（全局外链守卫见标记让位，2026-12-05
        // collector_f2e0de8e）。缺省不再裸原生导航，openExternal 兜底
        if (!onUrlClick) {
          e.preventDefault();
          openExternal(relayUrl(url));
          return;
        }
        e.preventDefault(); // 不让卡片 onClick（编辑/选择）接管
        e.stopPropagation();
        // mod = ⌘/Ctrl 修饰键（2026-10-01 用户定：点击复制、修饰键点击
        // 跳转，App 端按 linkClick 偏好分发）
        onUrlClick(url, e.metaKey || e.ctrlKey);
      }}
      className="flex w-fit max-w-full items-center gap-1 text-xs text-primary hover:underline"
    >
      {/* 占位呼应标记（2026-11-07 collector_dce3716c「前边附上占位的那个
          符号」）：标题里被剥的链接统一占位成 `[链接]` 键帽，链接行前缀
          同款小键帽——标题占位 ↔ 链接行可对应。⚠️ 只在标题里真有占位时
          呼应（2026-11-09 collector_15d19263「标题下的链接就不要加占位了，
          只有位于标题中间、被占位表示的链接才需要」）：链接独占行让位/
          压根不进标题的（f37768cd 口径），前缀无对应物 = 纯噪音，不显示 */}
      {cardTitle(content).includes(LINK_PLACEHOLDER) && (
        <kbd className="shrink-0 rounded border border-border bg-muted px-1 font-mono text-[10px] leading-4 font-normal text-foreground/80">
          {LINK_PLACEHOLDER}
        </kbd>
      )}
      <span className="min-w-0 truncate">{url.replace(/^https?:\/\//, "")}</span>
      <ExternalLink className="size-3 shrink-0" />
    </a>
  ) : null;
  // 密钥掩码行（2026-11-03 collector_99b14c73 用户需求「这种 key 要掩码，然后
  // 放到灰色小字」）：sk-… 等 API key/PAT 不再明文上标题/摘要，这里以灰色
  // 小字渲染掩码形态（头 8 尾 4）。⚠️ 不给 title 悬停全文——掩码的目的就是
  // 不显示明文；点开条目编辑/复制仍是原文（存储与编辑器不动）。max-w-full +
  // truncate 防长 token 撑爆布局视口（ICB 铁律）
  const secret = secretKeyOf(content.body);
  const secretNode = secret ? (
    <div className="flex w-fit max-w-full items-center gap-1 text-xs text-muted-foreground">
      <KeyRound className="size-3 shrink-0" />
      <span className="min-w-0 truncate font-mono">{maskKeyToken(secret)}</span>
    </div>
  ) : null;
  const pathNode = path && path !== url ? (
    <button
      type="button"
      title={path}
      onClick={(e) => {
        e.stopPropagation(); // 不让卡片 onClick（编辑/选择）接管
        onPathClick?.(path);
      }}
      className="outline-hidden flex w-fit max-w-full items-center gap-1 text-left text-xs text-primary hover:underline"
    >
      <span className="min-w-0 truncate font-mono">{shortenPath(path)}</span>
      {/* 图标按目标类型（2026-09-27 用户定）：带扩展名 = 文件 FileText，
          否则目录 FolderOpen */}
      {/\.[A-Za-z0-9]+$/.test(path) ? (
        <FileText className="size-3 shrink-0" />
      ) : (
        <FolderOpen className="size-3 shrink-0" />
      )}
    </button>
  ) : null;
  const slotNodes: Partial<Record<DisplaySlot, ReactNode>> = {
    // 一句话摘要（AI 生成，展示层专属）
    highlight: display?.highlight ? (
      <div className="flex items-start gap-1.5 rounded-lg border border-primary/15 bg-primary/[0.05] px-2 py-1.5 text-sm leading-relaxed">
        <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{display.highlight}</span>
      </div>
    ) : undefined,
    // 要点（AI 提炼，黑点形态同列表摘要）
    bullets: display?.bullets?.length ? (
      <ul className="space-y-0.5 text-sm">
        {display.bullets.map((b, i) => (
          <li
            key={i}
            className="relative line-clamp-2 pl-3 [overflow-wrap:anywhere] before:absolute before:top-[0.65em] before:left-0.5 before:size-1 before:rounded-full before:bg-primary/60 before:content-['']"
          >
            {b}
          </li>
        ))}
      </ul>
    ) : undefined,
    command: commandNode ?? undefined,
    image: imageNode || videoNode ? (
      <>
        {imageNode}
        {videoNode}
      </>
    ) : undefined,
    code: fenceNode ?? undefined,
    tasks: taskNode ?? undefined,
    list: listSlotNode ?? undefined,
    excerpt: excerptNode ?? undefined,
    link: attachNode || linkNode || secretNode ? (
      <>
        {secretNode}
        {attachNode}
        {linkNode}
      </>
    ) : undefined,
    path: pathNode ?? undefined,
  };
  const present: Partial<Record<DisplaySlot, boolean>> = {};
  for (const key of DISPLAY_SLOTS) present[key] = !!slotNodes[key];
  // 标签行里除稍后以外的徽标（与下方行渲染条件同一份清单）
  const agentLabel = agentMark && isSharedInItem(item as Item);
  const agentName = agentMark ? agentSourceName(item.source) : null;
  const kind = agentMark ? "agent" : voiceMark ? "voice" : tasksExcerpt ? "tasks"
    : link ? "link" : img ? "image" : cmd || fence ? "code"
    : attachment ? "file" : url ? "link" : "note";
  const rowOthers = !!(
    due || tags.length > 0 || askBadge || voiceMark || fixMark || fixErr || agentLabel || (aiNoteMark && !followUp) ||
    routeBadge || sentMark || sharedMark || replyTo || sharedReadState || sharedProc || sched || doneBy ||
    todayMark || routeNowLive || run
  );
  // 标签行整体进出：只有稍后一枚徽标在撑这一行时才做——行里还有别的徽标，
  // 行不会消失，只需要徽标自己收拢
  const rowAnim = rowOthers ? null : deferKeep.leaving ? "out" : deferEnter ? "in" : null;
  const rowOn = rowOthers || deferKeep.visible || routeNowKeep.visible;
  return (
    <div className={cn("collection-body flex min-w-0 flex-col gap-2", className)}>
      {followUp ? (
        <div className="flex items-start justify-between gap-2 pt-0.5 [&>.card-more]:-mt-0.5 [&>.card-more]:shrink-0">
          {titleNode || <span className="font-semibold">{t(followUp.reply ? "actions.review.sourceReply" : "actions.review.sourceAsk")}</span>}
          {more}
        </div>
      ) : (
        <>
          <div className="collection-head">
            <CardKind kind={kind} title={agentName ? t("card.agent.from", { name: agentName }) : undefined} />
            {more}
          </div>
          {titleNode}
        </>
      )}
      {/* Agent 探索徽标（2026-10-26 collector_9371ff4d 用户需求「在探索条目
          标题下加专门的 Agent 探索徽标」）：探索分类 / 已写回成果的条目在
          标题正下方出徽标，点开弹窗看成果（组件内部按 metadata.explore 与
          分类判定，非探索条目渲染 null） */}
      <ExploreBadge item={item} />
      {/* 标题省略剩余紧贴标题（2026-10-25 collector_f15f1fd0「感知不到标题
          在哪里被省略」）：单行长文的剩余小字若留在摘要位会被首图/命令块
          挤到卡片后段——上移到标题正下方、先于一切内容块渲染 */}
      {titleRestNode}
      {/* 用户指示行内条（2026-10-29 collector_d15cffcf「我给的下一步指示
          看不到了呀」）：继续指示直显在卡片上（无说明渲染
          null），点击弹窗看全文 */}
      {claimedOf(item) && !item.resolved && !item.archived && <TaskStatus item={item} />}
      {!followUp && <ResumeNoteBadge item={item} />}
      {followUp ? (
        <FollowUpThread item={item} followUp={followUp} />
      ) : display ? (
        // AI 排版槽位（2026-10-25 collector_160f5769）：按 metadata.display
        // 的 order 排布（未提的块按默认顺序补末尾，内容不丢）
        displayOrder(display, present, fenceFirst).map((slot) => (
          <Fragment key={slot}>{slotNodes[slot]}</Fragment>
        ))
      ) : (
        <>
          {commandNode}
          {fenceFirst && fenceNode}
          {imageNode}
          {videoNode}
          {!fenceFirst && fenceNode}
          {/* 附件行（文件名）排在正文摘要前：传了文件就是要看它 */}
          {attachNode}
          {taskNode}
          {!taskNode && listNode}
          {/* 单行长文剩余兜底（collector_3e2bb178 2026-10-24；2026-10-25
              collector_f15f1fd0 剩余小字上移标题正下方——此处只剩常规摘要，
              titleRest 已在标题块后渲染） */}
          {!taskNode && !listNode && hasExcerpt && (
            <div className="line-clamp-2 text-sm text-muted-foreground">
              <ExcerptText parts={excerptParts} />
            </div>
          )}
          {secretNode}
          {linkNode}
          {pathNode}
        </>
      )}
      {/* 标签独立成行（2026-09-27 用户定：不与「时间 & 来源」同行，哪怕只有
          一个标签）——摘要在上、标签居中、时间来源+按钮组收尾。日期时间
          badge 排最前（2026-10-03：识别出的时间比标签更需要注意；无标签时
          自然独占一行） */}
      {/* 行的渲染条件 = rowOthers ∨ 稍后（含退场窗口）；DeferRow 在「这一行
          只有稍后在撑」且稍后刚出现/正在退场时套收拢壳（见 defer-badge） */}
      {rowOn && (
        <DeferRow
          mode={rowAnim}
          onMouseLeave={onTagRemove ? () => setHoverTag(null) : undefined}
        >
          {/* AI 备注徽标置顶（2026-11-20 collector_d2b89e2f 用户定案「不管
              有多少徽标，ai 备注的那个徽标要放到前边」）：Agent 标注过的
              条目，备注是「Agent 留了话给我」的最高优先信号——徽标行绝对
              第一位（取代 2026-11-10 collector_63987ff1 循环 badge 第一位
              的旧序，最新定案优先）。2026-10-13 引入；collector_cbab5fac
              （2026-10-24）：点徽标直接弹窗看备注全文（不再只是提示点开
              条目）。条目来源不影响备注展示。
              ⚠️ 图标勿用 Sparkles（2026-10-13 用户实锤「和 AI 整理的图标
              一样」——voice-fix-badge 同用 Sparkles，两个圆圈分不清） */}
          {aiNoteMark && !followUp && <AiNoteBadge item={item} />}
          {/* 定时/循环任务徽标（2026-11-07 collector_1e3c5c3d 用户需求「定时/
              循环 Agent 那边的条目要单独定制——至少看到下一次执行是什么时候、
              循环是什么样的」）：循环文案 + 下次执行时刻单行 truncate（tap 开
              预览面板调控）；调度状态（执行中/已停用/已收档）替代时刻文案。
              次于 AI 备注徽标（原第一位口径被 collector_d2b89e2f 取代） */}
          {sched && (
            <span
              title={t("card.sched.title", { text: schedText })}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/25 bg-primary/[0.06] py-0.5 pr-2 pl-1.5 text-[11px] leading-4 text-primary"
            >
              <Repeat className="size-3 shrink-0" />
              <span className="truncate tabular-nums">{schedText}</span>
            </span>
          )}
          {/* 路由徽标（2026-10-26 collector_17cfb158）：路由 Agent 处理过但
              无法确定归属——点击手动指定项目（打标 + 派发），历史项目 chips
              快速选择；manual 态 = 派发未落账，点击可重试 */}
          {routeBadge && <RouteBadge item={item} />}
          {run && <RunningAgent run={run} />}
          {/* 「稍后」徽标（2026-11-17 collector_2540a4e9；组件见 defer-badge）：
              永久稍后 / 定时稍后（直显取消时刻）/ 已到期三态，点击打开
              「稍后到…」弹窗（改期 + 取消稍后，2026-11-26 collector_9d2d63dc）。
              退场窗口（useExitKeep）内继续渲染播收拢动画 */}
          {deferKeep.visible && (
            <DeferBadge item={item} leaving={deferKeep.leaving} enter={deferEnter} />
          )}
          {/* 「已提交路由」徽标（2026-12-13 collector_4d4fcfc4）：routeNow 置位
              且未被路由器处理过——violet Route 药丸（与 amber 留箱路由徽标同
              图标异色：色差区分「等着被收走」与「收不走等人指定」）；点击撤回
              提交（toast 带撤销）。退场窗口内播 pill-leave 淡出 */}
          {routeNowKeep.visible && (
            <button
              type="button"
              title={t("card.routeNowBadge.title")}
              onClick={(e) => {
                e.stopPropagation();
                if (routeNowLive) releaseRouteNow(item);
              }}
              className={cn(
                "animate-pill-in inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 py-0.5 pr-2 pl-1.5 text-[11px] leading-4 text-violet-600 dark:text-violet-400",
                routeNowKeep.leaving && "pill-leave"
              )}
            >
              <Route className="size-3 shrink-0" />
              {t("card.routeNowBadge.label")}
            </button>
          )}
          {routeNowLive && isAdmin() && (
            <button type="button" className="inline-flex items-center rounded-full border border-primary/30 px-2 py-0.5 text-[11px] font-medium leading-4 text-primary hover:bg-primary/10"
              onClick={e => { e.stopPropagation(); chooseDirectProject(item.id); }}>
              {t("run.selectProject")}
            </button>
          )}
          {/* 发送徽标（2026-10-28 collector_1b50cca5）：发给谁一眼可辨——sky
              与疑问 primary 区分；点开卡片进发件端查看预览。
              2026-11-02 collector_0ee50335 抽公共件 SentBadge（已发送视图
              「已隐藏」分组的消息卡同款——无组头、跨收件人混排，徽标是
              唯一身份来源），样式/文案单点 */}
          {sentMark && <SentBadge item={item} />}
          {/* 收件徽标（2026-10-30 collector_deb184d9）：与「发给 X」对称——
              violet 区分方向，点开卡片进收件端只读预览（点开即回执已读）。
              头像替 Mailbox 图标（2026-10-30 collector_f04c7763「谁发给我
              的消息显示谁的头像」）：sharedSenderOf 回落链个人头像→团队
              logo，MemberAvatar 首字母块兜底——身份信号比通用图标强。
              arrow 变体（2026-10-30 collector_3003db0b）：带圈右下箭头 +
              用户名（已隐藏分组专用——无组头、跨发送者混排，徽标是唯一
              身份来源）——箭头即「来自」方向语义（与「发给我的」入口图标
              同源，collector_ce231ffa 图标语义表），名字裸显不再套
              「来自 X」文案；箭头带圈（collector_7d574c3a「徽标那边也改改」
              ——裸箭头太小，与 Send 不对称）。arrow 变体不再带头像
              （2026-10-30 collector_efea16f6「移除中间的头像，只保留前图标
              和用户名」）——箭头表方向、名字表身份已足够，头像夹中间显挤；
              非变体（搜索/分类视图）无组头兜底，头像仍是唯一身份信号保留 */}
          {sharedMark && sharedFrom && (
            <span
              title={t("card.fromBadge.title")}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 py-0.5 pr-2 text-[11px] leading-4 text-violet-600 dark:text-violet-400",
                sharedBadgeArrow ? "pl-1.5" : "pl-1",
              )}
            >
              {sharedBadgeArrow ? (
                <CircleArrowOutDownRight className="size-3.5 shrink-0" />
              ) : (
                <MemberAvatar
                  name={sharedFrom.name || "?"}
                  avatarUrl={sharedFrom.avatarUrl}
                  className="size-4"
                />
              )}
              {sharedBadgeArrow
                ? sharedFrom.name || t("card.fromBadge.plain")
                : sharedFrom.name
                  ? t("card.fromBadge.from", { name: sharedFrom.name })
                  : t("card.fromBadge.plain")}
            </span>
          )}
          {/* 完成人徽章（2026-11-23 collector_8aacf073）：公共收集箱里已完成
              的条目「是谁标记的」——头像 + 别名（MemberAvatar 首字母兜底），
              emerald 与已完成语义同色；Check 打头表完成语境 */}
          {doneBy && (
            <span
              title={t("card.doneBy.title", { name: doneBy.name })}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 py-0.5 pl-1 pr-2 text-[11px] leading-4 text-emerald-600 dark:text-emerald-400"
            >
              <Check className="size-3 shrink-0" />
              <MemberAvatar name={doneBy.name} avatarUrl={doneBy.avatarUrl} className="size-4" />
              {doneBy.name}
            </span>
          )}
          {/* 已读/未读标识（2026-11-05 collector_da60c1a4）：发给我的视图的
              逐条阅读状态——未读红点醒目（与菜单/分组头未读红圈呼应）；
              已读双勾在 meta 行元信息图标右侧（collector_29325e95 用户点名
              绿色 CheckCheck，muted 标签行版退役）；点开预览即回执，live 推
              回本端标识即时翻转 */}
          {sharedReadState === "unread" && (
            <span
              title={t("card.unreadBadge.title")}
              className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 py-0.5 pl-1.5 pr-2 text-[11px] leading-4 text-red-600 dark:text-red-400"
            >
              <span className="size-1.5 shrink-0 rounded-full bg-red-500" />
              {t("card.unreadBadge.label")}
            </span>
          )}
          {/* 已更新徽标（2026-11-02 collector_a656f14d）：发送者编辑过这条
              消息、我还没看过——amber「待看」性质色；
              点开预览即回执刷新，徽标自动消 */}
          {sharedEdited && (
            <span
              title={t("card.editedBadge.title")}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 py-0.5 pl-1.5 pr-2 text-[11px] leading-4 text-amber-600 dark:text-amber-400"
            >
              <RefreshCw className="size-3.5 shrink-0" />
              {t("card.editedBadge.label")}
            </span>
          )}
          {/* 处理状态徽章（collector_7388d950）：交给 Agent 处理中（amber
              Bot）/已处理（emerald）——不随 suppressSharedBadge 抑制（状态是
              内容进度，分组视图里也要亮，sharedEdited 同款口径） */}
          {sharedProc && (
            <ProcBadge phase={sharedProc} claimedAt={sharedProcClaim?.at} />
          )}
          {/* 回复自 X（2026-10-30 collector_10904915）：与「发给 X」/「来自
              X」同槽的方向徽标——teal 区分第三语义（回复关系）；点击打开
              整段对话（stopPropagation 不误触卡片点开）；max-w-full + 内层
              truncate 防长摘要撑宽布局视口（WebView ICB 坑）。锚定（2026-11-25
              collector_b5414b59「点那个绿色的消息条，直接进入整个对话并定位
              到对应的消息」）：显式锚 = 被引用那条（replyOf 指向），弹窗打开
              直接滚到它——此前不带锚落「未读→最后一条」，用户点徽标想看的
              上下文滚到了链尾、下方一大片空白 */}
          {replyTo && (
            <button
              type="button"
              title={t("card.replyToTitle")}
              onClick={(e) => {
                e.stopPropagation();
                if (item.id)
                  openShareThread(item.id, replyRefOf(item)?.id ?? undefined);
              }}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-teal-500/30 bg-teal-500/10 py-0.5 pr-2 pl-1.5 text-[11px] leading-4 text-teal-600 transition-colors hover:bg-teal-500/20 dark:text-teal-400"
            >
              <CornerUpLeft className="size-3 shrink-0" />
              <span className="min-w-0 truncate">
                {t("card.replyTo")}
                <span className="ml-1 opacity-80">{replyTo}</span>
              </span>
            </button>
          )}
          {/* AI 已答徽标（2026-10-06 疑问问询）：疑问条目获 AI 解答的标识，
              点卡片进 Q&A 面板（不进编辑器） */}
          {askBadge && (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 py-0.5 pl-1.5 pr-2 text-[11px] leading-4 text-primary">
              <Sparkles className="size-3 shrink-0" />
              {t("card.aiAnswer")}
            </span>
          )}
          {agentLabel && <AgentBadge source={item.source} labeled />}
          {/* 「今日」执行标识（2026-11-23 collector_fe774c39）：搜索结果待办组
              里的今日执行组员亮标（主色系与 AI 解答徽标同语言）；只在调用方
              点名 todayMark 的场景渲染（搜索态），待办视图自有今日分组 */}
          {todayMark && (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 py-0.5 pl-1.5 pr-2 text-[11px] leading-4 text-primary">
              <CalendarCheck className="size-3 shrink-0" />
              {t("card.todayBadge")}
            </span>
          )}
          {/* AI 整理状态徽标（2026-10-07 引入；2026-10-08 用户定案三态）：
              亮（amber，有 voiceFix）= 点开 diff 弹窗；✕（destructive，
              voiceFixErr）= 整理出错，点开错误详情 + 重试；暗（语音条目未
              整理）= 点击手动补一次整理（直存 6s 窗口超时/断网落原文的场景） */}
          {fixMark ? (
            <VoiceFixBadge itemId={item.id} body={item.body ?? ""} noop={fixNoop} meta={item.metadata} />
          ) : fixErr ? (
            <VoiceFixErrorBadge item={item} />
          ) : (
            voiceMark && <VoiceFixTrigger item={item} />
          )}
          {/* 已发送/派活条目不渲染 due badge（2026-10-30 collector_9b609c7e
              「发给对方的条目就不要进提醒」）：badge 是「我的提醒」的时间
              标记，交代出去的条目不是——写侧发送已清键，这里兜存量行 */}
          {due && !item.shareToUid && (
            <span
              title={
                dueEnded
                  ? t("card.due.endedHint", { when: dueExpireAt != null ? formatWhen(dueExpireAt, new Date(), locale) : "" })
                  : rec
                  ? due.dueText
                    ? t("card.due.recFrom", {
                        label: recurringLabel(rec.recurring, rec.anchor, locale),
                        text: due.dueText,
                      })
                    : t("card.due.rec", { label: recurringLabel(rec.recurring, rec.anchor, locale) })
                  : due.dueText
                    ? t("card.due.from", { text: due.dueText })
                    : undefined
              }
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-full border border-input bg-muted/50 py-0.5 pl-2 pr-0.5 text-[11px] leading-4",
                (due.dueAt < Date.now() || dueEnded) && "opacity-60"
              )}
            >
              {/* 循环条目 Repeat 图标（2026-10-21 用户需求「定期要标注一下」）——
                  循环标签进可见文本（2026-11-01 collector_db55fb8e）：此前只在
                  悬停 title 里，触屏端看不见「每两天」被认出，会被当成没识别——
                  badge 单行 truncate 不增行高，瀑布流估算不受影响。已结束
                  （expireAt 期限已过）换 CalendarOff 呈终态 */}
              {dueEnded ? (
                <CalendarOff className="size-3 shrink-0 text-muted-foreground" />
              ) : rec ? (
                <Repeat className="size-3 shrink-0 text-primary" />
              ) : (
                <Calendar className="size-3 shrink-0 text-primary" />
              )}
              <span className="truncate tabular-nums">
                {dueEnded
                  ? `${rec ? `${recurringLabel(rec.recurring, rec.anchor, locale)} · ` : ""}${t("card.due.ended")}`
                  : `${rec ? `${recurringLabel(rec.recurring, rec.anchor, locale)} · ` : ""}${formatWhen(due.dueAt, new Date(), locale)}`}
              </span>
              {/* 一键取消（2026-10-03 用户需求）：恰巧包含的日期/时间不是真
                  识别——点叉清 dueAt（原文不动，编辑不复活）；循环条目点叉
                  连循环键一起清（toast 文案区分） */}
              {onDueDismiss && (
                <button
                  type="button"
                  aria-label={rec ? t("card.due.cancelRec") : t("card.due.cancel")}
                  title={rec ? t("card.due.cancelRec") : t("card.due.cancelHint")}
                  onClick={(e) => {
                    e.stopPropagation(); // 不让卡片 onClick（编辑/选择）接管
                    onDueDismiss();
                  }}
                  className="outline-hidden flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-foreground/10 [@media(hover:hover)]:hover:text-foreground"
                >
                  <X className="size-2.5" />
                </button>
              )}
            </span>
          )}
          {tags.map((tag, i, arr) => (
            <span
              key={tag}
              className="relative inline-flex max-w-full" title={tag}
              onMouseEnter={onTagRemove && !isTouch ? () => setHoverTag(tag) : undefined}
            >
              <Badge variant="secondary" style={hueStyle(arr, i)} className="tag-tone text-[11px]">
                <span className="truncate">{tag}</span>
              </Badge>
              {/* hover tag 摘标签叉号（2026-10-18 用户四轮定案）：放在 tag
                  **内部右侧**（absolute right-0 进 badge，同顶部筛选条叉覆盖
                  数字位的形态），毛玻璃底 backdrop-blur——盖住 tag 文字尾部
                  一点没关系（用户认可）；离开标签行即消失（行容器
                  onMouseLeave 清 hoverTag）；触屏无 hover 不渲染（摘标签走
                  编辑器） */}
              {onTagRemove && !isTouch && hoverTag === tag && (
                <span
                  role="button"
                  aria-label={t("card.tag.remove", { tag })}
                  title={t("card.tag.removeTitle", { tag })}
                  onClick={(e) => {
                    e.stopPropagation(); // 不触发卡片 onClick（编辑/选择）
                    e.preventDefault();
                    onTagRemove(tag);
                    setHoverTag(null);
                  }}
                  className="absolute right-0 top-1/2 z-10 flex size-4 -translate-y-1/2 items-center justify-center rounded-full bg-background/55 text-muted-foreground ring-1 ring-foreground/10 backdrop-blur-md [@media(hover:hover)]:hover:text-foreground"
                >
                  <X className="size-2.5" />
                </span>
              )}
            </span>
          ))}
        </DeferRow>
      )}
      <div className="collection-foot flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {/* 元数据聚合图标（2026-10-06 用户定案：来源/分类来源收进 Info 图标；
            时间在行内、图标左侧——用户预览三轮定稿）——桌面 hover Tooltip、
            移动端点击浮窗；按钮组右侧 */}
        <span><RelativeTime ms={item.createdAt} locale={locale} /></span>
        <MetaInfoSpot item={item} />
        {/* 已读绿色双勾（2026-11-05 collector_29325e95「如果我已读，也用
            绿色双勾嘛，显示在元信息图标右侧」）：emerald CheckCheck 与发送
            侧 SentCard all 已读态同款；收件视图 read 态专属（sharedReadState
            由 Main 逐条判定传入，其他视图不渲染） */}
        {sharedReadState === "read" && (
          <span
            title={t("card.readBadge.title")}
            aria-label={t("card.readBadge.label")}
            className="inline-flex shrink-0 items-center"
          >
            <CheckCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          </span>
        )}
        {actions && (
          <span className="ml-auto flex max-w-full items-center gap-0.5">{actions}</span>
        )}
      </div>
    </div>
  );
}

/** 条目卡片（Card 壳 + 可选交互层）——主页列表与导入预览同渲染器。 */
export function ItemCardView({
  item,
  selected,
  onClick,
  onImageClick,
  onImageContextMenu,
  onUrlClick,
  onPathClick,
  onDueDismiss,
  onToggleTask,
  onTagRemove,
  actions,
  more,
  className,
  suppressSharedBadge,
  sharedBadgeArrow,
  sharedReadState,
  sharedProcDone,
  todayMark,
  scheduleOrigin,
}: {
  item: Pick<Item, "id" | "title" | "body" | "tags"> & Partial<Pick<Item, "createdAt" | "source" | "category" | "metadata" | "resolved">>;
  /** 配对定时任务的来源条目（collector_63987ff1）：任务行 metadata.scheduleOrigin
   *  指向的用户原话条目，由调用方（Main 持全量池）查好传入——非空且条目带
   *  schedule 键时正文换 ScheduleTaskBody（整合定制卡）；不传/原话不可见 =
   *  普通卡。 */
  scheduleOrigin?: Item | null;
  selected?: boolean;
  onClick?: () => void;
  onImageClick?: (e: React.MouseEvent) => void;
  onImageContextMenu?: (e: React.MouseEvent) => void;
  onUrlClick?: (url: string, mod?: boolean) => void;
  onPathClick?: (path: string) => void;
  /** 摘掉本条目的一个标签（透传 ItemCardBody）。 */
  onTagRemove?: (t: string) => void;
  /** 抑制「来自 X」徽标（透传 ItemCardBody——分组收件视图组头已带身份）。 */
  suppressSharedBadge?: boolean;
  /** 收件徽标 arrow 变体（透传 ItemCardBody——已隐藏分组专用，见其注释）。 */
  sharedBadgeArrow?: boolean;
  /** 收件已读/未读标识（透传 ItemCardBody——见其注释）。 */
  sharedReadState?: "unread" | "read";
  /** 收件侧处理状态「已处理」推导（2026-11-09 collector_7388d950「交给
   *  Agent 处理的当时卡片上就要带徽标，处理完了再换成另一个」）：处理中
   *  （claimed）卡片直读 metadata.shareProc；「已处理」（done）需要线程池
   *  推导（我的/Agent 的回复挂链）——判定在调用方（Main 的
   *  procRepliedRoots），卡片只管展示。不传 = 只看落档 claimed。 */
  sharedProcDone?: boolean;
  /** 「今日」执行标识（透传 ItemCardBody——见其注释）。 */
  todayMark?: boolean;
  /** 取消日期时间识别（badge 右侧叉）。 */
  onDueDismiss?: () => void;
  /** 待办打钩（透传 ItemCardBody）。 */
  onToggleTask?: (item: Item, line: number) => void;
  actions?: ReactNode;
  more?: ReactNode;
  className?: string;
}) {
  const { t } = useT(); // i18n 分片 A：AI 建议行文案
  const notice = noticeOf(item); // 外部通知条目 → 通知样式正文（lib/notice 单点判定）
  return (
    <Card
      className={cn(
        "collection-card overflow-visible rounded-2xl py-0 shadow-none ring-0",
        onClick && "card-hover cursor-pointer",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        className
      )}
      onClick={
        onClick
          ? () => {
              // 弹窗关闭的幽灵点击防护（2026-10-08 三轮实锤：蒙层 click 触发
              // Dialog 关闭后同一事件沿组件树继续冒到卡片 = 误开编辑/Q&A——
              // swallow 拦得住后续事件拦不住当前这个，入口处过滤）
              if (recentlyOverlayClosed()) return;
              onClick();
            }
          : undefined
      }
    >
      <CardContent className="min-w-0 px-4 py-3">
        {notice ? (
          // 外部通知条目（2026-10-26 collector_4bd33dae「条目的样式也要定制，
          // 应该让系统适应场景」）：换通知样式正文——级别图标 + 「系统通知 ·
          // 来源」标头 + 摘要，不套普通知识卡片的标题/标签/链接行机器
          <NoticeBody item={item} notice={notice} actions={actions} />
        ) : scheduleOrigin && scheduleOf(item.metadata) ? (
          // 配对定时任务定制卡（2026-11-10 collector_63987ff1「这两个是互相关
          // 联的，应该整合到一张卡片上显示。这种卡片需要定制，不要完全复用
          // 现有的卡片」）：任务行 + 用户原话（scheduleOrigin 指向的条目）整合
          // 成一张定制卡——循环徽标第一位、状态、原话引用块、下次执行
          <ScheduleTaskBody item={item as Item} origin={scheduleOrigin} actions={actions} onUrlClick={onUrlClick} />
        ) : (
          <>
            {/* AI 归类建议待审查（2026-10-07 用户需求）：高置信不再直接归入，
                卡片顶部「建议归入 X」确认/忽略——自治（直接读 metadata 调
                actions），导入预览的本地对象无 metadata 天然不渲染。
                jev 链路归档（2026-10-26，lib/jev-archived.ts）——存量 pending
                也不再渲染建议行 */}
            {!JEV_ARCHIVED && (() => {
              const cat = pendingCatOf(item as Item);
              if (!cat) return null;
              return (
                <div className="mb-3 flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/[0.05] px-2 py-1.5 text-xs">
                  <Sparkles className="size-3.5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate">{t("card.autoCat.suggest", { cat })}</span>
                  <button
                    type="button"
                    aria-label={t("card.autoCat.accept")}
                    title={t("card.autoCat.accept")}
                    onClick={(e) => {
                      e.stopPropagation(); // 不触发卡片 onClick（编辑/Q&A）
                      acceptAutoCat(item as Item);
                    }}
                    className="outline-hidden flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-85"
                  >
                    <Check className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("card.autoCat.dismiss")}
                    title={t("card.autoCat.dismissTitle")}
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissAutoCat(item as Item);
                    }}
                    className="outline-hidden flex size-6 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              );
            })()}
            <ItemCardBody item={item} more={more} onImageClick={onImageClick} onImageContextMenu={onImageContextMenu} onUrlClick={onUrlClick} onPathClick={onPathClick} onDueDismiss={onDueDismiss} onToggleTask={onToggleTask} onTagRemove={onTagRemove} actions={actions} suppressSharedBadge={suppressSharedBadge} sharedBadgeArrow={sharedBadgeArrow} sharedReadState={sharedReadState} sharedProcDone={sharedProcDone} todayMark={todayMark} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** 长按归类手势阈值（2026-09-28）：500ms 按住不动触发；移动超 10px 取消
 *  （滚动优先——长按绝不劫持列表滚动）。 */
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;

/** 可选中条目卡片（2026-09-27 抽出）——主页 Masonry 与导入预览共用同一份
 *  交互：贴纸式多选 checkbox（触屏常显、指针端 hover 浮现）+ 选中 ring +
 *  点击回调。导入预览「一模一样支持多选剔除」即此组件。
 *  长按操作菜单（2026-10-25 改版，原长按直接归类）：触屏按住 500ms 弹
 *  操作菜单（归类/AI 结构优化/归档/已处理/复制/删除等）；触发过则吞掉随后
 *  的 click（松手不进编辑）。指针端不传即无此层。
 *  归档（2026-09-27）：卡片 meta 行按钮 + toast 撤销。仅主页传 onArchive——
 *  导入预览无归档语义。 */
function ItemCardSelectableImpl({
  item,
  itemId,
  selected,
  selecting,
  onToggle,
  onOpen,
  longPressMenu,
  onImageLongPress,
  onImageClick,
  onImageContextMenu,
  onItemContextMenu,
  onUrlClick,
  onPathClick,
  onResolve,
  onReopen,
  onMarkReviewed,
  onCategorize,
  onTodoGroup,
  onTodayExec,
  todayMark,
  onArchive,
  onRestore,
  onCopy,
  onDelete,
  onDueDismiss,
  onToggleTask,
  onTagRemove,
  extraActions,
  suppressSharedBadge,
  sharedBadgeArrow,
  sharedReadState,
  sharedProcDone,
  scheduleOrigin,
}: {
  item: Pick<Item, "id" | "title" | "body" | "tags"> & Partial<Pick<Item, "createdAt" | "source" | "category" | "metadata" | "inProgress" | "archived" | "claimed" | "resolved" | "ownerUid" | "shareToUid">>;
  /** 条目 id 锚（到期横幅跳转定位——data-item-id 落卡片根；item 类型刻意
   *  窄化不含 id，由调用方 cardCommon 显式传）。 */
  itemId?: string;
  selected: boolean;
  /** 多选态（任意选中已发生）——checkbox 全量浮现、点击切选择。 */
  selecting: boolean;
  /** ── 回调 props 稳定化（2026-10-14 列表渲染性能）：全部收 item/id
   *  参数而非 per-item 闭包——调用方传一份稳定引用，本组件 memo 后
   *  未变化的卡片跳过重渲（勾选/resolve 一类操作不再全列表 re-render，
   *  200 卡的瀑布流在 WKWebView 上是秒级 long task——用户实锤「toast
   *  出了卡片慢半拍」「勾选让所有条目跟着变动」的根）。 */
  onToggle: (id: string) => void;
  /** 非多选态的点击（主页=编辑条目；预览=进入选择）。 */
  onOpen: (item: ItemCardSelectableProps["item"]) => void;
  /** 触屏长按**操作菜单**开关（2026-10-25 collector_160f5769 改版：长按先弹
   *  操作菜单；2026-10-26 collector_abce2c27 去重后菜单不再含归类——归类走
   *  卡片文件夹图标，此 prop 退化为「触屏长按层是否激活」的开关）。不传则
   *  无长按层（导入预览只读）。 */
  longPressMenu?: boolean;
  /** 触屏长按**图片**（2026-10-06 用户需求 3a9a4ded：长按图片弹复制图片/
   *  复制链接/移除菜单，不是分类浮窗）——按下目标在 img 上时取代
   *  onLongPress；src = img 的 data-src（数据层真相，见 actions.ts）。 */
  onImageLongPress?: (item: ItemCardSelectableProps["item"], x: number, y: number, src: string) => void;
  /** 归类按钮（全端 meta 行入口——桌面/web 无长按，按钮两端同权，
   *  anchor=按钮自身）；不传则不渲染。 */
  onCategorize?: (item: ItemCardSelectableProps["item"], anchor: HTMLButtonElement) => void;
  /** 归入待办分组（2026-11-23 collector_7277a13d「新增一个分组图标，来承接
   *  待办分组的功能」）：独立 Layers 分组图标（文件夹图标已回归分类语义，
   *  与 onCategorize 并存不再互斥）；仅待办视图挂载。
   *  anchor=按钮自身（分组选择浮窗锚点）。 */
  onTodoGroup?: (item: ItemCardSelectableProps["item"], anchor: HTMLButtonElement) => void;
  /** 一键加入/移出「今日执行」（2026-11-20 collector_4b5d5f73「把今日执行
   *  图标放到已完成图标的前边」）：待办视图 + 搜索态待办挂载；双态图标在
   *  内部按 isTodayExec 现算（组内=移出 CalendarX，组外=加入 CalendarCheck）。
   *  搜索态挂载（2026-11-23 collector_fe774c39「其他时候的待办要支持当即
   *  改成今日」）：搜索结果待办组的非今日待办 hover 即可归入今日。 */
  onTodayExec?: (item: ItemCardSelectableProps["item"]) => void;
  /** 「今日」执行标识（透传 ItemCardBody——见其注释；搜索态 Main 传入）。 */
  todayMark?: boolean;
  /** 归档（卡片右上角按钮；不传则不挂）。 */
  onArchive?: (item: ItemCardSelectableProps["item"]) => void;
  /** 恢复（归档视图的右上角按钮语义；不传则不渲染）。 */
  onRestore?: (id: string) => void;
  onImageClick?: (e: React.MouseEvent) => void;
  /** 首图右键菜单（复制图片/复制链接/移除——App 注入移除实现）。 */
  onImageContextMenu?: (item: ItemCardSelectableProps["item"], e: React.MouseEvent) => void;
  /** 条目右键菜单（指针端 contextmenu——编辑/放回未评估/归档/已处理/复制；
   *  内部 preventDefault，图片目标让位图片菜单）。 */
  onItemContextMenu?: (item: ItemCardSelectableProps["item"], e: React.MouseEvent) => void;
  onUrlClick?: (url: string, mod?: boolean) => void;
  onPathClick?: (path: string) => void;
  /** 标记已解决（待办语义：明确完成，归入首页「已处理」分组；不传则不渲染）。 */
  onResolve?: (item: ItemCardSelectableProps["item"]) => void;
  /** 撤销已解决（「已处理」分组里的卡片；不传则不渲染）。 */
  onReopen?: (id: string) => void;
  /** 标记已完成（2026-10-27 待阅体系，collector_7cc53735）：待阅卡片（resolve
   *  带 AI 备注停在待阅区）用户查阅后的手动确认——写 metadata.reviewedAt
   *  退出待阅进已完成分组（actions 的 markReviewed）；不传则不渲染。 */
  onMarkReviewed?: (item: ItemCardSelectableProps["item"]) => void;
  /** 快速复制（左下角按钮组之一；不传则不渲染）。withTags：⌘/Ctrl 点击
   *  = 复制内容补上 body 缺失的 tags（2026-10-17 用户定案，普通点击不带）。 */
  onCopy?: (item: ItemCardSelectableProps["item"], withTags?: boolean) => void;
  /** 删除（meta 行按钮组之一；不传则不渲染）。 */
  onDelete?: (item: ItemCardSelectableProps["item"]) => void;
  /** 取消日期时间识别（badge 右侧叉；不传则 badge 只读——已解决条目）。 */
  onDueDismiss?: (item: ItemCardSelectableProps["item"]) => void;
  /** 摘掉本条目的一个标签（hover tag 右侧叉号，2026-10-18；参数化签名
   *  保持稳定引用——memo 协议同 onDueDismiss）。 */
  onTagRemove?: (item: ItemCardSelectableProps["item"], t: string) => void;
  /** 待办打钩（透传 ItemCardBody；不传则待办条目回落普通列表摘要渲染——
   *  导入预览只读）。参数化签名保持稳定引用（memo 协议）。 */
  onToggleTask?: (item: Item, line: number) => void;
  /** 视图专属动作钮（2026-10-30 collector_deb184d9「发给我的」一般卡片化）：
   *  通用按钮组之外的动作（如收件视图的「转存」）——渲染在动作组末尾，
   *  与既有按钮同 opacity/hover 协议；不传则无。 */
  extraActions?: ReactNode;
  /** 抑制「来自 X」徽标（2026-10-30 collector_ea44b5b5「发给我的」分组视图
   *  专用——组头已表达发送者身份，卡上不重复；透传 ItemCardView）。 */
  suppressSharedBadge?: boolean;
  /** 收件徽标 arrow 变体（2026-10-30 collector_3003db0b 已隐藏分组专用：
   *  右下箭头 + 头像 + 用户名——透传 ItemCardView，见 ItemCardBody 注释）。 */
  sharedBadgeArrow?: boolean;
  /** 收件已读/未读标识（2026-11-05 collector_da60c1a4——透传 ItemCardView，
   *  见 ItemCardBody 注释；发给我的视图逐条阅读状态）。 */
  sharedReadState?: "unread" | "read";
  /** 收件侧处理状态「已处理」推导（2026-11-09 collector_7388d950「交给
   *  Agent 处理的当时卡片上就要带徽标，处理完了再换成另一个」）：处理中
   *  （claimed）卡片直读 metadata.shareProc；「已处理」（done）需要线程池
   *  推导（我的/Agent 的回复挂链）——判定在调用方（Main 的
   *  procRepliedRoots），卡片只管展示。不传 = 只看落档 claimed。 */
  sharedProcDone?: boolean;
  /** 配对定时任务的来源条目（collector_63987ff1）——透传 ItemCardView，
   *  非空且条目带 schedule 键时正文换 ScheduleTaskBody 整合定制卡。 */
  scheduleOrigin?: Item | null;
}) {
  // ── 触屏长按手势（longPressMenu 存在才激活；滚动/位移让位，触发后吞
  //    click）。2026-10-25 collector_160f5769 起长按弹**操作菜单**（AI 结构
  //    优化 / 转为待办列表 / 转为待办等——见 actions.openCardActionMenu；
  //    2026-10-26 collector_abce2c27 去掉与卡片图标区重复的归类/归档/已处理/
  //    复制/删除，卡片图标区各有按钮）。
  //    contextmenu 一并接管：Android 长按会派发系统长按菜单（图片保存/
  //    文本选择），preventDefault 掉——长按只有我们这套语义。
  //    按下目标在图片上 → 改派图片菜单（2026-10-06 3a9a4ded：长按图片 =
  //    复制图片/链接/移除，不是归类）──
  const pressTimer = useRef<number>(undefined);
  const longFired = useRef(false);
  // 按下目标 a（长按链接直接复制，2026-11-05 collector_66dc1ae8）
  const pressLink = useRef<HTMLAnchorElement | null>(null);
  const { t } = useT(); // i18n 分片 A：动作按钮 aria/title（memo 协议不受影响）
  // Agent 看板语境（含移动端 Agent sheet，KanbanCtx）：不渲染多选 checkbox
  //（2026-10-23 用户需求「agent sheet 内的条目不需要显示左上角的 checkbox」
  // ——看板列/sheet 分组不是多选场景，状态徽标已由 ctx 同步隐藏）
  const inKanban = useKanbanView();
  const startXY = useRef<[number, number]>([0, 0]);
  const pressImg = useRef<HTMLImageElement | null>(null); // 按下目标 img（长按图片菜单）
  const clearPress = () => window.clearTimeout(pressTimer.current);
  useEffect(() => clearPress, []); // 卸载兜底（长按中卡片被删/列表重排）
  const onTouchStart = (e: React.TouchEvent) => {
    // 手势层激活条件（2026-11-07 collector_d644013e 放宽）：条目长按菜单
    // （longPressMenu）或图片长按菜单（onImageLongPress——发给我的/已隐藏
    // 等只读卡片没有条目菜单语境，但图片复制/保存照常）任一存在即挂
    if (!longPressMenu && !onImageLongPress) return;
    // 看板/Agent sheet 语境（inKanban）：长按 = 弹条目菜单（2026-10-24
    // collector_84fe8b9d 用户定案「长按出右键菜单，点菜单项才执行」——
    // 推翻同日早间 qcxsk1MP 的长按直接切换）。主视图长按 =
    // 操作菜单（2026-10-25 改版，见下）。图片目标让位图片菜单（
    // collector_d644013e「长按图片就要弹操作菜单」——与主视图同语义，
    // 且不受归属键 gate：看板里任何卡的图都该能复制）
    if (inKanban) {
      const kanbanImg = (e.target as HTMLElement).closest?.("img");
      if (kanbanImg && onImageLongPress) {
        longFired.current = false;
        pressImg.current = kanbanImg;
        pressLink.current = null;
        startXY.current = [e.touches[0].clientX, e.touches[0].clientY];
        clearPress();
        pressTimer.current = window.setTimeout(() => {
          longFired.current = true;
          try { navigator.vibrate?.(12); } catch {}
          const [x, y] = startXY.current;
          onImageLongPress(item, x, y, kanbanImg.dataset.src ?? kanbanImg.src);
        }, LONG_PRESS_MS);
        return;
      }
      if (!claimedOf(item)) return; // 无归属键不参与
      longFired.current = false;
      pressImg.current = null;
      pressLink.current = null;
      startXY.current = [e.touches[0].clientX, e.touches[0].clientY];
      clearPress();
      pressTimer.current = window.setTimeout(() => {
        longFired.current = true;
        try { navigator.vibrate?.(12); } catch {}
        const [x, y] = startXY.current;
        openItemLongPressMenu(item, x, y);
      }, LONG_PRESS_MS);
      return;
    }
    longFired.current = false;
    pressImg.current = (e.target as HTMLElement).closest?.("img") ?? null;
    pressLink.current = pressImg.current
      ? null // 图片目标优先图片语义（复制图片/链接/移除），不让位链接复制
      : ((e.target as HTMLElement).closest?.("a") as HTMLAnchorElement | null);
    startXY.current = [e.touches[0].clientX, e.touches[0].clientY];
    clearPress();
    pressTimer.current = window.setTimeout(() => {
      longFired.current = true;
      try {
        navigator.vibrate?.(12); // 触觉确认（best-effort，WebView/ROM 不支持则静默）
      } catch {}
      const img = pressImg.current;
      const [x, y] = startXY.current;
      if (img && onImageLongPress) {
        onImageLongPress(item, x, y, img.dataset.src ?? img.src);
        return;
      }
      // 长按链接 = 直接复制（2026-11-05 collector_66dc1ae8 用户需求「链接
      // 长按应该要直接复制」）：触屏点击链接恒打开（handleUrlClick 的 isTouch
      // 分支），复制这一极原本触屏无处触发——长按补位（复制原始 URL，不走
      // relayUrl 改写：对外分享通用，与 handleUrlClick 复制分支同口径）
      const link = pressLink.current;
      const url = link?.getAttribute("href");
      if (link && url) {
        void navigator.clipboard
          ?.writeText(url)
          .then(() => toast.success(t("main.linkCopiedTouch")))
          .catch(() => toast.info(url));
        return;
      }
      // 只读卡片（无 longPressMenu）：图片/链接之外无菜单语义，长按静默
      if (!longPressMenu) return;
      // 长按 = 操作菜单（2026-10-25 collector_160f5769 用户定案；2026-10-26
      // collector_abce2c27 去重后只留卡片图标区没有的动作）
      openCardActionMenu({ item, x, y });
    }, LONG_PRESS_MS);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if ((!longPressMenu && !onImageLongPress) || longFired.current) return;
    const [sx, sy] = startXY.current;
    if (
      Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > LONG_PRESS_SLOP
    )
      clearPress();
  };
  /** 长按触发过 → 吞掉本次松手的 click（不进编辑/选择/图片放大）。 */
  const guardClick = (fn: () => void) => () => {
    if (longFired.current) {
      longFired.current = false;
      return;
    }
    fn();
  };

  return (
    <div
      data-item-id={itemId}
      className="group relative select-none [-webkit-touch-callout:none]"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={clearPress}
      onTouchCancel={clearPress}
      onContextMenu={
        onItemContextMenu || longPressMenu || onImageLongPress
          ? (e) => {
              // 指针端：条目右键菜单（图片目标让位图片菜单——img 自带
              // handler 先触发，这里不重复拦）；触屏：长按的系统菜单（图片
              // 保存/文本选择气泡）与长按手势互斥，激活时一律吞掉
              // （看板/Agent sheet 语境同样吞——inKanban 无 contextmenu
              // 语义要保留，见 onTouchStart 的 gate 注释；只读卡片挂了
              // 图片长按也要吞——否则 Android 长按图先冒系统菜单）
              if (onItemContextMenu && !(e.target as HTMLElement).closest?.("img")) {
                onItemContextMenu(item, e);
                return;
              }
              if (longPressMenu || inKanban || onImageLongPress) e.preventDefault();
            }
          : undefined
      }
    >
      {/* 多选 checkbox：贴纸式浮出卡片左上角（挂在 wrapper 上，不受 Card
          overflow 裁剪）。触屏无 hover → 常显半透明（多选唯一入口）。
          Agent 看板语境不渲染（2026-10-23 用户需求「agent sheet 内的条目
          不需要显示左上角的 checkbox」——看板列/sheet 分组不是多选场景） */}
      {!inKanban && (
        <div
          className={cn(
            "absolute -top-1.5 -left-1.5 z-10 transition-opacity motion-reduce:transition-none",
            selecting || selected
              ? "opacity-100"
              : isTouch
                ? "scale-90 opacity-50"
                : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggle(item.id)}
            className="size-5 cursor-pointer rounded-[0.4rem] border border-foreground/25 bg-background/70 shadow-sm backdrop-blur-sm dark:bg-card/70"
          />
        </div>
      )}
      <ItemCardView
        item={item}
        selected={selected}
        more={onItemContextMenu && !isTouch && !selecting ? (
          <button type="button" className="card-more" aria-label={t("workspace.more")}
            onClick={(e) => {
              e.stopPropagation();
              if (!recentlyOverlayClosed()) onItemContextMenu(item, e);
            }}>
            <Ellipsis className="size-4.5" />
          </button>
        ) : null}
        // 勾选只归 checkbox（2026-09-29 用户定）：多选态点击卡片也开编辑，
        // 不吞成 toggle——批量删除时随时点开看内容再决定
        onClick={guardClick(() => onOpen(item))}
        // 长按图片出菜单后，松手的点击不再放大图片（guardClick 同款吞法）
        onImageClick={
          onImageClick
            ? (e: React.MouseEvent) => {
                if (longFired.current) {
                  longFired.current = false;
                  return;
                }
                onImageClick(e);
              }
            : undefined
        }
        onImageContextMenu={onImageContextMenu ? (e) => onImageContextMenu(item, e) : undefined}
        suppressSharedBadge={suppressSharedBadge}
        sharedBadgeArrow={sharedBadgeArrow}
        sharedReadState={sharedReadState}
        sharedProcDone={sharedProcDone}
        todayMark={todayMark}
        scheduleOrigin={scheduleOrigin}
        onUrlClick={onUrlClick}
        onPathClick={onPathClick}
        onDueDismiss={onDueDismiss ? () => onDueDismiss(item) : undefined}
        onTagRemove={onTagRemove ? (t) => onTagRemove(item, t) : undefined}
        onToggleTask={onToggleTask ? (it, line) => onToggleTask(it, line) : undefined}
        actions={(() => {
                // outline-hidden：卡片小图标不画 UA 聚焦圈（2026-10-13 用户
                // 需求「去掉图标的聚焦效果」——点击后保持 focus 的灰圈难看）
                const btn =
                  "outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground";
                return (
                  <span
                    className={cn(
                      "collection-actions flex flex-wrap items-center justify-end gap-0.5 transition-opacity",
                      isTouch ? "opacity-100" : "opacity-80 group-hover:opacity-100 focus-within:opacity-100",
                      // 多选态收按钮但不卸载（保高度）：卸载 = 全列表每卡矮一截
                      // → 列高变化 → 瀑布流 fresh 重分 → 无关卡全部跟动（2026-10-14
                      // 用户实锤「勾选让所有条目跟着变动」——invisible 保布局零位移）
                      selecting && "invisible pointer-events-none"
                    )}
                  >
                    {/* 一键今日执行（2026-11-20 collector_4b5d5f73「把今日执行
                        图标放到已完成图标的前边」——原「分类换今日待办」对调
                        取消后的独立一键钮）：仅待办视图挂载；双态（组内=移出
                        CalendarX）。排「已完成」Check 之前（用户点名顺序） */}
                    {onTodayExec && (
                      <button
                        type="button"
                        aria-label={isTodayExec(item) ? t("actions.menu.outToday") : t("actions.menu.toToday")}
                        title={isTodayExec(item) ? t("actions.menu.outToday") : t("actions.menu.toToday")}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (recentlyOverlayClosed()) return;
                          onTodayExec(item);
                        }}
                        className={cn(btn, "hover:text-primary")}
                      >
                        {isTodayExec(item) ? (
                          <CalendarX className="size-3.5" />
                        ) : (
                          <CalendarCheck className="size-3.5" />
                        )}
                      </button>
                    )}
                    {(onResolve || onReopen) && (
                      <button
                        type="button"
                        aria-label={onReopen ? t("card.reopen") : t("card.resolve")}
                        title={onReopen ? t("card.reopen.title") : t("card.resolve.title")}
                        onClick={(e) => { e.stopPropagation(); onReopen ? onReopen(item.id) : onResolve?.(item); }}
                        className={cn(btn, onResolve && "hover:text-primary")}
                      >
                        {onReopen ? <Undo2 className="size-3.5" /> : <Check className="size-3.5" />}
                      </button>
                    )}
                    {/* 标记已完成（2026-10-27 待阅体系）：待阅卡片用户查阅后的
                        确认动作——排最前（待阅的主操作），primary 悬停 */
                    onMarkReviewed && (
                      <button
                        type="button"
                        aria-label={t("card.markReviewed")}
                        title={t("card.markReviewed.title")}
                        onClick={(e) => { e.stopPropagation(); if (recentlyOverlayClosed()) return; onMarkReviewed(item); }}
                        className={cn(btn, "hover:text-primary")}
                      >
                        <CheckCheck className="size-3.5" />
                      </button>
                    )}
                    {onCopy && (
                      <CopyButton
                        onCopy={(m) => onCopy(item, m)}
                        // 长按复制图文（2026-10-22 用户需求：文本 + 图片以文件
                        // 进剪贴板可发微信）——自治动作（同 acceptAutoCat 模式），
                        // 不经 Main 的 cardActions 传参
                        onLongPress={() => void copyItemRich(item as Item)}
                        title={t("card.copy.title", { mod: modPrefix })}
                        className={btn}
                      />
                    )}
                    {/* 归类紧邻归档（2026-09-28 用户定：两个「收纳」动作放
                        一起——文件夹在归档图标左侧） */}
                    {onCategorize && (
                      <button
                        type="button"
                        aria-label={t("card.categorize")}
                        title={t("card.categorize.title")}
                        onClick={(e) => {
                          e.stopPropagation();
                          // 幽灵点击闸（2026-10-24 collector_ed98b677「关 AI 备注
                          // 弹窗点蒙层误触文件夹图标唤起归类浮窗」）：蒙层关闭后
                          // 350ms 内落在本按钮的 click = 关闭透传，忽略——卡片主
                          // onClick 同款（L443），归类按钮此前漏接
                          if (recentlyOverlayClosed()) return;
                          onCategorize(item, e.currentTarget);
                        }}
                        className={btn}
                      >
                        <FolderClosed className="size-3.5" />
                      </button>
                    )}
                    {/* 归入待办分组（2026-11-23 collector_7277a13d「新增一个
                        分组图标，来承接待办分组的功能」）：独立分组图标
                        （Layers）紧邻归类——文件夹图标已回归分类语义，两按钮
                        并存不再互斥；点开分组选择浮窗（新建/移出同窗）。
                        幽灵点击闸同归类按钮（蒙层关闭透传防御） */}
                    {onTodoGroup && (
                      <button
                        type="button"
                        aria-label={t("card.todoGroup")}
                        title={t("card.todoGroup.title")}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (recentlyOverlayClosed()) return;
                          onTodoGroup(item, e.currentTarget);
                        }}
                        className={btn}
                      >
                        <Layers className="size-3.5" />
                      </button>
                    )}
                    {(onRestore || onArchive) && (
                      <button
                        type="button"
                        aria-label={onRestore ? t("card.restore") : t("card.archive")}
                        title={onRestore ? t("card.restore.title") : t("card.archive.title")}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (recentlyOverlayClosed()) return; // 幽灵点击闸（同归类按钮）
                          onRestore ? onRestore(item.id) : onArchive?.(item);
                        }}
                        className={btn}
                      >
                        {onRestore ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
                      </button>
                    )}
                    {/* 待办浮窗入口（2026-10-19 用户需求「纯待办条目右上角挂
                        悬浮按钮」）：taskListExcerpt 判定与浮窗/TodoBadge 同
                        口径；仅桌面（浮窗是桌面功能）。spawn_todo_float 本身
                        = show 浮窗 + hide 主窗，直接调即可 */}
                    {isDesktop && taskListExcerpt(item) !== null && (
                      <button
                        type="button"
                        aria-label={t("topbar.todoFloat")}
                        title={t("card.todoFloat.title")}
                        onClick={(e) => {
                          e.stopPropagation();
                          // target = 本条目（2026-11-20 collector_58077bfa：
                          // 条目上点浮窗只悬浮这一个，不把其他待办也堆上去）
                          import("@tauri-apps/api/core")
                            .then(({ invoke }) => invoke("spawn_todo_float", { target: item.id }))
                            .catch(() => {});
                        }}
                        className={btn}
                      >
                        <PictureInPicture2 className="size-3.5" />
                      </button>
                    )}
                    {onDelete && (
                      <button
                        type="button"
                        aria-label={t("common.delete")}
                        title={t("card.delete.title")}
                        onClick={(e) => { e.stopPropagation(); onDelete(item); }}
                        // 敏感操作（2026-09-27 用户定）：hover 变红警示——不用
                        // 共享 btn（其 hover:bg-muted/text-foreground 会盖红）
                        className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-destructive/15 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                    {extraActions}
                  </span>
                );
        })()}
      />
    </div>
  );
}

// ── 列表渲染性能（2026-10-14）：memo 浅比较挡住无关卡片的重渲。前提 =
//    回调 props 稳定（见 props 段注释）+ item 行引用稳定（SDK mergeDelta
//    不可变更新只换变化的行）——勾选/resolve/归档只重渲目标卡，未变卡片
//    全部跳过（200 卡瀑布流的全量重渲在 WKWebView 是秒级 long task，
//    用户实锤「toast 出了卡片慢半拍」「勾选让所有条目跟着变动」）。
type ItemCardSelectableProps = ComponentProps<typeof ItemCardSelectableImpl>;
export const ItemCardSelectable = memo(ItemCardSelectableImpl);
