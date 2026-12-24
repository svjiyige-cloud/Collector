/**
 * 连接诊断日志（2026-09-25）：换票/WS 各环节的最近事件环形缓冲——
 * 「离线」徽标点击弹出、一键复制贴给排查用。
 *
 * 持久化 localStorage（跨重启可见：手机上「一直是离线」的现场不会因重启丢失）。
 * 上限 80 条（FIFO 丢最老）；正文短小（详情截 300 字），不担心 quota。
 *
 * 云同步（2026-10-25 collector_0e4d891b；2026-10-28 窗口 5min→3h）：本地照旧，
 * 另把**最近 3 小时**条目实时上报到 settings 行 `deviceLog:<设备id>:<窗口形态>`，
 * Collector MCP 的 get_device_log 直拉排障——用户手机出问题时 Agent 不连设备
 * 也能看到日志。约束见下方云同步段注释。
 *
 * ⚠️ 本地持久化不是可靠前提（2026-11-28 collector_466385fe）：WKWebView 的
 * localStorage 写路径可整段静默失效（读好写坏）——写失败走**内存兜底环**
 * （见 write() 注释），读侧归并（readDiag/dump/上报），云端行附 diagStorage
 * 健康位自证冻结。诊断通道不许依赖被诊断的存储层。
 */
import { currentLocale, tCurrent } from "@unified-service/i18n";
import { isAndroidApp, isDesktop, isIOSApp } from "@/lib/platform";
import { localClock, localDate, localStamp, localTzLabel } from "@/lib/local-time";
// 中文模板即匹配目录（见文件尾「日志 i18n」段）：静态 import 纯字典文件
// 不经过 @/i18n 业务壳——diag 被 platform-auth/realtime 顶层引用，走壳会
// 成环（壳里 import platform-auth）。字典本身由壳的 glob 一并装载。
import zhDiag from "@/i18n/locales/zh/diag";

/** 日志级别（2026-10-26 collector_1h2vw774；2026-10-27 collector_bf33d777
 *  收紧红点口径）：**只有 error 未读时日志入口亮慢闪红点**——红点专属
 *  真故障（连接断/写入失败/数据丢失），warn 是「非致命、可恢复的软失败」
 *  （自动重试/降级跳过），面板里以琥珀警告色呈现、不闪红点，与 error
 *  区分；info 只是留痕不打扰。 */
export type DiagLevel = "error" | "warn" | "info";

export interface DiagEntry {
	ts: number;
	kind: string;
	detail: string;
	/** 新条目显式记录；存量条目无此字段，读侧由 levelOf() 现推。 */
	level?: DiagLevel;
}

import { uploadDiag } from "./diag-upload";
import { localRows } from "./local-rows";
const KEY = "collector:diag";
/** 已读水位（时间戳）：开日志面板即写。红点 = 最新异常条目 ts > 本值。 */
const SEEN_KEY = "collector:diagSeenAt";
// 400 条（2026-10-28 随云端 3h 窗口放大，原 80 只够 ~50 分钟）：高频期 3h 约
// 300 条；条均 ~350B，quota（~140KB）远在安全区。复制/面板全量同口径。
const MAX = 400;

const events = localRows<DiagEntry>(KEY, e => String(e.ts));
let sorted: DiagEntry[] | null = null;
if (typeof window !== "undefined") window.addEventListener("storage", e => {
  if (e.key == null || e.key === KEY || e.key.startsWith(KEY + ":row:")) sorted = null;
});
function read(): DiagEntry[] {
  try {
    return sorted ??= [...events.all().values()].sort((a,b) => a.ts - b.ts);
  } catch { return []; }
}
function appendDisk(entry: DiagEntry) {
  const rows = read();
  events.put(entry);
  rows.push(entry);
  while (rows.length > MAX) events.remove(String(rows.shift()!.ts));
}

const memRing: DiagEntry[] = [];
let storageBrokenSince = 0;
let storageWriteErr = "";

function pushMem(e: DiagEntry) {
	const lastM = memRing.at(-1);
	if (lastM && lastM.ts === e.ts && lastM.kind === e.kind && lastM.detail === e.detail) return;
	memRing.push(e);
	if (memRing.length > MAX) memRing.splice(0, memRing.length - MAX);
}

