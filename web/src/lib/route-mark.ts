// ─── 路由标记（2026-10-26 collector_17cfb158 用户需求「路由 Agent 处理过但
//     无法确定的条目，卡片显示路由图标；点击手动指定项目派发，历史项目记
//     下来方便快速选择」）───
// 数据 = metadata.router（云端常驻路由 Agent 写入：status dispatched /
// unrouted 等，见 scripts/collector-router/lib/candidates.mjs 的
// recordUnrouted——低置信留箱**有留痕**，只是前端从未显示）。本特性 web 侧
// 新增 manual = 手动指定待派发（dispatch 成功后改写 dispatched）。
// 纯函数集中此处：徽标口径 / 项目名校验 / 远端 cwd / 派发任务书——展示
// （item-card）与写路径（actions.assignRouteProject）共用一份，零漂移。
import { buildManualTaskText } from "../../shared/taskbook.mjs";
import type { Item } from "@/lib/realtime";
import { claimedOf } from "@/lib/task-zones";
import { isTodoItem } from "@/lib/task-list";

export interface RouteMark {
  status: "unrouted" | "manual" | "dispatched" | "paused" | (string & {});
  project?: string | null;
  conf?: number | null;
  reason?: string;
  where?: string;
  key?: string;
  /** 上次手动派发的失败原因（manual 态留档，重试弹窗直接显示）。 */
  error?: string;
  at?: number;
}

/** 防御读出 metadata.router（脏数据不炸）。 */
export function routeMarkOf(metadata: unknown): RouteMark | null {
  const v = (metadata as { router?: unknown } | null | undefined)?.router;
  return v && typeof v === "object" ? (v as RouteMark) : null;
}

/** 卡片徽标口径：只有 unrouted（路由 Agent 处理过但无法确定归属，等人指定
 *  项目）才出徽标。**manual 也不出**（2026-10-27 collector_eef998b2 用户需求
 *  「已经派发了，就不要显示路由徽标了呀！」——手动指定 = 用户已经表达派发
 *  意图，徽标再挂着就是催一个已经做完的动作；派发失败改由 toast 的「重试」
 *  按钮兜，项目 tag 也已落、目标项目会话照样看得到）。dispatched /
 *  exploring 同理不出——派发过的条目归项目工作流（项目 tag 已可见）。
 *  归档条目不催办（归档 = 暂存）。
 *
 *  已被 Agent 接走也不再催办（2026-10-26 collector_30e64d3c 用户需求「派发
 *  失败打上标、后来又被 Agent 按项目领取并处理了，路由图标就不需要了」）：
 *  条目经别的途径进了工作流——已领取（已有项目归属）或已解决（处理
 *  完了）——徽标就失去意义。只隐徽标不动 metadata.router：那是路由器去重
 *  账本，删掉会重复派发。
 *
 *  已归属（分类）也不再显示（2026-10-26 collector_626dd3b5 用户需求「如果一
 *  个条目我做了归属（分类），那就要去掉它的路由图标」）：分类 = 收起进文件
 *  夹（归入即收纳），条目离开收集箱；路由器 isCandidate 同样只收未分类条目
 *  （category 非空直接跳过）——留着徽标是承诺一个不会再发生的派发。任何非
 *  空 category（含自动归入的系统分类「提醒」）都按已归属处理，与路由器口径
 *  一致。
 *
 *  已转待办也不再显示（2026-10-27 collector_7a8192ab 用户需求「现有待办的
 *  一些条目路由图标还没摘掉」）：「转为待办」同归类/归档一样是用户侧收纳
 *  ——条目离开收集箱进待办流（收集箱隐藏口径 isTodoItem 并集，2026-10-26
 *  collector_4c816491），待办视图里的路由徽标失去意义（不会再从待办里点
 *  派发）。口径对齐 isTodoItem（task list ∪ metadata.todo 标记），与待办
 *  Badge/收集箱隐藏同一单点定义。 */
