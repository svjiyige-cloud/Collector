// ─── Agent 写入徽标（2026-10-13 用户需求「Agent 写的条目必须加以标识」）───
// 机器写与人记一眼可辨；title 带具体来源名（agent 自报名/项目名）。
//
// 2026-10-28 抽成共用件：卡片标签行与编辑弹窗此前各写一份，形态/口径必须
// 同源（isAgentSource：非人写渠道封闭集合的 source 一律算 agent 写，见
// lib/cards.ts）。判定在组件内部，调用方传原始 source 即可（空值不渲染）。
//
// 2026-11-08 collector_7e90104b labeled 文字形态：**收件侧**（别人收到我方
// Agent 代发的消息）只靠 20px muted 小圆标远不够醒目——用户实锤「对方一看
// 就要知道是 Agent 代发的！只在元数据里算怎么回事？对方还以为是我发的！」
// 收件场景渲染 Bot + 「Agent 代发」文字胶囊（violet 身份语义族，与「来自 X」
// 同族不同物）；自己库里的 agent 条目保持小圆标（自己库里 agent 写是常态，
// 满屏文字胶囊反而是噪音）。
import { Bot } from "lucide-react";
import { agentSourceName, isAgentSource } from "@/lib/cards";
import { useT } from "@/i18n";

export function AgentBadge({
	source,
	className = "",
	labeled = false,
	compact = false,
}: {
	source?: string | null;
	/** 追加类（各处间距/尺寸微调；基础形态不变）。 */
	className?: string;
	/** 文字胶囊形态（收件侧的 agent 代发消息——见文件头 2026-11-08 注释）。 */
	labeled?: boolean;
	/** 紧凑图标形态（2026-11-21 collector_d06e457c「精简代发徽标，和元信息
	 *  图标放一起」）：发送预览头部的精简位——文字胶囊 ~85px 在窄屏标题行
	 *  把标题挤坏，精简成 violet 纯图标（size-4 容器对齐 MetaInfoSpot 的 ⓘ，
	 *  无边框无底色），全称进 title；violet 身份语义族不丢。 */
	compact?: boolean;
}) {
	const { t } = useT();
	if (!isAgentSource(source)) return null;
	const name = agentSourceName(source);
	if (compact) {
		return (
			<span
				title={name ? t("card.agentSentFrom", { name }) : t("card.agentSent")}
				className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full text-violet-600 dark:text-violet-400 ${className}`}
			>
				<Bot className="size-3" />
			</span>
		);
	}
	if (labeled) {
		return (
			<span
				title={name ? t("card.agentSentFrom", { name }) : t("card.agentSent")}
				className={`inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 py-0.5 pr-2 pl-1.5 text-[11px] leading-4 text-violet-600 dark:text-violet-400 ${className}`}
			>
				<Bot className="size-3 shrink-0" />
				{t("card.agentSent")}
			</span>
		);
	}
	return (
		<span
			title={name ? t("card.agent.from", { name }) : t("card.agent")}
			className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted/40 text-muted-foreground/70 ${className}`}
		>
			<Bot className="size-3" />
		</span>
	);
}
