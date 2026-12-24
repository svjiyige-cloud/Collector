import { tCurrent } from "@unified-service/i18n";
// ── 私有 Agent 服务器（2026-11-01）：前端 API 客户端 + provider 预设 ──
// 生产 gw worker /api/pv-agent*（web/worker/pv-agent.ts）；凭据加密存储，
// 明文 key 永不回前端（config 只回掩码 ••••尾4位）。
import { DEFAULT_EXECUTION } from "@/lib/agent-execution";
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { gwToken } from "@/lib/platform-auth";
import { writePvAgentMention } from "@/features/items/mention-targets";

const gwBase = () => (GW_URL ? ticketEndpoint(GW_URL) : "");

/** AI provider 预设（首版三家 + 自定义；baseUrl = Anthropic 兼容端点）。 */
export const PV_PROVIDERS = [
	{
		id: "deepseek",
		baseUrl: "https://api.deepseek.com/anthropic",
		model: "deepseek-chat",
		models: ["deepseek-chat", "deepseek-reasoner"],
		keyHint: "console.deepseek.com → API keys（sk-…）",
	},
	{
		id: "glm",
		baseUrl: "https://open.bigmodel.cn/api/anthropic",
		model: DEFAULT_EXECUTION.model,
		models: [DEFAULT_EXECUTION.model, "glm-5.3[1M]", "glm-5.3-flash[1M]"],
		keyHint: "open.bigmodel.cn → API Keys",
	},
	{
		id: "openrouter",
		baseUrl: "https://openrouter.ai/api/anthropic",
		model: "",
		models: [],
		hintKey: "ui.routerHint",
	},
	{ id: "custom", baseUrl: "", model: "", models: [], hintKey: "ui.endpoint" },
] as const;

export type PvProviderId = (typeof PV_PROVIDERS)[number]["id"];

export interface PvConfig {
	configured: boolean;
	name: string;
	host: string;
	port: number;
	agentToken: string | null; // 掩码（••••xxxx）或 null
	collectorPat: string | null; // 掩码或 null（2026-11-02 定时任务自调度凭据）
	ai: {
		provider: string;
		baseUrl: string;
		model: string;
		opusModel: string;
		sonnetModel: string;
		haikuModel: string;
		subagentModel: string;
		token: string | null; // 掩码或 null
	} | null;
	updatedAt: number | null;
}

export interface PvSaveInput {
	name?: string;
	host?: string;
	port?: number;
	agentToken?: string;
	collectorPat?: string;
	ai?: Partial<{
		provider: string;
		baseUrl: string;
		token: string;
		model: string;
		opusModel: string;
		sonnetModel: string;
		haikuModel: string;
		subagentModel: string;
	}>;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`${gwBase()}${path}`, {
		...init,
		headers: {
			Authorization: `Bearer ${gwToken()}`,
			...(init?.body ? { "Content-Type": "application/json" } : {}),
			...init?.headers,
		},
		signal: AbortSignal.timeout(init?.method === "POST" ? 45_000 : 15_000),
	});
	const j = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
	return j;
}

// ── 私有 Agent 名单镜像（2026-11-01 三轮「@ 派活接私有 Agent」）──
// fetchPvConfig 成功处唯一写点：@ 候选/高亮/语音归一读镜像零 HTTP
//（mention-targets 的 readPvAgentMention；写函数按当前 uid 分域）。
function syncMentionMirror(cfg: PvConfig): void {
	writePvAgentMention(
		cfg.configured && cfg.name ? { name: cfg.name, host: cfg.host || "" } : null
	);
}

export const fetchPvConfig = async (): Promise<PvConfig> => {
	const cfg = await call<PvConfig>("/api/pv-agent/config");
	syncMentionMirror(cfg);
	return cfg;
};

// 内存 TTL 缓存（dispatchAgent 派活路由高频判定用；保存成功即失效）
let pvCfgCache: { at: number; data: PvConfig } | null = null;

/** fetchPvConfig 的 60s TTL 版（@ 派活路由判定——每次保存路径扫到 agent
 *  @ 都要走它，别每条保存打一次 gw）。 */
export async function fetchPvConfigCached(): Promise<PvConfig> {
	if (pvCfgCache && Date.now() - pvCfgCache.at < 60_000) return pvCfgCache.data;
	const cfg = await fetchPvConfig();
	pvCfgCache = { at: Date.now(), data: cfg };
	return cfg;
}

