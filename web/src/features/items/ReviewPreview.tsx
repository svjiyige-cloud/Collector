// ─── 待阅条目·查看为主的预览（2026-11-08 collector_ade724fd「待阅里边的
//     那些条目大多数时候不需要编辑，点击直接查看预览即可。另外，在预览弹窗
//     要能方便的查看对应的备注」）───
// 待阅卡片（桌面 ReviewZone / 移动 AgentBanner 待阅 tab，renderReviewCard
// 的 onOpen 覆写）点开不再进编辑器：主体阅读物是 agent 的交付备注，编辑是
// 预览里的显式动作（AgentPreview / SentPreview 同款查看为主语义）。形态走
// ViewerDialog 三段式查看壳：
//   - 头部 BookOpenCheck sky（与待阅分区标题同语义色）+ 标题 + 来源/时间；
//   - 正文 = **AI 备注块置顶**（待阅的存在理由就是读报告——块内 md 全文
//     直出不限高、复制/删除图标常驻右上、写备注会话 id 行收底），条目原文
//     跟在其后（卡片边界分隔）；
//   - 底部动作条：交互按钮（复制原文 + 待阅态「标记已完成」）成组一行放
//     上方，最底行 = 下一步指示输入框（AI 聊天形态，发送钮内嵌——2026-11-20
//     collector_8d5fae68；旧形态复制钮孤零零挂底栏左下角）。
// 归属由 Main 按 id live 现查并兜底关闭（条目删除/退出待阅随数据消失），
// 条目上的备注徽标只读 AI 备注，查看原文、指示历史和续做走本预览。
import { useEffect, useMemo, useRef } from "react";
import { BookOpenCheck, Trash2 } from "lucide-react";
import { CopyButton } from "@/components/card-blocks";
import { ReportBody } from "@/components/report-details";
import { ViewerDialog } from "@/components/viewer-dialog";
import { AiNoteTimeline, aiNoteCopyText, aiNoteOf } from "@/components/ai-note-block";
import {
	ReviewContinueComposer,
	useReviewContinue,
} from "@/components/review-continue-ui";
import { NoticeIdInline } from "@/features/notice/notice-actions";
import { registerFabViewer } from "@/lib/fab-viewer";
import { removeAiNote } from "./actions";
import { noticeFollowUpOf } from "@/lib/review-follow-up";
import { ReviewFollowUp } from "./ReviewFollowUp";
import { ReviewQuoteAction } from "./ReviewQuoteAction";
import { ReviewActionFooter } from "./review-action-footer";
import { reportTitle, formatDate, shortenSource } from "@/lib/cards";
import { useT } from "@/i18n";
import type { Item } from "@/lib/realtime";

