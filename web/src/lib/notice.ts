/**
 * 外部通知（2026-10-26 collector_4bd33dae 用户需求「collector_dbcfd900 这些
 * 条目是不是外部通知？这些通知要收到通知横幅里，然后我点开去看。条目的样式
 * 也要定制，应该让系统适应场景」）——系统 / 外部 Agent 写入的通知条目（不是
 * 用户内容），统一判定口径：
 * - 横幅 / 收集箱隐藏 / 卡片样式定制**三处共用本文件**，别各写一份；
 * - 通知条目从收集箱列表退场，专属入口是首页顶部通知横幅（点开读全文）；
 * - 命中通知的卡片渲染成通知样式（components/notice.tsx 的 NoticeBody）。
 *
 * 认两种 metadata 写法（条目级标记，不动正文，与卡片渲染解耦原则同源）：
 * - `routerAlert: true` —— collector-router 巡检异常告警 / 恢复 / 停摆告警
 *   的存量写法；级别按**标题**语义推断（恢复=info，告警/停摆=error）。
 *   ⚠️ 只看标题：告警 body 里也有「异常」「恢复后自动写」等字样，扫正文
 *   会把恢复通知判成 error。
 * - `notice: true | { level?: "info"|"warn"|"error", kind?: string }`
 *   —— 通用写法，将来其他外部通知源（发版、备份、其他 Agent）直接用；
 *   `notice: false` 显式降级回普通记录。
 *
 * 已读水位不进条目（那是用户视图状态）：settings 行 `noticeSeen`（id 集，
 * useSetting 跨端同步 + 乐观），由 components/notice.tsx（横幅/通知中心）
 * 与 logo 菜单计数（readNotices）共用，与 remindSeen / askSeenAt 同族
 * ——一端点过，其他端横幅同步消失。
 */
import type { Item } from "@/lib/realtime";
import { noticeAsksReply } from "./notice-body";

export type NoticeLevel = "urgent" | "info" | "warn" | "error";

export interface NoticeMeta {
  /** 严重级（横幅/卡片配色、图标） */
  level: NoticeLevel;
  /** 通知来源类别（展示用：router → 「统筹 Agent」） */
  kind: string;
}

/** 判定入参收窄为结构类型：卡片列表的 item 是 Pick/Partial 组合。 */
export type NoticeItem = Pick<Item, "id" | "title" | "body"> & {
  metadata?: Record<string, unknown> | null;
  resolved?: boolean | null;
  archived?: boolean | null;
  /** 通知排序/「恢复压告警」判定用（列表展示层会带上）。 */
  createdAt?: number;
  /** 通知 tags（2026-11-23 collector_ea1562f4「追问」随行路由线索用）；
   *  行本身带（Item 有），收窄类型里可选（Item 侧可 null）。 */
  tags?: string[] | null;
};

// Urgency belongs to a live owner handoff. A sender-supplied level alone
// cannot trigger the mandatory dialog, and a seen marker cannot dismiss it.
export function ownerHandoff(item: NoticeItem) {
  const event = item.metadata?.incident as Record<string, unknown> | undefined;
  if (item.archived || item.resolved || event?.state !== "blocked" ||
      typeof event.id !== "string" || !event.id || typeof event.version !== "number") return null;
  return {
    id: event.id, version: event.version, key: event.id + ":" + event.version,
    updated: typeof event.updated === "number" ? event.updated : 0,
    note: typeof event.note === "string" ? event.note.trim() : "",
  };
}

const LEVEL_SET = new Set<NoticeLevel>(["info", "warn", "error"]);

/** 级别归一：显式 level 优先；存量 routerAlert 按标题语义推断。 */
function levelOf(item: NoticeItem, explicit: unknown): NoticeLevel {
  if (typeof explicit === "string" && LEVEL_SET.has(explicit as NoticeLevel)) {
    return explicit as NoticeLevel;
  }
  const title = item.title ?? "";
  if (/恢复|正常/.test(title)) return "info";
  if (/告警|停摆|异常|失败|中断/.test(title)) return "error";
  return "info";
}

