import { tCurrent } from "@unified-service/i18n";
// ─── @提及 高亮装饰（2026-10-25 collector_a15d91d4，从 quick-extensions 拆出
//     ——行数守卫；纯装饰方案与语义见 QuickTag 注释）───
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { maskQuoted } from "@/lib/quick-parse";
import { maskInlineCode } from "@/lib/text-mask";
import {
	buildMentionTargets,
	filterMentionCandidates,
	mentionSelfTokens,
	resetMentionListCache,
	MENTION_SCAN,
	TEAM_AGENT_ALIAS,
	COLLECTOR_AGENT_ALIAS,
	MAC_AGENT_ALIAS,
	localProjectMentionsEnabled,
	classifyMentions,
	type AgentTarget,
} from "@/features/items/mention-targets";

/** @提及 高亮（2026-10-25 collector_a15d91d4「加了团队和成员功能后，我
 *  @xxx 为什么不会高亮」；同日 collector_84c68653 校验收口「不是成员/
 *  Agent 的 @xxx 不能直接高亮」）：纯装饰同 QuickTag——@ 后的 token
 *  （词字符/中文/点/横线，如 @hong-gz、@张三）上青色；@ 前须行首/空白
 *  （邮箱中缀的 @ 不误伤）；codeBlock/行内 code mark/成对引号内不高亮
 *  （引用原文同 #tag 口径）。**只对已知对象高亮**（token 小写 ∈ 团队成员
 *  邮箱前缀/名字 ∪ Agent 别名 ∪ team——mention-targets.ts 的 localStorage
 *  镜像，quick 窗跨 WebView 共享）；名单 5s TTL 惰性重读（主窗/别窗写镜像
 *  后自动生效），名单变更后 invalidateMentionTargets() 即时生效。
 *  2026-11-02 collector_9c61ada4 起高亮块**可点击**；同日 collector_77003df4
 *  定案点击语义＝**取消**而非删除（「高亮后点击，不该消失，应该取消高亮，
 *  视为纯文本，不实际发送就成」）：点中有效 @token = 该 token 进取消集合
 *  ——文本原样保留、装饰退场、保存不消费不剥除（resolveMentions 的 skip），
 *  同 quickCat「点击取消分类」的取消集模式（doc 清空复位；token 从文档消失
 *  即复活——删掉重打恢复生效）。
 *  lookbehind 负向字符类（2026-10-25 实测补）：@ 前是任意非词
 *  字符即识别——中文语境 @ 几乎总跟在全角标点（，。、；）后，原版
 *  `(?<=^|\s)` 漏掉（「处理，@zhangsan」不高亮）；负向类同时天然排除邮箱
 *  中缀（a@b 的 a 是 \w）与 @@ 重叠。正则收口 mention-targets.ts
 *  （MENTION_SCAN——保存路径派活判定共用同一口径）。
 *
 *  ── 输入建议（2026-10-26 collector_9WgJbzv「@输入时根据前缀自动提示，
 *     快速选择」）：plugin state 维护「输入中的 @前缀」（光标紧跟 @token
 *     后、token 可空 = 刚敲 @）——MentionSuggestBar 的数据源。唤起口径：
 *     **只在 docChanged 事务后重算**（纯光标移动不唤起——打开旧条目恰好
 *     停在文末 @xxx 不弹一拍）；**整文档单步替换不唤起**（setContent 回填
 *     = 打开条目/历史召回/多开栈恢复，同上防误弹）。点选补全走
 *     applyMentionPick。 ── */

let cache: { at: number; set: Set<string> } | null = null;

const targetsNow = (): Set<string> => {
	if (!cache || Date.now() - cache.at > 5_000) {
		cache = { at: Date.now(), set: buildMentionTargets() };
	}
	return cache.set;
};

/** 名单变更后强制失效（新建 Agent 别名等即时生效；TTL 到期自然失效）。 */
export function invalidateMentionTargets() {
	cache = null;
	resetMentionListCache(); // 保存消费/按钮判定共用的名单缓存同失效
}

/** textblock → 等长字符数组（行内 code mark 换空格；at = 文档绝对位置）。
 *  装饰与输入建议共用——位置映射的唯一真相（code/引号掩蔽与原文等长对位）。 */
