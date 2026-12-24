// ─── 决策卡片（2026-11-23 collector_21fe5580 用户需求「通用决策器：
//     Claude Code 的提问协议适配 Collector，cc 需要问的全走 Collector」）───
// 与通知（notice）完全不同的体系——决策卡片是「等用户拍板的提问」，不是
// 报告：Claude Code 的 AskUserQuestion 被 PreToolUse hook（scripts/
// cc-ask-hook/）拦截后，POST gw /api/decision 登记一张决策条目（source=
// agent:cc-ask），长轮询等答案；用户在 App「决策」视图点选项回答 →
// POST /api/decision/:id/answer → hook 拿到答案 block 回给模型继续干活。
//
// 判定口径单点（与 lib/notice.ts 的 noticeOf 同构）：
// - metadata.decision = { options, multiSelect, status, at, timeoutSec,
//   answer?, answeredAt? }——由 worker decision.ts 写入（形状见
//   web/worker/decision.ts，两编译单元不共享模块，改形状两侧同步）；
// - 决策条目从收集箱/分类视图退场（isOffInboxItem 收口），专属入口 =
//   logo 菜单「决策」视图（DECISION_CAT 虚拟分类，同「待办」模式）；
// - 搜索/ids 点名照常可见（全局兜底），归档视图照常（收纳语义）。
import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { gwFreshToken, loadAuth } from "@/lib/platform-auth";

/** 决策选项（label 必有；description 是 AskUserQuestion 选项的说明文案）。 */
export interface DecisionOption {
  label: string;
  description?: string;
}

/** metadata.decision 的归一形状（worker 写入侧同款）。 */
export interface DecisionMeta {
  options: DecisionOption[];
  multiSelect: boolean;
  status: "pending" | "answered";
  at: number;
  timeoutSec: number;
  answer?: string;
  answeredAt?: number;
}

/** 判定入参收窄为结构类型（卡片列表的 item 是 Pick/Partial 组合）：
 *  判定只读 metadata；resolved/archived 是列表层常带字段（计数用，数据面
 *  可空），可选可 null。 */
export type DecisionItem = {
  id: string;
  metadata?: Record<string, unknown> | null;
  resolved?: boolean | null;
  archived?: boolean | null;
};

/** 决策条目判定 + 归一（命中返回归一 meta，否则 null）。防御读：形状不对
 *  的（缺 options / status 非法）当普通条目——宁可不识别也不错渲染。 */
export function decisionOf(item: DecisionItem): DecisionMeta | null {
  const raw = (item.metadata ?? {}).decision;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.options) || o.options.length === 0) return null;
  const options: DecisionOption[] = [];
  for (const p of o.options) {
    if (!p || typeof p !== "object" || Array.isArray(p)) continue;
    const po = p as Record<string, unknown>;
    const rawLabel = po.label;
    const label = typeof rawLabel === "string" ? rawLabel : "";
    if (!label) continue;
    const desc = po.description;
    const opt: DecisionOption = { label };
    if (typeof desc === "string" && desc) opt.description = desc;
    options.push(opt);
  }
  if (options.length === 0) return null;
  return {
    options,
    multiSelect: o.multiSelect === true,
    status: o.status === "answered" ? "answered" : "pending",
    at: typeof o.at === "number" ? o.at : 0,
    timeoutSec: typeof o.timeoutSec === "number" ? o.timeoutSec : 300,
    ...(typeof o.answer === "string" && o.answer ? { answer: o.answer } : {}),
    ...(typeof o.answeredAt === "number" ? { answeredAt: o.answeredAt } : {}),
  };
}

/** 是否决策条目（排除面共用：收集箱退场 / digest 排除 / 搜索分组）。 */
export function isDecisionItem(item: DecisionItem): boolean {
  return decisionOf(item) !== null;
}

/** 决策是否已超时（hook 侧放弃等待的同一口径：at + timeoutSec < now）。
 *  超时态的 pending 卡片在视图里降灰展示（用户仍可回答——hook 已不等了，
 *  回答只是留档；点开看上下文用）。 */
export function decisionTimedOut(d: DecisionMeta): boolean {
  return d.status === "pending" && d.at > 0 && Date.now() > d.at + d.timeoutSec * 1000;
}

/** 待决策数（logo 菜单计数口径：pending 且未超时——超时的等 hook 清理
 *  或用户手动处理，不进角标催看）。 */
export function openDecisionCount(items: DecisionItem[]): number {
  let n = 0;
  for (const it of items) {
    if (it.resolved || it.archived) continue;
    const d = decisionOf(it);
    if (d && d.status === "pending" && !decisionTimedOut(d)) n++;
  }
  return n;
}

/** gw 请求基址（中转开关感知；dev 空串走 vite proxy）——ask.ts 同款。 */
const gwBase = () => (GW_URL ? ticketEndpoint(GW_URL) : "");

/** answer 的 Bearer 凭据：**不能用 gwFreshToken**——它在 DEV 恒返回 "dev"
 *  （gw-server 无鉴权兼容），而 decision 端点经 gw-server **透传线上**真验
 *  平台票（"dev" 会被 /me 401）。dev 下直接读真平台票（自签/登录态的
 *  platformToken，线上验得过）；生产走 gwFreshToken（临期强刷）不变。 */
const decisionToken = (): string | Promise<string> =>
  import.meta.env.DEV ? (loadAuth()?.platformToken ?? "") : gwFreshToken();

/** 回答一张决策卡（决策视图点选项时调）：POST /api/decision/:id/answer。
 *  鉴权 = 平台 session 票（worker 侧 /v1/platform/me 换 uid + ownerUid
 *  校验）。乐观更新在调用方（点选即置 answered，失败回滚 + toast）——
 *  本函数只管请求。 */
export async function answerDecision(id: string, answer: string): Promise<void> {
  const token = await decisionToken();
  const url = `${gwBase()}/api/decision/${encodeURIComponent(id)}/answer`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ answer }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
}
