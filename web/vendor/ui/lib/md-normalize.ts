// ─── Agent 写入内容的 md 展示归一（2026-10-29 collector_fd18ad6f 用户实锤
//     「Agent 通知里边不要用圆圈序号，要用 md！！！宽松一些，不要全挤到
//     一起了！！！」）───
//
// 写侧纪律（MCP add_items 的 notice 描述 / update_items 的 ai_note 描述）
// 只能约束**今后**的 Agent 写入；存量条目和别项目 Agent（巡检脚本等）仍
// 会写 ①②③ 这种圆圈序号、把标签与内容糊成一行。本模块在**渲染前**做一次
// 纯文本归一，不动存储：
//   - 圆圈序号枚举（①…⑳ / ⓵…⓴ / ❶…❿）→ markdown `- ` 列表（小节标题
//     留在列表前的独立段落，列表项之间自然有间距）；
//   - `**标签**:紧贴内容` → 冒号后补一个空格（标题与正文不再糊在一起）。
//
// 防误伤（成对判定优先于覆盖率，与 maskQuoted / when-parse 同款思路）：
//   - fence 代码块 / 行内 code 内原样保留；
//   - 序号必须**连续递增**（①→②→③…）才认定是枚举，`见②` 这类单点引用
//     不动；单个序号且不在行首/列表项内的行也不动；
//   - 已经是 `- ① …` 形态的列表项按同级列表项展开。
//
// 幂等：归一后的 `- ` 列表里已无圆圈序号，再跑一遍结果不变。
//
// ─── ISO 时刻本地化（2026-10-29 collector_cce30ae8 用户需求「Agent 给我的
//     通知或备注里的时间，必须用本地时间，不要用 UTC 时间」）───
// `localizeIsoTimes`：把正文里**带时区标记**的 ISO-8601 时刻（Z 或 ±hh:mm
// 收尾）换算成**读者设备时区**的 YYYY-MM-DD HH:mm:ss。Agent / 服务端写入侧
// 不猜读者时区（同一份通知印尼/美国用户各看各的钟点），渲染层统一现算；
// 无时区标记的裸时间串语义不明（可能是作者的本地时间），不动防误伤。
// 逻辑与 unified-collector 的 web/src/lib/local-time.ts 同源（app 侧的纯
// 文本呈现面——通知横幅摘要等——继续用 app 侧那份，两边保持同口径）。

/** 圆圈序号码位段：[起始码位, 结束码位, 该段首字符的序号]。 */
const CIRCLED_RANGES: ReadonlyArray<readonly [number, number, number]> = [
	[0x24_60, 0x24_73, 1], // ① … ⑳
	[0x24_eb, 0x24_f4, 11], // ⓫ … ⓴
	[0x24_f5, 0x24_fe, 1], // ⓵ … ⓾
	[0x27_76, 0x27_7f, 1], // ❶ … ❿
];

const CIRCLED_G = /[①-⑳⓫-⓴⓵-⓾❶-❿]/g;
const FENCE = /^\s*(?:```|~~~)/;
/** 不是 markdown 块起始的续行（枚举项内部的折行）。 */
const CONTINUATION = /^\s*(?:#{1,6}\s|>|\||[-*+]\s|\d{1,2}[.)]\s|```|~~~|\*\*)/;
/** 已带列表前缀的行（`- ① …`）。 */
const LIST_PREFIX = /^\s*(?:[-*+]\s+|\d{1,2}[.)]\s+)/;

function ordinalOf(ch: string): number {
	const code = ch.codePointAt(0) ?? 0;
	for (const [start, end, base] of CIRCLED_RANGES) {
		if (code >= start && code <= end) return base + (code - start);
	}
	return 0;
}

/** 行内 code（反引号段）掩成等长空格——索引与原文一一对位。 */
function maskInlineCode(line: string): string {
	let out = "";
	let i = 0;
	while (i < line.length) {
		if (line[i] !== "`") {
			out += line[i];
			i++;
			continue;
		}
		let j = i;
		while (j < line.length && line[j] === "`") j++;
		const run = "`".repeat(j - i);
		const close = line.indexOf(run, j);
		if (close === -1) {
			// 未闭合反引号：后半行都算 code（CommonMark 同口径）
			out += " ".repeat(line.length - i);
			break;
		}
		const end = close + run.length;
		out += " ".repeat(end - i);
		i = end;
	}
	return out;
}

/** `**标签**:紧贴内容` → 冒号后补空格（只动非行内 code 区域）。 */
function spaceBoldColons(line: string): string {
	const masked = maskInlineCode(line);
	const at: number[] = [];
	for (const m of masked.matchAll(/\*\*[:：](?=\S)/g)) at.push(m.index! + 3);
	if (!at.length) return line;
	let s = line;
	for (const i of at.reverse()) s = s.slice(0, i) + " " + s.slice(i);
	return s;
}

function ensureBlankLine(out: string[]): void {
	if (out.length > 0 && out.at(-1)!.trim() !== "") out.push("");
}