export function textblockChars(node: PMNode, blockPos: number): { ch: string; at: number }[] {
	const chars: { ch: string; at: number }[] = [];
	let abs = blockPos + 1;
	node.forEach((child) => {
		if (child.isText && child.text) {
			const inCode = child.marks.some((m) => m.type.name === "code");
			for (let i = 0; i < child.text.length; i++)
				chars.push({ ch: inCode ? " " : child.text[i]!, at: abs + i });
		}
		abs += child.nodeSize;
	});
	return chars;
}

/** 光标前「输入中的 @前缀」匹配（MENTION_SCAN 的活体变体：锚定行尾/光标，
 *  token 允许空 = 刚敲 @；尾可带单个 + = 新建项目意图在输入中——
 *  2026-11-04 collector_f0874721）。@ 前非词字符、code/引号内掩蔽口径同装饰。
 *  反引号 span 同掩蔽（2026-10-27 collector_69e5737b「反引号内的 @ 不要触发
 *  提示」）：code mark 由 textblockChars 换空格，未成 mark 的字面反引号
 *  （手打未闭合/粘贴残留）由 maskInlineCode(swallowOpen) 吞——建议/未匹配/
 *  装饰三处同链，与 #tag、/分类 的提取口径对齐。 */
const MENTION_LIVE = /(?:^|[^\w.\-一-鿿@+])@([\w.\-一-鿿]*\+?)$/;

/** 输入中的 @前缀：start = token 首字符文档位置（@ 之后），text = 前缀原文。 */
export interface MentionActive {
	// 收起候选仍在输入前缀中。直到离开 token 才提示未匹配。
	dismissed?: boolean;
	start: number;
	text: string;
}

function computeActiveIn(doc: PMNode, head: number): MentionActive | null {
	const $from = doc.resolve(head);
	const parent = $from.parent;
	if (!parent.isTextblock || parent.type.name === "codeBlock") return null;
	const chars = textblockChars(parent, $from.before());
	const before = chars.slice(0, $from.parentOffset);
	const m = maskInlineCode(maskQuoted(before.map((c) => c.ch).join("")), true).match(MENTION_LIVE);
	if (!m || m[1] == null) return null;
	const i = m.index! + m[0].length - m[1].length; // token 首字符（等长掩蔽=原文坐标）
	const c0 = before[i];
	// 空 token（i 贴光标 = 刚敲 @，2026-10-28 collector_b4d122dc「输入 @ 就
	// 提示」）：token 区间空、无首字符可锚——start 落光标处（@ 后一位），
	// applyMentionPick 在 head 处插入即可。此前 c0 守卫把这个态拦成 null，
	// 建议条要敲出第一个字符才弹（MENTION_LIVE 的注释「token 可空」从未生效）
	if (!c0 && i !== before.length) return null;
	return {
		start: c0 ? c0.at : head,
		text: before.slice(i).map((c) => c.ch).join(""),
	};
}

/** 整文档单步替换（setContent 回填的特征形状）：打开条目/召回/多开恢复——
 *  不是打字，不唤起建议（光标常被置尾，文末恰有 @token 会误弹一拍）。 */
export function isWholeDocReplace(tr: Transaction): boolean {
	if (tr.steps.length !== 1) return false;
	const s = tr.steps[0] as { from?: unknown; to?: unknown } | undefined;
	return (
		typeof s?.from === "number" &&
		s.from === 0 &&
		typeof s.to === "number" &&
		s.to >= tr.before.content.size - 2
	);
}

const mentionKey = new PluginKey<MentionActive | null>("quickMentionDeco");

/** 文档里**有效** @token 的区间（from = @ 字符位，to = token 末字符后一
 *  位；token ∈ 名单才收——与高亮同口径）。装饰渲染与点击取消（2026-11-02
 *  collector_9c61ada4 / collector_77003df4「点击 @ 高亮块取消发送」）共用
 *  同一区间源，零漂移。skip = 点击取消的 token（小写）——取消过的退化为
 *  纯文本（不装饰、不可再点）。 */
interface MentionRange {
	from: number;
	to: number;
	token: string;
}

