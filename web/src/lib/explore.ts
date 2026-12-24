// ─── Agent 探索记录（2026-10-26 collector_9371ff4d 用户需求「探索成为系统
//     分类：探索条目派云端 Agent，处理完成写回成果；卡片标题下加专门的
//     Agent 探索徽标，点击弹窗查看」）───
// 数据 = metadata.explore，写回方 = 云端探索 Agent（hong1 会话，经 collector
// MCP update_items 的 metadata 参数写入；任务书与格式约定见
// scripts/collector-router/lib/explore.mjs）。本文件只做**防御读出 + 徽标
// 口径**，纯函数零副作用：卡片徽标（components/explore-badge）与弹窗共用。
//
// 写回格式（两侧同源，改字段先改 router 侧任务书）：
//   {
//     status: "requested" | "deferred" | "running" | "done" | "failed" | "cancelled",
//     //   requested = 用户点 Badge 手动请求（agent:"user"）；deferred =
//     //   请求后 Mac 忙延后（路由空闲轮补派）——见上方手动触发体系注释
//     report?: string,   // markdown 成果正文（done 时必填）
//     at?: number,       // 写回时刻 ms
//     agent?: string,    // 执行者标识（collector-explore / 会话 key / "user"）
//     error?: string,    // failed 时的一句话原因
//     key?: string,      // 执行会话的派发 key（router 派发成功后补写——2026-11-02
//     //   collector_9fbc952f 用户需求「探索弹窗带上执行会话的 session id 方便
//     //   copy 后定位」；探索会话自己不知道 key，写回 done 时不会带）
//   }
import type { Item } from "./realtime";
import { EXPLORE_CAT } from "./cats";

// 手动触发体系（2026-10-29 collector_4bdb52a6 用户定案「探索不要自动触发，
// 默认关闭——分类页点 Badge 手动触发」）：
//   - idle（无记录 + 探索分类）：等待用户手动触发，路由**不再自动派发**
//   - requested（agent:"user"）：用户点了 Badge，等路由消费派发
//   - deferred（requested 后 Mac 忙延后）：路由空闲轮补派
//   - running / done / failed / cancelled：照旧（会话写回 / 路由失败留痕）
export type ExploreStatus =
  | "idle"
  | "requested"
  | "pending"
  | "running"
  | "done"
  | "failed"
  | (string & {});

export interface ExploreRecord {
  status?: ExploreStatus;
  report?: string;
  at?: number;
  agent?: string;
  error?: string;
  /** 执行会话的派发 key（router 派发成功后补写，见头注释）。 */
  key?: string;
}

/** 防御读出 metadata.explore（脏数据不炸）。 */
export function exploreOf(metadata: unknown): ExploreRecord | null {
  const v = (metadata as { explore?: unknown } | null | undefined)?.explore;
  return v && typeof v === "object" ? (v as ExploreRecord) : null;
}

/** 成果正文（非空才算有——空串按未写回处理）。 */
export function exploreReportOf(metadata: unknown): string | null {
  const r = exploreOf(metadata);
  return typeof r?.report === "string" && r.report.trim() ? r.report : null;
}

/** 有效状态：记录里的 status 优先（requested/deferred 等原样透传）；无记录
 *  但已归入「探索」= idle（待手动触发，路由不自动派发）；其余场合 null
 *  （不出徽标）。 */
export function exploreStatusOf(
  record: ExploreRecord | null,
  category?: string | null
): ExploreStatus | null {
  const s = typeof record?.status === "string" && record.status ? record.status : null;
  if (s) return s;
  return category === EXPLORE_CAT ? "idle" : null;
}

/** 卡片徽标口径：探索分类条目（含待手动触发的 idle）或已写回成果的条目
 *  出徽标。归档条目照常可查（探索成果是知识，不因归档失效）。 */
export function exploreBadgeOf(item: {
  metadata?: unknown;
  category?: string | null;
}): { record: ExploreRecord | null; status: ExploreStatus } | null {
  const record = exploreOf(item.metadata);
  const status = exploreStatusOf(record, item.category);
  if (!status) return null;
  return { record, status };
}

/** 适合卡片徽标/弹窗的条目窄化类型（卡片 item 是 Pick 组合；resolved/archived
 *  供 idle 触发 gate——已解决/归档条目不被路由消费，不给触发入口）。 */
export type ExploreItem = Pick<Item, "id"> &
  Partial<Pick<Item, "category" | "metadata" | "resolved" | "archived">>;

/** 保存路径的立即探索意图写档（2026-11-02 collector_269f99a5 用户需求
 *  「编辑框触发探索归类时允许立即触发」）：归入「探索」且开关开/参数词触发
 *  → metadata 并入本函数返回值——与 requestExplore（徽标触发）同形写入
 *  {status:"requested"}，路由器 SSE 订阅探索分类行秒级唤醒派发。 */
export function exploreNowMeta(): {
  explore: { status: "requested"; at: number; agent: "user" };
} {
  return { explore: { status: "requested", at: Date.now(), agent: "user" } };
}

/** 执行会话的派发 key（2026-11-02 collector_9fbc952f 用户需求「探索弹窗带上
 *  执行会话的 session id，方便 copy 后定位」）：优先 explore.key（router 派发
 *  成功后补写）；存量条目回退 metadata.router.key——**只认 status==="exploring"**
 *  的行（探索派发写的），条目后来被普通路由改派时 router.key 换成了项目会话，
 *  不再是探索执行会话，不能误导。无会话可定位（idle 未触发/词触发的存量）返回
 *  null。 */
export function exploreSessionKeyOf(item: {
  metadata?: unknown;
}): string | null {
  const r = exploreOf(item.metadata);
  if (typeof r?.key === "string" && r.key.trim()) return r.key;
  const router = (item.metadata as { router?: unknown } | null | undefined)?.router as
    | { status?: unknown; key?: unknown }
    | null
    | undefined;
  if (
    router &&
    router.status === "exploring" &&
    typeof router.key === "string" &&
    router.key.trim()
  ) {
    return router.key;
  }
  return null;
}
