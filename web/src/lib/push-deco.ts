import { tCurrent } from "@unified-service/i18n";
// ─── `》<频道名>` 推送 token 的装饰层（2026-11-20 collector_96d69c12 续做
//     「quick 窗输入 》 没有提示也不高亮——公共收集箱也要支持」）───
// `》` 自 2026-11-20 起专职公共收集箱推送符（同轮从分类/待办/指令触发符族
// 退役，见 project-push 头注释）——但装饰/联想层此前不存在（主窗也只有
// 保存面解析，输入时无高亮无提示）。本模块补齐输入体验，四输入面同挂：
//   · QuickPush：`》频道名` 精确命中名单（pushable——主窗内存/quick 窗
//     localStorage 镜像，names() 函数注入）整 token 上青色高亮，点击高亮
//     处取消（token 原样保留，保存不剥不推——与 QuickCat 同纪律）；
//   · QuickPushSuggest：光标紧跟 `》`/`>` + 前缀（可空）时唤起联想
//     （CatSuggest 同族 plugin state），PushSuggestBar 消费列候选 chip；
//     点选补全 `触发符+完整名+␣`（尾空格收口）；**前缀唯一命中时 Tab 直接
//     补全**（2026-11-21 collector_24b910a6——不需要回车/点选，多候选不劫持）。
// 与保存层零漂移：扫描复用 project-push 的 TRIG_RE/maskLine（同源 export），
// 命中口径 = stripProjectPush 的最长前缀+边界；loop 命令行跳过（CMD_RE——
// 命令语境的 `》name` 归 loop-command 的 cwd 域，亮了但保存不推 = 误导）。
// ⚠️ 环状 import 纪律同 cat-triggers/cat-suggest：本文件只做叶子消费方
//    （loop-command/project-push/quick-mention 均无对本文件的回边）。
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { CMD_RE } from "./loop-command";
import { maskLine, TRIG_RE } from "./project-push";
import { textblockChars } from "./quick-mention";

/** push token（装饰命中形态；from/to 为 doc 偏移）。 */
export interface PushTok {
	from: number;
	to: number;
	raw: string;
	name: string;
}

/** 触发符+名字的尾匹配（联想唤起判定用）：边界与保存层 TRIG_RE 同一
 *  负向 lookbehind 域（非词字符/行首后触发，`a>b` 粘连不唤起——2026-12-16
 *  collector_119781e2 前两层曾各自为政：旧本版含句读、TRIG_RE 只认空白，
 *  `。》x` 联想弹了保存却不推，同源化根治）；前缀/名字无空白。 */
const PUSH_TAIL_RE = /(?<![\w.\-=一-鿿])([》>])([^\s，,]*)$/u;

/** textblock 内扫 `》名` 命中 token（装饰用；与 stripProjectPush 同口径：
 *  触发符边界 TRIG_RE、最长前缀 + 名后空白/行尾；引号/行内 code 掩蔽内
 *  不认；skip = 点过取消的频道名集合）。 */
export function scanPushLine(
	text: string,
	chars: { ch: string; at: number }[],
	names: readonly string[],
	skip?: Set<string>
): PushTok[] {
	if (!text.trim() || !names.length) return [];
	// 长名优先（前缀贪心，stripProjectPush 同款）；小写匹配（大小写不敏感）
	const sorted = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort(
		(a, b) => b.length - a.length
	);
	const masked = maskLine(text);
	const out: PushTok[] = [];
	for (const m of masked.matchAll(TRIG_RE)) {
		const nameAt = m.index! + m[0].length;
		const rest = text.slice(nameAt);
		const lower = rest.toLowerCase();
		const hit = sorted.find(
			(n) =>
				lower.startsWith(n.toLowerCase()) &&
				(nameAt + n.length >= text.length || /[\s]/.test(text[nameAt + n.length] ?? ""))
		);
		if (!hit || skip?.has(hit)) continue;
		const head = chars.slice(m.index!, nameAt + hit.length);
		out.push({
			from: head[0]!.at,
			to: head[head.length - 1]!.at + 1,
			raw: m[0] + hit,
			name: hit,
		});
	}
	return out;
}

/** doc 全量扫（quick-extensions 的 scanCatTokens 同族入口）：textblock 逐块
 *  （code mark 掩蔽 + codeBlock 排除），loop 命令块（CMD_RE）整块跳过。 */
export function scanPushTokens(
	doc: PMNode,
	names: () => readonly string[],
	skip?: Set<string>
): PushTok[] {
	const list = names();
	if (!list.length) return [];
	const out: PushTok[] = [];
	doc.descendants((node, pos) => {
		if (!node.isTextblock || node.type.name === "codeBlock") return;
		const chars = textblockChars(node, pos);
		if (!chars.length) return;
		const text = chars.map((c) => c.ch).join("");
		if (CMD_RE.test(text)) return; // 命令语境的 》 归 loop 的 cwd 域
		out.push(...scanPushLine(text, chars, list, skip));
	});
	return out;
}