/** token 是否值得高亮（名单命中；或尾 + 新建项目形态且通道开——2026-11-04
 *  collector_f0874721：@<name>+ 任意名字可消费，无法逐名入集，按形态判）。
 *  装饰与 unknown 判定（scanByClass）共用同一口径。 */
const highlightable = (low: string): boolean =>
	targetsNow().has(low) || (low.endsWith("+") && localProjectMentionsEnabled());

function mentionRangesOf(state: EditorState, skip?: Set<string>): MentionRange[] {
	const targets = targetsNow();
	if (!targets.size) return [];
	const out: MentionRange[] = [];
	state.doc.descendants((node, pos) => {
		if (!node.isTextblock || node.type.name === "codeBlock") return;
		const chars = textblockChars(node, pos);
		if (!chars.length) return;
		const text = maskInlineCode(maskQuoted(chars.map((c) => c.ch).join("")), true);
		for (const m of text.matchAll(MENTION_SCAN)) {
			const i = m.index ?? 0;
			const c0 = chars[i];
			const c1 = chars[i + m[0].length - 1];
			if (!c0 || !c1) continue;
			// 校验：token ∈ 名单（成员/Agent/team）才算（collector_84c68653）
			const low = m[0].slice(1).toLowerCase();
			if (!highlightable(low)) continue;
			if (skip?.has(low)) continue; // 点击取消过：纯文本（装饰/提示/保存三层一致）
			out.push({ from: c0.at, to: c1.at + 1, token: m[0].slice(1) });
		}
	});
	return out;
}

/** 编辑器里点击取消的 @token 集合（小写；quickMention 扩展 storage）——
 *  保存路径 resolveMentions 的 skip：取消过的 token 视为纯文本（不剥除、
 *  不发送），与装饰层同源（2026-11-02 collector_77003df4）。无编辑器实例
 *  （语音直存等无装饰场景）返回 undefined = 不跳过。 */
export function cancelledMentionTokens(
	editor: { storage: object } | null | undefined
): Set<string> | undefined {
	return (
		(editor?.storage as { quickMention?: { cancelled?: Set<string> } } | undefined)?.quickMention
			?.cancelled
	);
}

/** 当前输入中的 @前缀（MentionSuggestBar 数据源；无输入中状态返回 null）。 */
export function activeMentionOf(state: EditorState): MentionActive | null {
	const active = mentionKey.getState(state);
	return active?.dismissed ? null : active ?? null;
}

export function dismissMention(editor: Editor) {
	editor.view.dispatch(editor.state.tr.setMeta(mentionKey, "dismiss"));
}

/** 点选补全：光标前的 `@前缀` 替换为完整 `token`+空格（@ 保留——用户敲的），
 *  尾空格让前缀态自然收口（MENTION_LIVE 不再匹配 → 建议条收起）。 */
export function applyMentionPick(editor: Editor, token: string): void {
	if (editor.isDestroyed) return;
	const active = activeMentionOf(editor.state);
	if (!active) return;
	const head = editor.state.selection.head;
	if (head < active.start) return; // 光标已被外部动过——放弃（建议条随即自关）
	try {
		editor.view.dispatch(editor.state.tr.insertText(token + " ", active.start, head));
	} catch {
		/* view 未挂载竞态（MdEditor 红条同款窗口）——静默放弃 */
	}
}

/** 回车补全（2026-10-28 collector_b2b7cdfc 用户需求「提前高亮，然后回车
 *  补全」）：建议激活且有候选时 Enter 补全**首候选**（完整匹配 > 前缀，
 *  filterMentionCandidates 与建议条同一排序——建议条第一个就是回车落点）
 *  并吞键；无建议/无候选返回 false 放行（保存/换行照常）。三编辑器
 *  handleKeyDown 的 Enter 分支最前调用；IME 组合期由调用方 isComposing 门
 *  放行（组合期 Enter 是选词，绝不能吞）。 */
export function mentionEnterPick(editor: Editor | null | undefined): boolean {
	if (!editor || editor.isDestroyed) return false;
	const active = activeMentionOf(editor.state);
	if (!active) return false;
	const pick = filterMentionCandidates(active.text)[0];
	if (!pick) return false;
	applyMentionPick(editor, pick.token);
	return true;
}

