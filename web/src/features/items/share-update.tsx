// ─── 已发送消息·内容更新机制（2026-11-02 collector_a656f14d「已发消息更新
//     机制与弹窗操作」）───
// 发送方编辑已发送条目的内容（title/body）时：
// ①快照旧内容进 metadata.shareHistory（FIFO 保留最近 N 版）+ 记
//   metadata.contentUpdatedAt——**内容版本时刻**，刻意不用 updated_at（任何
//   metadata/tags 写都会推它，会误报「已更新」）；
// ②清发送侧预译 metadata.translations = {}（旧译文对应旧内容；清后
//   useSentTranslate 按新内容指纹自动重译，收件端本地缓存本就带内容 hash
//   自动重翻——share-translate）。**微改例外**（2026-11-06 collector_7c61038a
//   「只是删掉了前边的逗号，你也重新生成译文？」）：trivialEdit 判定新旧
//   内容只差标点/空白/占比极小的改动 → **保留 translations**（译文仍适用；
//   发送侧 watcher 见「已有译文」短路、收件端 metadata 预译优先命中，
//   两路都不重跑 AI）；shareHistory/contentUpdatedAt 照写（收件端「有更新」
//   感知与 diff 链路不受影响）。
// 收件方（「发给我的」）：点开预览即回执 readReceipt[uid]（share-read.ts）；
// 已读之后内容又变（contentUpdatedAt > readReceipt）=「这条消息有更新」——
// 横幅提示（点击直达）+ 卡片「已更新」徽标 + 预览 diff。diff 基准 = 我已读
// 时看到的版本 = shareHistory 里第一个 at > readReceipt 的快照（快照存的
// 是**编辑前**内容，at = 编辑时刻——读后第一次编辑前的版本正是我看到的那版）。
// 发送方视角：shareHistory 非空即「改过」——SentCard 小标 + 预览 diff
// （基准 = 最后一个快照 = 上次改动前）。
// MCP 侧同构写侧（src/tools/update-items.ts 的 shareUpdateMetaFor——服务端
// 基线），两处口径互指；读侧/渲染全在本文件单点。
import { useMemo, useState } from "react";
import { ChevronDown, History } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { myUid } from "@/lib/platform-auth";
import { currentLang } from "./share";
import { readReceiptOf } from "./share-read";
import { isSentItem } from "./sent";
import { contentOf, trivialEdit } from "./trivial-edit";
import type { Item } from "@/lib/realtime";

/** 版本快照保留上限（消息改版频率低，10 版足够回看；超出 FIFO 淘汰最旧）。 */
export const SHARE_HISTORY_CAP = 10;

export interface ShareSnapshot {
	/** 编辑时刻（快照内容是编辑**前**的）。 */
	at: number;
	title: string;
	body: string;
}

type MetaLike = Record<string, unknown> | null | undefined;

/** 版本历史（升序防御读出——脏数据不炸、乱序排序兜底）。 */
export function shareHistoryOf(item: Pick<Item, "metadata">): ShareSnapshot[] {
	const raw = (item.metadata as MetaLike)?.shareHistory;
	if (!Array.isArray(raw)) return [];
	const out: ShareSnapshot[] = [];
	for (const v of raw) {
		if (!v || typeof v !== "object") continue;
		const s = v as Partial<ShareSnapshot>;
		if (typeof s.at === "number" && Number.isFinite(s.at) && typeof s.body === "string") {
			out.push({ at: s.at, title: typeof s.title === "string" ? s.title : "", body: s.body });
		}
	}
	return out.sort((a, b) => a.at - b.at);
}

/** 内容版本时刻（无编辑史返回 null——从不误报）。 */
export function contentUpdatedAtOf(item: Pick<Item, "metadata">): number | null {
	const at = (item.metadata as MetaLike)?.contentUpdatedAt;
	return typeof at === "number" && at > 0 ? at : null;
}