function write(last: DiagEntry) {
	try {
		appendDisk(last);
		if (storageBrokenSince) {
			// 恢复：先把兜底环积压条目回灌磁盘（失败再进 catch 重新标故障）
			for (const e of memRing) if (!events.all().has(String(e.ts))) appendDisk(e);
      sorted = null;
			memRing.length = 0; // 回灌成功：环内条目已在盘上，清环防 readDiag 双显
			const wasErr = storageWriteErr;
			storageBrokenSince = 0;
			storageWriteErr = "";
			pushMem({
				ts: Date.now(),
				kind: "diag-storage",
				level: "info",
				detail: `诊断日志本地持久化已恢复（此前失败：${wasErr.slice(0, 80)}）`,
			});
		}
	} catch (e) {
		const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
		if (!storageBrokenSince) {
			storageBrokenSince = Date.now();
			pushMem({
				ts: Date.now(),
				kind: "diag-storage",
				level: "error",
				detail: `诊断日志本地持久化失败（${errText.slice(0, 120)}）——后续日志只进内存并随云端上报，本地缓冲冻结在此前状态`,
			});
		}
		storageWriteErr = errText;
		console.error(`[diag] 本地持久化失败（条目进内存兜底，随上报上云）：${errText}`);
		// 本次要写的新条目兜底进内存环（合成条目自身不重复入环）

		if (last && last.kind !== "diag-storage") pushMem(last);
	}
}

/** 磁盘缓冲 + 内存兜底环按时间归并（纯函数，node 直测）。写路径健康时内存环
 *  为空、恒等返回磁盘视图；冻结期间新事件全部来自内存环。 */
export function mergeDiskMem(disk: DiagEntry[], mem: DiagEntry[] = memRing): DiagEntry[] {
	if (mem.length === 0) return disk;
	return [...disk, ...mem].sort((a, b) => a.ts - b.ts);
}

// ─── 日志 i18n（2026-10-26 collector_1h2vw774「日志要根据用户语言环境去写，
//     不要固定用中文」）──────────────────────────────────────────────────
// 调用点遍布 lib/features（含并行会话正在改的文件），因此不改 80+ 处日志
// 文案，而是靠消息模板目录翻译：zh/diag.ts 的中文模板即匹配目录，动态段写成
// {var}，读侧（展示/复制/上云）逐条匹配后按当前语言取文案。
// **存储恒留中文源**（2026-10-26 collector_1c1286b6：只写时翻译会让切语言后
// 的历史条目语言错位——英文环境仍看到旧中文），语言切换对全部历史条目即时
// 生效。匹配不到（动态错误原文等）原样透传。
// ⚠️ 纪律：**新增/改动 logDiag 调用点必须同步增改模板**（zh/en 各一份、占位符
// 位置一致）——漏了不会报错，只会在英文环境静默透传中文（2026-10-26 自检就
// 捞出 16 条这样的历史漏网 + Windows 更新新日志）。
// 走 @unified-service/i18n 而非 @/i18n 业务壳：diag 被 platform-auth /
// realtime 顶层引用，壳里又 import platform-auth，静态走壳会成环。字典仍由
// 业务壳的 glob 装载（同一份模块实例）。
type CompiledTemplate = { re: RegExp; names: string[]; key: string; literals: number };

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compileTemplate(tpl: string, key: string): CompiledTemplate {
	const names: string[] = [];
	const matches = [...tpl.matchAll(/\{(\w+)\}/g)];
	let src = "^";
	let last = 0;
	for (let i = 0; i < matches.length; i++) {
		const m = matches[i];
		src += escRe(tpl.slice(last, m.index));
		names.push(m[1]);
		// 末位参数贪婪吃满（错误原文里常有全角冒号等分隔符）；其余非贪婪，
		// 避免 URL/文件名把后面的分隔符一起吞掉。
		src += i === matches.length - 1 ? "(.+)" : "(.+?)";
		last = m.index + m[0].length;
	}
	src += escRe(tpl.slice(last)) + "$";
	return {
		re: new RegExp(src, "s"),
		names,
		key,
		literals: tpl.replace(/\{\w+\}/g, "").length,
	};
}

