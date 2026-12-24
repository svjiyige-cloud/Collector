import { tCurrent } from "@unified-service/i18n";
// ─── 首页任务分区（2026-10-10 起；2026-10-22 两级分列退役后重写）───
// 纯函数（与 lib/cards.ts 同层）：只组织展示分区，不改数据。
// 状态模型（2026-11-23 collector_7ade9688 用户定案「暂停中彻底退役」）：
// 普通 → 已领取 → 待阅 → 已完成。暂停中（metadata.inProgressBy 的
// "paused" 键）与顶层 inProgress 列整体退役——存量由迁移脚本清理，
// 前端不再消费；需要用户决策/输入的场景由 Agent 直接发 collector 通知，
// 条目保持已领取。
// 分区自适应：没有任何打标（无领取）时返回 null——首页保持单瀑布流
// 原样，不给没走 agent 工作流的日常使用加视觉噪音。
import { createContext, useContext } from "react";
import type { Item } from "@/lib/realtime";
import { taskListExcerpt, todoOf } from "@/lib/task-list";

/** 看板/状态区块视图上下文（2026-10-14 用户需求「Agent 视图里条目内不
 *  要状态 badge——列标题已表达状态」）：TaskZones 在看板/状态区块里
 *  provide true，卡片据此隐藏状态类徽标，回退瀑布流与一般视图
 *  不包（badge 照常）。context 放本文件（纯函数库 + 一个 context）：
 *  TaskZones 与 item-card 都 import 它，不产生组件层循环依赖。 */
export const KanbanCtx = createContext(false);
export const useKanbanView = () => useContext(KanbanCtx);

/** 窄化 item 结构（卡片组件的 item 是 Pick 类型，只要带 metadata/聚合列
 *  即可参与判定；metadata 未知形状内部自判；tags 供待阅分组键兜底）。 */
type ZoneItem = { metadata?: unknown; claimed?: boolean | null; tags?: string[] | null };

/** 任务量评级（metadata.effort）已随体系退役（2026-10-18 用户定案「移除
 *  大中小任务体系」）：存量条目 metadata 里的 effort 键保留（无害残留，
 *  不再渲染不参与判定）。 */

/** 状态大分组内部的单个项目块。 */
export interface DoingBlock {
  /** React key（项目归属键；general = 无归属「通用」块）。 */
  key: string;
  /** 项目名小标题（多项目并排时展示；单项目时并入大分组标题）。 */
  label: string;
  items: Item[];
}

/** 状态大分组。 */
export interface DoingZone {
  title: string;
  perProject: DoingBlock[];
  all: Item[];
}

/** 待阅（2026-10-27 collector_7cc53735 用户需求「Agent 视图加待阅中间态，
 *  加了 AI 备注的已处理条目放那边，看过后手动标记已完成」）：resolve 且
 *  带 AI 备注（agent 交付报告）且用户尚未标记已阅的条目——中间态，报告
 *  是给用户看的，resolve 本身不等于用户已确认。用户在 Agent 视图待阅区
 *  查阅后手动「标记已完成」（写 metadata.reviewedAt）退出待阅；resolve /
 *  agent 补写新备注都会清 reviewedAt（重新待阅）。无 AI 备注的 resolve
 *  直接是已完成——报告才是待阅的对象，存量 resolved+备注条目按此口径
 *  天然即待阅（零迁移）。resolve 清归属键，待阅分组靠 router.project /
 *  doneBy / tags 兜底（2026-10-30 collector_2ec35afc，见 reviewGroupKeysOf）。 */
export function reviewPendingOf(it: {
  resolved?: boolean | null;
  metadata?: unknown;
}): boolean {
  if (!it.resolved) return false;
  const meta = (it.metadata as Record<string, unknown> | null | undefined) ?? {};
  return typeof meta.aiNote === "string" && meta.aiNote.trim() !== "" && meta.reviewedAt === undefined;
}

export interface TaskZonesResult {
  /** 已领取列（2026-10-22 单一工作态——claimedBy 归属）。null = 无已领取
   *  条目。列内按项目分组。 */
  claimed: DoingZone | null;
  /** 未进分组的条目（未领取——瀑布流渲染）。 */
  rest: Item[];
}