/** 扫文档里的 @token 按名单分类（装饰与提示共用同一口径）：codeBlock/行内
 *  code/引号内跳过；self = 命中当前账户自己的 token（2026-10-28 用户定稿
 *  「@ 自己提示一下忽略」——不高亮但 HintBar 点名解释），unknown = 不在
 *  名单。输入中的前缀不算（2026-10-26 collector_9WgJbzv：建议条正在过滤
 *  它，再弹「不在名单」警告是双条打架）。 */
function scanByClass(state: EditorState): { self: string[]; unknown: string[] } {
	const selfSet = mentionSelfTokens();
	const active = mentionKey.getState(state);
	const activeEnd = active ? active.start + active.text.length : -1;
	const self = new Set<string>();
	const unknown = new Set<string>();
	state.doc.descendants((node, pos) => {
		if (!node.isTextblock || node.type.name === "codeBlock") return;
		const chars = textblockChars(node, pos);
		if (!chars.length) return;
		const text = maskInlineCode(maskQuoted(chars.map((c) => c.ch).join("")), true);
		for (const m of text.matchAll(MENTION_SCAN)) {
			const token = m[0].slice(1);
			const low = token.toLowerCase();
			if (highlightable(low)) continue; // 有效（团队/他人成员/Agent/项目/尾+新建）
			if (selfSet.has(low) || (low.endsWith("+") && selfSet.has(low.slice(0, -1)))) {
				self.add(token);
				continue;
			}
			const i = m.index ?? 0;
			const c0 = chars[i + 1]; // +1 跳过 @（token 首字符）
			// 前缀正含于输入中的 token 区间 → 它是「还没选完」不是「未知」
			if (active && c0 && c0.at >= active.start && c0.at < activeEnd) continue;
			unknown.add(token);
		}
	});
	return { self: [...self], unknown: [...unknown] };
}

/** 文档中的未知 @token（MentionHintBar 提示「不在名单、可新建 Agent」用）。 */
export const unmatchedMentions = (state: EditorState): string[] => scanByClass(state).unknown;

/** 文档中是否 @ 了团队共享 Agent（MentionHintBar 正向提示用，2026-11-03
 *  collector_9ba8eb90「要有提示」：命中即显示「保存即派活到团队 Agent」——
 *  让成员知道这个 @ 会发生什么，不只是高亮）。有效命中（在 targets 名单
 *  里）才提示，开关关/未开通时 token 走 unknown 分支不进这里。 */
export const teamAgentMentioned = (state: EditorState): boolean => {
	const low = TEAM_AGENT_ALIAS.toLowerCase();
	if (!buildMentionTargets().has(low)) return false; // 开关关：名单没有它
	let fence = false;
	let hit = false;
	state.doc.descendants((node) => {
		if (hit || !node.isTextblock || node.type.name === "codeBlock") return;
		for (const ln of node.textContent.split("\n")) {
			if (/^\s*(?:```|~~~)/.test(ln)) {
				fence = !fence;
				continue;
			}
			if (fence) continue;
			const masked = maskInlineCode(maskQuoted(ln), true);
			for (const m of masked.matchAll(MENTION_SCAN)) {
				if (m[1]!.toLowerCase() === low) {
					hit = true;
					return;
				}
			}
		}
	});
	return hit;
};

/** 文档中命中自己的 @token（HintBar 点名「是你自己，已忽略」用）。 */
export const selfMentions = (state: EditorState): string[] => scanByClass(state).self;

/** 文档中是否 @ 了内置 @mac 直派（MentionHintBar 正向提示用，2026-11-04
 *  collector_162a93ca）：命中即提示「保存即在 Mac 新开项目会话」。有名单门
 *  （buildMentionTargets——非 owner 名单没有 mac，手打走 unknown 分支），
 *  同 teamAgentMentioned 模式。 */
export const macMentioned = (state: EditorState): boolean => {
	const low = MAC_AGENT_ALIAS.toLowerCase();
	if (!buildMentionTargets().has(low)) return false; // 非 owner：名单没有它
	let fence = false;
	let hit = false;
	state.doc.descendants((node) => {
		if (hit || !node.isTextblock || node.type.name === "codeBlock") return;
		for (const ln of node.textContent.split("\n")) {
			if (/^\s*(?:```|~~~)/.test(ln)) {
				fence = !fence;
				continue;
			}
			if (fence) continue;
			const masked = maskInlineCode(maskQuoted(ln), true);
			for (const m of masked.matchAll(MENTION_SCAN)) {
				if (m[1]!.toLowerCase() === low) {
					hit = true;
					return;
				}
			}
		}
	});
	return hit;
};

