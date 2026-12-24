import { errorCodeOf } from "./api-error";
import { toast } from "sonner";
// realtime SDK：link 到 unified-service/packages/realtime（2026-09-29 撤
// vendor 双拷贝——上游即本仓库实现，改 SDK 只改一处，不再 rsync 同步）。
// 2026-10-14 数据层 Rust 化：SDK 改**动态 import**（只进 web 路径的独立
// chunk）——Tauri 窗口（桌面 + Android）走 Rust rtstore 桥接（lib/rt-bridge），
// 桌面 webview 永不下载/解析 SDK 代码（主 bundle 871KB 里 SDK 是大头）
import type { InstantLikeDB } from "@unified-service/realtime/compat";
import { logDiag } from "@/lib/diag";
import { createRtBridgeDb, type RtBridgeDb } from "@/lib/rt-bridge";

/**
 * realtime 接入：**同一公开 API、两套后端**（2026-10-14 数据层 Rust 化）：
 * - Tauri 运行时（桌面 + Android 主窗/quick 窗）：Rust rtstore 桥接——
 *   WS live query / 订阅缓存 / 写离线队列全部常驻 Rust 侧（托盘语义，
 *   不随窗口 hide 暂停），webview 纯展示
 * - 浏览器 / Android 浮层（#/overlay，纯 WebView 无 tauri internals）：
 *   原 JS SDK 路径原样保留（动态 import 成独立 chunk）
 *
 * 鉴权（2026-10-25 多用户切换，root key 不进 WebView/浏览器）：
 * - 全端统一平台登录（lib/platform-auth）：邮箱验证码 → platformToken →
 *   app-ticket 成员身份桥（owner|admin→数据面 admin、collaborator→user）
 * - Tauri 桌面/Android（桥接）：前端 appTicket() → rt_supply_ticket 供
 *   Rust（key 不进任何端）；票被拒/过期由 Rust 发 rt-ticket-needed 重取
 * - 旧密码链（gw worker /api/ticket + collector:token）退役；gw worker
 *   旁路 API（classify/ask/cos-sign 等）鉴权改平台票
 */
import { appTicket, healRoleFromCachedTicket } from "@/lib/platform-auth";
import { currentAppId } from "@/lib/app-scope";
import { isAndroid, isAndroidApp, isDesktop, isIOSApp } from "@/lib/platform";
import { RELAY_API, relayEnabled, setRelayMirror } from "@/lib/relay";
import { reportWriteFailure } from "@/lib/save-error";
import { tCurrent } from "@/i18n";
// 只读分享身份（2026-11-20）：写拦截在本层 db 代理——**先于 SDK/桥接入队**，
// 绝不让注定被拒的写发上网（重试刷屏 + 乐观回滚）。ops 落本地草稿域
// （lib/readonly-core），渲染侧 use-items/useSetting 叠加显示。
import {
	isReadonlyAuth,
	recordReadonlyOps,
	type LooseTxOp,
} from "@/lib/readonly-core";

export { isAndroid, isAndroidApp, isDesktop, isIOSApp };
/** Tauri 运行时（桌面 + Android/iOS WebView；浮层无 internals 走 web 路径）。 */
const TAURI_RUNTIME = isDesktop || isAndroidApp || isIOSApp;

/** 票据接力（登录门 → SDK 首连）：login 内部预热的 app-ticket 缓存一次性
 *  消费——免去登录后再打一次 app-ticket（全程少一往返）。用后即弃，SDK
 *  断线重连走正常换票路径。50s 过期兜底（ticket 本身有 TTL）。
 *  桥接路径（Tauri）：接力票直供 Rust rtstore。 */
let stagedTicket: { ticket: string; exp: number } | null = null;
export function stageTicket(t: string) {
  stagedTicket = { ticket: t, exp: Date.now() + 50_000 };
  bridgeDb?.supplyTicket(t);
}

// 换票（2026-10-02 用户定调「设置即端点」：不再自动降级——打当前设置端点，
// 失败就抛错走离线/重连；连不上由 WS 层失败风暴检测给用户显式提示，用户
// 自己决策切换或检修）。登录门阶段的一次性端点容错在 AuthGate 内（不动全局）。

/** 未登录 ticket-fail 日志去重（60s 一条，防刷屏） */
let lastNoAuthLogAt = 0;