/** 待阅分组键（2026-10-30 collector_2ec35afc 用户需求「待阅条目太多了，
 *  按项目分组」）：resolve 清归属键（claimedBy），但跨 resolve
 *  存活的项目信号按优先级取——`metadata.router.project`（路由派发落库时
 *  写，最准）→ `metadata.doneBy`（**完成项目**沉淀，2026-11-22 collector_
 *  N9dvL0XB 用户实锤「@mac 创建的条目 resolve 后落『通用』分组」：@mac/
 *  @agent 直派链路无 router、执行会话领自己的活不打 tag，resolve 清 claimedBy
 *  后三头全空失明——MCP resolve_items 落库时写 resolve 会话的项目名，见
 *  doneProjectOf）→ tags 字典序首键（路由派发合并项目 tag，与已领取分组取
 *  首键同口径）；皆无 → 空键归「通用」组。组名与项目 tag 同名时卡片用
 *  hideGroupTag 滤掉（与已领取分组同款——分组已表达归属，tag 冗余）。 */
export function reviewGroupKeysOf(it: ZoneItem): string[] {
  const routed = routedProjectOf(it);
  if (routed) return [routed];
  const done = doneProjectOf(it);
  if (done) return [done];
  const tags = it.tags ?? [];
  return tags.length ? [[...tags].sort()[0]] : [];
}

/** 完成项目（metadata.doneBy，2026-11-22 collector_26f6b5c2）：MCP
 *  resolve_items 完成时写入的持久键——resolve 会话的项目名（cwd basename），
 *  与 claimSid 同层「谁做完的」留档（claimSid 是会话 id，前端无法反查项目，
 *  故另存项目名）。⚠️ 与 MCP 侧 src/project.ts 的 mergeDoneBy 同源镜像
 *  （键名 doneBy 双侧一致）。 */
function doneProjectOf(it: ZoneItem): string | null {
  const p = (it.metadata as Record<string, unknown> | null | undefined)?.doneBy;
  return typeof p === "string" && p ? p : null;
}

/** 待阅条目按项目分组（桌面待阅分区与移动端待阅 tab 共用——blocksOf
 *  内核：组序按条目数降序、通用组排最后；组内按进入待阅的时间降序
 *  ——resolvedAt（2026-10-30 collector_e4e26dc8 用户需求「分组内也按进入
 *  tab 的时间降序排列」），无 resolvedAt 的脏行兜底 zoneEntryTimeOf 链）。 */
export function reviewBlocks(list: Item[]): DoingBlock[] {
  return blocksOf(list, reviewGroupKeysOf, (a, b) => (b.resolvedAt ?? zoneEntryTimeOf(b)) - (a.resolvedAt ?? zoneEntryTimeOf(a)));
}

/** 已领取的项目归属键（metadata.claimedBy）。 */
export function claimedKeysOf(it: ZoneItem): string[] {
  const by = (it.metadata as Record<string, unknown> | null | undefined)?.claimedBy as
    | Record<string, unknown>
    | undefined;
  return by ? Object.keys(by).filter((k) => by[k]) : [];
}

/** 路由 Agent（派发器）的项目键，2026-10-26 collector_dc5b6dfa。
 *  判定会话跑在 `~/collector-router`，MCP 按 cwd basename 推导项目名，所以
 *  它 `claim_items` 派发条目时写的是 `claimedBy["collector-router"]`——那只是
 *  路由器自己的**分派信号/记账**，不是项目归属（用户原话「只有路由 Agent
 *  本身相关的才要归到它上边」）。分组一律换算成真实目标
 *  （`metadata.router.project`，派发落库时写），绝不凭空造一个
 *  collector-router 项目块。⚠️ 与 scripts/collector-router 的 ROUTER_KEY 同源。 */
export const DISPATCHER_KEY = "collector-router";

