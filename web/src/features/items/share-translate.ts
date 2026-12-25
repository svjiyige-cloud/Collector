// ─── @发送收件侧自动翻译（2026-10-28 collector_530cb8ce「自动 AI 翻译，
//     适配对方的语言」）───
// 发送侧预译文（share.ts translateForRecipient → metadata.translations[我的
// uid]）是第一优先，但有两个缺口本模块兜底：①对方跑老版本客户端/没生成
// 译文；②发送侧语言判断失手（如印尼成员发英文给我）。收件侧把内容翻成
// **我的语言**（currentLang——账号 lang > 本机总线 > 系统语言）。
//
// ⚠️ 收件人对条目无写权限（行级只读共享），译文**只能落本地缓存**
// （localStorage，键按团队+账号分域——account-scope 的 DATA_PREFIXES 已
// 登记 `collector:share-tr:`，换号/切团队不串）。缓存键带内容 hash：原件
// 共享语义下发送者后续编辑（内容变）自动重翻。
//
// 幂等三层：缓存命中（译文/skip）短路、in-flight 拦同条并发、串行队列防
// 团队群发轰炸。完成经 window 事件 `collector:share-tr` 通知打开中的
// SharedPreview 刷新（detail = {id}）。
import type { Item } from "@/lib/realtime";
import { myUid } from "@/lib/platform-auth";
import { currentAppId } from "@/lib/app-scope";
import { logDiag } from "@/lib/diag";
import {
	currentLang,
	myTranslationOf,
	translatePrompt,
	writeShareTranslation,
	NO_TRANSLATE,
	TR_STRUCT_V,
} from "./share";
import { langMatchesContent, translationLangMismatch } from "./share-lang";
import { shareHistoryOf } from "./share-update";
import { contentOf, trivialEdit } from "./trivial-edit";

export interface SharedTranslation {
	lang: string;
	text: string;
}

/** 译文缓存条目。v = 结构代次（TR_STRUCT_V，2026-11-07 collector_a81ab210）：
 *  旧代缓存（挤行/截断时代产物）读侧当缺失——同键旧 text 不命中，走 AI
 *  重翻落新代次。skip 条目的结构代次是 sv（见 SKIP_STRUCT_V）。 */
type CacheEntry =
	| { lang: string; text: string; at: number; v?: number }
	| { skip: 1; at: number; why?: "same" | "fail"; sv?: number };

/** skip 判定结构代次（2026-11-16 collector_0853b8f8「复测也未翻译」）：v1
 *  时代 same 的落点混着**确定性结论**（源头预判同语言、AI 回哨兵）与**模型
 *  行为推断**（译文==原文 / 书写系别不符 / 空回执）——后者把「模型没执行
 *  翻译」当成「无需翻译」，latin 内容语言不可知时（en/id 同书写）复述≠
 *  无需翻译，误杀成永久盲区：retryFail 不放行、watcher 5min 轮也短路、
 *  不留任何日志（服务端无 translations + 无 share-tr 失败记录的双无症状
 *  实锤）。v2 把非确定性结局全部归 fail（TTL 后重试 + retryFail 放行），
 *  存量 skip（无 sv）一律按可重试处理——重跑一次 AI 无害，真无需翻译的
 *  会重新落 same（这次带 sv 收敛），与 v1 时代「无 why 存量按可重试」同款
 *  治愈手法。 */
const SKIP_STRUCT_V = 2;

/** 失败类 skip 的重试间隔（2026-11-02 collector_20e95cf2「回复不能漏翻译」）：
 *  AI 调用失败（网络/接口抖动）也记 skip 防风暴，但**一次性失败不该终身不译**
 *  ——10 分钟后允许重试。why:"same"（预判同语言 / AI 回哨兵 / 复述且书写
 *  系别与目标一致）是确定性结论，永久有效；无 sv 的存量条目按可重试处理。 */
const SKIP_FAIL_TTL_MS = 10 * 60_000;

/** skip 记账是否仍在有效期（same 永久；fail/无 sv 存量过期/当场放行重试）。 */
function skipActive(v: CacheEntry): boolean {
	if (!("skip" in v)) return false;
	if (v.sv !== SKIP_STRUCT_V) return false; // 存量 skip：一律可重试（见 SKIP_STRUCT_V）
	if (v.why === "same") return true;
	return v.at + SKIP_FAIL_TTL_MS > Date.now();
}

const PREFIX = "collector:share-tr:";
const CAP = 300; // FIFO 上限（条目量级小，纯防垃圾）