/** 文档中是否 @ 了内置 Collector 问答 Agent（MentionHintBar 正向提示用，
 *  2026-11-04 collector_87ecdde3）：命中即提示「保存即提问，答案右上角浮窗
 *  展示」——让用户知道这个 @ 触发的是问答不是派活。内置别名恒有效，无
 *  名单门（teamAgentMentioned 要查开关，这里不用）。 */
/** 文档中首个 @<项目名>/@<name>+ 命中（MentionHintBar 正向提示用，2026-11-04
 *  collector_f0874721「@ 后边输入边匹配提示」）：返回项目派活命中（name =
 *  项目名，create = 尾 + 新建形态；generic = 裸 @+——语义与 @mac 全同，
 *  提示行走 @mac 文案而不是「新建项目 mac」的误导句）。通道关/无命中返回
 *  null。分类复用 classifyMentions 单点（含 + 形态的优先级链），不另写一套
 *  判定。 */
export function projectMentionOf(state: EditorState): {
	name: string;
	create: boolean;
	generic?: boolean;
} | null {
	if (!localProjectMentionsEnabled()) return null;
	let hit: { name: string; create: boolean; generic?: boolean } | null = null;
	let fence = false;
	state.doc.descendants((node) => {
		if (hit || !node.isTextblock || node.type.name === "codeBlock") return;
		for (const ln of node.textContent.split("\n")) {
			if (hit) break;
			if (/^\s*(?:```|~~~)/.test(ln)) {
				fence = !fence;
				continue;
			}
			if (fence) continue;
			for (const cls of classifyMentions(ln)) {
				const a = cls.agent as AgentTarget | null | undefined;
				if (cls.cls === "agent" && a?.proj) {
					hit = {
						name: a.alias,
						create: a.newProject === true,
						// 裸 @+（plusTokenTarget 复用 macAgentTarget）——@mac 同义提示
						generic: a.mac === true,
					};
					break;
				}
			}
		}
	});
	return hit;
}

export const collectorMentioned = (state: EditorState): boolean => {
	const low = COLLECTOR_AGENT_ALIAS.toLowerCase();
	let fence = false;
	let hit = false;
	state.doc.descendants((node) => {
		if (hit || !node.isTextblock || node.type.name === "codeBlock") return;
		for (const ln of node.textContent.split("\n")) {
			if (/^\s*(?:```|~~~)/.test(ln)) {
				fence = !fence;
				continue;
			}
			if (fence) continue;
			const masked = maskInlineCode(maskQuoted(ln), true);
			for (const m of masked.matchAll(MENTION_SCAN)) {
				if (m[1]!.toLowerCase() === low) {
					hit = true;
					return;
				}
			}
		}
	});
	return hit;
};

