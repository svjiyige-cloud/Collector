// ─── 通知正文外文块的机器翻译（2026-12-24 collector_7dbeeac2「英文我咋看？还是
//     要翻译成中文啊！」）───
// 识别与回填在 notice-lang.ts（纯函数）；本文件是它的数据层：按「读者语言 +
// 段落原文」把外文块送 /api/content 翻译通道（translatePrompt，与 @发送译文同一
// 个翻译引擎 system），译文落本机缓存，渲染层按块回填。
//
// 触发时机 = **内容真的在屏上**：通知中心里详情默认收起，收起时不翻详情里的
// 外文（不为一屏看不见的句子花 AI 调用）；展开 / 单条直达弹窗才翻。每段至多
// 一次调用（段内多块合并送翻，逐段对应拆回）。
//
// 这里只是**兜底**：上游（反馈流水线）自带译文的通知（原文下一段以「译文：」
// 开头）不走 AI，译文直接显示——用户点名「反馈会话那边已经翻译过了，你又重新
// 翻译？」。识别与转换在 notice-lang.ts 的 untranslated / applyUpstreamTranslations。
//
// 缓存键按团队 + 账号分域（account-scope 的 DATA_PREFIXES 已登记
// `collector:notice-tr:`）。失败记 skip（10 分钟 TTL 后再见再试），防重试风暴；
// 段落数对不上 / 回执语言不符按失败处理——宁可不显示译文，不显示错译文。
import { useEffect, useMemo, useReducer } from "react";
import { useT } from "@/i18n";
import { myUid } from "@/lib/platform-auth";
import { currentAppId } from "@/lib/app-scope";
import { logDiag } from "@/lib/diag";
import { translationLangMismatch } from "@/features/items/share-lang";
import { trivialEdit } from "@/features/items/trivial-edit";
import { applyUpstreamTranslations, foreignBlocksOf, injectTranslations, type ForeignBlock } from "./notice-lang";

const PREFIX = "collector:notice-tr:";
const CAP = 400; // FIFO 上限（纯防垃圾）
/** 失败类 skip 的重试间隔：一次性失败不该终身不译。 */
const FAIL_TTL_MS = 10 * 60_000;
/** 单次送翻的字符预算（translatePrompt 截 6000，留余量；超出的块这次不翻）。 */
const BUDGET = 5200;

type Entry =
	| { lang: string; map: Record<string, string>; at: number }
	| { skip: 1; at: number; why: "same" | "fail" };

function hashOf(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

function readEntry(key: string): Entry | null {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? "null");
		return v && typeof v === "object" && typeof v.at === "number" ? (v as Entry) : null;
	} catch {
		return null;
	}
}

let known = -1; // 本会话已知的同前缀键数（-1 = 还没数过）
function writeEntry(key: string, entry: Entry) {
	try {
		localStorage.setItem(key, JSON.stringify(entry));
		if (known < 0) known = countPrefix();
		else known++;
		if (known > CAP) {
			trimToCap();
			known = CAP;
		}
	} catch {
		/* 隐私模式 / 配额——会话内仍能显示（调用方拿到返回值），下次再试 */
	}
}

function countPrefix(): number {
	let n = 0;
	for (let i = 0; i < localStorage.length; i++) {
		if (localStorage.key(i)?.startsWith(PREFIX)) n++;
	}
	return n;
}

/** FIFO 清理：同前缀超 CAP 条时删最旧。只在超限时扫一次，不逐写全扫。 */
function trimToCap() {
	const rows: { key: string; at: number }[] = [];
	for (let i = 0; i < localStorage.length; i++) {
		const key = localStorage.key(i);
		if (!key?.startsWith(PREFIX)) continue;
		rows.push({ key, at: readEntry(key)?.at ?? 0 });
	}
	rows.sort((a, b) => a.at - b.at);
	for (const r of rows.slice(0, rows.length - CAP)) localStorage.removeItem(r.key);
}

function entryActive(v: Entry): boolean {
	if (!("skip" in v)) return true;
	return v.why === "same" || v.at + FAIL_TTL_MS > Date.now();
}

/** 缓存键：读者语言 + 段落原文的内容指纹；没有外文块 / 没有账号 → null。 */
export function trKeyOf(target: string, part: string | null | undefined): string | null {
	if (!part) return null;
	const uid = myUid();
	if (!uid) return null;
	const blocks = foreignBlocksOf(part, target);
	if (!blocks.length) return null;
	return `${PREFIX}${currentAppId()}/${uid}/${hashOf(target + "\n" + part)}`;
}

const inflight = new Map<string, Promise<void>>();

/** 串行队列：通知中心一屏多张卡同时要译文时逐段翻（不并发轰 /api/content）。 */
let queueTail: Promise<unknown> = Promise.resolve();
function enqueue(fn: () => Promise<void>): Promise<void> {
	const run = queueTail.then(fn, fn);
	queueTail = run.catch(() => {});
	return run;
}

/** 回执按空行拆回逐段（模型偶发把整段包进代码围栏，先剥）。 */
function splitParas(answer: string): string[] {
	let text = answer.trim();
	const fenced = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(text);
	if (fenced) text = fenced[1]!.trim();
	return text
		.split(/\n\s*\n/)
		.map((p) => p.replace(/\s*\n\s*/g, " ").trim())
		.filter(Boolean);
}

