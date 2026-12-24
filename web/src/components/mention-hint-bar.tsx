import { useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { Bot, FolderGit2, UserRound } from "lucide-react";
import { selfMentions, unmatchedMentions, teamAgentMentioned, collectorMentioned, macMentioned, projectMentionOf } from "@/lib/quick-mention";
import { useT } from "@/i18n";

/**
 * 输入框下方 @提及提示行（2026-10-25 collector_84c68653「对应的 xxx 都不是
 * 团队成员/Agent，怎么能直接高亮？」）：高亮只认已知对象（quick-mention
 * 校验），未匹配的 @token 在此提示 + @ 自己点名解释。
 *
 * 2026-11-01 三轮起 @ 的 agent 只认**自己的私有 Agent**（用户定案「没有配置
 * 的用户，就不允许 @agent 了嘛」）——「新建全局 Agent 别名」（admin 的
 * agentTargets 表）动作已撤：@ 名单不再消费全局别名，新建了也不匹配（假
 * 引导）；要 @ Agent 去设置 → Agent 接入 → 私有 Agent 服务器 配置自己的。
 * 2026-11-03 collector_9ba8eb90：团队共享 Agent（owner 开关开时 @team-agent
 * 有效）命中时正向提示「保存即派活」——成员要知道这个 @ 会发生什么。
 */
export function MentionHintBar({ editor, warningsOnly = false }: { editor: Editor | null; warningsOnly?: boolean }) {
	const { t } = useT();
	const scan = useEditorState({
		editor,
		selector: ({ editor: e }) =>
			e && e.view
				? { self: selfMentions(e.state), unknown: unmatchedMentions(e.state), team: !warningsOnly && teamAgentMentioned(e.state), collector: !warningsOnly && collectorMentioned(e.state), mac: !warningsOnly && macMentioned(e.state), proj: warningsOnly ? null : projectMentionOf(e.state) }
				: { self: [], unknown: [], team: false, collector: false, mac: false, proj: null },
	});
	// @ 自己点名提示（2026-10-28 collector_ff833ffe 用户定稿「@ 自己就提示
	// 一下忽略」）：命中自己的 token 不高亮不发送，在此解释——无动作按钮
	if (!scan || (!scan.self.length && !scan.unknown.length && !scan.team && !scan.collector && !scan.mac && !scan.proj)) return null;
	const tok = scan.unknown[0];
	return (
		<div className="flex flex-col px-1 text-[11px] leading-4 text-muted-foreground">
			{scan.team && (
				<div className="flex items-center gap-1.5">
					<Bot className="size-3 shrink-0 text-primary/70" />
					<span>{t("ed.hint.mentionTeamAgentLine")}</span>
				</div>
			)}
			{/* @collector 正向提示（2026-11-04 collector_87ecdde3）：问答不是派活
			    ——保存即提问，后台处理后答案在右上角浮窗展示 */}
			{scan.collector && (
				<div className="flex items-center gap-1.5">
					<Bot className="size-3 shrink-0 text-primary/70" />
					<span>{t("ed.hint.mentionCollectorLine")}</span>
				</div>
			)}
			{/* @mac 正向提示（2026-11-04 collector_162a93ca）：保存即定向投
			    Mac 本机，在 ~/.p/projects/ 根下自建新项目会话实现 */}
			{scan.mac && (
				<div className="flex items-center gap-1.5">
					<Bot className="size-3 shrink-0 text-primary/70" />
					<span>{t("ed.hint.mentionMacLine")}</span>
				</div>
			)}
			{/* @<项目名>/@<name>+ 正向提示（2026-11-04 collector_f0874721）：
			    保存即定向投 Mac 本机对应项目目录（新建形态 = 根下自建子目录；
			    裸 @+ 与 @mac 同义——走 @mac 文案，别显示「新建项目 mac」误导句） */}
			{scan.proj && (
				<div className="flex items-center gap-1.5">
					<FolderGit2 className="size-3 shrink-0 text-primary/70" />
					<span>
						{scan.proj.generic
							? t("ed.hint.mentionMacLine")
							: scan.proj.create
								? t("ed.hint.mentionProjectNewLine", { name: scan.proj.name })
								: t("ed.hint.mentionProjectLine", { name: scan.proj.name })}
					</span>
				</div>
			)}
			{scan.self.length > 0 && (
				<div className="flex items-center gap-1.5">
					<UserRound className="size-3 shrink-0 text-muted-foreground/70" />
					<span>
						{t("ed.hint.mentionSelf", { name: scan.self[0]! })}
						{scan.self.length > 1 && (
							<span className="opacity-60">{t("ed.hint.mentionMore", { n: scan.self.length - 1 })}</span>
						)}
					</span>
				</div>
			)}
			{tok && (
				<div className="flex items-center gap-1.5">
					<Bot className="size-3 shrink-0 text-muted-foreground/70" />
					<span>
						{t("ed.hint.mentionUnknown", { name: tok })}
						{scan.unknown.length > 1 && (
							<span className="opacity-60">{t("ed.hint.mentionMore", { n: scan.unknown.length - 1 })}</span>
						)}
						<span className="opacity-60"> · {t("ed.hint.mentionPvAgentHint")}</span>
					</span>
				</div>
			)}
		</div>
	);
}