export async function savePvConfig(input: PvSaveInput): Promise<{ ok: true }> {
	const r = await call<{ ok: true }>("/api/pv-agent/save", {
		method: "POST",
		body: JSON.stringify(input),
	});
	pvCfgCache = null; // 配置已变，派活路由/镜像下轮重拉
	return r;
}

export const fetchDeployToken = () =>
	call<{ ok: true; token: string; expiresIn: number }>("/api/pv-agent/deploy-token", { method: "POST" });

export interface PvProbe {
	ok: boolean;
	configured: boolean;
	agent: { ok?: boolean; version?: number; aliases?: string[]; status?: number; error?: string } | null;
	ai: { ok?: boolean; model?: string; error?: string };
}

// ── 桌面/Android 直连（2026-11-01 五轮用户定案「能直连就直连」）──
// App 原生 http 直连自己的服务器（WebView https 页面被混合内容拦死，原生
// 不受限——派活一跳不绕）。agentToken 经 credentials 端点按需拉取、仅内存
// 不落盘（AI key 仍绝不下发）；web 生产仍走 gw 转发。
export interface PvCredentials {
	name: string;
	host: string;
	port: number;
	agentToken: string;
}

let pvCredsCache: { at: number; data: PvCredentials } | null = null;

/** 明文 agentToken 按需拉取（60s 内存 TTL；仅桌面/Android 直连路径用）。 */
export async function fetchPvCredentials(): Promise<PvCredentials> {
	if (pvCredsCache && Date.now() - pvCredsCache.at < 60_000) return pvCredsCache.data;
	const creds = await call<PvCredentials>("/api/pv-agent/credentials");
	pvCredsCache = { at: Date.now(), data: creds };
	return creds;
}

/** 直连 POST：桌面/Android 走 Rust pv_agent_post（原生 reqwest）；web/dev
 *  回落浏览器 fetch（dev 页面是 http origin 可直连——顺带成为直连逻辑的
 *  测试面；生产 web 由上层路由保证不走这里）。
 *  **旧 App 兼容**：桌面加载远程前端（web 部署即更新）——旧包 Rust 没有
 *  pv_agent_post command，invoke 同步报「command not found」且请求未发出；
 *  此错误上抛为 `PvCommandMissing`（调用方回落 gw，无双派风险——只认这个
 *  错误回落，网络层失败可能已派出，重试会双会话）。 */
export class PvCommandMissing extends Error {}

export async function agentDirectPost(
	host: string,
	port: number,
	token: string,
	body: unknown
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
	const url = `http://${host}:${port}/`;
	const payload = JSON.stringify(body);
	const isApp =
		typeof navigator !== "undefined" &&
		"__TAURI_INTERNALS__" in globalThis;
	if (isApp) {
		const { invoke } = await import("@tauri-apps/api/core");
		let r: { status: number; body: string };
		try {
			r = (await invoke("pv_agent_post", { url, token, body: payload })) as {
				status: number;
				body: string;
			};
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			if (/not found|no such|unknown command|invalid args/i.test(msg))
				throw new PvCommandMissing(msg);
			throw e;
		}
		return {
			status: r.status,
			text: r.body,
			json: safeJson(r.body),
		};
	}
	const res = await fetch(url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
		},
		body: payload,
		signal: AbortSignal.timeout(30_000),
	});
	const text = await res.text().catch(() => "");
	return { status: res.status, text, json: safeJson(text) };
}

