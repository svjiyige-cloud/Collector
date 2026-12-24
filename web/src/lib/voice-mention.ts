/**
 * 语音口述 @ 归一（2026-10-28 collector_cd06a0c2 用户需求「语音说『发送给
 * edan』要自动转成 `@edan`，然后发出，英文类似」）。
 *
 * 背景：@ 即发送（2026-10-28 collector_ff833ffe）只认**字面 @token**——语音
 * 转写永远把「发送给 edan」写成中文/英文口语，不产生 @；于是在转写文本落地
 * 前把「动词短语 + 名单内 token」整段换成 `@token`，后续保存链路（三编辑器 /
 * quick 窗 / QuickEntry 语音直存）的 resolveMentions 原样消费：token 从正文
 * 剥除、shareToUid 落库、agent 别名派活、toast「已发送」——零新增发送路径。
 *
 * 安全边界（宁可不发不可错发，与 @ 提取同口径）：
 * - **token 必须在名单内**（mentionCandidates：team + Agent 别名 + 他人成员
 *   token，已排除自己）——名单外的词原样保留，正文语义不动；
 * - 掩蔽链与 @ 高亮/保存消费同源（成对引号 + 行内 code，含未闭合反引号）：
 *   引用原文里的「发送给 X」不转；
 * - 只认完整 token 边界（英文词内不切：「ed」不会切走「edan」的前缀）。
 *
 * 命名：`normalizeSpokenMentions` 每次读名单（3s 缓存——ASR 增量帧高频调用），
 * `normalizeSpokenMentionsWith` 是纯函数主体（tokens 显式传入，便于裸跑自测）。
 */
import { mentionCandidates } from "@/features/items/mention-targets";
import { maskInlineCode, maskQuoted } from "@/lib/text-mask";

/** 口述发送动词（中英双语）：
 *  - 中文：发送给 / 转发给 / 转给 / 分享给 / 抄送给 / 发给 / 告诉 / 艾特
 *  - 英文：send (it|this|that|them) to / share (…) with / forward … to /
 *    cc / at（「at edan」是 @edan 的英文口读形态）
 *  只有动词短语紧后跟名单内 token 才整段替换——动词本身不进正文（发送指令
 *  不是内容，与 @token 剥除同语义）。 */
const SPOKEN_SEND_VERB =
	/(?:发送|转发|分享|抄送|转|发)\s*给|告诉|艾特|(?:send|share|forward)(?:\s+(?:it|this|that|them))?\s+(?:to|with)\b|\b(?:cc|at)\b/gi;

/** 名单 token → 规范写法（小写 key；长度降序，长 token 优先匹配）。 */
type TokenEntry = { low: string; token: string };

interface TokenCache {
	at: number;
	entries: TokenEntry[];
}

let cache: TokenCache | null = null;

/** 名单条目（3s TTL——ASR 逐帧调用，镜像 JSON 不必每帧解析）。 */
function mentionTokenEntries(): TokenEntry[] {
	if (cache && Date.now() - cache.at < 3_000) return cache.entries;
	const seen = new Set<string>();
	const entries: TokenEntry[] = [];
	for (const c of mentionCandidates()) {
		// 成员候选按人聚合后 token 只是首选插入形态（2026-10-28 头像+展示名）
		// ——口述名单仍要全 token 域（「发送给 feng」/「发送给乘风」都要能
		// 归一），matches 一并摊平
		for (const t of [c.token, ...(c.matches ?? [])]) {
			const low = t.trim().toLowerCase();
			if (!low || seen.has(low)) continue;
			seen.add(low);
			entries.push({ low, token: t.trim() });
		}
	}
	entries.sort((a, b) => b.low.length - a.low.length);
	cache = { at: Date.now(), entries };
	return entries;
}

/** 动词短语之后找名单 token（跳过一次空白；英文词内不切边界）。 */
function matchTokenAt(
	text: string,
	start: number,
	entries: TokenEntry[]
): { end: number; token: string } | null {
	let i = start;
	while (i < text.length && /\s/.test(text[i]!)) i++;
	const rest = text.slice(i).toLowerCase();
	if (!rest) return null;
	for (const e of entries) {
		if (!rest.startsWith(e.low)) continue;
		const next = text[i + e.low.length];
		// 后面还粘着英文词字符 = 只是更长单词的前缀（ed ≠ edan），换下一个
		if (next && /[a-z0-9_-]/i.test(next)) continue;
		return { end: i + e.low.length, token: e.token };
	}
	return null;
}

/** 单行归一（掩码与原文等长，命中区间直接映射原文坐标）。 */
function normalizeLine(line: string, entries: TokenEntry[]): string {
	if (!line) return line;
	const masked = maskInlineCode(maskQuoted(line), true);
	const hits: { start: number; end: number; token: string }[] = [];
	SPOKEN_SEND_VERB.lastIndex = 0;
	for (const m of masked.matchAll(SPOKEN_SEND_VERB)) {
		const at = m.index!;
		const tok = matchTokenAt(masked, at + m[0].length, entries);
		if (!tok) continue;
		const prev = hits[hits.length - 1];
		if (prev && at < prev.end) continue; // 重叠命中只取前者
		hits.push({ start: at, end: tok.end, token: tok.token });
	}
	if (!hits.length) return line;
	let res = "";
	let idx = 0;
	for (const h of hits) {
		const seg = line.slice(idx, h.start);
		// @ 前若紧贴词字符/汉字，MENTION_SCAN 的 lookbehind 不认这个 @——
		// 补一个空格（「把这份发给 edan」→「把这份 @edan」，剥 token 后
		// 正文仍是「把这份」）。空白/标点/行首不加。
		const prevCh = seg[seg.length - 1];
		const sep = prevCh && /[\w.\-一-鿿]/.test(prevCh) ? " " : "";
		res += `${seg}${sep}@${h.token}`;
		idx = h.end;
	}
	return res + line.slice(idx);
}

/** 纯函数主体：tokens 显式传入（自测/换名单场景），不做 localStorage 读取。 */
export function normalizeSpokenMentionsWith(text: string, tokens: string[]): string {
	if (!text || !tokens.length) return text;
	const seen = new Set<string>();
	const entries: TokenEntry[] = [];
	for (const t of tokens) {
		const low = t.trim().toLowerCase();
		if (!low || seen.has(low)) continue;
		seen.add(low);
		entries.push({ low, token: t.trim() });
	}
	// 无任何动词字面量时直接短路（逐帧调用的廉价前置闸）
	if (!/(?:[发转分抄告艾给])|(?:send|share|forward|cc|at)/i.test(text)) return text;
	entries.sort((a, b) => b.low.length - a.low.length);
	return text
		.split("\n")
		.map((ln) => normalizeLine(ln, entries))
		.join("\n");
}

/** 语音转写落地前的口述 @ 归一（名单 = 当前可 @ 目标，排除自己）。 */
export function normalizeSpokenMentions(text: string): string {
	if (!text) return text;
	return normalizeSpokenMentionsWith(
		text,
		mentionTokenEntries().map((e) => e.token)
	);
}