/** 模板按字面量长度排序：带同源旁证的长模板先匹配，再落核心短模板。 */
const MSG_TEMPLATES: CompiledTemplate[] = Object.entries(zhDiag)
	.filter(([key, v]) => key.startsWith("diag.msg.") && typeof v === "string")
	.map(([key, v]) => compileTemplate(v as string, key))
	.sort((a, b) => b.literals - a.literals);

/** 动态段里的中文枚举值（英文环境也译掉，避免半中半英）。 */
const PARAM_FIXUPS: Record<string, string> = {
	未知类型: "unknown type",
	// 快照写自愈的 what 参数（call site 传中文名，见 lib/snapshot.ts）
	upsert快照: "upsert snapshot",
	快照低频副本: "low-frequency snapshot copy",
};

/** 模板 `{msg}` 段带入的**动态中文原文**（本仓库自己 throw 的中文 Error.message）
 *  → 英文。模板只覆盖静态文案，`${e.message}` 这类动态段原样透传——英文环境
 *  下会露出半中半英（「app-ticket failed: 未登录」）。
 *  ⚠️ 只作用于 msg 参数与「无模板的整串兜底」，**不碰用户内容**（clipText 的
 *  text 等参数不参与），避免把用户复制的中文改写掉。
 *  新增中文 throw 文案时在此补一行（2026-10-26 collector_1c1286b6 自检）。 */
const DYNAMIC_FIXUPS: [RegExp, string][] = [
	[/未登录/g, "not signed in"],
	[/登录已过期，请重新登录/g, "session expired, please sign in again"],
	[/麦克风无响应，再长按一次重试/g, "microphone not responding — long-press again to retry"],
	[/音频被系统挂起，再长按一次重试/g, "audio suspended by the system — long-press again to retry"],
	[/ASR 连接失败/g, "ASR connection failed"],
	[/ASR 连接中断/g, "ASR connection interrupted"],
	[/语音通道连不上（2s 超时）/g, "voice channel unreachable (2s timeout)"],
	[/blob 不在 IndexedDB（可能被清）/g, "blob missing from IndexedDB (may have been cleared)"],
	[/无访问口令，无法签发 COS 上传地址/g, "no access token — cannot sign a COS upload URL"],
	[/AI 没给出可用的排版/g, "AI returned no usable layout"],
	[/取不到图片数据/g, "couldn't read image data"],
	[/非图片\(([^)]*)\)/g, "not an image ($1)"],
	[/平台票刷新失败（网络）：/g, "platform token refresh failed (network): "],
	[/换票失败，稍后重试：/g, "ticket exchange failed, retry later: "],
];

function fixDynamicText(s: string): string {
	let out = s;
	for (const [re, en] of DYNAMIC_FIXUPS) out = out.replace(re, en);
	return out;
}

/** 把一条 detail（中文源文案）按当前语言取文案。**存储恒留中文源**（条目
 *  与语言解耦，切语言后历史条目也能跟着变）；本函数在展示/复制/上云三处
 *  调用。英文文本不会命中中文模板，重复调用幂等（2026-10-26 collector_1c1286b6
 *  「英文环境下日志还有中文」）。 */
export function localizedDetail(detail: string): string {
	if (currentLocale() === "zh") return detail; // 中文即源语言：不动（存量口径一致）
	for (const t of MSG_TEMPLATES) {
		const m = t.re.exec(detail);
		if (!m) continue;
		const params: Record<string, string> = {};
		t.names.forEach((name, i) => {
			const raw = m[i + 1];
			params[name] = PARAM_FIXUPS[raw] ?? (name === "msg" ? fixDynamicText(raw) : raw);
		});
		const out = tCurrent(t.key, params);
		// 字典未装载（极早期）/ 缺 key：保留原文而不是露出 key
		return out && out !== t.key ? out : detail;
	}
	// 无模板（英文结构的拼接行，如 `"<id> failed: <error>"`）：整串兜底换掉
	// 已知中文错误片段——此时模板已全数不命中，不会踩到用户内容承载模板
	return fixDynamicText(detail);
}