/** 内容指纹（title+body → FNV-1a base36）：内容变了缓存键变 = 自动重翻。 */
function hashOf(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

function cacheKey(item: Pick<Item, "id" | "title" | "body">): string | null {
	const uid = myUid();
	if (!uid) return null;
	return `${PREFIX}${currentAppId()}/${uid}/${item.id}:${hashOf(contentOf(item))}`;
}

function readRaw(key: string): CacheEntry | null {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? "null");
		return v && typeof v === "object" && typeof v.at === "number" ? (v as CacheEntry) : null;
	} catch {
		return null;
	}
}

function writeRaw(key: string, entry: CacheEntry) {
	try {
		localStorage.setItem(key, JSON.stringify(entry));
		trimToCap();
	} catch {
		/* 隐私模式/配额——会话内 inflight 仍去重，可接受 */
	}
}

/** FIFO 兜底清理：同前缀超 CAP 条时删最旧（at 排序）。 */
function trimToCap() {
	const rows: { key: string; at: number }[] = [];
	for (let i = 0; i < localStorage.length; i++) {
		const k = localStorage.key(i);
		if (!k?.startsWith(PREFIX)) continue;
		const at = readRaw(k)?.at ?? 0;
		rows.push({ key: k, at });
	}
	if (rows.length <= CAP) return;
	rows.sort((a, b) => a.at - b.at);
	for (const r of rows.slice(0, rows.length - CAP)) localStorage.removeItem(r.key);
}

/** 本地译文（同步读；无/未翻/skip/**旧代次**返回 null——旧代当缺失重翻）。 */
export function readLocalTranslation(
	item: Pick<Item, "id" | "title" | "body">
): SharedTranslation | null {
	const key = cacheKey(item);
	if (!key) return null;
	const v = readRaw(key);
	return v && "text" in v && v.v === TR_STRUCT_V ? { lang: v.lang, text: v.text } : null;
}

/** 收件译文合并口径：发送侧预译文（metadata，跨端随条目走）优先 → 收件端
 *  本地缓存兜底。SharedPreview / 翻译 watcher 共用。 */
export function sharedTranslationOf(
	item: Pick<Item, "id" | "title" | "body" | "metadata">
): SharedTranslation | null {
	return myTranslationOf(item) ?? readLocalTranslation(item);
}

/** 翻译状态（SharedPreview 的 loading/入口判定）：ready=有译文；pending=
 *  在翻；skip=已判无需翻译（AI 回 NO_TRANSLATE/失败记账）；none=可触发。 */
export function translationStateOf(
	item: Pick<Item, "id" | "title" | "body" | "metadata">
): "ready" | "pending" | "skip" | "none" {
	if (sharedTranslationOf(item)) return "ready";
	const key = cacheKey(item);
	if (!key) return "skip";
	if (inflight.has(key)) return "pending";
	// 旧 hash 键的 skip 不算数（内容已变），只看当前键；失败类 skip 过期后
	// 回 "none"（打开预览/线程自动重试，见 SKIP_FAIL_TTL_MS）
	const raw = readRaw(key);
	if (raw && "skip" in raw && skipActive(raw)) return "skip";
	return "none";
}

const inflight = new Map<string, Promise<SharedTranslation | null>>();

/** 微改沿用（2026-11-06 collector_7c61038a「只是删掉了前边的逗号，你也
 *  重新生成译文？」）：内容 hash 变了但内容实质没变多少时，不重跑 AI——
 *  从 shareHistory **最新快照往回**找第一个「有缓存译文 / 确定性 skip」的
 *  版本（发送侧每次编辑都留快照，翻译过的那版必在快照里——FIFO 10 版内），
 *  且该版内容与当前内容 trivialEdit → 旧缓存**复制**到新键（旧键保留：
 *  发送者改回原文时同 hash 直接命中；链式沿用每版都有落点）。不沿用的
 *  情形：旧译文语言 ≠ 当前目标语言（语言变了旧译文不作数）；fail 类 skip
 *  （一次性失败，微改后正该重试——no879eiF 同精神）。shareHistory 缺失
 *  （老条目无编辑留档）→ 无从判定，回落现状重翻。 */