/** 通知条目判定 + 归一（命中返回级别与来源，否则 null）。 */
export function noticeOf(item: NoticeItem): NoticeMeta | null {
  const md = item.metadata ?? {};
  const raw = md.notice as unknown;
  // 显式降级（notice:false）压过 routerAlert——允许把存量告警条目转回普通记录
  if (raw === false) return null;
  const isRouter = md.routerAlert === true;
  const isNotice = raw === true || (!!raw && typeof raw === "object");
  if (!isRouter && !isNotice) return null;
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const kind =
    typeof obj?.kind === "string" && obj.kind
      ? obj.kind
      : isRouter
        ? "router"
        : "notice";
  return { level: ownerHandoff(item) ? "urgent" : levelOf(item, obj?.level), kind };
}

/** 是否应从收集箱列表隐藏（横幅是专属入口；分类/归档/搜索视图照常可见）。 */
export function isNoticeItem(item: NoticeItem): boolean {
  return noticeOf(item) !== null;
}

export { isNoticeFollowUpItem } from "./review-follow-up";

/** Mac 连接状态类通知（2026-11-24 collector_a0310092「系统通知要支持一键
 *  清除 mac 断线、恢复通知」；2026-12-01 collector_ceeec522 扩围；2026-12-13
 *  collector_2e319504 再扩）——同源于 Mac 断线、会成批堆积的三族，通知中心
 *  「一键清除」一并清掉：
 *  ① router 巡检的「Mac 隧道中断 / Mac 隧道已恢复」成对通知——routerAlert
 *     老形态（无 notice.kind），按标题前缀识别（措辞单点 = collector-router
 *     的 lib/heal.mjs：中断「Mac 隧道中断：…」/恢复「Mac 隧道已恢复」）；
 *  ② cchive-agent 的「云端 Agent 转 hk103 本机处理」转移通知——Mac 离线超时、
 *     任务转 hk103 本机甄别时由 cchive-agent 经 /api/notify 写入
 *     （metadata.notice={level:"warn",kind:"cchive-agent"}；措辞单点 = cchive
 *     的 scripts/cchive-agent.mjs 的 waitForMacThenRun）——与断线通知同因同源。
 *  ③ 断线推延的定时任务滚动失败——Mac 断线期间定时任务到期，派发 3 次全败
 *     后滚动下一轮（标题「定时任务失败（已滚动下一轮）：…」，措辞单点 =
 *     collector-router 的 lib/schedule.mjs markFailed），失败 note 首行
 *     「目标设备 local/mac（Mac）离线：反向隧道 17884 不通」（措辞 = cchive
 *     dispatch 通道，设备别名 local/mac 两种形态）。任务已自动推延、Mac
 *     恢复后下一轮照跑，通知零行动价值，随断线族一起清。
 *  ①②的标题措辞改动要两侧同步；③是标题 headline + body 首行离线信号双重
 *  匹配——一次性失败（无「已滚动下一轮」）、超窗回收（「会话运行超 N 小时
 *  未完成也未销账」）、循环配置脏、非离线原因的派发失败都不在清除断言内。 */
export function isMacConnectivityNotice(item: NoticeItem): boolean {
  const md = item.metadata ?? {};
  const title = item.title ?? "";
  if (md.routerAlert === true) {
    return /^Mac 隧道(中断|已恢复)/.test(title);
  }
  const notice = md.notice;
  if (notice && typeof notice === "object") {
    const kind = (notice as Record<string, unknown>).kind;
    // 机器名不限（hk103 当前硬编码在 cchive-agent，日后换机仍命中）
    if (kind === "cchive-agent" && /^云端 Agent 转 .+ 本机(处理|甄别)/.test(title)) {
      return true;
    }
  }
  // ③ 必须先是通知条目（noticeOf 有值）再谈标题——用户手写条目引用了这段
  //    措辞（如反馈原文）绝不能被一键清掉；括号/冒号全半角都认（标题经
  //    normalizeCnPunct 归一为全角，兼容归一上线前的存量半角行）。
  if (
    noticeOf(item) !== null &&
    /^定时任务失败[（(]已滚动下一轮[）)][:：]/.test(title) &&
    /目标设备.+离线/.test(String(item.body ?? "").split("\n", 1)[0] ?? "")
  ) {
    return true;
  }
  return false;
}