// ─── 级别与未读红点 ────────────────────────────────────────────────────
// 级别现推（存量条目没有 level 字段）：先排除「设计内」的离线优先/重试噪声，
// 再判硬失败，最后给可恢复的降级 warn。
const ERROR_KINDS = new Set([
	"ticket-fail",
	"rt-write-failed",
	"rt-init-fail",
	"rt-sub-fail",
	"ws-unreachable",
	"platform-login",
]);
const BENIGN_RE =
	/失败入队（离线优先|暂缓|不新鲜|跳过|等条目可见后回填|重传成功|图已删除|已接受邀请|剪贴板文本：/;
const HARD_ERROR_RE = /失败|错误|异常|不可用|无图或失败|放弃|failed|failure|error|timeout|HTTP [45]\d\d/i;
const SOFT_WARN_RE = /超时|暂缓|降级|回退|重试|skipped|fallback|degraded/i;
// 已知可恢复的软失败（2026-10-27 collector_bf33d777 用户定案「非致命日志改
// 警告色不闪红点」）：后台自动尝试、失败即跳过/降级/稍后自动重试的调用点
// 文案——匹配片段取调用点稳定字面（调用点侧已同步显式传 "warn"，这里是
// **存量条目**的现推自愈：localStorage 里无 level 字段的旧日志同样降级，
// 红点立即熄灭而非等 80 条 FIFO 滚出去）。
const SOFT_FAIL_RE =
	/readText 失败|无图或失败|read_clipboard_png 不可用|ask 失败|classify 失败|学习「.+」失败|交叉验证失败| failed: |写入失败（|（网络，保留重试）|网络错误保留登录态|refresh 失败（网络）|派发失败|失败保留原链接|失败保留 R2/;

function inferLevel(kind: string, detail: string): DiagLevel {
	if (BENIGN_RE.test(detail)) return "info";
	if (SOFT_FAIL_RE.test(detail)) return "warn";
	if (ERROR_KINDS.has(kind) || HARD_ERROR_RE.test(detail)) return "error";
	if (SOFT_WARN_RE.test(detail)) return "warn";
	return "info";
}

/** 条目级别（新条目直接读 level；存量条目按 kind/detail 现推）。 */
export function levelOf(e: Pick<DiagEntry, "kind" | "detail" | "level">): DiagLevel {
	return e.level ?? inferLevel(e.kind, e.detail);
}

const diagListeners = new Set<() => void>();

/** 日志变化订阅（红点 / 打开中的日志面板实时刷新）。 */
export function subscribeDiag(fn: () => void): () => void {
	diagListeners.add(fn);
	return () => {
		diagListeners.delete(fn);
	};
}

function emitDiagChange() {
	for (const fn of diagListeners) fn();
}

function readSeenAt(): number {
	try {
		const n = Number(localStorage.getItem(SEEN_KEY));
		return Number.isFinite(n) && n > 0 ? n : 0;
	} catch {
		return 0;
	}
}

/** 是否存在未读**硬失败**（仅 error）——日志入口慢闪红点的唯一判据
 *  （2026-10-27 collector_bf33d777 收紧：warn 属可恢复软失败，面板警告色
 *  呈现即可，不闪红点——红点是「需要用户注意」的信号，非致命噪声不许占）。 */
export function hasUnreadDiag(): boolean {
	const seen = readSeenAt();
	// 合并内存兜底环：本地写冻结期间的 error（含 diag-storage 自身）也要亮红点
	return mergeDiskMem(read()).some((e) => e.ts > seen && levelOf(e) === "error");
}

/** 打开日志面板即视为已读（写水位 + 通知红点订阅者）。 */
export function markDiagSeen(): void {
	if (!hasUnreadDiag()) return;
	try {
		// 水位至少覆盖最新一条：日志 ts 是单调递增的（nextTs），写 Date.now()
		// 在本毫秒刻度上可能小于刚写入的条目，红点会赖着不灭。
		const latest = read().at(-1)?.ts ?? 0;
		localStorage.setItem(SEEN_KEY, String(Math.max(Date.now(), latest)));
	} catch {
		return; // 写不了就保持红点，别谎报已读
	}
	emitDiagChange();
}