function reusableCacheEntry(
	item: Pick<Item, "id" | "title" | "body" | "metadata">,
	newKey: string,
	target: string,
): CacheEntry | null {
	const uid = myUid();
	if (!uid) return null;
	const appId = currentAppId();
	const content = contentOf(item);
	const snapshots = shareHistoryOf(item);
	for (let i = snapshots.length - 1; i >= 0; i--) {
		const prev = contentOf(snapshots[i]!);
		const prevKey = `${PREFIX}${appId}/${uid}/${item.id}:${hashOf(prev)}`;
		if (prevKey === newKey) continue; // 同内容同 hash（防御，正常走不到）
		const entry = readRaw(prevKey);
		if (!entry) continue;
		if ("text" in entry) {
			if (entry.v !== TR_STRUCT_V) continue; // 旧代译文（挤行时代）：不沿用，重翻
			if (entry.lang !== target) continue; // 语言变了：旧译文不作数
		} else if (entry.why !== "same") {
			continue; // fail 类 skip：微改后重试，不沿用
		}
		if (!trivialEdit(prev, content)) continue;
		return entry;
	}
	return null;
}

/** 串行队列：团队群发一批进来时逐条翻（不并发轰 /api/content）。 */
let queueTail: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
	const run = queueTail.then(fn, fn);
	queueTail = run.catch(() => {});
	return run;
}

/** 兜底译文跨端写回（2026-11-09 collector_2b5072f3「发给我的消息未翻译成
 *  中文」）：收件侧译文此前只落本端 localStorage——不跨端，发送侧预译缺失
 *  （对方老版本客户端没跑 translateForRecipient）时其他端永远看不到（实锤
 *  时间线：21:50 外文回复到达，owner 桌面没开、手机 2 分钟后才提问——单端
 *  兜底救不了多端）。翻完经 gw share-tr-write 收件人分支写进 metadata
 *  .translations[我的 uid]（服务端原子合并），全端 live 可见（读侧
 *  myTranslationOf 本就 metadata 优先）。fire-and-forget：失败静默——本地
 *  缓存已落、本端显示不受影响，metadata 未写上时本端仍走本地兜底。 */
function syncTranslationToServer(
	item: Pick<Item, "id">,
	uid: string,
	text: string,
	lang: string
): void {
	void writeShareTranslation(item.id, uid, text, lang, TR_STRUCT_V).catch(() => {});
}

/** 确保这条收件内容有「我的语言」译文（幂等）：发送侧译文/本地缓存/skip/
 *  in-flight 命中即短路；否则排队 AI 翻译并落缓存。失败也记 skip（防重试
 *  风暴；内容变化自动重试）。完成（含 skip）派发 collector:share-tr 事件。
 *  retryFail（2026-11-16 collector_d62555bc 配套）：失败类 skip（why:"fail"
 *  的 TTL 盲区）不短路、当场重试——用户点开预览/线程是显式消费时刻，比
 *  5min watcher + 10min TTL 更该有译文；same 类 skip 是确定性结论，仍短路
 *  （retryFail 只放行 fail，不重跑「无需翻译」）。失败后照旧记账刷新 at，
 *  同一预览会话 effect 不重跑，无风暴。 */