/** 「下一步指令」留痕（2026-11-10 collector_8a66aa32「系统通知这边也要
 *  允许下一步指令，发回原会话，继续执行」）：会话型通知（schedule 完成/
 *  失败）创建时写 metadata.continueSession = { key, sid?, where, project }，
 *  前端据此在通知卡渲染「下一步指令」chip——点击展开输入、resume 派回产生
 *  本通知的执行会话续做（待阅「继续」同款通道）。校验从严：where 只认
 *  mac/local（dispatch 值域）、project 非空（派发 cwd 依据）——脏值当无
 *  留痕，chip 不出（宁缺勿错，与 reviewContinueProject 同口径）。
 *
 *  key 可选化（2026-11-25 collector_6ba60ed7 用户定案「这种追问不要放到
 *  收集箱啊，直接派回不行吗？！不能派回就拿上对应的 id 去开新会话嘛」）：
 *  通知追问的交付形态从「落收集箱等路由」改为「直接派」——key/sid 在 =
 *  resume 原会话；只有 project（脚本类通知的「项目路标」，HTTP /api/notify
 *  顶层 continueSession 写入 / MCP notice 自动注入）= 开新会话派到该项目，
 *  通知正文即背景。key 由此降为可选。 */
export interface NoticeContinue {
  /** 派发 key（agentSessions 行 id；sid 缺失时前端 queryOnce 换算兜底）。
   *  脚本类通知（无会话）只给 project 路标时缺省——追问开新会话派发。 */
  key?: string;
  /** 执行会话真身 sid（行内直读优先，MCP claimSid 同教训——创建侧尽力查，
   *  hook 未回写/行缺失时缺省） */
  sid?: string;
  where: "mac" | "local";
  /** 目标项目名（合法路由项目，派发 cwd 用） */
  project: string;
}

export function noticeContinueOf(item: NoticeItem): NoticeContinue | null {
  const incident = item.metadata?.incident as { continueSession?: unknown } | undefined;
  return parseNoticeRoute(incident?.continueSession) ?? parseNoticeRoute(item.metadata?.continueSession);
}

function parseNoticeRoute(c: unknown): NoticeContinue | null {
  if (!c || typeof c !== "object") return null;
  const o = c as Record<string, unknown>;
  if (o.where !== "mac" && o.where !== "local") return null;
  if (typeof o.project !== "string" || !o.project.trim()) return null;
  const sid = typeof o.sid === "string" && o.sid.trim() ? o.sid.trim() : "";
  const key = typeof o.key === "string" && o.key.trim() ? o.key.trim() : "";
  return {
    where: o.where,
    project: o.project.trim(),
    ...(key ? { key } : {}),
    ...(sid ? { sid } : {}),
  };
}

/** 通知在等用户回复/决定（2026-12-22 collector_f2c39629 用户需求「像这种需要
 *  决策的反馈，为什么不直接在 collector 那边提供输入入口呢？方便我直接回复
 *  啊！」——Android 通知中心里读完「反馈需要决策」通知，没认出卡片底部那枚
 *  灰字「追问」就是入口，复制通知 id 去快录另起了一条）：命中 = 通知卡 /
 *  单条弹窗**直接摊开回复输入行**（chip 文案、图标、占位换回复语义），不再
 *  藏在「追问」后面点一下才出来。判据单点 noticeAsksReply（标题或核心段的
 *  请求标签）。已带 confirm 按钮的通知不算——按钮即入口，再摊输入行是重复。 */
export function noticeWantsReply(item: NoticeItem): boolean {
  if (noticeActionsOf(item).some((a) => a.kind === "confirm")) return false;
  return !!ownerHandoff(item) || noticeAsksReply(item.title, item.body);
}

/** 「下一步指令」已发送留痕（2026-11-25 collector_a7364f0a 用户实锤「点击
 *  发送 UI 要立即变化，乐观更新」）：派发成功写 metadata.noticeContinueSent
 *  = 时间戳（多个 onContinueSent 入口共用），通知 chip 据此显示「已发送」灰态
 *  ——与 noticeConfirm 同款行级持久标记，刷新/多端一致。 */
export function noticeContinueSentOf(item: NoticeItem): number | null {
  const v = (item.metadata ?? {}).noticeContinueSent;
  return typeof v === "number" && v > 0 && v >= (ownerHandoff(item)?.updated ?? 0) ? v : null;
}