/** 条目时间戳单调递增（同毫秒连写/系统时钟回拨也不会让新日志「早于」已读水位）。 */
function nextTs(entries: DiagEntry[]): number {
	return Math.max(Date.now(), (entries.at(-1)?.ts ?? 0) + 1);
}

export function logDiag(kind: string, detail: string, level?: DiagLevel) {
	const raw = String(detail);
	const entries = read();
	const entry: DiagEntry = {
		ts: Math.max(nextTs(entries),(memRing.at(-1)?.ts ?? 0)+1),
		kind,
		// 存中文源（条目与语言解耦）：展示/复制/上云各自按当前语言取文案
		detail: raw.slice(0, 300),
		// 级别按原文推断（翻译后的英文文案可能不再含中文失败词）；
		// 显式 level 优先（2026-10-26 collector_f9ef851a：detail 回显外部
		// 内容（剪贴板原文/错误文案转贴）时正则会把用户复制的「失败/error」
		// 字样误判成本端故障闪红点——正常留痕的调用点显式传 "info" 声明
		// 自己不是错误，红点只留给真实问题）
		level: level ?? inferLevel(kind, raw.slice(0, 300)),
	};
	write(entry);
	emitDiagChange();
	scheduleCloud();
	// dev 终端可见（tauri dev 前端 console 转发 stdout）——自动化测试读这条通道
	console.warn(`[diag] ${kind}: ${localizedDetail(entry.detail)}`);
}

/** fetch 网络层失败归因（2026-10-25 gw 500 事故补）：TypeError "Failed to
 *  fetch" 有两种真身——本机网络不可达，或服务端异常响应无 CORS 头被浏览器吞
 *  （CF 未捕获 500 即此，与断网同表象、曾拖一整天才定位）。用同源无鉴权
 *  GET（/api/latest，简单请求无预检）旁证：通 = 服务端问题，不通 = 本机
 *  网络。只在失败路径调用（TypeError 才探），5s 上限不打扰正常流。 */
export async function fetchFailHint(base: string): Promise<string> {
	try {
		const r = await fetch(`${base || ""}/api/latest?t=${Date.now()}`, {
			cache: "no-store",
			signal: AbortSignal.timeout(5_000),
		});
		if (r.ok) return tCurrent("session.probeOk");
		return tCurrent("session.probeHttp", { status: r.status });
	} catch {
		return tCurrent("session.probeOffline");
	}
}

export function readDiag(): DiagEntry[] {
	// 磁盘 + 内存兜底环归并：本地写冻结期间（write 失败）面板/复制仍能看到新事件
	return mergeDiskMem(read());
}

export function clearDiag() {
	try { for (const key of events.all().keys()) events.remove(key); } catch {}
  sorted = null;
  memRing.length = 0;
	emitDiagChange(); // 红点/打开中的面板立即反映清空
}

/** 日志行时间戳（面板与复制文本同一份口径）：设备本地时区、跨天带 MM-DD
 *  前缀、尾随毫秒——同一份日志在印尼/美国用户眼里各是本地钟点。 */
export const formatLogTime = (ts: number) => {
	const d = new Date(ts);
	// ⚠️ 一律**设备本地时区**（2026-10-26 collector_997d6d9a：用户分布在印尼/
	// 美国等地，同一份日志各看各的钟点——local-time 模块统一口径，不走固定
	// 偏移、不依赖 ICU 的 locale 数据）。
	// 跨天记录带日期前缀（诊断持久化跨重启，无日期的旧错误会被误读为「刚发生」）
	const today = localDate(new Date());
	const day = localDate(d) === today ? "" : `${localDate(d).slice(5)} `;
	return day + localClock(d) + "." + String(ts % 1000).padStart(3, "0");
};
const fmtTime = formatLogTime;

