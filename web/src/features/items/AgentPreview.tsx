// ─── Agent 写入条目·查看为主的预览（2026-10-29 collector_ebd2b30f「如果是
//     Agent 写的条目，那点开就以预览为主，而不是编辑」）───
// Agent 写的条目（lib/cards 的 isAgentSource——agent: 前缀 / mcp / 裸自报名）
// 点开不默认进编辑器：内容主体是 agent 的报告/交付/通知（md），点开是想读
// 不是想改——2026-11-08 collector_4157c11b 用户定案「Agent 写的条目不需要
// 编辑」：底部**不再提供编辑入口**（预览即终态；正文由 agent 维护，人改会
// 破坏报告/交付语义）。形态走 ViewerDialog 三段式查看壳（collector_43ddd685
// 「类似的都像那个靠齐」）：Bot 图标 + 标题 + 来源/时间 meta 小字、正文
// 15px md（ISO 时刻本地化随 vendor md-normalize 零配置生效）。
// 通知条目（routerAlert，source 同为 agent 写）点开一样进本预览；通知横幅/
// 中心自己的单条直达弹窗不受影响。
// 底部「标记已完成」（2026-10-30 collector_66cf36f8 用户需求「Agent 条目
// 预览弹窗那边，底部可以加上标记已完成的功能」）：ai-note 弹窗的
// ReviewDoneButton 同款（读报告与销账同一动作收口）——agent 条目主体是
// 未解决在途，includeUnresolved 走
// resolveAsReviewed 读完直接销账；待阅态沿用现成分支；已解决已阅
// 不渲染（按钮位不常驻噪音）。⚠️ 发送物例外（2026-11-02 collector_ed28a1c8
// 「我自己发的，标已完成干啥」）：agent 代发/写给别人的条目（isSentItem，
// openItem 的 isAgentSource 分流先于 sent 编辑路径，这类条目点开同样进本
// 预览）没有完成语义——ReviewDoneButton 内部单点收口不渲染，通知条目
// （routerAlert，无 shareToUid）销账钮保留。
import { useEffect } from "react";
import { Bot, Undo2 } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { CopyButton } from "@/components/card-blocks";
import { ReportBody } from "@/components/report-details";
import { ViewerDialog } from "@/components/viewer-dialog";
import { AiNoteTimeline, aiNoteOf, ReviewDoneButton } from "@/components/ai-note-block";
import { ClaimSessionRow } from "@/components/session-id-row";
import { registerFabViewer } from "@/lib/fab-viewer";
import { agentSourceName, cardTitle, formatDate } from "@/lib/cards";
import { modPrefix } from "@/lib/platform";
import { useT } from "@/i18n";
import { recallShare } from "./share";
import { copyItem } from "./copy";
import { isSentItem } from "./sent";
import { ShareDiffBlock, diffBaseOf } from "./share-update";
import { SchedulePanel } from "./schedule-panel";
// 配对原话引用块（collector_63987ff1）：任务由用户手写条目派生时预览顶部带
import { ScheduleOriginQuote } from "./ScheduleTaskCard";
import type { Item } from "@/lib/realtime";