// ─── 已读 = 时间水位 ∪ 例外集（2026-11-24 collector_2e89eaef「桌面端还是有
//     上百条未读通知」根治）───
// 旧形态只有 noticeSeen id 集（FIFO 500）：通知源源不断 + 水位里死 id（已删/
// 已解决条目）占位，「全部知道了」批量塞 id 会把最老的已读 id 挤出 FIFO →
// 已读通知复活成未读，越点越多永远清不完（实锤：服务端水位恒满 500，其中
// 157 个死 id，138 条「未读」里 128 条是 10-26~11-19 被挤出复活的旧已读）。
// 新增 settings 行 noticeReadBefore（epoch ms 时间水位）：已读 = id ∈ seen
// （水位之后的单条已读例外）|| createdAt <= readBefore（水位本身，O(1) 不会
// 被挤出）。「全部知道了」推进水位（只推进到已展示未读的最大 createdAt，
// 不误盖在途新到）并 prune seen；兼容渐进——readBefore 缺省 0 = 纯旧语义。
export function isNoticeRead(
  id: string,
  createdAt: number | undefined,
  seen: ReadonlySet<string>,
  readBefore = 0
): boolean {
  return seen.has(id) || (createdAt ?? 0) <= readBefore;
}

/** 未读通知（横幅计数与通知中心共用，newest first）：
 *  - 只取未解决未归档；
 *  - 已读 = id 在 seen 集里 || createdAt <= readBefore（时间水位，防 FIFO
 *    挤出复活，见 isNoticeRead）。
 *  - **退出横幅的唯一路径是用户点「知道了」**（2026-10-27 collector_f0e68ef7
 *    用户定案「还没点知道了，横幅就没了？」）：此前「同类恢复压过更早的
 *    告警」的隐式压制已撤——系统不替用户判断告警作废，恢复条目（info）
 *    与过期告警（error）并排挂着，由用户逐条「知道了」消掉。历史动机
 *    （恢复后横幅永远挂过期 error）由已读机制本身解决。 */
export function openNotices<T extends NoticeItem>(
  items: T[],
  seen: ReadonlySet<string>,
  readBefore = 0
): { it: T; notice: NoticeMeta }[] {
  return items
    .map((it) => ({ it, notice: noticeOf(it) }))
    .filter((x): x is { it: T; notice: NoticeMeta } => x.notice !== null)
    .sort((a, b) => (b.it.createdAt ?? 0) - (a.it.createdAt ?? 0))
    .filter((x) => !isNoticeRead(x.it.id, x.it.createdAt, seen, readBefore));
}

/** 已读回看列表（通知中心折叠区与 logo 菜单计数共用，newest first）：
 *  未解决未归档、已读（seen 例外集 ∪ 时间水位，isNoticeRead 口径）的通知
 *  条目；excludeIds = 面板正在展示的（防双份，见 NoticeCenterHost）。已解决/
 *  归档的通知不进回看（条目本体仍在库里，搜索/归档视图可见）。 */
export function readNotices(
  items: Item[],
  seen: ReadonlySet<string>,
  readBefore = 0,
  excludeIds?: ReadonlySet<string>
): { it: Item; notice: NoticeMeta }[] {
  return items
    .filter(
      (it) =>
        !it.resolved &&
        !it.archived &&
        isNoticeRead(it.id, it.createdAt, seen, readBefore) &&
        !excludeIds?.has(it.id)
    )
    .map((it) => ({ it, notice: noticeOf(it) }))
    .filter((x): x is { it: Item; notice: NoticeMeta } => x.notice !== null)
    .sort((a, b) => (b.it.createdAt ?? 0) - (a.it.createdAt ?? 0));
}

/** 来源类别的展示名（横幅/通知中心标头；2026-10-26 collector_314937e7
 *  「路由 Agent」改叫「统筹 Agent」——kind 值不变，只改显示名）。 */
export function noticeKindLabel(kind: string, t: (key: string) => string): string {
  if (kind === "router") return t("notice.kind.router");
  if (kind === "release") return t("notice.kind.release");
  if (kind === "mcp") return "Collector MCP";
  return t("notice.kind.system");
}

// ─── 通知可操作 Action（2026-11-06 collector_752af424 用户需求「给通知加上
//     可操作的 Action……提前造一些通用基础组件来适应」）───
// 数据面：写入方在 metadata.notice.actions 里声明可用动作（HTTP /api/notify
// 的 actions 参数 / MCP add_items notice.actions / 定时任务体系自动附），
// 展示层（features/notice/notice-actions.tsx 的 NoticeActionRow）解析渲染。
// 判定/解析与 noticeOf 同居本文件——所有通知面共用一套口径。

/** 动作 kind 枚举（首批三种；扩展时 HTTP notify 校验、MCP zod、此处白名单
 *  三侧同改，展示层的执行器补对应分支）。 */