/**
 * 写侧（Editor/quick-sheet 保存路径共用）：已发送条目内容实质变化时的
 * metadata 增量——快照旧内容 + 版本时刻 + 清预译。非发送物/内容未变返回
 * {}（不写键，不推 metadata 列）。旧值基线 = 编辑弹窗里的 live item
 * （期间他端并发改内容的毫秒窗口接受——快照语义「编辑前最后已知版」）。
 */
export function shareUpdateMeta(
	item: Pick<Item, "id" | "title" | "body" | "metadata" | "ownerUid" | "shareToUid">,
	newTitle: string | undefined,
	newBody: string | undefined,
): Record<string, unknown> {
	if (!isSentItem(item)) return {};
	const tChanged = newTitle !== undefined && newTitle !== (item.title ?? "");
	const bChanged = newBody !== undefined && newBody !== (item.body ?? "");
	if (!tChanged && !bChanged) return {};
	const now = Date.now();
	const history = [
		...shareHistoryOf(item),
		{ at: now, title: item.title ?? "", body: item.body ?? "" },
	].slice(-SHARE_HISTORY_CAP);
	// 微改（删个逗号/换空白，collector_7c61038a）不清预译：译文仍适用，
	// 发送侧 watcher 与收件端（metadata 预译优先）两端沿用；大改才清
	// translations 触发按新内容重译
	const trivial = trivialEdit(
		contentOf(item),
		contentOf({ title: newTitle ?? item.title ?? "", body: newBody ?? item.body ?? "" }),
	);
	const meta: Record<string, unknown> = { shareHistory: history, contentUpdatedAt: now };
	if (!trivial) meta.translations = {};
	return meta;
}

/**
 * 收件方判定：这条发来的消息在我已读之后又被更新过（横幅/卡片徽标/预览
 * diff 入口的共用口径）。无 readReceipt（还没点开过）不算——新到达提示归
 * 收件横幅；readReceipt ≥ contentUpdatedAt 也不算（已看过当前版）。
 */
export function sharedUpdatedOf(item: Pick<Item, "metadata">): { at: number } | null {
	const uid = myUid();
	if (!uid) return null;
	const at = contentUpdatedAtOf(item);
	if (at == null) return null;
	const read = readReceiptOf(item)[uid];
	if (!read || read >= at) return null;
	return { at };
}

/** 发送方判定：改过就有（SentCard 小标/SentPreview diff 入口）。 */
export function sentUpdatedOf(item: Pick<Item, "metadata">): { at: number } | null {
	const at = contentUpdatedAtOf(item);
	return at != null ? { at } : null;
}

/**
 * diff 基准快照：readAt 传收件方已读时刻（history 里第一个 at > readAt 的
 * 快照 = 我已读时看到的版本）；null = 发送方视角（最后一个快照 = 上次改动
 * 前）。返回 null = 没有 diff 可看（从未编辑 / 已读晚于全部编辑）。
 */
export function diffBaseOf(item: Pick<Item, "metadata">, readAt: number | null): ShareSnapshot | null {
	const h = shareHistoryOf(item);
	if (h.length === 0) return null;
	if (readAt == null) return h[h.length - 1]!;
	for (const s of h) if (s.at > readAt) return s;
	return null;
}

// ── 行级 diff（LCS）+ 行内精细化 ──

export interface DiffLine {
	kind: "same" | "add" | "del";
	text: string;
	/** 行内片段（refineDiffSpans 填充）：「1 删 + 1 增」相邻对做字符级 diff
	 *  后，变更在行内精确标出——del 行含 same+del 片段、add 行含 same+add
	 *  片段（GitHub 行内 diff 形态）。缺省 = 整行级渲染。 */
	spans?: DiffSpan[];
}

export interface DiffSpan {
	kind: "same" | "del" | "add";
	text: string;
}

/** LCS 单元上限（≈800×800）：超长文本退化为整块替换（旧全删 + 新全增），
 *  防极端长文的 O(n·m) 内存/耗时。消息场景远够。 */
