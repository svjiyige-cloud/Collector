// ─── @collector 问答（2026-11-04 collector_87ecdde3「@collector，然后和
//     collector agent 交互——能调用工具、获取收集库任意数据、回答或触发
//     动作」）——条目形态与消费面的共用判定口径（纯函数零重依赖）───
//
// 条目协议：shareToUid = "agent:collector"（@ 前缀 = 任务流量口径，与
// @agent 派活同族）+ metadata.agentChat：
//   { status:"dispatched", at, key?, where? }   —— 前端派发成功时写
//   { status:"answered",  reply, at }           —— agent 写答案后写
//   { status:"paused",    reply, at }           —— 旧协议（2026-11-23 起
//                                                    需用户决策/输入改发 collector
//                                                    通知；读侧保留兼容存量行）
// 消费面：右上角浮层（features/main/agent-chat-pop.tsx——处理中指示 + 答案
// 卡片）与编辑弹窗回答块（components/agent-answer-block.tsx）都从本模块取
// 判定，别各写一份。
import { COLLECTOR_AGENT_ALIAS } from "@/features/items/mention-targets";

/** 问答条目的 shareToUid 值（与 share.ts 的 agentShareValue 同式——轻模块
 * 不 import share.ts（重链），这里独立展开；改别名两处同步）。 */
export const AGENT_CHAT_SHARE = `agent:${COLLECTOR_AGENT_ALIAS}`;

export type AgentChatStatus = "dispatched" | "answered" | "paused";

export interface AgentChatMeta {
	status: AgentChatStatus;
	/** 答案/需要-input 说明（markdown；answered/paused 才有）。 */
	reply?: string;
	/** 写入时刻（ms）。 */
	at?: number;
	/** 派发 key（跟进查statuses用，仅 dispatched 形态带）。 */
	key?: string;
	/** 派发落点（"mac"|"local"）。 */
	where?: string;
}

/** 读条目的问答档（非 @collector 问答条目 / 脏数据一律 null——单点判定，
 * 浮层/详情块/将来别的消费面共用）。入参结构类型（卡片层 Partial 形态可用）。 */
export function agentChatOf(it: {
	shareToUid?: string | null;
	metadata?: Record<string, unknown> | null;
}): AgentChatMeta | null {
	if (it.shareToUid !== AGENT_CHAT_SHARE) return null;
	const v = it.metadata?.agentChat;
	if (!v || typeof v !== "object") return null;
	const o = v as Record<string, unknown>;
	if (o.status !== "dispatched" && o.status !== "answered" && o.status !== "paused") return null;
	return {
		status: o.status,
		...(typeof o.reply === "string" && o.reply ? { reply: o.reply } : {}),
		...(typeof o.at === "number" ? { at: o.at } : {}),
		...(typeof o.key === "string" && o.key ? { key: o.key } : {}),
		...(typeof o.where === "string" && o.where ? { where: o.where } : {}),
	};
}

/** 处理中超时（指示器退场线）：派发后这么久没回写 = 会话大概率没了——指示
 * 停闪（条目仍在收集箱，用户可追问/重派），不是无限转。 */
export const AGENT_CHAT_STALE_MS = 30 * 60_000;

/** 处理中判定（右上角指示器/编辑弹窗提示行共用）：已派发、未回写、未解决、
 * 且 30 分钟内。resolved 的 dispatched 行（agent 销账没答案）不算处理中。
 * resolved 收窄含 null（Item 行的布尔列可空——「create 必带全布尔初值」
 * 纪律之前的存量行）。 */
export function isAgentChatProcessing(it: {
	shareToUid?: string | null;
	metadata?: Record<string, unknown> | null;
	resolved?: boolean | null;
}): boolean {
	const chat = agentChatOf(it);
	if (!chat || chat.status !== "dispatched") return false;
	if (it.resolved) return false;
	if (typeof chat.at === "number" && Date.now() - chat.at > AGENT_CHAT_STALE_MS) return false;
	return true;
}

/** @collector 问答会话条目判定（2026-11-21 collector_80475ce9「像这种和
 * Collector Agent 的会话消息，要专门显示，而不是放到收集箱当中」）：
 * shareToUid 命中即算——写侧派发时就写 shareToUid（agentChat meta 是 agent
 * 回写态，可能滞后），单一判据兜 dispatched 早期行/脏数据。收集箱排除
 * （features/items/inbox 的 isOffInboxItem）与专属显示面（浮窗未读 +
 * 历史回看）共用本谓词；路由器侧 isCandidate 的 shareToUid 排除天然不含
 * 问答流量（不会被收捡）。 */
export const isAgentChatItem = (it: { shareToUid?: string | null }): boolean =>
  it.shareToUid === AGENT_CHAT_SHARE;

/** 已到的回答（answered/paused 的 reply——浮窗卡片/详情回答块共用）。 */
export function agentChatReplyOf(it: {
	shareToUid?: string | null;
	metadata?: Record<string, unknown> | null;
}): { status: "answered" | "paused"; reply: string; at?: number } | null {
	const chat = agentChatOf(it);
	if (!chat || !chat.reply) return null;
	if (chat.status !== "answered" && chat.status !== "paused") return null;
	return { status: chat.status, reply: chat.reply, ...(chat.at != null ? { at: chat.at } : {}) };
}