export type NoticeActionKind =
  | "schedule-cycle"
  | "schedule-stop"
  | "open"
  | "debug-grant" // admin 调试授权（2026-11-08：点 chip 卡内展开确认行，同意 30 分钟/拒绝）
  | "dispatch-cloud" // 改派云端执行（2026-11-08 collector_56389512：Mac 离线暂缓通知上一键派 hong1）
  | "confirm" // 自定义回执按钮（2026-11-25 mobbin 群发确认）：点击即把「用户点了 <label>」回执派回发起会话继续执行
  | "run"; // 程序化动作（2026-11-25 collector_14d311aa）：按钮自带自包含任务书，点击派**全新最小会话**执行——不 resume 发起会话、不带通知正文上下文（省 token），Collector 只是触发

export interface NoticeAction {
  /** 动作实例 id（防重/展开态 key；缺省 `kind:index`）。 */
  id: string;
  /** 按钮文案（写入方给的 ≤20 字；系统默认值展示层做 i18n 映射）。 */
  label: string;
  kind: NoticeActionKind;
  /** 悬浮说明（可选 ≤60 字）。 */
  hint?: string;
  /** schedule-* / dispatch-cloud 类：目标任务条目 id（动作操作的不是通知本身）。 */
  targetId?: string;
  /** open 类：http(s) 链接。 */
  url?: string;
  /** confirm 类：自定义回执值（可选 ≤200 字）——语义由发起方定（approve/
   *  reject/任意指令性文本），随回执任务书带给原会话。 */
  value?: string;
  /** confirm 类：回执路由（发起方上下文，MCP 侧创建时自动注入本会话；
   *  缺省回落条目级 continueSession）。 */
  continueSession?: NoticeConfirmRouting;
  /** run 类：自包含任务书（≤2000 字）——点击派全新最小会话直接执行，
   *  不 resume、不带通知正文（collector_14d311aa：用户原话「有些动作安全
   *  可以程序化执行，Collector 这边就只是触发而已」）。 */
  run?: NoticeRunSpec;
}

/** run 动作的自包含执行规格。project 缺省回落通知自身的项目信号
 *  （continueSession / router.project / tags 首键）；where 缺省 = 本地优先
 *  （Mac 在线投 Mac，离线 hong1）。 */
export interface NoticeRunSpec {
  /** 任务书正文（必须自包含：定位/动作/验证——新会话没有通知背景）。 */
  task: string;
  /** 执行项目名（cwd 派发用；MCP 写入侧自动注入本会话项目）。 */
  project?: string;
  /** 执行落点："mac"（定向 Mac）| "cloud"（定向 hong1）| 缺省 Mac 优先。 */
  where?: "mac" | "cloud";
  /** 自动执行（默认 true）：目标设备可用即由云端 router 自动派全新最小会话
   *  执行，不需要用户点按钮；Mac 离线挂队列，隧道恢复 30s 内补跑
   *  （2026-11-26 collector_da4c3355 用户定案「Mac 连接后应该自动、立即执行，
   *  等我干什么」）。false = 保留人工闸门（等用户点击）。 */
  auto?: boolean;
}

/** 系统（定时任务体系）写入的默认动作文案——展示层遇到等于默认值的 label
 *  时换成 i18n 文案（写入方自定义 label 原样显示；与系统分类名「存储值恒
 *  中文、展示层映射」同思路）。 */
export const DEFAULT_ACTION_LABELS: Record<NoticeActionKind, string> = {
  "schedule-cycle": "调整周期",
  "schedule-stop": "停用",
  open: "打开",
  "debug-grant": "同意调试",
  "dispatch-cloud": "云端执行",
  confirm: "确认",
  run: "执行",
};

// ─── confirm 回执路由（2026-11-25【功能扩展】自定义按钮+自定义动作）───
// 场景起源：mobbin 群发前 Agent 发「待您确认」通知，用户只能打字回复再经
// 路由派新会话执行——一整跳。现在 confirm 按钮点击即回执：resume 派回
// **发起通知的会话**（「下一步指令」continueFromNotice 同通道同基建），
// 原会话上下文已在，直接继续执行等待中的决定。
// 路由形状 = NoticeContinue 的宽松版：sid/key 至少一（key 是 agentSessions
// 行换算兜底；MCP 自动注入只给 sid——发起会话不是 cchive 派发时无 key）。
// 校验同 noticeContinueOf 从严（宁缺勿错）：where 只认 mac/local、project
// 非空，脏值当无路由 → 回执落收集箱由路由派发（followUpFromNotice 同款
// 兜底，覆盖无会话上下文的外部通知源）。
export interface NoticeConfirmRouting {
  /** 回执目标会话真身 sid（CC session uuid，直读优先）。 */
  sid?: string;
  /** 派发 key（agentSessions 行 id；sid 缺失时前端 queryOnce 换算兜底）。 */
  key?: string;
  where: "mac" | "local";
  /** 目标项目名（合法路由项目，派发 cwd 用）。 */
  project: string;
}