function safeJson(s: string): Record<string, unknown> | null {
	try {
		const v = JSON.parse(s);
		return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

/** probe 分端（桌面/Android：Agent 灯直连——测的就是派活真链路；AI 灯恒走
 *  gw——AI key 不下发。web：整体走 gw）。 */
export async function probePvAgent(): Promise<PvProbe> {
	const viaGw = () => call<PvProbe>("/api/pv-agent/probe", { method: "POST" });
	// 直连判定与 dispatchAgent 同口径（platform.ts 模块常量；动态 import 防探针页拖链）
	const { isDesktop, isAndroidApp } = await import("@/lib/platform");
	if (!(isDesktop || isAndroidApp)) return viaGw();
	const [credsRes, gw] = await Promise.all([
		fetchPvCredentials().then(
			(c) => agentDirectPost(c.host, c.port, c.agentToken, { op: "conn_info", args: {} }),
			(e: Error) => e
		),
		viaGw().catch(() => null),
	]);
	// 旧 App（Rust 无 pv_agent_post command）：conn_info 无副作用，整体回落
	// gw probe 的 agent 段即可（gw 已并行拉回）
	let agent: PvProbe["agent"] = null;
	if (credsRes instanceof PvCommandMissing) agent = gw?.agent ?? { ok: false, error: tCurrent("ui.oldClient") };
	else if (credsRes instanceof Error) agent = { ok: false, error: credsRes.message };
	else if (credsRes.json && credsRes.json.ok) agent = credsRes.json.data as PvProbe["agent"];
	else if (credsRes.json && typeof credsRes.json.error === "string") agent = { ok: false, error: credsRes.json.error };
	else agent = { ok: false, status: credsRes.status };
	return {
		ok: true,
		configured: true,
		agent,
		ai: gw?.ai ?? { ok: false, error: tCurrent("ui.noGateway") },
	};
}

/** @ 派活 op 面（gw /api/pv-agent/dispatch 转发到自己的私有 Agent；
 *  op 白名单与参数校验在 gw 侧——与全局通道同口径）。 */
export type PvAgentOp = "dispatch" | "statuses" | "read_tail";

export interface PvDispatchData {
	ok?: boolean;
	data?: { where?: string; key?: string; cwd?: string };
}

/** 转发 op 到自己的私有 Agent（dispatch 派活 / statuses·read_tail 跟进）。
 *  失败 throw 服务端文案（调用方 toast——未配置 404 指引、上游错误摘录）。 */
export const pvAgentOp = (op: PvAgentOp, args: Record<string, unknown>) =>
	call<PvDispatchData>("/api/pv-agent/dispatch", {
		method: "POST",
		body: JSON.stringify({ op, args }),
	});

// ── 远程调试（2026-11-07 admin 调试入口——worker pv/debug.ts：请求 →
//    成员限时同意 → 授权窗内 admin 可读配置掩码/派发日志/探活）──
export interface PvDebugState {
	req: { status?: string; reason?: string; fromUid?: string; at?: number } | null;
	grant: { until?: number; grantedAt?: number } | null;
	granted?: boolean;
}

/** 读自己的调试请求/授权状态（设置页「远程调试」区数据源）。 */
export const fetchDebugState = () => call<PvDebugState>("/api/pv-agent/debug-state");

/** admin：向成员发调试请求（写请求行 + 通知成员横幅带同意 chip）。 */
export const postDebugRequest = (targetUid: string, reason: string) =>
	call<{ ok: true }>("/api/pv-agent/debug-request", {
		method: "POST",
		body: JSON.stringify({ targetUid, reason }),
	});

/** admin：授权窗内换取成员短期平台票（新窗口 #imp= 直登其身份）。 */
export interface ImpersonationIssued {
	ok?: boolean;
	platformToken?: string;
	expiresIn?: number;
	account?: { id?: string; email?: string };
}
export const fetchImpersonation = (targetUid: string) =>
	call<ImpersonationIssued>("/api/pv-agent/impersonate", {
		method: "POST",
		body: JSON.stringify({ targetUid }),
	});

/** 同意（grant，30 分钟）/ 拒绝（deny）/ 收回（revoke）。 */
export const postDebugGrant = (action: "grant" | "deny" | "revoke") =>
	call<{ ok: true }>("/api/pv-agent/debug-grant", {
		method: "POST",
		body: JSON.stringify({ action }),
	});

/** 一键部署命令（install.sh 由 gw 提供；token 是 30 分钟部署令牌）。 */
export const pvInstallCommand = (token: string) =>
	`curl -sSL https://gw.instantdb.pro/api/pv-agent/install.sh | sudo bash -s -- --token ${token}`;

/** 生成一枚成员 PAT 返回明文（collectorPat「生成并填入」按钮用，2026-11-08
 *  collector_ee12fd0d：跨页建 key 复制粘贴的摩擦是成员机回写断路的成因
 *  之一——明文只在本次调用出现，由调用方直接填进待保存的表单值）。 */
export async function createCollectorPat(): Promise<string> {
	const { platformBase, getValidToken } = await import("@/lib/platform-auth");
	const res = await fetch(`${platformBase()}/v1/platform/me/api-keys`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${await getValidToken()}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ name: tCurrent("ui.privateAgent") }),
		signal: AbortSignal.timeout(10_000),
	});
	const j = (await res.json().catch(() => ({}))) as {
		error?: string;
		key?: { token?: string };
	};
	if (!res.ok || !j.key?.token) throw new Error(j.error ?? String(res.status));
	return j.key.token;
}