export const QuickMention = Extension.create({
	name: "quickMention",
	addOptions() {
		// 点击取消后的通知（sendIntent 等派生 UI 刷新——取消走 meta 事务不
		// 触发 onUpdate，组件靠它重算「保存/发送」文案）
		return { onCancelled: (): void => {} };
	},
	// 点击取消的 token 集合（2026-11-02 collector_77003df4「高亮后点击，不该
	// 消失，应该取消高亮，视为纯文本，不实际发送就成」——推翻同日早间
	// collector_9c61ada4 的「点击＝删除」）：token 文本原样保留，只是退化为
	// 普通文本——不装饰、保存不消费不剥除（resolveMentions 的 skip，三层
	// 同源）。doc 清空时复位（保存清稿/切编辑目标都是新一轮）；token 从文档
	// 消失即从集合移除（删掉重打同名恢复生效——同 quickCat 取消集语义）
	addStorage() {
		return { cancelled: new Set<string>() };
	},
	addProseMirrorPlugins() {
		// options/editor 在插件闭包外捕获（props 方法里的 this 是 Plugin 实例）
		const opts = this.options;
		const ed = this.editor;
		const cancelled = (): Set<string> | undefined =>
			(ed?.storage as { quickMention?: { cancelled?: Set<string> } } | undefined)?.quickMention
				?.cancelled;
		return [
			new Plugin<MentionActive | null>({
				key: mentionKey,
				state: {
					init: () => null,
					apply(tr, value) {
						if (value && tr.getMeta(mentionKey) === "dismiss") return { ...value, dismissed: true };
						if (tr.docChanged) {
							if (isWholeDocReplace(tr)) return null;
							return computeActiveIn(tr.doc, tr.selection.head);
						}
						// 纯光标移动（doc 未变）：离开 token 尾即关——点候选走
						// pointerdown 防抖不动光标，不会误关
						if (value && tr.selectionSet && (!tr.selection.empty || tr.selection.head !== value.start + value.text.length))
							return null;
						return value;
					},
				},
				props: {
					// 点击取消发送（2026-11-02 collector_9c61ada4 起可点击；同日
					// collector_77003df4 定案语义＝取消而非删除）：点中有效 @token
					// 的高亮区间 = 该 token 进取消集合——文本原样保留（视为纯文
					// 本）、装饰退场（meta 空事务触发重算）、保存不消费不剥除。
					// 返回 true 吞点击（不移动光标不进其他 handler）。输入中的
					// 前缀高亮不算（那是退格的事）。
					handleClick(view, pos) {
						const hit = mentionRangesOf(view.state, cancelled()).find(
							(r) => pos >= r.from && pos < r.to,
						);
						if (!hit) return false;
						const set = cancelled();
						if (!set) return false;
						set.add(hit.token.toLowerCase());
						try {
							view.dispatch(view.state.tr.setMeta(mentionKey, { cancelMention: hit.token }));
						} catch {
							set.delete(hit.token.toLowerCase()); // 回滚——事务没发出去
							return false; // view 竞态窗口——放行原生点击
						}
						opts.onCancelled();
						return true;
					},
					decorations(state) {
						const decos: Decoration[] = mentionRangesOf(state, cancelled()).map((r) =>
							Decoration.inline(r.from, r.to, {
								class: "quick-mention",
								title: tCurrent("ui.cancelSend"),
							}),
						);
						// 提前高亮（2026-10-28 collector_b2b7cdfc「可能是没输完全，所以
						// 没高亮，但我希望能提前高亮」）：输入中的 @前缀 有候选可补全时就
						// 上同款青色——回车/点选补全后无缝衔接完整 token 高亮。仅前缀
						// **不是**完整有效 token 时加（完整匹配已由上方扫描覆盖，重叠
						// 装饰会叠双层背景）；无候选（输了个不存在的名字）不高亮——
						// 建议条同口径不渲染，别让未知 token 亮着误导。
						const active = activeMentionOf(state);
						if (active && !targetsNow().has(active.text.toLowerCase())) {
							if (filterMentionCandidates(active.text)[0]) {
								// active.start = token 首字符位，@ 在 start-1
								decos.push(
									Decoration.inline(active.start - 1, active.start + active.text.length, {
										class: "quick-mention",
									})
								);
							}
						}
						return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
					},
				},
				// 取消集生命周期（同 quickCat）：doc 清空（保存清稿/切编辑目标）
				// = 新一轮输入，复位；token 从文档消失（删掉/改掉）即复活——
				// 重打同名 token 恢复生效（高亮/发送全套），取消只对「当前在场
				// 的 token」有效（点取消后 token 还在，仍保持取消防手滑误触）
				appendTransaction: (transactions, oldState, newState) => {
					if (!transactions.some((t) => t.docChanged)) return null;
					const set = cancelled();
					if (!set?.size) return null;
					if (!newState.doc.textContent.trim() && oldState.doc.textContent.trim()) {
						set.clear();
						return null;
					}
					const live = new Set(
						mentionRangesOf(newState).map((r) => r.token.toLowerCase())
					);
					for (const name of [...set]) if (!live.has(name)) set.delete(name);
					return null;
				},
			}),
		];
	},
});