export function routeBadgeOf(item: {
  title?: string | null;
  body?: string | null;
  metadata?: unknown;
  archived?: boolean | null;
  resolved?: boolean | null;
  inProgress?: boolean | null;
  claimed?: boolean | null;
  category?: string | null;
  shareToUid?: string | null;
}): RouteMark | null {
  const mark = routeMarkOf(item.metadata);
  if (!mark) return null;
  // 协作收件条目不出徽标（2026-10-28：@发送收到的条目曾被路由器判定留箱写
  // unrouted，成员端「发给我的」全亮路由徽标）：shareToUid 非空 = @发送/团队
  // 群发的协作内容，不是收集箱任务流——徽标与手动路由对它都无意义（源侧
  // isCandidate 已同步排除，此处是渲染防御兜底存量）
  if (typeof item.shareToUid === "string" && item.shareToUid) return null;
  if (item.archived === true) return null;
  if (typeof item.category === "string" && item.category.trim() !== "") return null;
  if (isTodoItem({ title: item.title ?? "", body: item.body ?? "", metadata: item.metadata as Record<string, unknown> | null | undefined }))
    return null;
  if (item.resolved === true || claimedOf(item)) return null;
  // 已派发痕迹优先：metadata.router 只要带过 project / key（dispatched、
  // 探索派发都带），就按「已经派发」处理，一律不出徽标——
  // 只认 status === "unrouted" 还不够：状态写回可能滞后一拍（派发成功与
  // router 回写是两次写），期间别让徽标再冒出来催办。
  if (mark.project != null && mark.project !== "") return null;
  if (mark.status !== "unrouted") return null;
  return mark;
}

/** 项目名归一（2026-10-26 用户定案「collector-router 本质上也是 unified-collector
 *  项目，永远不要用 collector-router」）：路由 Agent 跑在 `~/collector-router`，
 *  但 `scripts/collector-router/` 是本仓库子目录——手动指定/历史 chips 都要
 *  归一，否则会派发到不存在的项目目录（collector_812fb72f 实锤：No such file
 *  or directory）。⚠️ 与 MCP `src/project.ts` 的 PROJECT_ALIASES 同源。 */
export const PROJECT_ALIASES: Record<string, string> = { "collector-router": "unified-collector" };

export function canonicalProjectName(name: string): string {
  const p = name.trim();
  return PROJECT_ALIASES[p.toLowerCase()] ?? p;
}

/** 手动项目名校验（cwd 拼接安全 + 目录名语义）：非空、无路径段、无空白。
 *  返回**归一后的规范项目名**（collector-router → unified-collector）。 */
export function validRouteProject(name: string): string | null {
  const p = canonicalProjectName(name);
  if (!p || p.length > 60 || /[\\/]|\.\.|\s/.test(p)) return null;
  return p;
}

/** 打开弹窗时的项目回填建议（2026-10-26 collector_382256db 用户需求「点路由
 * 徽标应自动回填项目」）：条目可能后来才被分拣 Agent 打上项目标——路由器凭
 * metadata.router 留痕去重不回看，tag 是它唯一的迟到信号。tag 命中历史项目
 * （大小写不敏感）→ 历史规范拼写；无历史参照只认**唯一**合法 tag；多 tag
 * 歧义时宁空勿错（回填错的纠错成本高于留空）。 */
export function suggestRouteProject(
  tags: readonly string[] | null | undefined,
  history: readonly string[]
): string | null {
  const list = (tags ?? [])
    .map((t) => validRouteProject(t))
    .filter((t): t is string => !!t);
  if (!list.length) return null;
  for (const h of history) {
    if (list.some((t) => t.toLowerCase() === h.toLowerCase())) return h;
  }
  return list.length === 1 ? list[0] : null;
}

/** 远端视角项目目录（hong1 路径——cchive dispatch 自动反映射到 Mac
 *  /Users/collector/.p/projects/<项目>，与全局派发端点约定一致）。 */
export const routeRemoteCwd = (project: string) => `/home/ubuntu/projects/${project}`;

/** 手动路由沿用云端的接管、验证和回写规则。 */
export function routeBrief(
  item: Pick<Item, "id" | "title" | "body" | "source"> & Partial<Pick<Item, "createdAt">>,
  project: string
): string {
  return buildManualTaskText(item, project);
}