/** confirm action 的实际回执路由（action 自带 → 条目级 continueSession 兜底）。 */
export function confirmRoutingOf(a: NoticeAction, item: NoticeItem): NoticeConfirmRouting | null {
  const parse = (o: Record<string, unknown>): NoticeConfirmRouting | null => {
    if (o.where !== "mac" && o.where !== "local") return null;
    if (typeof o.project !== "string" || !o.project.trim()) return null;
    const sid = typeof o.sid === "string" && o.sid.trim() ? o.sid.trim().slice(0, 64) : "";
    const key = typeof o.key === "string" && o.key.trim() ? o.key.trim().slice(0, 64) : "";
    if (!sid && !key) return null;
    return { where: o.where, project: o.project.trim(), ...(sid ? { sid } : {}), ...(key ? { key } : {}) };
  };
  const own = a.continueSession as unknown;
  if (own && typeof own === "object" && !Array.isArray(own)) {
    const r = parse(own as Record<string, unknown>);
    if (r) return r;
  }
  const cont = noticeContinueOf(item);
  // 条目级兜底须有会话可回（sid/key 至少一）——key 放宽后的「仅项目路标」
  // 形态不满足（confirm 语义是回执给等待中的会话，没会话的 confirm 走落箱
  // 兜底由路由派发，而不是借 project 开新会话假装修回了）
  if (cont && (cont.sid || cont.key))
    return { sid: cont.sid, key: cont.key, where: cont.where, project: cont.project };
  return null;
}

/** confirm 已点状态（防重复回执——重复群发类动作二次触发是真实风险）：
 *  回执派发成功后写 metadata.noticeConfirm = {actionId: at}，行级广播多端
 *  同步已点态（与 noticeSeen 已读语义同层，但落在条目行上因为按钮是通知
 *  的一部分）。 */
export function noticeConfirmOf(item: NoticeItem): Record<string, number> {
  const c = item.metadata?.noticeConfirm;
  if (!c || typeof c !== "object" || Array.isArray(c)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(c as Record<string, unknown>)) {
    if (typeof v === "number") out[k] = v;
  }
  return out;
}

/** 解析 metadata.notice.actions（防御读：形状不对的单条跳过，整组非法返回
 *  空数组 = 零渲染零扰动）。与 HTTP notify 写入校验同规则：≤4 项、kind 白
 *  名单、label 必填 ≤20 字、schedule 类必须带 targetId、open 必须 http(s) url、
 *  confirm 不要求 targetId（回执对象是通知本身与发起会话）。 */