/** 派发目标项目（metadata.router.project）。 */
function routedProjectOf(it: ZoneItem): string | null {
  const router = (it.metadata as Record<string, unknown> | null | undefined)?.router as
    | { project?: unknown }
    | undefined;
  const p = router?.project;
  return typeof p === "string" && p ? p : null;
}

/** 展示分组用的项目键：真项目自己的领取键优先（执行会话真领取）；
 *  只有派发器记账键时改用派发目标（router.project）；都没有 → 空数组
 *  （分组层归「通用」，不编造项目名）。 */
export function displayProjectKeys(it: ZoneItem, keys: string[]): string[] {
  const rest = keys.filter((k) => k !== DISPATCHER_KEY);
  if (rest.length) return rest;
  const routed = routedProjectOf(it);
  return routed ? [routed] : [];
}

/** 已领取（2026-10-22 单一工作态）：claimedBy 归属或顶层 claimed 聚合。
 *  legacy inProgressBy true 键 / inProgress 聚合的折入口径随暂停中体系
 *  一并退役（2026-11-23 collector_7ade9688——存量由迁移脚本清理）。 */
export function claimedOf(it: ZoneItem): boolean {
  return it.claimed === true || claimedKeysOf(it).length > 0;
}

/** 视图模式：agent = 看板（已领取 + 未领取瀑布流）；plain = 一般
 *  全瀑布流。手动切换已退役（2026-10-22 用户定案「Agent 视图切换按钮不
 *  要了」）——恒自动规则：有已领取条目 → agent，否则 plain。
 *  2026-10-31 collector_02777440 用户需求「已领取和待阅只在 Agent 视图
 *  显示」：plain 瀑布流按移动端 RestZones 口径隐藏工作态条目。 */
export type ZoneMode = "agent" | "plain";

export function effectiveZoneMode(items: Item[]): ZoneMode {
  return items.some((it) => claimedOf(it)) ? "agent" : "plain";
}

/** 项目分组下的卡片渲染辅助（2026-10-22 用户需求「条目已在项目分组下了，
 *  和分组同名的 tag 就不要了」——分组已表达归属，tag 冗余）：返回滤掉同名
 *  tag 的浅拷贝；无同名 tag 原样返回（引用稳定，memo 协议不受扰）。 */
export function hideGroupTag<T extends { tags?: string[] | null }>(it: T, label: string): T {
  const tags = it.tags;
  if (!tags || !tags.includes(label)) return it;
  // 拷贝记忆化（2026-11-06 collector_e1808196 卡片 memo 性能）：分组渲染
  // 每轮对每张卡调本函数，浅拷贝每次新引用 → 卡片 memo 浅比较失效（分组
  // 里的卡跟着无关重渲全量跑）。同一行引用 + 同一 label 的剥除结果是确定
  // 值——双层 WeakMap/Map 记忆化；行引用变化（字段更新）自然开新条目。
  let perItem = hideTagMemo.get(it as object);
  if (!perItem) {
    perItem = new Map();
    hideTagMemo.set(it as object, perItem);
  }
  const hit = perItem.get(label);
  if (hit !== undefined) return hit as T;
  const out = { ...it, tags: tags.filter((t) => t !== label) } as T;
  perItem.set(label, out);
  return out;
}
const hideTagMemo = new WeakMap<object, Map<string, object>>();

/** 条目按键首个归属分组，无归属归「通用」块排最后（已领取/待阅
 *  各 zone 与移动端 Agent sheet 共用的分组内核）。组序按**组内条目数降序**
 *  （2026-10-30 collector_e4e26dc8 用户需求「应该按项目内条目数降序排列」
 *  ——平局按字典序稳定；「通用」是无项目归属的杂项兜底，恒排最后不受
 *  数量影响）；组内默认保持传入顺序，调用方可传 sort 显式排（如按进入
 *  分区时间降序）。 */