export function ensureSharedTranslation(
	item: Pick<Item, "id" | "title" | "body" | "metadata">,
	opts?: { retryFail?: boolean }
): Promise<SharedTranslation | null> {
	const key = cacheKey(item);
	if (!key) return Promise.resolve(null);
	const target = currentLang();
	const cached = readRaw(key);
	// 源头预判（2026-10-28 collector_02a6f664）：内容已是我的语言 → 不调 AI
	// 直接记 skip（顺带覆盖旧版本落下的假译文缓存）；dispatch 事件停掉打开
	// 中 SharedPreview 的转圈（skip 态不是 pending/none）
	// ⚠️ 既有 skip-same 短路（2026-12-12 写 churn 根治）：此前本分支**无条件**
	//    重写缓存 + 派发事件。useSharedTranslate / useAgentSentTranslate 的
	//    effect 依赖 live 订阅数组重跑，每次都把所有共享条目过一遍 ensure——
	//    结果每轮渲染对每条中文条目都 setItem 一次（writeRaw 里还带 trimToCap
	//    全量扫描）并派发事件，形成「写 → 事件 → 重渲 → 再写」自增强循环：
	//    实锤 WAL 12h 膨胀 1GB（share-tr 键在 WAL 出现 4499 次，第二名仅 100）、
	//    两个 WebView 各涨到 3.4-3.8G。缓存已命中当前代次时直接短路（不写、
	//    不派发——状态本就没变）。
	if (langMatchesContent(target, contentOf(item))) {
		const sameSkipCached =
			cached && "skip" in cached && cached.why === "same" && cached.sv === SKIP_STRUCT_V;
		if (!sameSkipCached) {
			writeRaw(key, { skip: 1, at: Date.now(), why: "same", sv: SKIP_STRUCT_V });
			window.dispatchEvent(new CustomEvent("collector:share-tr", { detail: { id: item.id } }));
		}
		return Promise.resolve(null);
	}
	if (cached) {
		// 旧代译文（无当前 TR_STRUCT_V）当缺失——不短路，落下去重翻
		if ("text" in cached && cached.v === TR_STRUCT_V)
			return Promise.resolve({ lang: cached.lang, text: cached.text });
		// skip：同语言（same）或失败未过期 → 短路；失败已过期 → 落下去重试；
		// retryFail 时失败类盲区也放行（见函数头注释）
		const failRetry = opts?.retryFail === true && "skip" in cached && cached.why === "fail";
		if (skipActive(cached) && !failRetry) return Promise.resolve(null);
	}
	// 微改沿用（collector_7c61038a）：hash miss 不必然重翻——shareHistory
	// 里上一版有缓存且内容只差标点/空白/占比极小的改动 → 复制到新键沿用，
	// 不进 AI 队列（旧缓存平滑兼容：迁移只多省 AI 调用，不会新增）
	const reuse = reusableCacheEntry(item, key, target);
	if (reuse) {
		writeRaw(key, { ...reuse, at: Date.now() }); // at 刷新：FIFO 按 at 淘汰，沿用=最近有用
		const ruid = myUid();
		if ("text" in reuse && ruid) syncTranslationToServer(item, ruid, reuse.text, reuse.lang);
		window.dispatchEvent(new CustomEvent("collector:share-tr", { detail: { id: item.id } }));
		return Promise.resolve("text" in reuse ? { lang: reuse.lang, text: reuse.text } : null);
	}
	const pending = inflight.get(key);
	if (pending) return pending;
	const run = enqueue(async () => {
		try {
			const content = contentOf(item);
			if (!content) return null;
			if (myTranslationOf(item)) return null; // 发送侧译文中途到位
			const { generateContent } = await import("@/lib/content");
			const { answer } = await generateContent(translatePrompt(content, target));
			const text = answer.trim();
			// AI 回复的结局分类（2026-11-16 collector_0853b8f8 重分类——此前复述/
			//   系别不符/空回执一律记 same 永久短路，把「模型没执行翻译」误判成
			//   「无需翻译」，latin 内容语言不可知时误杀成无日志盲区）：
			//   ① 正常译文（非空、非哨兵、非复述、书写系别与目标一致）→ 落缓存
			//   ② 哨兵 NO_TRANSLATE → 模型明确判定内容已是目标语言：确定性 same
			//   ③ 书写系别与目标不符（模型回了段解释/复述了外文原文，2026-11-02
			//      collector_ce7c0b59 形态）→ **fail**：没执行翻译是模型行为不是
			//      内容属性，重试合理（TTL 后 watcher / retryFail 打开预览都会再试）
			//   ④ 空回执 → fail（异常态，同上）
			//   ⑤ 复述原文且书写系别与目标一致 → same：内容大概率真是目标语言
			//      （模型对已是目标语言的内容会复述而非回哨兵），不存「假译文」
			if (text === NO_TRANSLATE) {
				writeRaw(key, { skip: 1, at: Date.now(), why: "same", sv: SKIP_STRUCT_V });
				return null;
			}
			if (!text || translationLangMismatch(target, text)) {
				writeRaw(key, { skip: 1, at: Date.now(), why: "fail", sv: SKIP_STRUCT_V });
				return null;
			}
			if (text === content) {
				writeRaw(key, { skip: 1, at: Date.now(), why: "same", sv: SKIP_STRUCT_V });
				return null;
			}
			const tr: SharedTranslation = { lang: target, text };
			writeRaw(key, { lang: target, text, at: Date.now(), v: TR_STRUCT_V });
			// 跨端写回（fire-and-forget）：本端缓存兜底显示，metadata 让
			// 其他端 live 拿到同一译文（见 syncTranslationToServer 注释）
			const uid = myUid();
			if (uid) syncTranslationToServer(item, uid, text, target);
			return tr;
		} catch (e) {
			writeRaw(key, { skip: 1, at: Date.now(), why: "fail", sv: SKIP_STRUCT_V }); // 失败记账（TTL 后重试，内容变了也重试）
			// 失败留痕（2026-11-09 collector_2b5072f3 排查教训：catch 全静默，
			// 设备日志无任何痕迹，「没译文」只能靠猜）——ask.ts item-ask 同款
			const msg = e instanceof Error ? e.message : String(e);
			logDiag("share-tr", `收件翻译失败 ${item.id}：${msg}`, "warn");
			return null;
		} finally {
			inflight.delete(key);
			window.dispatchEvent(new CustomEvent("collector:share-tr", { detail: { id: item.id } }));
		}
	});
	inflight.set(key, run);
	return run;
}