async function fetchTicket(): Promise<string> {
  if (stagedTicket && Date.now() < stagedTicket.exp) {
    const t = stagedTicket.ticket;
    stagedTicket = null; // 一次性
    logDiag("ticket-staged", "登录门接力票消费");
    return t;
  }
  // 续期判定：连接已 open 时 SDK 发起的 getTicket 只有续票一个来源
  //（连接路径的换票都在非 open 态）——日志区分 tag 由此传递
  const renewing = db.getStatus() === "open";
  const t0 = performance.now();
  try {
    const t = await appTicket();
    logDiag(
      renewing ? "ticket-renew" : "ticket-ok",
      `app-ticket → 200（${Math.round(performance.now() - t0)}ms${renewing ? "，后台续期" : ""}）`
    );
    return t;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // 未登录是「还没登录」的必然结果，不是故障：SDK 每次唤醒都会试一次，
    // 逐次打日志会刷屏（2026-10-27 用户贴日志「没登录是不是会一直打这个」）。
    // 同因 60s 内只记一条；其余错误照常逐条记（那才是要查的）。
    if (errorCodeOf(e) === "NOT_SIGNED_IN") {
      if (Date.now() - lastNoAuthLogAt > 60_000) {
        lastNoAuthLogAt = Date.now();
        // 未登录是预期状态不是故障（2026-11-14：error 级在诊断页汇总里与
        // 真故障混在一起，8 台旧会话的「异常设备」吓人观感即来源于此）——
        // 降 warn：看得见，但不再当错误计数
        logDiag("ticket-fail", `app-ticket 失败：${msg}（未登录——登录后自动恢复连接）`, "warn");
      }
    } else {
      logDiag("ticket-fail", `app-ticket 失败${renewing ? "（续期）" : ""}：${msg}`);
    }
    throw e;
  }
}

/** 桌面 quick 小窗（独立 WebView，保存即收的短命交互窗）。 */
const QUICK_WIN =
	isDesktop && typeof location !== "undefined" && location.hash.startsWith("#/quick");

/** 平台栈直连端点（中转关闭时）。 */
const DIRECT_API = "https://api.realtimedb.pro";

/** 当前开关对应的数据端点（中转 = IP + /rtdb 前缀，nginx 按 Host 分流到
 *  realtimedb zone 的 CF upstream；旧栈根路径映射保留给回滚线）。 */
export function relayApiUrl(on: boolean): string {
	return on ? `${RELAY_API}/rtdb` : DIRECT_API;
}

// 2026-10-02 用户定调「设置即端点，不自动偏离」：自动降级/回切/延迟择路
// 全撤——设置为中转就走中转、设置直连就只连直连；连不上由 WS 层失败风暴
// 给显式提示，用户自己决策切换或检修（详见 lib/relay.ts 头注释）。
let relayEp = relayEnabled();
/** 最终是否走中转（= 设置的端点；运行期只有用户手动 applyRelay 会改它）。 */
const useRelayEndpoint = () => relayEp;
/** 当前生效的数据端点（2026-11-05 快照 rt-cache 键维度用——writeThroughCache
 *  的 cache key 含 url，取「此刻真实在用的端点」与订阅数据同源；applyRelay
 *  热切换后自动跟随，切一次顶多多写一轮快照）。 */
export const currentApiUrl = (): string => relayApiUrl(useRelayEndpoint());

/** 端点热切换（2026-09-29，SDK setUrl）：写镜像（云端 settings 由调用方
 *  经 useSetting 写；此处只管本机镜像 + storage 事件广播到别窗）+ db
 *  切端点立即重连。**只给用户动作用**（设置面板开关）。 */
export function applyRelay(on: boolean): void {
	setRelayMirror(on);
	// 手动切换 = 用户明确意志，会话内压过历史择路（否则 url 与换票主端点
	// 裂脑）
	relayEp = on;
	wsFailNotified = false; // 手动切换 = 用户已重新决策，新端点连不上时再提示一次
	db.setUrl(relayApiUrl(on));
	logDiag("relay-switch", on ? "→ 国内中转" : "→ CF 直连");
}

// ── WS 失败风暴提示（2026-10-02 终版，用户定调「设置即端点」）：会话内
//    「从未 open 且 4 分钟窗内 ≥5 次 closed」= 设置的端点持续不可用 → toast
//    显式告知 + 诊断日志，**不自动切端点**——切换/检修由用户决策（同日早些
//    版本的自动回切已按用户后续反馈撤除）。连上过一次（wsEverOpen）即视为
//    端点健康，后续断连是网络抖动、不提示；会话内只提示一次（手动切换重置）。──
const OVERLAY_WIN =
	typeof location !== "undefined" && location.hash.startsWith("#/overlay");