/** 复制用纯文本快照：环境 + 事件（新→旧）。pending 由调用方传（避免与 realtime 模块成环）。 */
export function dumpDiag(pending: number, status: string): string {
	const lines: string[] = [];
	lines.push(tCurrent("diag.dump.title"));
	lines.push(tCurrent("diag.dump.version", { ver: __BUILD_VER__ }));
	// 时间口径 = 读者设备本地时区（带偏移标注，跨时区排查不误读 UTC 换算）
	lines.push(tCurrent("diag.dump.time", { time: `${localStamp(new Date())} (${localTzLabel()})` }));
	lines.push(
		tCurrent("diag.dump.platform", {
			platform: isAndroidApp ? "android-app" : isIOSApp ? "ios-app" : isDesktop ? "desktop" : "web",
		})
	);
	lines.push(tCurrent("diag.dump.ua", { ua: navigator.userAgent }));
	lines.push(tCurrent("diag.dump.online", { online: navigator.onLine }));
	lines.push(tCurrent("diag.dump.status", { status }));
	lines.push(tCurrent("diag.dump.pending", { n: pending }));
	lines.push("");
	lines.push(tCurrent("diag.dump.events"));
	for (const e of readDiag().slice().reverse()) {
		// 读侧再译一次：历史条目（切语言前写入的中文）也要按当前语言显示
		lines.push(`[${fmtTime(e.ts)}] ${e.kind}: ${localizedDetail(e.detail)}`);
	}
	return lines.join("\n");
}

// 跨窗广播：quick/overlay 与主窗共享 localStorage（deviceId 同源），已读水位
// 或清空在任一窗发生都要让红点熄灭（storage 事件不回派给写入窗，本窗由
// emitDiagChange 覆盖）。
if (typeof window !== "undefined") {
	window.addEventListener("storage", (e) => {
		if (e.key === KEY || e.key === SEEN_KEY) emitDiagChange();
	});
}

// ─── 云同步（2026-10-25 collector_0e4d891b：日志上云，MCP get_device_log
//     实时读取排障）─────────────────────────────────────────────────────
// - 多设备各写各行（整行替换自己设备的窗口快照，无读-改-写）；窗口外条目
//   每次重写自然滚出；设备离线后行残留最后一次快照（读侧按 at 标注停滞，不删）
// - admin only：settings 服务端写权限收口（realtime-app.json），成员端
//   静默跳过——2026-12-01 collector_834fa798 改：成员写自己的命名空间行
//   `u:<uid>:deviceLog:…`（此前成员端是排查盲区）；只读分享身份/未登录仍不上报
// - 失败静默且**绝不 logDiag**（上报失败再记日志会自激励风暴）
// - db / platform-auth 均**动态 import**（它们静态 import 本模块，静态反向会成环）
const CLOUD_WINDOW_MS = 3 * 3600_000; // 用户定（2026-10-28）：云端保留最近 3 小时（原 5 分钟——10:45 的报错 11:14 排障时已滚出窗口，现场即失）
const CLOUD_MAX = 400; // 单行条目上限（3h 窗口风暴截尾；与本地 MAX 同量级——本地缓冲装不下窗口就无米下锅）
const CLOUD_DEBOUNCE = 3_000; // 日志写入后合并突发再报
const CLOUD_MIN_INTERVAL = 10_000; // 两次上报的最低间隔（防写风暴刷 _audit）
const CLOUD_HEARTBEAT = 120_000; // 无事件也 touch（读侧可判「在跑没日志」）
const DEVKEY = "collector:deviceId";

/** 窗口修剪（纯函数，node 冒烟直测）：只留近 windowMs 且截尾 cap 条。 */
export function clipDiagWindow(
	entries: DiagEntry[],
	now: number,
	windowMs = CLOUD_WINDOW_MS,
	cap = CLOUD_MAX
): DiagEntry[] {
	return entries.filter((e) => now - e.ts < windowMs).slice(-cap);
}

function deviceId(): string {
	try {
		let id = localStorage.getItem(DEVKEY);
		if (!id) {
			id = Math.random().toString(36).slice(2, 8);
			localStorage.setItem(DEVKEY, id);
		}
		return id;
	} catch {
		return "anon";
	}
}