export function noticeActionsOf(item: NoticeItem): NoticeAction[] {
  const raw = item.metadata?.notice;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const arr = (raw as Record<string, unknown>).actions;
  if (!Array.isArray(arr)) return [];
  const out: NoticeAction[] = [];
  arr.slice(0, 4).forEach((a, i) => {
    if (!a || typeof a !== "object" || Array.isArray(a)) return;
    const o = a as Record<string, unknown>;
    const kind = typeof o.kind === "string" ? (o.kind as NoticeActionKind) : null;
    if (
      kind !== "schedule-cycle" &&
      kind !== "schedule-stop" &&
      kind !== "open" &&
      kind !== "debug-grant" &&
      kind !== "dispatch-cloud" &&
      kind !== "confirm" &&
      kind !== "run"
    )
      return;
    const label = typeof o.label === "string" ? o.label.trim().slice(0, 20) : "";
    if (!label) return;
    const targetId =
      typeof o.targetId === "string" && o.targetId.trim() ? o.targetId.trim().slice(0, 64) : undefined;
    if ((kind === "schedule-cycle" || kind === "schedule-stop" || kind === "dispatch-cloud") && !targetId) return;
    const url = typeof o.url === "string" ? o.url.trim().slice(0, 500) : undefined;
    if (kind === "open" && !(url && /^https?:\/\//i.test(url))) return;
    // confirm 类：value（自定义回执值）+ continueSession（回执路由）防御读
    // ——路由形状校验在 confirmRoutingOf（此处只收窄类型，脏路由解析时判
    // null 走落箱兜底，按钮本身照常渲染）
    const value =
      kind === "confirm" && typeof o.value === "string" && o.value.trim()
        ? o.value.trim().slice(0, 200)
        : undefined;
    const cont =
      kind === "confirm" && o.continueSession && typeof o.continueSession === "object" &&
      !Array.isArray(o.continueSession)
        ? (o.continueSession as Record<string, unknown>)
        : undefined;
    // run 类：自包含任务书（task 必填 ≤2000；project/where 可选）——形状
    // 不整的任务跳过（按钮不可点比点了才报错好）
    let run: NoticeRunSpec | undefined;
    if (kind === "run") {
      const r = o.run;
      if (r && typeof r === "object" && !Array.isArray(r)) {
        const task =
          typeof (r as Record<string, unknown>).task === "string"
            ? ((r as Record<string, unknown>).task as string).trim().slice(0, 2000)
            : "";
        if (task) {
          const ro = r as Record<string, unknown>;
          const project =
            typeof ro.project === "string" && ro.project.trim()
              ? ro.project.trim().slice(0, 64)
              : undefined;
          const rw = ro.where === "mac" || ro.where === "cloud" ? ro.where : undefined;
          // auto 闸门宽容读（2026-11-26 collector_4b25d464）：写入侧已把动作层
          // auto 归一进 run.auto，但 update_items 等通道可能原样合并进动作层
          // 副本——读侧两处任一为 false 即当人工闸门（保守方向：宁等点击，
          // 不误自动执行）。脏值忽略不抛错。
          const ra = ro.auto === false || o.auto === false ? false : undefined;
          run = { task, ...(project ? { project } : {}), ...(rw ? { where: rw } : {}), ...(ra === false ? { auto: false } : {}) };
        }
      }
      if (!run) return;
    }
    out.push({
      id: typeof o.id === "string" && o.id.trim() ? o.id.trim().slice(0, 40) : `${kind}:${i}`,
      label,
      kind,
      ...(typeof o.hint === "string" && o.hint.trim() ? { hint: o.hint.trim().slice(0, 60) } : {}),
      ...(targetId ? { targetId } : {}),
      ...(url ? { url } : {}),
      ...(value ? { value } : {}),
      ...(cont ? { continueSession: cont as unknown as NoticeConfirmRouting } : {}),
      ...(run ? { run } : {}),
    });
  });
  return out;
}

/** dispatch-cloud 目标条目是否已被派发（router 派发成功即写 metadata.router
 *  对象——macWait 暂缓的条目恰是**没有**它）：已派发的 chip 灰态（无论本钮
 *  改派的还是 Mac 恢复后自动补派的）。
 *  ⚠️ 乐观口径（2026-11-26 collector_1d91b497）：点了「云端执行」后写的是
 *  metadata.dispatchTo 指令，router ≤30s 才扫到并回写 router/consumedAt——
 *  这 30s 里旧判定让 chip 仍然可点，等于点完毫无状态变化。现在**未消费的
 *  dispatchTo 指令**也算已派发（指令已落库 = 用户意图已被接受，router 失败
 *  会自动每 30s 重试，不需要用户在 chip 上重复催）。 */
export function alreadyDispatched(target: { metadata?: Record<string, unknown> | null } | undefined | null): boolean {
  const md = target?.metadata;
  const r = md?.router;
  if (r && typeof r === "object" && !Array.isArray(r)) return true;
  const d = md?.dispatchTo;
  return (
    !!d &&
    typeof d === "object" &&
    !Array.isArray(d) &&
    (d as { where?: unknown; consumedAt?: unknown }).where === "local" &&
    !(d as { consumedAt?: unknown }).consumedAt
  );
}

// ─── schedule-cycle 周期辅助（2026-12-13 拆至 lib/notice-cycle.ts，此处
// re-export 保持 "@/lib/notice" 既有 import 路径兼容）───
export { buildCycleRecurring, syncScheduleTitle, cyclePrefillOf } from "./notice-cycle";
export type { CycleUnit, CycleRecurring } from "./notice-cycle";
