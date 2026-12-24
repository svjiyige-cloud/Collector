// ─── 通知正文的外文块识别与译文回填（2026-12-24 collector_7dbeeac2「英文我咋
//     看？还是要翻译成中文啊！」）───
// 系统通知的正文来自各个写入方——反馈流水线把买家的英文原话整段抄进「反馈
// 原文」，路由告警会引用成员的外文消息。中文报告里夹着一段外文，读者看不懂。
// 这里只动**外文块**：按行把 md 切成块（段落 / 列表项 / 引用；围栏代码、表格、
// 标题不参与），相对读者语言是外语的块送去翻译，译文作为渲染层插入件紧跟在
// 原块之后。只改渲染输入、不写库、不改原通知（卡片渲染与原始输入解耦红线）。
//
// 为什么不整篇翻：通知的中文骨架（编号、数字、链接、命令）必须逐字不动，模型
// 对已是目标语言的段落偶尔轻度改写——整篇送翻等于拿报告细节去赌。按块翻，
// 中文部分字节不变，只有外文句子下面多一行译文。
//
// **上游自带译文优先**（2026-12-24 同条目用户追问「反馈会话那边不是已经翻译
// 过了嘛，你又重新翻译？」）：反馈流水线通知此后自带译文——每段外文原文的下
// 一段以「译文：」开头就是它的中文译文（unified-service 写入侧同款约定）。
// 认出的译文块直接当译文显示，那段原文不再送 AI；只有没带译文的外文块才走
// 客户端兜底翻译。
//
// 纯函数、无 React：识别（foreignBlocksOf）/ 回填（injectTranslations）/ 上游
// 译文（applyUpstreamTranslations）与载体解析（trCarrierOf），断言见
// web/.cmp-test/noticetr.mjs。

/** 成句门槛：中文标签后面夹的外文要够成句才翻（低于它的是零星术语、人名、
 *  产品名、技术罗列）。 */
const MIN_WORDS = 4;
/** 纯外文块门槛：整块没有汉字时两个词起就算一句话（"Still broken""Download
 *  failed"——买家的短反馈正是这个形态）。 */
const PURE_MIN_WORDS = 2;
/** 表音文字成句门槛（假名 / 谚文按字符计）。 */
const MIN_SCRIPT = 4;

/** 译文载体 scheme（md 图片语法承载，MdImg 分流到 NoticeTrBlock）：
 *  `notice-tr:t=<encodeURIComponent(译文)>` / `notice-tr:p`（翻译中）。 */
export const TR_SCHEME = "notice-tr:";

interface Block {
	start: number;
	end: number;
	/** 列表项 = 内容缩进（译文行缩进到项内）；其余 = 0。 */
	indent: number;
	list: boolean;
	/** 列表标记（"- " / "1. "），列表形态的译文块原位改写时保留。 */
	marker: string;
	text: string;
	/** 上游自带的译文块（「译文：…」）：text 已剥掉标签。 */
	translation: boolean;
}

