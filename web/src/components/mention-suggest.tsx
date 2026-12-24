import { useEffect, useState } from "react";
import { useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { activeMentionOf, applyMentionPick } from "@/lib/quick-mention";
import { filterMentionCandidates } from "@/features/items/mention-targets";
import { MentionIcon } from "./mention-icon";
import { useT } from "@/i18n";

/** 最多展示候选数（超出显示 +N；个人团队名单小，6 个一屏内可点完）。 */
const MAX = 6;

/**
 * 输入框下方 @提及建议行（2026-10-26 collector_9WgJbzv「@输入时，根据前缀
 * 自动提示，快速选择」）：光标紧跟在 @+前缀后（含刚敲 @）时，按前缀过滤
 * 名单（team + Agent + 成员，mention-targets 镜像）列出候选 chip——点击
 * 补全（@前缀 → @token␣，quick-mention 的 applyMentionPick）。唤起/收口
 * 口径在 quick-mention 的 plugin state（纯打字才唤起，回填/光标移动不弹）。
 * ⚠️ chip 必须 `onPointerDown preventDefault`（同分类 chip/清空按钮纪律）：
 * 阻止焦点转移——编辑器焦点保持、IME 不收（Android 非手势链 focus 拉不起
 * 键盘）。无候选不渲染（高度自适应自然收放，同 hint bar 家族）。
 * 回车补全（2026-10-28 collector_b2b7cdfc「提前高亮，然后回车补全」）：
 * 首候选即 Enter 落点（quick-mention 的 mentionEnterPick 同一排序），chip
 * 上标 ⏎ 提示可发现性。
 */
export function MentionSuggestBar({ editor }: { editor: Editor | null }) {
	const { t } = useT();
	const active = useEditorState({
		editor,
		selector: ({ editor: e }) => (e && e.view ? activeMentionOf(e.state) : null),
	});
	useMentionRefresh(!!active);
	if (!active) return null;
	// 过滤/排序单点 filterMentionCandidates（与回车补全/提前高亮同口径）：
	// 完整匹配排最前（输入完想收口时它就在手边），其余按名单默认序
	//（team → Agent → 成员）
	const all = filterMentionCandidates(active.text);
	if (!all.length) return null;
	const list = all.slice(0, MAX);
	const rest = all.length - list.length;
	return (
		<div className="flex flex-wrap items-center gap-1 px-1 text-[11px] leading-4 text-muted-foreground">
			{list.map((c, i) => (
				<button
					key={c.kind + ":" + c.token}
					type="button"
					aria-label={"@" + c.token}
					onPointerDown={(e) => e.preventDefault()}
					onClick={() => editor && applyMentionPick(editor, c.token)}
					className="flex shrink-0 items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-foreground transition-colors hover:bg-muted active:bg-muted"
				>
					<MentionIcon candidate={c} className="size-3.5" />
					{/* 主文本：Agent 直接显示名（2026-10-28 collector_b2b7cdfc——别名是
					    技术 id，对人无意义）；成员 = 展示名（2026-10-28 collector_352e5a51
					    「改成头像 + 展示名」——不再 @token+显示名双显，token 与显示名同形
					    （feng/feng）时一行里显示两遍；旧镜像无展示名回落 @token 形态）；
					    team 保持 @team 哨兵 */}
					{c.kind === "member" ? (
						<span>{c.name || "@" + c.token}</span>
					) : c.kind === "agent" && c.name ? (
						<span>{c.name}</span>
					) : c.kind === "project" && !c.create && c.name ? (
						// 既有项目显目录名（同 Agent 显显示名口径）；新建形态显
						// @name+ 原样——插进正文长这样，所见即所得
						<span>{c.name}</span>
					) : (
						<span>@{c.token}</span>
					)}
					{c.kind === "team" && (
						<span className="text-muted-foreground">{t("ed.hint.mentionTeamName")}</span>
					)}
					{/* 团队共享 Agent 副文案（2026-11-03 collector_9ba8eb90「要有
					    提示」）：与私有 Agent 的区别一眼可见——任务派到团队共享
					    通道，不是自己的服务器 */}
					{c.kind === "agent" && c.team && (
						<span className="text-muted-foreground">{t("ed.hint.mentionTeamAgent")}</span>
					)}
					{/* 内置 Collector 问答 Agent 副文案（2026-11-04
					    collector_87ecdde3）：@collector 是查收集库/下指令的问答
					    通道，不是派活——答案在右上角浮窗展示 */}
					{c.kind === "agent" && c.collector && (
						<span className="text-muted-foreground">{t("ed.hint.mentionCollector")}</span>
					)}
					{/* 内置 @mac 直派副文案（2026-11-04 collector_162a93ca）：定向
					    Mac 本机、在 ~/.p/projects/ 根下自建新项目实现 */}
					{c.kind === "agent" && c.mac && (
						<span className="text-muted-foreground">{t("ed.hint.mentionMac")}</span>
					)}
					{/* 本地项目副文案（2026-11-04 collector_f0874721）：既有项目
					    「Mac 本地项目」/ 新建形态「新建本地项目」 */}
					{c.kind === "project" && !c.create && (
						<span className="text-muted-foreground">{t("ed.hint.mentionProject")}</span>
					)}
					{c.kind === "project" && c.create && (
						<span className="text-muted-foreground">{t("ed.hint.mentionProjectNew")}</span>
					)}
					{i === 0 && <span className="text-muted-foreground/60">⏎</span>}
				</button>
			))}
			{rest > 0 && <span className="px-1 opacity-60">+{rest}</span>}
		</div>
	);
}

export function useMentionRefresh(activeOn: boolean) {
	// 项目名镜像保鲜 bump（2026-11-04 collector_f0874721）：refreshLocalProjects
	// 写镜像后组件不感知（mentionCandidates 是同步读镜像的纯函数）——落地即
	// bump 强制重渲染，首次 @ 的下一拍就出项目候选
	const [, setProjTick] = useState(0);
	// 镜像保鲜（2026-10-28 collector_352e5a51）：展示名/头像/uid 全来自
	// localStorage 成员镜像，@ 选择器之外没有常驻刷新点——建议条唤起时后台
	// 拉一次成员表（fetchMembersData 5min TTL 门内零网络；动态 import 防
	// share.ts 的静态依赖边进编辑器 chunk），旧镜像（缺 uid/旧显示名）下个
	// 候选帧自然换新。本地项目名镜像同款（60s TTL 门内零 invoke——性能红线）
	useEffect(() => {
		if (!activeOn) return;
		void import("@/features/items/share")
			.then((m) => m.fetchMembersData())
			.then(() => setProjTick((x) => x + 1))
			.catch(() => {});
		void import("@/lib/local-projects")
			.then((m) => m.refreshLocalProjects())
			.then(() => setProjTick((x) => x + 1))
			.catch(() => {});
	}, [activeOn]);
}