/** QuickPush：`》频道名` 命中高亮 + 点击取消（storage.quickPush.cancelled
 *  保存面与 quickCat.cancelled 合并进 parseInput 的 skip——名字空间独立
 *  （分类名 vs 频道名）无冲突）。 */
export const QuickPush = Extension.create({
	name: "quickPush",
	addOptions() {
		// names 函数注入（主窗 = pushableProjectNames() 内存最新；quick 窗 =
		// readPushMirror() 镜像）——装饰重算时直调，roster/登录变化即时跟随
		return { names: (): string[] => [], active: (): boolean => true };
	},
	addStorage() {
		// 点过取消的频道名（doc 清空复位——同 quickCat.cancelled 纪律）
		return { cancelled: new Set<string>() };
	},
	addProseMirrorPlugins() {
		const opts = this.options;
		const ed = this.editor;
		const key = new PluginKey("quickPushDeco");
		const cancelled = (): Set<string> | undefined =>
			(ed?.storage as { quickPush?: { cancelled?: Set<string> } } | undefined)?.quickPush
				?.cancelled;
		return [
			new Plugin({
				key,
				// 取消集生命周期（QuickCat 同纪律）：doc 清空（保存清稿/切编辑
				// 目标）= 新一轮输入全量复位；token 从文档消失 = 从取消集移除
				// 该名（删掉重打同名 token 恢复生效——取消只对在场 token 有效）
				appendTransaction: (transactions, oldState, newState) => {
					if (!transactions.some((t) => t.docChanged)) return null;
					const set = cancelled();
					if (!set?.size) return null;
					if (!newState.doc.textContent.trim() && oldState.doc.textContent.trim()) {
						set.clear();
					} else {
						const live = new Set(
							scanPushTokens(newState.doc, opts.names, undefined).map((t) => t.name)
						);
						for (const n of [...set]) if (!live.has(n)) set.delete(n);
					}
					return null;
				},
				props: {
					decorations(state) {
						if (!opts.active()) return DecorationSet.empty;
						// 名单只读一次（quick 窗 getter 读 localStorage 跨窗镜像）
						const names = opts.names();
						const decos: Decoration[] = scanPushTokens(state.doc, () => names, cancelled()).map(
							(t) =>
								Decoration.inline(t.from, t.to, {
									class: "quick-push",
									title: tCurrent("ui.cancelPush", { name: t.name }),
								})
						);
						// 触发前缀即时高亮（2026-11-21 collector_6324ef22「输入 >、》、
						// 、 这些触发前缀也要高亮啊，像 @ 那样」）：`》`/`>` + 前缀
						//（含刚敲触发符，前缀可空）且联想有候选时先上 .quick-push 色
						//（QuickMention 的输入中前缀同构）；无候选不亮（同 @ 口径）。
						// 已被完整推送 token 占据的触发符区间不再叠一层（含点击取消
						// 过的 token——着色归 token 层）。
						const live = pushSuggestKey.getState(state);
						if (live && suggestPushes(live.text, names).length) {
							const owned = scanPushTokens(state.doc, () => names, undefined).some(
								(t) => t.from === live.triggerAt
							);
							if (!owned)
								decos.push(
									Decoration.inline(live.triggerAt, live.triggerAt + 1 + live.text.length, {
										class: "quick-push",
									})
								);
						}
						return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
					},
					handleDOMEvents: {
						click(view, event) {
							if (!opts.active()) return false;
							const el = (event.target as HTMLElement).closest?.(".quick-push");
							if (!el) return false;
							const pos = view.posAtDOM(el, 0);
							const tok = scanPushTokens(view.state.doc, opts.names, cancelled()).find(
								(t) => pos >= t.from && pos <= t.to
							);
							if (!tok) return false;
							cancelled()?.add(tok.name);
							view.dispatch(view.state.tr.setMeta(key, { cancel: tok.name }));
							return true;
						},
					},
				},
			}),
		];
	},
});

/** 输入中的推送前缀（QuickPushSuggest 的 plugin state 形态）。 */
export interface PushActive {
	/** 触发符（`》`/`>`）的文档位置。 */
	triggerAt: number;
	/** 触发符字面（点选补全保留用户敲的原字符）。 */
	trigCh: string;
	/** 名字前缀原文（可空 = 刚敲触发符）。 */
	text: string;
}

const pushSuggestKey = new PluginKey<PushActive | null>("quickPushSuggest");

/** 光标前「输入中的 》前缀」尾匹配（cat-suggest 的 computeActiveIn 同族）：
 *  引号/行内 code 掩蔽内不唤起；loop 命令块不唤起（CMD_RE）。 */