let wsFailTimes: number[] = [];
let wsEverOpen = false;
let wsFailNotified = false;

// ── WS 连接会话统计（2026-09-29 用户需求：日志看上个连接时长/断开方/
//    24h 平均）：SDK onConnEnd 归因（client=端点切换/销毁等我方主动断，
//    server=服务端 close 帧，net=异常中断）——会话历史持久 localStorage
//    滚动保留 48h（日志行报 24h 窗），close 事件即时落一条 ws-conn 日志。 ──
const WS_SESS_KEY = "collector:ws-sessions";
interface WsSess {
	s: number;
	e: number;
	by: "client" | "server" | "net";
}
import {localRows} from "./local-rows";
const sessions = localRows<WsSess>(WS_SESS_KEY,row=>String(row.e));
function loadWsSessions(): WsSess[] {
	try {
    return [...sessions.all().values()];
	} catch {
		return [];
	}
}
function fmtDur(ms: number): string {
	const s = Math.round(ms / 1000);
	if (s < 90) return `${s}s`;
	const m = Math.round(s / 60);
	if (m < 90) return `${m}min`;
	return `${(m / 60).toFixed(1)}h`;
}

// ── db 后端分叉（2026-10-14 数据层 Rust 化，见文件头）──
let bridgeDb: RtBridgeDb | null = null;

/** Tauri → Rust rtstore 桥接（lib/rt-bridge.ts）；web → JS SDK（动态 import
 *  独立 chunk）。TLA：web 路径等 SDK chunk 加载完再放行 importers——与旧
 *  静态 import 的模块求值时序等价（SDK 本就在关键路径上，只是拆了包）；
 *  Tauri 路径不进 import 分支、SDK chunk 永不下载。 */
async function initDb(): Promise<InstantLikeDB> {
	// 票面角色 boot 自愈（2026-11-01 collector_db15e6bb）：SDK 缓存票命中时
	// appTicket 被整个跳过——init 先从缓存票校准 role，零网络、先于订阅首帧
	healRoleFromCachedTicket();
	if (TAURI_RUNTIME) {
		bridgeDb = createRtBridgeDb({
			appId: currentAppId(),
			// 全端统一平台登录后的供票链（Rust 侧无 key）：app-ticket 桥现取
			// 一张供过去；票被拒/过期由 Rust 发 rt-ticket-needed 重取
			onNeedTicket: () => appTicket(),
		});
		return bridgeDb as unknown as InstantLikeDB;
	}
	const { createInstantLike } = await import("@unified-service/realtime/compat");
	return createInstantLike({
		appId: currentAppId(),
		// 国内中转（2026-09-29）：默认开（见 lib/relay.ts）——HTTP/WS/文件上传
		// 全跟随 config.url，运行期 applyRelay 热切换；Android 浮层恒开
		url: relayApiUrl(useRelayEndpoint()),
		getTicket: fetchTicket,
		// 多窗主辅分工（2026-09-28）：quick 窗是**被动实例**——完全不建 WS
		// （零长连/换票/45s 心跳/重连退避），写只进共享队列由常驻主窗 drain。
		// 桥接路径下 quick 的被动语义天然成立（不订阅即零数据流，写直走
		// Rust 队列——比 SDK 时代还强：主窗 webview 挂起也不挡 quick 写）。
		passive: QUICK_WIN,
		// transact 已是离线优先（入队即 resolve），业务失败只能事后通知——
		// 乐观补丁 SDK 已 rollback，这里给用户可见的失败提示
		onMutateError: (err, ops) => {
			console.warn("[realtime] mutate 失败（已回滚）:", err.code, err.error);
			// 权限类拒绝走本地化人话（服务端 error 是 `forbidden:items.update
			// for user` 这类协议串，不能直接给用户看——见 lib/save-error）
			reportWriteFailure({ code: err.code, msg: err.error }, ops);
		},
		// 重连唤醒信号进诊断日志（2026-09-28）：四路事件触发即时重连时各报来源
		onWakeup: (source) => logDiag("wakeup", source),
		// 连接会话结束（2026-09-29）：时长 + 断开方 + 24h 均值一条日志
		onConnEnd: ({ durationMs, closedBy, code }) => {
		const now = Date.now();
		const sess = loadWsSessions().filter((x) => now - x.e < 48 * 3600_000);
		sess.push({ s: now - durationMs, e: now, by: closedBy });
		try {
      sessions.put(sess[sess.length-1]);
      const rows = sessions.all();
      for (const [id,row] of rows) if (now-row.e>=48*3600_000) sessions.remove(id);
      if (rows.size > 500) for (const old of [...rows.values()].sort((a,b)=>a.e-b.e).slice(0,-500))
        sessions.remove(String(old.e));
		} catch {
			/* 尽力而为 */
		}
		const day = sess.filter((x) => now - x.e < 24 * 3600_000);
		const avg = day.length
			? day.reduce((n, x) => n + (x.e - x.s), 0) / day.length
			: 0;
		const by =
			closedBy === "client"
				? "客户端断开"
				: closedBy === "server"
					? "服务端断开"
					: "网络中断";
		logDiag(
			"ws-conn",
			`${by}（code ${code}）· 本次连接 ${fmtDur(durationMs)} · 24h 平均 ${fmtDur(avg)}（${day.length} 次）`
		);
		},
	});
}

