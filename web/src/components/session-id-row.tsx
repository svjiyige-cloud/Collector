// ─── 会话 id 行（2026-11-05 collector_d58fe23b 用户需求「条目被 Agent 领取
//     处理了，就要能看到是哪个 Claude Code 会话处理的」）───
// 从 ai-note-block 的 NoteSidRow 泛化出来的共用行：等宽字体截断展示 +
// 复制按钮（CopyButton 绿勾反馈）——复制去 CCHive 检索直达会话。
// 两种数据源：
//   - metadata.claimSid：领取/处理会话（MCP claim/add/resolve 落档，resolve
//     后保留——heldBy 是瞬时互斥锁终态即清，这个是「谁处理过」的持久留档）；
//   - metadata.noteSid：写 AI 备注的会话（2026-11-02 collector_184543b8 起，
//     原本只在备注弹窗底部，现泛化共用）。
// 无值不渲染（存量行没有就整行消失，不占位）。
import { useRef } from "react";
import { CopyButton } from "@/components/card-blocks";
import { useT } from "@/i18n";

/** 会话 id 行（展示 + 复制；sid 空不渲染）。 */
export function SessionIdRow({
	sid,
	label,
	copyTitle,
}: {
	sid: string | null | undefined;
	label: string;
	copyTitle: string;
}) {
	const { t } = useT();
	const textRef = useRef<HTMLSpanElement>(null);
	if (!sid) return null;
	return (
		/* 复制钮紧贴 id 右侧（2026-11-14 用户定案「要紧跟 id 右侧，留一点点
		   间距」）：原 justify-between 把钮推到行尾，离 id 一大截。改为常规
		   flex + 小间距；span 仍 min-w-0/truncate，长 id 挤压时先截断文本，
		   按钮 shrink-0 不会被挤出。 */
		<div className="flex w-full min-w-0 items-center gap-1.5">
			<span
				ref={textRef}
				/* title 只在**真的被截断**时挂（2026-11-14 collector_86f48c5e 用户
				   原话「没省略就不要加 title」）：此前恒挂 sid，悬停弹出与屏上可见
				   内容一模一样的提示，纯噪音。悬停那刻量 scrollWidth/clientWidth
				   再决定，零布局开销、窗口变宽变窄自动跟随。 */
				onPointerEnter={() => {
					const el = textRef.current;
					if (el) el.title = el.scrollWidth > el.clientWidth + 1 ? sid : "";
				}}
				className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/70"
			>
				{label}
			</span>
			<CopyButton
				label={t("common.copy")}
				title={copyTitle}
				onCopy={() => navigator.clipboard.writeText(sid)}
				/* 与左侧 11px 等宽字体同量级（2026-11-14 用户「复制按钮有点大，
				   适配左侧 id 大小」）：图标 3.5→3、内边距 1.5→1 */
				iconClass="size-3"
				className="rounded p-1 text-muted-foreground/70 hover:bg-muted hover:text-foreground"
			/>
		</div>
	);
}

/** 读条目的领取/处理会话 id（metadata.claimSid，MCP 2026-11-05 起落档；
 *  旧条目无此键 → null，行不渲染）。 */
export function claimSidOf(it: { metadata?: unknown }): string | null {
	const v = (it.metadata as { claimSid?: unknown } | null | undefined)?.claimSid;
	return typeof v === "string" && v ? v : null;
}

/** 条目的处理会话行（claimSid 空不渲染）——条目详情 / Agent 预览底部。 */
export function ClaimSessionRow({ item }: { item: { metadata?: unknown } }) {
	const { t } = useT();
	return (
		<SessionIdRow
			sid={claimSidOf(item)}
			label={t("ed.session.claim", { sid: claimSidOf(item) ?? "" })}
			copyTitle={t("ed.session.claimTitle")}
		/>
	);
}