/**
 * Agent 正文（通知 / AI 备注 / 探索成果等）的展示层归一。
 * 纯函数、幂等；不改写调用方的数据。
 */
export function normalizeAgentMd(md: string): string {
	if (!md) return md;
	const out: string[] = [];
	let inFence = false;
	let lastItem = false;
	for (const line of md.split("\n")) {
		if (FENCE.test(line)) {
			inFence = !inFence;
			out.push(line);
			lastItem = false;
			continue;
		}
		if (inFence || !line.trim()) {
			out.push(line);
			lastItem = false;
			continue;
		}
		const masked = maskInlineCode(line);
		const marks = [...masked.matchAll(CIRCLED_G)].map((m) => ({
			idx: m.index!,
			ord: ordinalOf(m[0]),
		}));
		if (marks.length === 0) {
			// 枚举项内部的折行并回上一项（列表渲染成一个段落）
			if (lastItem && !CONTINUATION.test(line))
				out[out.length - 1] += " " + line.trim();
			else {
				out.push(spaceBoldColons(line));
				lastItem = false;
			}
			continue;
		}
		const indent = /^\s*/.exec(line)![0];
		// 连续递增才算枚举；单点引用（见②）/乱序不动
		const sequential = marks.every(
			(m) => m.ord === marks[0]!.ord + marks.indexOf(m)
		);
		// 相邻序号之间必须有内容：句中举例「别用 ①②③ 圆圈序号」恰好也是
		// 连续递增，展开会产出空列表项 + 把宿主列表项拦腰截断（2026-10-29
		// collector_c5732167 实锤：团队消息的无序列表凭空多出两个空项）；
		// 真枚举每个序号后面都跟着自己的正文，不会出现空档。
		const hasEmptyItem = marks.some((m, i) =>
			i + 1 < marks.length
				? !line.slice(m.idx + 1, marks[i + 1]!.idx).trim()
				: !line.slice(m.idx + 1).trim()
		);
		// 单个序号且不在行首/列表项内 = 句中引用，不动
		if (
			!sequential ||
			hasEmptyItem ||
			(marks.length === 1 &&
				marks[0]!.idx > indent.length &&
				!LIST_PREFIX.test(line))
		) {
			out.push(spaceBoldColons(line));
			lastItem = false;
			continue;
		}
		let lead = line.slice(0, marks[0]!.idx);
		const hadListPrefix = LIST_PREFIX.test(lead);
		if (hadListPrefix) lead = lead.replace(LIST_PREFIX, "");
		lead = lead.trimEnd();
		if (lead) {
			ensureBlankLine(out);
			out.push(spaceBoldColons(lead));
			out.push("");
		} else {
			// 列表项与上一段之间必须空一行，否则 markdown 会把它们并成一段
			const prev = out.at(-1);
			if (prev !== undefined && prev.trim() !== "" && !/^\s*[-*+]\s/.test(prev))
				out.push("");
		}
		for (let i = 0; i < marks.length; i++) {
			const from = marks[i]!.idx + 1;
			const to = i + 1 < marks.length ? marks[i + 1]!.idx : line.length;
			out.push(`${indent}- ${line.slice(from, to).trim()}`);
		}
		lastItem = true;
	}
	return out.join("\n");
}

// ─── ISO 时刻本地化（见文件头注释第二段）───

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 读者本地时区的 YYYY-MM-DD HH:mm:ss。 */
function localStamp(d: Date): string {
	return (
		`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
		`${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
	);
}

/** 带时区标记的 ISO-8601 时刻（Z 或 ±hh:mm 收尾——无时区标记的串语义
 *  不动，避免把作者的本地时间错当 UTC 换算）。 */
const ISO_TZ_RE =
	/(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})/g;

function localizeSegment(seg: string): string {
	return seg.replace(ISO_TZ_RE, (m) => {
		const d = new Date(m);
		return Number.isNaN(d.getTime()) ? m : localStamp(d);
	});
}

/**
 * 把文本里的 ISO-8601 UTC 时刻换成本地时区的 YYYY-MM-DD HH:mm:ss。
 * fence 代码块与行内 code span 原样跳过（那里的时间串是字面量）；
 * 幂等（输出不含 T 也不带时区后缀，不再被匹配）。
 */
export function localizeIsoTimes(text: string): string {
	if (!text?.includes("T")) return text;
	let fence: string | null = null;
	return text
		.split("\n")
		.map((line) => {
			const f = line.match(/^\s*(```+|~~~+)/);
			if (f) {
				const mark = f[1]!;
				if (!fence) fence = mark;
				else if (mark[0] === fence[0]) fence = null;
				return line;
			}
			if (fence || !line.includes("T")) return line;
			// 行内 code：按反引号切分，奇数段是代码（原样保留）
			return line
				.split(/(`[^`]*`)/)
				.map((part, i) => (i % 2 === 1 ? part : localizeSegment(part)))
				.join("");
		})
		.join("\n");
}