function pushActiveOf($from: ResolvedPos): PushActive | null {
	const parent = $from.parent;
	if (!parent.isTextblock || parent.type.name === "codeBlock") return null;
	const chars = textblockChars(parent, $from.before());
	const before = chars.slice(0, $from.parentOffset);
	if (!before.length) return null;
	const s = before.map((c) => c.ch).join("");
	if (CMD_RE.test(s)) return null;
	const masked = maskLine(s);
	const m = masked.match(PUSH_TAIL_RE);
	if (!m || m.index == null) return null;
	// lookbehind 不进 m[0]——起点即触发符（旧正向版边界符占 m[0] 首位，
	// trigI 要回退 1，负向版后该公式作废）
	const trigI = m.index;
	const trig = before[trigI];
	if (!trig || masked[trigI] === " ") return null; // 掩蔽区（引号/code）内不唤起
	return { triggerAt: trig.at, trigCh: trig.ch, text: m[2] ?? "" };
}

/** 当前输入中的 》前缀（PushSuggestBar 数据源；null = 无输入中态）。读
 *  plugin state（不是直算）——纯打字唤起/回填不弹的纪律在 plugin apply 里，
 *  与 activeCatSuggestOf 同口径。 */
export function dismissPushSuggest(editor: Editor) {
	editor.view.dispatch(editor.state.tr.setMeta(pushSuggestKey, "dismiss"));
}

export const activePushSuggestOf = (state: EditorState): PushActive | null =>
	pushSuggestKey.getState(state) ?? null;

/** 候选过滤（前缀大小写不敏感前缀匹配；空前缀 = 全量——roster 序）。 */
export function suggestPushes(prefix: string, names: readonly string[]): string[] {
	const p = prefix.trim().toLowerCase();
	return names.filter((n) => n.toLowerCase().startsWith(p));
}

/** 点选补全：光标前的 `触发符+前缀` 整段替换为 `触发符+完整名+␣`（尾空格
 *  让尾匹配不再命中 → 建议条自然收口；触发符保留用户敲的原字面）。 */
export function applyPushPick(editor: Editor, name: string): void {
	if (editor.isDestroyed) return;
	const active = pushSuggestKey.getState(editor.state);
	if (!active) return;
	const head = editor.state.selection.head;
	if (head < active.triggerAt) return; // 光标被外部动过——放弃（建议条随即自关）
	try {
		editor.view.dispatch(
			editor.state.tr.insertText(active.trigCh + name + " ", active.triggerAt, head)
		);
	} catch {
		/* view 未挂载竞态（applyCatPick 同款窗口）——静默放弃 */
	}
}

/** Tab 补全判定（QuickPushSuggest 键处理与建议条「Tab 补全」提示共用）：
 *  前缀在名单里**唯一**命中时返回那个名字——Tab 直接收口（collector_
 *  vsUMqaY8 用户需求「匹配到唯一的 thesaui，按下 tab 直接补全，不需要再
 *  回车」）；多候选/零命中返回 null（Tab 落回默认行为，不做首项劫持——
 *  多候选时 Tab 选谁都是猜，让用户点/继续敲窄化）。 */
export function uniquePushPick(
	active: PushActive | null,
	names: readonly string[]
): string | null {
	if (!active) return null;
	const hits = suggestPushes(active.text, names);
	return hits.length === 1 ? hits[0]! : null;
}

/** 联想 plugin（纯打字唤起——docChanged 才重算；setContent 回填/纯光标移动
 *  不弹，CatSuggest/MENTION 同族行为）。names 选项（与 QuickPush 同注入）：
 *  Tab 补全的候选判定用（collector_24b910a6——前缀唯一命中时 Tab 直接补全，
 *  不需要回车/点选；多候选不劫持 Tab）。 */
export const QuickPushSuggest = Extension.create({
	name: "quickPushSuggest",
	addOptions() {
		return { names: (): string[] => [] };
	},
	addProseMirrorPlugins() {
		const opts = this.options;
		const ed = this.editor;
		return [
			new Plugin({
				key: pushSuggestKey,
				state: {
					init: () => null,
					apply(tr: Transaction, prev: PushActive | null): PushActive | null {
						// 纯选区事务（含程序化 setContent 后的选区）不重算——
						// 只有打字（docChanged）跟随光标重算唤起态
						if (tr.getMeta(pushSuggestKey) === "dismiss") return null;
						if (!tr.docChanged) {
							if (prev && tr.selectionSet && (!tr.selection.empty || tr.selection.head !== prev.triggerAt + 1 + prev.text.length))
								return null;
							return prev;
						}
						return pushActiveOf(tr.selection.$from);
					},
				},
				props: {
					// Tab 补全（2026-11-21 collector_24b910a6「匹配到唯一的
					// thesaui，按下 tab 直接补全」）：裸 Tab（无修饰键——
					// Shift+Tab 焦点回退等系统组合不碰）+ 输入中前缀 + 名单
					// 唯一命中 → 补全收口；其余情形放行默认行为
					handleKeyDown(view, event) {
						if (event.key !== "Tab") return false;
						if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
						const hit = uniquePushPick(pushSuggestKey.getState(view.state) ?? null, opts.names());
						if (!hit) return false;
						event.preventDefault();
						applyPushPick(ed, hit);
						return true;
					},
				},
			}),
		];
	},
});