/** 窗口形态：桌面 quick 小窗 / Android 浮层与主窗同 origin 共享 localStorage
 *  （deviceId 相同），行 id 掺 win 才不会互相覆盖对方的行。 */
function winTag(): "main" | "quick" | "overlay" {
	const h = typeof location !== "undefined" ? location.hash : "";
	if (h.startsWith("#/quick")) return "quick";
	if (h.startsWith("#/overlay")) return "overlay";
	return "main";
}

/** 行 id：主人裸行（MCP get_device_log 既有读法不动）；成员进 u:<uid>: 命名空间。 */
const deviceLogRowId = (uid: string, admin: boolean) =>
	admin ? `deviceLog:${deviceId()}:${winTag()}` : `u:${uid}:deviceLog:${deviceId()}:${winTag()}`;

let cloudTimer: ReturnType<typeof setTimeout> | null = null;
let cloudRetry: ReturnType<typeof setTimeout> | null = null;
let lastSentAt = 0;
let inflight = false;
let queued = false;

function scheduleCloud() {
	if (cloudTimer) clearTimeout(cloudTimer);
	cloudTimer = setTimeout(() => {
		cloudTimer = null;
		void reportCloud();
	}, CLOUD_DEBOUNCE);
}

async function reportCloud() {
	if (inflight) {
		queued = true; // 进行中来了新数据：完成后补一轮
		return;
	}
	const wait = CLOUD_MIN_INTERVAL - (Date.now() - lastSentAt);
	if (wait > 0) {
		// 最低间隔内：排兜底补报（否则这批要等心跳/下一条日志才有机会）
		if (!cloudRetry)
			cloudRetry = setTimeout(() => {
				cloudRetry = null;
				void reportCloud();
			}, wait + 50);
		return;
	}
	inflight = true;
	try {
		// 动态 import（防环，见段注释）。断线时 transact 入本地队列
		//（Tauri = Rust WAL / web = SDK 队列），恢复联网后原样上云——
		// 快照按构造时刻的窗口，语义仍是「最后成功上报时的近 5 分钟」
		const [{ db }, auth] = await Promise.all([
			import("@/lib/realtime"),
			import("@/lib/platform-auth"),
		]);
		const a = auth.loadAuth();
		if (!a?.uid || a.readonly) return; // 未登录/只读身份（写被拦成草稿）不上报
		const id = deviceLogRowId(a.uid, auth.isAdmin());
		const value = {
			at: Date.now(),
			platform: isAndroidApp ? "android" : isIOSApp ? "ios" : isDesktop ? "desktop" : "web",
			win: winTag(),
			ver: __BUILD_VER__,
			// 本地持久化健康位（2026-11-28 collector_466385fe）：写路径坏过就自证
			// ——云端行可直接看出「at 在涨但本地条目冻结」，不再依赖本地存储澄清
			...(storageBrokenSince
				? { diagStorage: { brokenSince: storageBrokenSince, err: storageWriteErr.slice(0, 120) } }
				: {}),
      entries: [],
    };
    await uploadDiag(db,id,value,clipDiagWindow(mergeDiskMem(read()),Date.now()),CLOUD_MAX,localizedDetail);
		lastSentAt = Date.now();
	} catch {
		// 静默（防自激励）：失败不 logDiag，下次触发自然重试
		console.debug("[diag] cloud report skipped");
	} finally {
		inflight = false;
		if (queued) {
			queued = false;
			void reportCloud();
		}
	}
}

function startCloudReporter() {
	if (typeof window === "undefined") return; // node 纯函数测试环境
	scheduleCloud(); // 上线即报一次：设备可见 + 覆盖上次会话残留行
	window.setInterval(() => {
		// 心跳：在线但无日志事件也 touch（排障可区分「在跑没事件」vs「没在跑」）
		if (document.visibilityState === "visible") void reportCloud();
	}, CLOUD_HEARTBEAT);
	document.addEventListener("visibilitychange", () => {
		// 回前台立即带一把（移动端后台积压的日志最接近排障现场）
		if (document.visibilityState === "visible") void reportCloud();
	});
}
startCloudReporter();
