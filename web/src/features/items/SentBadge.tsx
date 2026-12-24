// ─── 「发给 X」发送徽标（2026-10-28 collector_1b50cca5 起源；2026-11-02
//     collector_0ee50335 抽公共件）───
// sky 色消息方向徽标：Send 图标 + 收件人展示名（sentRecipientOf 快照回落
// 链——__team__ →「发给全团队」、成员 →「发给 X」、快照未命中 →「已发送」
// 兜底）。原先内联在 item-card 标签行（分类/搜索/归档视图里已发送条目仍是
// 普通卡，徽标保持方向可辨认）；2026-11-02 collector_0ee50335「已隐藏条目
// 那边要挂已发送 Badge」——已发送视图的「已隐藏」折叠分组无组头、跨收件人
// 混排，SentCard 消息卡也要挂（与收件侧已隐藏分组 arrow 变体同逻辑：徽标
// 是唯一身份来源）——抽出来两处共用，样式/文案单点。
import { Send } from "lucide-react";
import { useT } from "@/i18n";
import { sentRecipientOf } from "./sent";

export function SentBadge({
	item,
	className,
}: {
	item: { shareToUid?: string | null };
	className?: string;
}) {
	const { t } = useT();
	const rc = sentRecipientOf(item);
	return (
		<span
			title={t("card.sentBadge.title")}
			className={
				className ??
				"inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 py-0.5 pl-1.5 pr-2 text-[11px] leading-4 text-sky-600 dark:text-sky-400"
			}
		>
			<Send className="size-3.5 shrink-0" />
			{rc.team
				? t("card.sentBadge.team")
				: rc.name
					? t("card.sentBadge.to", { name: rc.name })
					: t("card.sentBadge.plain")}
		</span>
	);
}