function blocksOf(
  list: Item[],
  keysOf: (it: ZoneItem) => string[],
  sort?: (a: Item, b: Item) => number,
): DoingBlock[] {
  const groups = new Map<string, Item[]>();
  for (const it of list) {
    const keys = keysOf(it);
    const k = (keys.includes("") ? keys.filter((x) => x !== "") : keys).sort()[0] ?? "";
    let arr = groups.get(k);
    if (!arr) {
      arr = [];
      groups.set(k, arr);
    }
    arr.push(it);
  }
  return [...groups.entries()]
    .sort(([a, ga], [b, gb]) => {
      if (a === "") return 1;
      if (b === "") return -1;
      return gb.length - ga.length || a.localeCompare(b);
    })
    .map(([k, list2]) => ({
      key: k || "general",
      label: k || tCurrent("ui.general"),
      items: sort ? [...list2].sort(sort) : list2,
    }));
}

/** 条目进入所在分区（tab）的时刻——组内排序键（2026-10-30 collector_
 *  Qh9GqKGG 用户需求「分组内也按进入 tab 的时间降序排列。如果不支持的
 *  话，要支持一下」）：待阅用 resolvedAt（resolve 时刻即进入待阅，数据
 *  完整）；已领取的归属键（claimedBy）无时间戳，
 *  fallback 链 heldBy.at（领取即持有的会话持有时刻）→ router.at（路由
 *  派发落库时刻）→ createdAt（无任何状态信号的最后兜底）。 */
export function zoneEntryTimeOf(it: Item): number {
  const md = (it.metadata ?? {}) as Record<string, unknown>;
  const held = md.heldBy as { at?: unknown } | undefined;
  if (typeof held?.at === "number" && held.at > 0) return held.at;
  const routed = md.router as { at?: unknown } | undefined;
  if (typeof routed?.at === "number" && routed.at > 0) return routed.at;
  return it.createdAt ?? 0;
}

/** 组内按进入分区时间降序（最新进的在前——新交付的报告、新领取的任务
 *  先看到）。 */
const byEntryDesc = (a: Item, b: Item): number => zoneEntryTimeOf(b) - zoneEntryTimeOf(a);

/** 单个状态分组的结构化（两列共用）：单项目时项目名并入大标题。组内按
 *  进入分区时间降序（2026-10-30 collector_e4e26dc8——与待阅分组同口径）。 */
function doingZoneOf(list: Item[], label: string, keysOf: (it: ZoneItem) => string[]): DoingZone | null {
  if (list.length === 0) return null;
  const perProject = blocksOf(list, keysOf, byEntryDesc);
  return {
    // 单项目：项目名并入大标题；多项目/仅通用块：大标题只写分区名
    title:
      perProject.length === 1 && perProject[0].key !== "general"
        ? `${label} · ${perProject[0].label}`
        : label,
    perProject,
    all: list,
  };
}

/** 已领取块的分组键（claimedBy）＋派发器换算（2026-10-26 collector_
 *  hc4Z9beF：路由派发的条目归到目标项目名下）。 */
function claimedGroupKeysOf(it: ZoneItem): string[] {
  return displayProjectKeys(it, claimedKeysOf(it));
}

/** 移动端 Agent 横幅/sheet（2026-10-21 用户需求 cgxE7Amo）：已领取条目按
 *  项目分组——claimedBy 取字典序首键，组名 = 归属键（项目名）、无归属键
 *  归「通用」组排最后（doingZoneOf 同口径），组内保持传入顺序
 *  （createdAt 倒序）。 */
export interface AgentBlocks {
  claimed: DoingBlock[];
  /** 待阅（2026-10-27 collector_7cc53735；2026-10-30 collector_2ec35afc 起
   *  按项目分组——router.project/tags 兜底口径见 reviewGroupKeysOf）。 */
  review: DoingBlock[];
}
export function agentBlocks(items: Item[], reviewItems: Item[] = []): AgentBlocks {
  // 待办条目退出已领取分组（2026-10-30 collector_0e25c9fb：**显式标记**转
  // 待办 = 用户接管，看板/Agent sheet 不再占位；2026-10-31 collector_
  // A0NU7WV7 起走 personalTodoOf——agent 写的 task list 不算接管，带清单
  // 的已领取条目回本分组）
  const pool = items.filter(claimedOf).filter((it) => !personalTodoOf(it));
  return {
    claimed: blocksOf(pool, claimedGroupKeysOf, byEntryDesc),
    review: reviewBlocks(reviewItems),
  };
}

