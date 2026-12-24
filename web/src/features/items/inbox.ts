/**
 * 收集箱「不占位」条目类单点（2026-11-08 collector_2e22e49b）：首页未分类
 * 瀑布流（inboxPool）与三个计数/入口判定（unassignedCount / unassignedTotal
 * / inboxEntryVisible）此前各自手写同一条排除链，这次新增「转派给 Agent 的
 * 共享副本」一类时容易只补一处（tagCounts 2026-11-02 口径漂移同型事故）——
 * 收口成一个谓词，四处共用。
 *
 * 不收进收集箱的类：
 * - 通知条目（isNoticeItem）：专属入口 = 顶部通知横幅/通知中心
 * - 决策条目（isDecisionItem，2026-11-23 collector_21fe5580）：专属入口 =
 *   logo 菜单「决策」视图（cc 提问卡片，等用户点选项拍板——与通知不同
 *   体系：通知是读报告，决策是回答问题）
 * - 收件条目（isSharedInItem）：专属入口 =「发给我的」视图
 * - 已发送条目（isSentItem）：专属入口 =「已发送」视图
 * - 已撤回条目（isRecalledSentItem）：收在「已撤回」折叠分组
 * - 转派给 Agent 的共享副本（isAgentForwardedItem）：Agent 工作流，不是
 *   我的收集内容（2026-11-08 collector_2e22e49b 用户点名）
 */
import type { Item } from "@/lib/realtime";
import { isNoticeItem, isNoticeFollowUpItem } from "@/lib/notice";
import { isDecisionItem } from "@/lib/decision";
import { isAgentChatItem } from "@/lib/agent-chat";
import { isSharedInItem } from "./shared-in";
import { isAgentForwardedItem, isRecalledSentItem, isSentItem } from "./sent";
import { isProjectItem } from "./projects";

export function isOffInboxItem(it: Item): boolean {
	return (
		isNoticeItem(it) ||
		isDecisionItem(it) ||
		// 通知追问落箱条目（2026-12-13 collector_e562ce7d）：中间载体不是收集
		// 内容——routeNow 直派路由 Agent，收集箱不显示（搜索/分类/归档照常
		// 可见；MCP 默认拉取同口径滤掉，ids 点名仍可读）
		isNoticeFollowUpItem(it) ||
		isSharedInItem(it) ||
		isSentItem(it) ||
		isRecalledSentItem(it) ||
		isAgentForwardedItem(it) ||
		// @collector 问答会话消息（2026-11-21 collector_80475ce9「要专门显示，
		// 而不是放到收集箱当中」）：问答是会话流量不是收集内容——专属显示面
		// = 右上角浮窗（agent-chat-pop/agent-float：处理中指示 + 未读答案 +
		// 历史回看区）；不会丢——q 搜索/ids 点名仍可达，弹窗 AgentAnswerBlock
		// 完整回看。路由器 isCandidate 的 shareToUid 排除天然不收捡它们。
		isAgentChatItem(it) ||
		// 公共项目收集箱条目（2026-11-14 collector_12346555 多收集箱）：桶是
		// 独立收集箱——自己的推送同样移出首页（「我的收集箱」与「公共项目的
		// 收集箱」是并列关系），专属入口 = logo 菜单「公共项目」视图
		isProjectItem(it)
	);
}