// 只读分享身份（2026-11-20）：写拦截见文件头 import 段与下方 db 代理。
const rawDb = await initDb();

/** 只读态下的 transact：记账到本域草稿，立即 resolve（不触网）。 */
function transactReadonlyAware(
	ops: Parameters<InstantLikeDB["transact"]>[0],
	o?: Parameters<InstantLikeDB["transact"]>[1]
): Promise<string> {
	if (isReadonlyAuth()) {
		recordReadonlyOps((Array.isArray(ops) ? ops : [ops]) as LooseTxOp[]);
		return Promise.resolve("ro-local");
	}
	return rawDb.transact(ops, o);
}

/** 对外 db：除 transact 外全部原样绑定到真实实例（方法内的 this 必须是
 *  db 自身——SDK 的 useQuery/队列在 this 上）。 */
export const db: InstantLikeDB = new Proxy(rawDb, {
	get(target, prop) {
		if (prop === "transact") return transactReadonlyAware;
		const v = Reflect.get(target, prop, target);
		return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
	},
}) as InstantLikeDB;

/** 浮层存档收养的「仅本地补丁」（2026-12-13 collector_e8d1d474）：服务端已
 *  由原生直写落库的条目，主窗收养只需要它立即出现在显示层——桥路径走
 *  transactLocal（乐观合并 + 在途记账，不上网：绝不把存档旧字段回写到可能
 *  已被别端更新的服务端行上）；非桥（web，理论到不了——收养 isAndroidApp
 *  gate）回落普通 transact。ops 必须是 **create op 整行**（update 无源行会被
 *  半行守卫跳过，见 rt-bridge.transactLocal 注释）。 */
export function adoptLocalOnly(ops: Parameters<InstantLikeDB["transact"]>[0]): Promise<string> {
	if (bridgeDb) return bridgeDb.transactLocal(ops);
	return rawDb.transact(ops);
}

/** 新条目 id（2026-10-20 用户需求「带 collector_ 前缀 + 剩余部分短一些——
 *  复制给 Agent 一看便知来自哪个库、短 id 也不容易敲错」）：`collector_` +
 *  8 位 base62（≈2×10^14 组合，个人库量级冲突概率 10⁻⁸ 级；撞了 upsert
 *  语义也只是并成同一条）。存量 uuid 条目不动（id 是主键，改 id = 删建）；
 *  全部新建路径统一走这里（quick×2/主窗 Editor/批量导入/语音直存），
 *  MCP 侧 add-items.ts 同款实现。 */
export function newItemId(): string {
	const b = crypto.getRandomValues(new Uint8Array(8));
	const A = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
	let s = "";
	for (const x of b) s += A[x % 62];
	return `collector_${s}`;
}