export function ReviewPreview({
	item,
	onClose,
}: {
	item: Item;
	/** （2026-11-14 collector_8bd753cb：待阅弹窗去掉「编辑」钮——只读阅读面，
	 *  要改走卡片/编辑器入口；onEdit 签名保留在调用方但这里不再消费） */
	onClose: () => void;
}) {
	const { t, locale } = useT();
	// 查看类弹窗 FAB 提层注册（fab-viewer，AgentPreview 同款）：挂载即开、
	// 卸载即关；keep = 点 FAB 开快录不关本预览，sheet 叠上收起回来继续读
	useEffect(() => registerFabViewer("review-preview", onClose, { keep: true }), [onClose]);
	// 纯 task list / 纯列表条目 cardTitle 让位——头部回落「无标题内容」
	//（RemindDueHost 同款兜底），列表本体在正文区渲染
	const followUp = useMemo(() => noticeFollowUpOf(item), [item]);
	const title = reportTitle(followUp ? { title: followUp.topic, body: "" } : item).trim() || t("actions.untitled");
	const src = followUp ? t(followUp.reply ? "actions.review.sourceReply" : "actions.review.sourceAsk")
		: item.source ? shortenSource(item.source) : "";
	const bodyRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const when = formatDate(item.createdAt, locale);
	// 标题下的元信息行带上**条目 id + 复制**（2026-11-14 collector_18b58ed9
	// 「待阅弹窗里标题下边放一个条目 id，方便我 copy」）：从待阅读完报告常要
	// 拿着 id 去会话/Agent 侧定位，此前只能去卡片 meta 浮窗找。
	const meta = (
		<span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
			<span>{[src, when].filter(Boolean).join(" · ")}</span>
			<NoticeIdInline id={item.id} />
		</span>
	);
	const note = aiNoteOf(item);
	// 待阅「下一步行动」（2026-11-14 collector_4e254862「待阅这边的下一步行动
	// 怎么没了？我还有新指令派回原会话」）：此前只有 StickyNote 徽标弹窗带
	// 继续入口，全文预览里读完备注想续做却无处可写——这里补同一套（输入框
	// + 继续，项目推不出则整块不出）。成功派发后退阅态由派发链路自己收，
	// 预览随 onClose 关闭。
	const cont = useReviewContinue(item, onClose);
	return (
		<ViewerDialog
			icon={BookOpenCheck}
			iconCls="text-sky-600 dark:text-sky-400"
			title={title}
			meta={meta}
			onClose={onClose}
			footer={
				/* 2026-11-20 collector_8d5fae68 用户定案：原文复制/标记已完成
				   不再分居底栏两端（复制钮孤零零挂左下角），成组放输入框上方
				   一行；最底行只留下一步指示输入框。2026-11-22 抽成共用
				   共用的 ReviewActionFooter（用户定案「统一起来嘛，抽出来复用」）。 */
				<ReviewActionFooter
					item={item}
					onDone={onClose}
					composer={cont.project && <ReviewContinueComposer cont={cont} inputRef={inputRef} />}
				/>
			}
		>
			<div className="relative">
				<div ref={bodyRef} className="select-text">
					{/* AI 备注块置顶（本预览的存在理由）：md 全文直出（查看场景不限高，
					    弹窗壳整体可滚）+ 复制/删除图标常驻块头右上（弹窗场景无 hover
					    可言，触屏/指针同权）+ 写备注会话 id 行收底。删除走 removeAiNote
					    （自带 undo toast）；删完条目退出待阅，Main 宿主随数据关预览 */}
					{note && (
						<section aria-label={t("ed.aiNote.title")} className="rounded-2xl bg-muted/50 p-3.5">
							<AiNoteTimeline item={item} actions={
								<div className="flex shrink-0 items-center gap-0.5">
									<CopyButton
										label={t("ed.aiNote.copy")}
										title={t("ed.aiNote.copy")}
										onCopy={() => navigator.clipboard.writeText(aiNoteCopyText(item))}
										iconClass="size-3.5"
										className="rounded-md p-1.5 text-muted-foreground/70 hover:bg-muted hover:text-foreground"
									/>
									<button
										type="button"
										aria-label={t("ed.aiNote.deleteAria")}
										title={t("ed.aiNote.deleteAria")}
										onClick={() => removeAiNote(item)}
										className="outline-hidden rounded-md p-1.5 text-muted-foreground/70 hover:bg-muted hover:text-foreground"
									>
										<Trash2 className="size-3.5" />
									</button>
								</div>
							} />
						</section>
					)}
					{/* 条目原文（用户的原始记录）：有备注时跟在卡片之后；纯
					    task list / 图片正文由 ViewerBody 的 md 渲染照常承载 */}
					{(item.body ?? "").trim() && (
						<div className={note ? "mt-4" : ""}>
							{followUp ? <ReviewFollowUp followUp={followUp} /> : <ReportBody text={item.body ?? ""} />}
						</div>
					)}
				</div>
				{cont.project && <ReviewQuoteAction bodyRef={bodyRef} onQuote={text => {
					cont.setQuote(text);
					inputRef.current?.focus({ preventScroll: true });
				}} />}
			</div>
		</ViewerDialog>
	);
}