const DIFF_CELL_CAP = 640_000;

/** 行级 diff（del = 旧版删行 / add = 新版增行 / same = 共同行）。 */
export function diffLines(a: string, b: string): DiffLine[] {
	const A = a.split("\n");
	const B = b.split("\n");
	if (A.length * B.length > DIFF_CELL_CAP) {
		return [
			...A.map((text) => ({ kind: "del" as const, text })),
			...B.map((text) => ({ kind: "add" as const, text })),
		];
	}
	const m = A.length;
	const n = B.length;
	const w = n + 1;
	const dp = new Uint32Array((m + 1) * w);
	for (let i = m - 1; i >= 0; i--) {
		for (let j = n - 1; j >= 0; j--) {
			dp[i * w + j] =
				A[i] === B[j]
					? dp[(i + 1) * w + j + 1] + 1
					: Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
		}
	}
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < m && j < n) {
		if (A[i] === B[j]) {
			out.push({ kind: "same", text: A[i]! });
			i++;
			j++;
		} else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) {
			out.push({ kind: "del", text: A[i]! });
			i++;
		} else {
			out.push({ kind: "add", text: B[j]! });
			j++;
		}
	}
	for (; i < m; i++) out.push({ kind: "del", text: A[i]! });
	for (; j < n; j++) out.push({ kind: "add", text: B[j]! });
	return out;
}

/** 行内字符级 diff 的单元上限（≈500×500 字符）：超长返回 null（整行级）。
 *  2026-11-07 collector_a920734b 用户实锤「只是加了一张图片，整段都划掉」：
 *  消息正文常是**单行长文**（几百字），旧上限 40k（200×200）对 600 字正文
 *  直接超限 → spans 为 null → 整行红删绿增，用户看不到到底改在哪。50 万
 *  单元 = Uint16Array 1MB，一次性渲染可接受；真正的长文由下方「先裁公共
 *  前后缀」再兜底（改动通常只占中间一小段）。 */
const SPAN_CELL_CAP = 500_000;

/** 行内字符级 diff（LCS）：输出 same/del/add 交替的片段序列。超长返回
 *  null（调用方保持整行级渲染）。
 *  ⚠️ 先裁公共前后缀再 LCS（2026-11-07 collector_a920734b）：文章式长行
 *  只改中间一小段/尾部追加图片时，真正需要计算的是中间差异区——裁完
 *  通常几十字符，既快又不会撞上限；裁剪区原样作为 same 片段返回。 */
export function diffSpans(a: string, b: string): DiffSpan[] | null {
	if (a === b) return a ? [{ kind: "same", text: a }] : [];
	const out: DiffSpan[] = [];
	const push = (kind: DiffSpan["kind"], text: string) => {
		const last = out[out.length - 1];
		if (last && last.kind === kind) last.text += text;
		else out.push({ kind, text });
	};
	// 公共前缀
	const minLen = Math.min(a.length, b.length);
	let pre = 0;
	while (pre < minLen && a.charCodeAt(pre) === b.charCodeAt(pre)) pre++;
	// 公共后缀（不与前缀重叠）
	let suf = 0;
	while (
		suf < minLen - pre &&
		a.charCodeAt(a.length - 1 - suf) === b.charCodeAt(b.length - 1 - suf)
	)
		suf++;
	const am = a.slice(pre, a.length - suf);
	const bm = b.slice(pre, b.length - suf);
	if (pre) push("same", a.slice(0, pre));
	// 中间差异区仍超限才退化为整行级（返回 null 由调用方处理）
	if (am.length * bm.length > SPAN_CELL_CAP) return null;
	const m = am.length;
	const n = bm.length;
	const w = n + 1;
	const dp = new Uint16Array((m + 1) * w); // LCS 长度 < 65536，窄数组省内存
	for (let i = m - 1; i >= 0; i--) {
		for (let j = n - 1; j >= 0; j--) {
			dp[i * w + j] =
				am[i] === bm[j]
					? dp[(i + 1) * w + j + 1] + 1
					: Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
		}
	}
	let i = 0;
	let j = 0;
	while (i < m && j < n) {
		if (am[i] === bm[j]) {
			push("same", am[i]!);
			i++;
			j++;
		} else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) {
			push("del", am[i]!);
			i++;
		} else {
			push("add", bm[j]!);
			j++;
		}
	}
	while (i < m) {
		push("del", am[i]!);
		i++;
	}
	while (j < n) {
		push("add", bm[j]!);
		j++;
	}
	if (suf) push("same", a.slice(a.length - suf));
	return out;
}