/** **个人待办**口径（2026-10-31 collector_649945ca 用户需求「待办 badge
 *  筛选不要显示待阅，收集箱也不要放工作态条目」）：待办视图/TodoBadge
 *  筛选与计数的单点判定——isTodoItem 是**语法事实**（正文 task list ∪
 *  metadata.todo 标记），但 Agent 工作态条目（已领取/待阅）正文常带
 *  agent 写的打钩清单，语法命中≠用户自己的待办。语义分层：
 *  - 显式标记（todoOf）= 用户显式动作：被领取（agent 在做）时让位
 *  - task list 语法：Agent 工作态（claimed/待阅）一律不算，回各自工作位
 *    （看板已领取列）；真完成的清单条目（resolved 无待阅备注）照算
 *    （菜单计数连已完成一起数的既有口径，collector_2e201564）
 *  shareToUid 兜底同 isTodoItem（发送即脱待办）。收集箱/分类视图的「待办
 *  退出本位」隐藏**仍走 isTodoItem**（工作态条目另有 92c6c63 的看板分流，
 *  不因待办口径变化而回到瀑布流）；看板/sheet 分组滤除（taskZones/
 *  agentBlocks）切本口径——带 task list 的已领取条目回工作列。 */
export function personalTodoOf(
  it: Pick<Item, "title" | "body"> & {
    resolved?: boolean | null;
    metadata?: Record<string, unknown> | null;
    shareToUid?: string | null;
  }
): boolean {
  // 行引用缓存（2026-11-06 collector_e1808196，同 isTodoItem）：判定只读行内
  // 字段（todo 标记/归属键/待阅/正文 task list），SDK 不可变更新保证字段变化
  // 必换行引用——WeakMap 安全。热路径：待办视图 inView/todoCount/Badge 计数
  // 全量扫描，35 次连环 commit 每次都跑。
  const hit = personalTodoCache.get(it);
  if (hit !== undefined) return hit;
  const v = personalTodoOfUncached(it);
  if (typeof it === "object" && it !== null) personalTodoCache.set(it, v);
  return v;
}
const personalTodoCache = new WeakMap<object, boolean>();
function personalTodoOfUncached(
  it: Pick<Item, "title" | "body"> & {
    resolved?: boolean | null;
    metadata?: Record<string, unknown> | null;
    shareToUid?: string | null;
  }
): boolean {
  if (it.shareToUid) return false;
  if (todoOf(it)) return !claimedOf(it);
  if (claimedOf(it) || reviewPendingOf(it)) return false;
  return taskListExcerpt(it) !== null;
}

/**
 * 把（已过滤的）条目切成看板分区（2026-10-22 单一「已领取」；2026-11-23
 * 暂停中分区随暂停体系退役）。返回 null = 无打标（无领取），调用方走原单
 * 瀑布流。
 * 待办条目退出已领取列（2026-10-30 collector_0e25c9fb——**显式标记**转待办
 * = 用户接管，挪去待办视图，看板不再占位；2026-10-31 collector_649945ca
 * 起滤除走 personalTodoOf：带 task list 的已领取条目（agent 写的清单，非
 * 用户待办）不再被误滤）；rest 口径不变（有归属键的条目照旧不进未领取
 * 瀑布流）。
 */
export function taskZones(items: Item[]): TaskZonesResult | null {
  const active = items.filter((it) => !personalTodoOf(it));
  const claimed = active.filter(claimedOf);
  if (claimed.length === 0) return null;
  const rest = items.filter((it) => !claimedOf(it));
  return {
    // 分区标题用户可见名（2026-11-09 collector_5abb24f6 用户定案「把已领取
    // 改成进行中」——同一状态的后端键仍是 claimedBy/claimed，只改展示词）
    claimed: doingZoneOf(claimed, tCurrent("ui.doing"), claimedGroupKeysOf),
    rest,
  };
}