const FENCE = /^(`{3,}|~{3,})/;
const LIST = /^([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const HEADING = /^#{1,6}(?:\s|$)/;
const TABLE = /^\|/;
const RULE = /^(?:={3,}|-{3,}|\*{3,})$/;
const QUOTE = /^>\s?/;
const indentOf = (line: string) => line.length - line.trimStart().length;
/** 上游译文块的标签：行首「译文：」（容许粗体、半角冒号）。 */
const TR_LABEL = /^(?:\*\*|__)?译文(?:\*\*|__)?\s*[：:]\s*/u;
/** 快筛：正文里没有「译文」二字就不必切块找上游译文。 */
const TR_HINT = /译文/;

/** 切块文本 → (是否上游译文块, 去标签后的文本)。 */
function splitLabel(text: string): { translation: boolean; text: string } {
	if (!text) return { translation: false, text };
	const m = TR_LABEL.exec(text);
	return m ? { translation: true, text: text.slice(m[0].length).trim() } : { translation: false, text };
}

/** md 行内语法剥成纯文本（送翻与查表共用同一口径，键才对得上）。 */
function plain(s: string): string {
	return s
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<https?:\/\/[^>]+>/g, " ")
		.replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
		.replace(/(^|[\s(（])[*_]([^*_]+)[*_](?=$|[\s)。，,.!！?？])/g, "$1$2")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function planBlocks(lines: string[]): Block[] {
	const out: Block[] = [];
	let fence = "";
	for (let i = 0; i < lines.length; i++) {
		const raw = lines[i]!;
		const tok = raw.trim();
		if (fence) {
			if (tok.startsWith(fence) && [...tok].every((ch) => ch === fence[0])) fence = "";
			continue;
		}
		const open = FENCE.exec(tok);
		if (open) {
			fence = open[1]!;
			continue;
		}
		if (!tok || HEADING.test(tok) || TABLE.test(tok) || RULE.test(tok)) continue;
		const indent = indentOf(raw);
		const rest = raw.slice(indent);
		const item = LIST.exec(rest);
		if (item) {
			// 列表项：首行 + 缩进续行；嵌套项、围栏代码各算各的
			const contentIndent = indent + item[0].length;
			const parts = [rest.slice(item[0].length)];
			let j = i + 1;
			for (; j < lines.length; j++) {
				const line = lines[j]!;
				const t = line.trim();
				if (!t || FENCE.test(t) || HEADING.test(t) || TABLE.test(t)) break;
				if (indentOf(line) < contentIndent || LIST.test(line.slice(indentOf(line)))) break;
				parts.push(t);
			}
			const item2 = splitLabel(plain(parts.join(" ")));
			out.push({ start: i, end: j - 1, indent: contentIndent, list: true, marker: item[0], ...item2 });
			i = j - 1;
			continue;
		}
		// 段落 / 引用：到空行、围栏、标题、表格或列表项为止
		const parts: string[] = [];
		let j = i;
		for (; j < lines.length; j++) {
			const line = lines[j]!;
			const t = line.trim();
			if (!t || FENCE.test(t) || HEADING.test(t) || TABLE.test(t) || RULE.test(t)) break;
			if (j > i && LIST.test(line.slice(indentOf(line)))) break;
			const q = QUOTE.exec(t);
			parts.push(q ? t.slice(q[0].length) : t);
		}
		out.push({ start: i, end: j - 1, indent: 0, list: false, marker: "", ...splitLabel(plain(parts.join(" "))) });
		i = j - 1;
	}
	return out;
}

interface Stats {
	han: number;
	kana: number;
	hangul: number;
	/** 拉丁字母自然词（剔除缩写、带数字 / 下划线 / 点的标识符）。 */
	latin: number;
	/** 其他表音文字的自然词（西里尔、阿拉伯、希腊、泰…）。 */
	other: number;
}

const CJK = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/gu;
// 连写的字母数字串（含 . _ / + - ' ’）：标识符、版本号、路径在这一层整串取出
const RUN = /[\p{L}\p{N}._/+'’-]+/gu;
// 自然词：纯字母（可带撇号 / 连字符），不含数字与 . _ /
const WORD = /^[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u;
const LATIN = /^\p{Script=Latin}+$/u;

function statsOf(text: string): Stats {
	// 地址与邮箱先剥：域名、账号里的字母不是自然语言词
	const clean = text.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+/gi, " ");
	let han = 0;
	let kana = 0;
	let hangul = 0;
	for (const ch of clean) {
		const c = ch.codePointAt(0)!;
		if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)) han++;
		else if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff)) kana++;
		else if (c >= 0xac00 && c <= 0xd7a3) hangul++;
	}
	let latin = 0;
	let other = 0;
	const body = clean.replace(CJK, " ");
	for (const run of body.match(RUN) ?? []) {
		if (!WORD.test(run)) continue;
		if (LATIN.test(run)) {
			// 全大写 ≥2 字母 = 缩写 / 常量名（API、TODO、MCP），不是句子成分
			if (run.length >= 2 && run === run.toUpperCase()) continue;
			latin++;
		} else other++;
	}
	return { han, kana, hangul, latin, other };
}

/** 这块文字相对读者语言是不是外语。 */
function isForeign(text: string, target: string): boolean {
	if (!text) return false;
	const s = statsOf(text);
	const words = s.latin + s.other;
	if (/^zh\b/i.test(target)) {
		// 读中文的人：假名 / 谚文成句是外语（日文里夹汉字也算）
		if (s.kana + s.hangul >= MIN_SCRIPT) return true;
		// 中文标签后面夹的外文：成句、且外文占多数才翻
		if (s.han) return words >= MIN_WORDS && words > s.han;
		return words >= PURE_MIN_WORDS;
	}
	// 其余读者：出现汉字 / 假名 / 谚文即外语（一个字也读不懂）
	return s.han + s.kana + s.hangul >= 1;
}

/** 内容指纹（FNV-1a base36）：块的查表键，同文同键。 */
export function blockKey(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

export interface ForeignBlock {
	key: string;
	/** 送去翻译的单行纯文本。 */
	text: string;
}

/** 需要客户端兜底翻译的外文块：相对读者语言是外语，且**下一段不是上游自带
 *  的译文**（带了译文的原文本端不再翻——用户点名不要重复翻）。 */
function untranslated(blocks: Block[], target: string): Block[] {
	return blocks.filter(
		(b, i) => b.text && !b.translation && isForeign(b.text, target) && !blocks[i + 1]?.translation
	);
}

/** 这段 md 里需要本端翻译的外文块（按出现顺序；重复文本只留首个）。 */
export function foreignBlocksOf(md: string, target: string): ForeignBlock[] {
	if (!md) return [];
	const out: ForeignBlock[] = [];
	const seen = new Set<string>();
	for (const b of untranslated(planBlocks(md.split("\n")), target)) {
		if (seen.has(b.text)) continue;
		seen.add(b.text);
		out.push({ key: blockKey(b.text), text: b.text });
	}
	return out;
}

export type TrResolve = (key: string) => string | null | undefined;

/** 把译文回填进渲染输入：每个外文块之后插一条译文载体（独立段落；列表项内
 *  缩进到项内）。resolve 返回译文串 = 已翻；undefined = 翻译中（插「翻译中」
 *  占位）；null = 这块没有译文（失败 / 无需翻译），什么都不插。 */
export function injectTranslations(part: string, target: string, resolve: TrResolve): string {
	if (!part) return part;
	const lines = part.split("\n");
	const inserts = new Map<number, string[]>();
	for (const b of untranslated(planBlocks(lines), target)) {
		const tr = resolve(blockKey(b.text));
		if (tr === null) continue;
		const carrier = `![](${TR_SCHEME}${tr ? `t=${encodeURIComponent(tr)}` : "p"})`;
		inserts.set(b.end, b.list ? [" ".repeat(b.indent) + carrier] : ["", carrier]);
	}
	if (!inserts.size) return part;
	const out: string[] = [];
	lines.forEach((line, i) => {
		out.push(line);
		const extra = inserts.get(i);
		if (extra) out.push(...extra);
	});
	return out.join("\n");
}

const carrierOf = (text: string) => `![](${TR_SCHEME}t=${encodeURIComponent(text)})`;

/** 上游自带的译文块就地转成译文载体（只动渲染输入）：读中文的人——译文段落
 *  原位换成译文载体（紧跟在原段之后，原段由样式让位成次级色）；列表形态的
 *  译文项并入它翻译的那个列表项（不留带圆点的「译文」项）。其他读者用不上
 *  这段中文译文，整块去掉。必须在 injectTranslations **之后**调用——先让兜底
 *  翻译跳过已带译文的原段，再把译文块换成载体。 */
export function applyUpstreamTranslations(part: string, target: string): string {
	if (!part || !TR_HINT.test(part)) return part;
	const lines = part.split("\n");
	const blocks = planBlocks(lines);
	if (!blocks.some((b) => b.translation)) return part;
	const zhReader = /^zh\b/i.test(target);
	// 行号 → 替换内容（删掉的块留空数组）；额外插入记在「插到哪一行之后」
	const replace = new Map<number, string[]>();
	const after = new Map<number, string>();
	blocks.forEach((b, i) => {
		if (!b.translation) return;
		const drop = () => replace.set(b.start, []);
		if (b.end > b.start) for (let k = b.start + 1; k <= b.end; k++) replace.set(k, []);
		if (!zhReader || !b.text) {
			drop();
			// 独立段落连同它前面那个空行一起拿掉，别留一串空行
			if (!b.list && !lines[b.start - 1]?.trim()) replace.set(b.start - 1, []);
			return;
		}
		if (!b.list) {
			replace.set(b.start, [carrierOf(b.text)]);
			return;
		}
		const prev = blocks[i - 1];
		const host = prev?.list ? prev : undefined;
		if (host) {
			drop();
			after.set(host.end, " ".repeat(host.indent) + carrierOf(b.text));
		} else replace.set(b.start, [b.marker + carrierOf(b.text)]);
	});
	const out: string[] = [];
	lines.forEach((line, i) => {
		if (!replace.has(i)) out.push(line);
		const r = replace.get(i);
		if (r?.length) out.push(...r);
		const extra = after.get(i);
		if (extra) out.push(extra);
	});
	return out.join("\n");
}

/** 载体 src 解析（MdImg 分流用）；不是译文载体返回 null。 */
export function trCarrierOf(src: string | undefined): { text?: string; pending: boolean } | null {
	if (!src?.startsWith(TR_SCHEME)) return null;
	const payload = src.slice(TR_SCHEME.length);
	if (payload === "p") return { pending: true };
	if (!payload.startsWith("t=")) return null;
	try {
		const text = decodeURIComponent(payload.slice(2)).trim();
		return text ? { text, pending: false } : null;
	} catch {
		return null;
	}
}