/** 行级 diff 的内联精细化（2026-11-02 collector_5b30c84f「我只是改了一个
 *  字，你为什么把整行都划掉了？！diff 要精准」）：对「恰好 1 删行 + 1 增
 *  行」的相邻变更对做字符级 diff——改一个字只标一个字，未变部分保上下文
 *  （用户一眼看到底改在哪）。多行变更块 / 超长行退化为整行级（现状——
 *  多行块的行间配对本就歧义）。原地填充 spans。 */
export function refineDiffSpans(lines: DiffLine[]): void {
	for (let i = 0; i < lines.length; i++) {
		if (lines[i]!.kind !== "del") continue;
		if (lines[i + 1]?.kind !== "add" || lines[i + 2]?.kind === "add") continue;
		const spans = diffSpans(lines[i]!.text, lines[i + 1]!.text);
		if (!spans) continue;
		lines[i]!.spans = spans.filter((s) => s.kind !== "add"); // del 行 = same+del（旧文删处）
		lines[i + 1]!.spans = spans.filter((s) => s.kind !== "del"); // add 行 = same+add（新文增处）
		i++;
	}
}

/** 紧凑视图：变更行 ±ctx 行上下文，中间同内容段折叠成 skip 分隔
 *  （「⋯ N 行」）——长消息不用滚半天找变更。 */
export function compactDiff(
	lines: DiffLine[],
	ctx = 3,
): (DiffLine | { kind: "skip"; n: number })[] {
	const keep = new Array<boolean>(lines.length).fill(false);
	for (let i = 0; i < lines.length; i++) {
		if (lines[i]!.kind === "same") continue;
		for (let k = Math.max(0, i - ctx); k <= Math.min(lines.length - 1, i + ctx); k++)
			keep[k] = true;
	}
	const out: (DiffLine | { kind: "skip"; n: number })[] = [];
	let skip = 0;
	for (let i = 0; i < lines.length; i++) {
		if (keep[i]) {
			if (skip > 0) {
				out.push({ kind: "skip", n: skip });
				skip = 0;
			}
			out.push(lines[i]!);
		} else skip++;
	}
	if (skip > 0) out.push({ kind: "skip", n: skip });
	return out;
}

/** 更新时刻短格式（今天只显钟点，更早 M/D 钟点——读者本地时区）。 */
export function updWhen(ms: number): string {
	const d = new Date(ms);
	const now = new Date();
	const sameDay =
		d.getFullYear() === now.getFullYear() &&
		d.getMonth() === now.getMonth() &&
		d.getDate() === now.getDate();
	return new Intl.DateTimeFormat(currentLang(), {
		...(sameDay ? {} : { month: "numeric", day: "numeric" }),
		hour: "2-digit",
		minute: "2-digit",
	}).format(d);
}

/**
 * 「查看变更」折叠区（SharedPreview 收件视角 / SentPreview·AgentPreview
 * 发送视角共用）：基准快照 → 当前内容的行级 diff。默认收起（看完正文想
 * 核对变更才展开——「查看原文」同款节律），grid-rows 0fr↔1fr 高度过渡 +
 * 内容常挂载（同款防高度跳变配方）；defaultOpen = 从更新横幅直达时自动
 * 展开（用户点横幅就是冲着变更来的）。
 */