async function translatePart(key: string, target: string, part: string): Promise<void> {
	try {
		const chosen: ForeignBlock[] = [];
		let used = 0;
		for (const b of foreignBlocksOf(part, target)) {
			if (used + b.text.length > BUDGET) break;
			chosen.push(b);
			used += b.text.length + 2;
		}
		let map: Record<string, string> = {};
		let same = 0;
		let aligned = true;
		if (chosen.length) {
			const [{ generateContent }, { translatePrompt, NO_TRANSLATE }] = await Promise.all([
				import("@/lib/content"),
				import("@/features/items/share"),
			]);
			const { answer } = await generateContent(translatePrompt(chosen.map((b) => b.text).join("\n\n"), target));
			const paras = splitParas(answer);
			// 整批哨兵（内容全是目标语言里的专名 / 术语）：确定性结论，逐块都是「无需翻译」
			if (paras.length === 1 && paras[0] === NO_TRANSLATE) {
				writeEntry(key, { skip: 1, at: Date.now(), why: "same" });
				return;
			}
			aligned = paras.length === chosen.length;
			if (aligned) {
				chosen.forEach((b, i) => {
					const tr = paras[i]!;
					// 哨兵 / 复述原文 = 这块本就是目标语言（专名、术语），不显示「译文」
					if (tr === NO_TRANSLATE || tr === b.text || trivialEdit(tr, b.text)) {
						same++;
						return;
					}
					// 回执书写系别与目标不符 = 模型没执行翻译（回了解释）→ 丢弃
					if (translationLangMismatch(target, tr)) return;
					map[b.key] = tr;
				});
			} else {
				logDiag("notice-tr", `通知外文块翻译未对齐：收到 ${paras.length} 段 / 送出 ${chosen.length} 块`, "warn");
			}
		}
		if (Object.keys(map).length) {
			writeEntry(key, { lang: target, map, at: Date.now() });
		} else {
			// 全部「无需翻译」才是确定性结论（永久）；没对齐 / 回执被丢 = 失败，TTL 后重试
			writeEntry(key, { skip: 1, at: Date.now(), why: aligned && same === chosen.length ? "same" : "fail" });
		}
	} catch (e) {
		writeEntry(key, { skip: 1, at: Date.now(), why: "fail" });
		const msg = e instanceof Error ? e.message : String(e);
		logDiag("notice-tr", `通知翻译失败：${msg}`, "warn");
	} finally {
		inflight.delete(key);
	}
}

/** 确保这段外文有「读者语言」译文（幂等）：已有结论 / 在翻即短路，否则排队
 *  送翻并落缓存。完成（含 skip）后返回——调用方据此重读缓存。 */
export function ensureNoticeTranslation(target: string, part: string): Promise<void> {
	const key = trKeyOf(target, part);
	if (!key) return Promise.resolve();
	const cached = readEntry(key);
	if (cached && entryActive(cached)) return Promise.resolve();
	const pending = inflight.get(key);
	if (pending) return pending;
	const run = enqueue(() => translatePart(key, target, part));
	inflight.set(key, run);
	return run;
}

/** 测试 / 排障：清掉本前缀缓存并复位计数。 */
export function resetNoticeTranslations(): void {
	const keys: string[] = [];
	for (let i = 0; i < localStorage.length; i++) {
		const k = localStorage.key(i);
		if (k?.startsWith(PREFIX)) keys.push(k);
	}
	keys.forEach((k) => localStorage.removeItem(k));
	known = -1;
}

/** 给定各段原文（slot → 段落 md），返回回填了译文的渲染输入；shown = 此刻真
 *  在屏上的 slot（只有它们会触发翻译与插入译文）。 */
export function useNoticeTranslation(
	parts: Record<string, string | null | undefined>,
	shown: readonly string[]
): Record<string, string> {
	const { locale } = useT();
	const [tick, arrived] = useReducer((n: number) => n + 1, 0);
	const keys = useMemo(() => {
		const out: Record<string, string | null> = {};
		for (const slot of Object.keys(parts)) out[slot] = trKeyOf(locale, parts[slot]);
		return out;
	}, [locale, parts]);
	const shownKey = shown.join("\u0000");
	useEffect(() => {
		let alive = true;
		const jobs: Promise<void>[] = [];
		for (const slot of shown) {
			if (keys[slot]) jobs.push(ensureNoticeTranslation(locale, parts[slot]!));
		}
		if (!jobs.length) return;
		void Promise.all(jobs).then(
			() => {
				if (alive) arrived();
			},
			() => {}
		);
		return () => {
			alive = false;
		};
	}, [keys, shownKey, locale, parts]);
	// 译文到位（tick）才重算；屏外段落原样返回
	return useMemo(() => {
		const onScreen = shownKey.split("\u0000");
		const out: Record<string, string> = {};
		for (const [slot, raw] of Object.entries(parts)) {
			if (!raw) {
				out[slot] = "";
				continue;
			}
			const key = keys[slot];
			const entry = key ? readEntry(key) : null;
			// 没有缓存条目 = 在翻（插「翻译中」占位）；有条目但没这块的译文（失败 /
			// 无需翻译）= null，什么都不插
			const text =
				key && onScreen.includes(slot)
					? injectTranslations(raw, locale, (bk) =>
							entry ? ("map" in entry ? (entry.map[bk] ?? null) : null) : undefined
						)
					: raw;
			// 上游自带的译文（「译文：…」）不花 AI 调用——收起的详情里也照常回填，
			// 展开即见。顺序固定：先兜底回填（它认得上游译文、不重复翻），再转载体
			out[slot] = applyUpstreamTranslations(text, locale);
		}
		return out;
	}, [keys, parts, shownKey, locale, tick]);
}