// 连接状态变化进诊断日志（离线排查：换票成功但 WS 被拒也能从这里看出）
db.onStatus((s) => {
	logDiag("ws-status", s);
	// WS 失败风暴提示（见上方块注释）：浮层恒中转、无设置界面，不提示
	if (OVERLAY_WIN) return;
	if (s === "open") {
		wsEverOpen = true;
		wsFailTimes = [];
		return;
	}
	if (s !== "closed" || wsEverOpen || wsFailNotified) return;
	const now = Date.now();
	wsFailTimes = wsFailTimes.filter((t) => now - t < 240_000);
	wsFailTimes.push(now);
	if (wsFailTimes.length < 5) return;
	wsFailTimes = [];
	wsFailNotified = true;
	const cur = useRelayEndpoint();
	logDiag(
		"ws-unreachable",
		`WS 持续连不上（当前${cur ? "中转" : "直连"}），已提示用户`,
	);
	toast.error(
		cur ? tCurrent("net.connFailRelay") : tCurrent("net.connFailDirect"),
		{ duration: 8000 },
	);
});

/** 等待 WS 首次连通（2026-09-29 用户定调「updater 检查不要放到 ws 连通
 *  之前」）：已连通立即 resolve（onStatus 注册即回放当前值）；超时兜底
 *  resolve——更新检查不能因连不上被无限推迟（45s 够覆盖换票+WS 冷启动
 *  + 一轮重试）。手动检查（force）不经此门。 */
export function onceConnected(timeoutMs = 45_000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      un();
      clearTimeout(t);
      resolve();
    };
    const un = db.onStatus((s) => {
      if (s === "open") finish();
    });
    const t = setTimeout(finish, timeoutMs);
  });
}

// 同 origin 别窗（桌面 quick / web 多标签）切换端点 → 本窗 storage 广播跟随
//（Android 浮层独立 origin 收不到，恒中转不受影响）。写方自己不收自己的
// storage 事件（浏览器语义），applyRelay 本窗已直接 setUrl，无重复。
if (typeof window !== "undefined" && !location.hash.startsWith("#/overlay")) {
	window.addEventListener("storage", (e) => {
		if (e.key !== "collector:setting:cnRelay" || e.newValue === null) return;
		try {
			const on = JSON.parse(e.newValue) === true;
			if (on !== relayEnabled()) db.setUrl(relayApiUrl(on));
		} catch {
			/* 镜像值异常忽略 */
		}
	});
}

export interface Item {
	id: string;
	title: string;
	body: string;
	tags?: string[] | null;
	source?: string | null;
	metadata?: Record<string, unknown> | null;
	/** 归档标记（2026-09-27：Android 左滑归档、其他端右键归档，主页不显示；
	 *  logo 点开查看归档列表）。 */
	archived?: boolean | null;
	/** 已解决标记（2026-09-27，与归档正交：归档=暂时不想看；已解决=明确
	 *  完成的待办语义）——首页底部「已处理」分组，按 resolvedAt 倒序。 */
	resolved?: boolean | null;
	resolvedAt?: number | null;
	/** 类别/分组（2026-09-28，单值互斥——与 tags 多标签、归档/已处理特殊
	 *  状态正交）：长按卡片归类设置；词表存 settings 行 categories（云端同步，
	 *  空类别不消失）。null/空 = 未分类。 */
	category?: string | null;
	/** 进行中标记（已随暂停中体系退役，2026-11-23 collector_7ade9688「暂停中
	 *  彻底退役」——列保留给存量行由迁移脚本清理；前端不再消费，resolve 仍
	 *  防御性写 false）。 */
	inProgress?: boolean | null;
	/** 领取标记（状态机：普通 → 已领取 → 待阅 → 已完成）：agent 经 MCP
	 *  claim_items 领取即 true；resolve 清。归属详情 metadata.claimedBy。 */
	claimed?: boolean | null;
	/** 归属账户（2026-10-25 多用户）：null = 主人存量条目（admin 全可见）；
	 *  member 仅本人行可写（行级权限），新建时统一带 ownerUid=我的 uid。 */
	ownerUid?: string | null;
	/** @发送收件人（2026-10-25）：成员 uid = 单发；"__team__" = 群发全员
	 *  可见。收件人只读（可转存为自己的一条），发送者保留原件。 */
	shareToUid?: string | null;
	/** 收发译文独立列（2026-11-24 collector_9f0d85f1，uid → {lang,text,v,at}）：
	 *  从 metadata 搬出——INDEX_QUERY 计数投影 fields 不含本列，帧天然瘦身。
	 *  读侧统一走 share.ts translationsOf（新列优先，metadata.translations
	 *  兜底覆盖旧客户端写入与未回填存量）。 */
	translations?: Record<string, unknown> | null;
	createdAt?: number;
	updated_at?: number;
}