export function ShareDiffBlock({
	base,
	item,
	defaultOpen = false,
}: {
	base: ShareSnapshot;
	item: Pick<Item, "title" | "body" | "metadata">;
	defaultOpen?: boolean;
}) {
	const { t } = useT();
	const [open, setOpen] = useState(defaultOpen);
	const curTitle = item.title ?? "";
	const titleChanged = base.title !== curTitle;
	const rows = useMemo(() => {
		const lines = diffLines(base.body ?? "", item.body ?? "");
		refineDiffSpans(lines); // 行内精细化：1:1 变更对标到字（collector_5b30c84f）
		return compactDiff(lines);
	}, [base.body, item.body]);
	const bodyChanged = rows.some((r) => r.kind !== "skip" && r.kind !== "same");
	if (!titleChanged && !bodyChanged) return null; // 内容实质没变（编辑只动了 tags 等）
	return (
		<div className="mt-4">
			<button
				type="button"
				onClick={() => setOpen((v) => !v)}
				className="flex w-full items-center justify-center gap-1.5 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
			>
				<History className="size-3.5" />
				{t("main.preview.diffAt", { time: updWhen(base.at) })}
				{/* 相邻 JSX 文本是同一文本节点（flex 容器一个匿名 item，gap-1.5
				    不生效）——「更新于 HH:MM」与「查看变更」粘连，显式空格分隔
				    （2026-11-02 collector_5b30c84f） */}
				{" "}
				{open ? t("main.preview.hideDiff") : t("main.preview.showDiff")}
				<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
			</button>
			<div
				className={cn(
					"grid transition-[grid-template-rows,opacity] duration-300 ease-out",
					open ? "[grid-template-rows:1fr] opacity-100" : "opacity-0 [grid-template-rows:0fr]"
				)}
			>
				<div className="min-h-0 overflow-hidden">
					<div className="rounded-2xl bg-muted/40 py-2 text-[13px] leading-relaxed">
						{/* 标题变更：一行旧 → 新（del 红 / add 绿同款语义色） */}
						{titleChanged && (
							<div className="border-y border-border/60 px-3.5 py-1.5">
								<div className="whitespace-pre-wrap break-words text-red-600/90 line-through decoration-red-600/40 dark:text-red-400/90">
									{base.title || t("main.preview.emptyTitle")}
								</div>
								<div className="whitespace-pre-wrap break-words text-emerald-700 dark:text-emerald-400">
									{curTitle || t("main.preview.emptyTitle")}
								</div>
							</div>
						)}
						{rows.map((r, i) =>
							r.kind === "skip" ? (
								<div
									key={i}
									className="select-none px-3.5 py-0.5 text-center text-[11px] text-muted-foreground/50"
								>
									⋯ {r.n}
								</div>
							) : (
								<div
									key={i}
									className={cn(
										"whitespace-pre-wrap break-words px-3.5",
										r.kind === "del" &&
											"bg-red-500/[0.07] text-red-600/90 line-through decoration-red-600/40 dark:text-red-400/90",
										r.kind === "add" && "bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-400",
										r.kind === "same" && "text-muted-foreground"
									)}
								>
									{/* 行内精细化（spans）：变更片段在行内精确高亮——del 行里
									    只有删掉的部分深红底（其余划线文保上下文），add 行里只有
									    新增部分深绿底；same 片段继承行样式（collector_5b30c84f
									    「diff 要精准」）。无 spans = 整行级渲染不变 */}
									{r.spans
										? r.spans.map((s, k) =>
												s.kind === "same" ? (
													<span key={k}>{s.text}</span>
												) : (
													<span
														key={k}
														className={cn(
															"rounded-sm font-medium",
															s.kind === "del"
																? "bg-red-500/30 text-red-700 dark:bg-red-500/35 dark:text-red-300"
																: "bg-emerald-500/35 text-emerald-800 dark:bg-emerald-500/40 dark:text-emerald-200"
														)}
													>
														{s.text}
													</span>
												)
											)
										: (r.text || " ")}
								</div>
							)
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