export function AgentPreview({
	item,
	origin,
	onClose,
}: {
	item: Item;
	/** 配对定时任务的来源条目（2026-11-10 collector_63987ff1「整合到一张卡片
	 *  上显示」）：任务行 metadata.scheduleOrigin 指向的用户原话条目，由宿主
	 *  （Main 持全量池）查好传入——非空时正文顶部出「我的原话」引用块（点开
	 *  可编辑原条目）；不传 = 普通预览零变化。 */
	origin?: Item | null;
	/** 关闭预览（onEdit 已退役：Agent 条目不需要编辑，2026-11-08
	 *  collector_4157c11b）。 */
	onClose: () => void;
}) {
	const { t, locale } = useT();
	// 查看类弹窗 FAB 提层注册（fab-viewer，collector_a68efd75「边看边记」）：
	// 挂载即开、卸载即关；keep = 点 FAB 开快录不关本预览，sheet 叠上（z-70）
	// 收起回来继续读
	useEffect(() => registerFabViewer("agent-preview", onClose, { keep: true }), [onClose]);
	const name = agentSourceName(item.source);
	// 纯 task list / 纯列表条目 cardTitle 让位（列表本体是主体）——头部回落
	// 「Agent 写入」标签保住标题行语义
	const title = cardTitle(item) || t("card.agent");
	const when = formatDate(item.createdAt, locale);
	// 发送物形态（2026-11-02 collector_a656f14d「这个预览弹窗那边也要支持
	// 复制、撤回，用图标按钮放到弹窗左下角吧。撤回、复制，按这样的顺序
	// 排放」）：agent 代发的发送物（isSentItem——openItem 的 isAgentSource
	// 分流先于 sent 路径，这类条目点开进本预览）补消息操作——左下角
	// [撤回 | 复制]（与 SentPreview 底部同批统一），销账保持右侧（Agent
	// 条目不提供编辑入口，2026-11-08 collector_4157c11b）。
	// 2026-11-08 collector_80f3b47d 纠正：撤回恢复。
	const sent = isSentItem(item);
	// 发送物 diff（同批）：发送方视角核对「上次改动」
	const diffBase = sent ? diffBaseOf(item, null) : null;
	// 头部 meta：发送物口径明示「Agent 代发」（2026-11-08 collector_e3ec8d50
	// ——点开已发送里的 agent 消息，此前写「Agent 写入」，没有「代我发出去」
	// 的语义；非发送物保持「Agent 写入」）
	const metaLead = sent
		? name
			? t("card.agentSentFrom", { name })
			: t("card.agentSent")
		: name
			? t("meta.agent.from", { name })
			: t("card.agent");
	return (
		<ViewerDialog
			icon={Bot}
			title={title}
			meta={`${metaLead}${when ? ` · ${when}` : ""}`}
			onClose={onClose}
			footer={
				<div className="flex min-w-0 flex-1 flex-col gap-2">
					<div className="flex w-full items-center justify-end gap-2">
						{/* 撤回（左组第一位）：recallShare 内置确认弹窗，确认通过才
						    撤回 + 关预览（SentPreview 同款） */}
						{sent && (
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={t("ed.share.recall")}
								title={t("ed.share.recall")}
								onClick={() => {
									void recallShare(item).then((ok) => {
										if (ok) onClose();
									});
								}}
							>
								<Undo2 className="size-4" />
							</Button>
						)}
						{/* 复制（左组第二位；mr-auto 把右组推到最右）——CopyButton
						    绿勾反馈 + ⌘/Ctrl 带标签语义，与消息卡/预览同口径 */}
						{sent && (
							<CopyButton
								onCopy={(m) => copyItem(item, m)}
								label={t("common.copy")}
								title={t("card.copy.title", { mod: modPrefix })}
								iconClass="size-4"
								className="mr-auto size-8 justify-center rounded-lg transition-colors hover:bg-muted"
							/>
						)}
						{/* 编辑入口已退役（2026-11-08 collector_4157c11b「Agent
						    写的条目不需要编辑」）——预览右侧只留销账动作 */}
						{/* 未完成态主操作（销账）：点完关弹窗（ai-note 弹窗 onDone 同款） */}
						<ReviewDoneButton item={item} includeUnresolved onDone={onClose} />
					</div>
					{/* 处理会话行（2026-11-05 collector_d58fe23b）：agent 条目多由
					    MCP 新建即领取（add_items claim:true 落 claimSid）——底部
					    附完整 CC 会话 id + 复制（CCHive 检索直达）；无值整行不渲染 */}
					<ClaimSessionRow item={item} />
				</div>
			}
		>
			{/* 定时/循环任务专属信息面（2026-11-07 collector_1e3c5c3d/OlyHrU3F）：
			    下次执行、循环、调控（立即执行/调周期/改时间/停用启用）、执行历史
			    与每轮报告——非定时任务条目整块零渲染（scheduleOf 判据） */}
			<SchedulePanel item={item} />
			{/* 配对原话引用块（collector_63987ff1）：任务由我手写的条目派生——
			    预览里也带「我的原话」，点开原条目可编辑（卡片整合卡同款） */}
			{origin && <ScheduleOriginQuote origin={origin} className="mb-4" />}
			{aiNoteOf(item) && (
				<section aria-label={t("ed.aiNote.title")} className="mb-4 rounded-2xl border border-border/60 bg-muted/40 p-3.5">
					<AiNoteTimeline item={item} />
				</section>
			)}
			<ReportBody text={item.body ?? ""} />
			{diffBase && <ShareDiffBlock base={diffBase} item={item} />}
		</ViewerDialog>
	);
}
