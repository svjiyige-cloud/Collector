// ─── 收件预览·对话入口行（2026-11-11 拆自 SharedPreview.tsx——行数守卫
//     553 超限，拆出后两入口合并单点）───
// 「回复自 X」（2026-10-30 collector_10904915：对方这条是对哪条消息的回复
// ——收件侧同样要能看出，点击铺开整段对话）与「查看整段对话」
// （2026-11-11 collector_5aee1568「有回复的点开就要显示对话记录」：链根行
// 本条不是回复，replyTo 入口不渲染，此前没有任何对话入口——链上 >1 条就
// 补一键跳转）是同一形态的两个入口：同按钮皮、同点击行为
// （openShareThread 铺开整段对话），差别只在图标与文案——正文区按 replyTo
// 有无二选一渲染。
import { CornerUpLeft, MessagesSquare } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useT } from "@/i18n";
import { openShareThread } from "./share-thread";

const BTN_CLS =
	"mb-3 flex w-full items-start gap-1.5 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-left text-xs leading-relaxed text-muted-foreground transition-colors hover:bg-muted";

function EntryButton({
	icon: Icon,
	prefix,
	value,
	itemId,
	anchorId,
}: {
	icon: LucideIcon;
	prefix: string;
	value: string;
	itemId: string;
	/** 显式定位锚（2026-11-25 collector_b5414b59「点绿色的消息条直接进入
	 *  整个对话并定位到对应的消息」）：弹窗打开直接滚到这条；缺省锚 =
	 *  itemId 本身。 */
	anchorId?: string;
}) {
	return (
		<button type="button" onClick={() => openShareThread(itemId, anchorId)} className={BTN_CLS}>
			<Icon className="mt-0.5 size-3.5 shrink-0" />
			<span className="min-w-0 break-words">
				<span className="opacity-70">{prefix}</span>
				<span className="ml-1 text-foreground/80">{value}</span>
			</span>
		</button>
	);
}

/** 「回复自 X」入口：这条消息是对哪条的回复（target = 回复目标标签）。
 *  anchorId = 被引用那条的 id——点入口想看的就是那条的上下文（
 *  collector_b5414b59 定位到对应消息，缺省回落锚 = 本条自身）。 */
export function ReplyEntryButton({
	itemId,
	target,
	anchorId,
}: {
	itemId: string;
	target: string;
	anchorId?: string;
}) {
	const { t } = useT();
	return (
		<EntryButton
			icon={CornerUpLeft}
			prefix={t("main.thread.replyTo")}
			value={target}
			itemId={itemId}
			anchorId={anchorId}
		/>
	);
}

/** 「查看整段对话」入口：链根行的对话入口（count = 链上可见总条数）。 */
export function ThreadFullEntryButton({ itemId, count }: { itemId: string; count: number }) {
	const { t } = useT();
	return (
		<EntryButton
			icon={MessagesSquare}
			prefix={t("main.thread.viewFull")}
			value={t("main.thread.count", { n: count })}
			itemId={itemId}
		/>
	);
}
