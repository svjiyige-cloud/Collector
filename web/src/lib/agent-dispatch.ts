// ─── cchive Agent 派活通道（2026-10-25 collector_3fc495c1 分类自动派发）───
// gw worker 的 /api/agent-dispatch 代理 cchive 外部 Agent 通道（Bearer 不进
// 前端——secret 在 worker，dev 对应物 gw-server.mjs 同路由）。op 白名单
// dispatch/statuses/read_tail，cwd 限 /home/<user>/projects/ 且禁 `..`
// 穿越，text ≤8000。
//
// ⚠️ 与 @提及派活（features/items/share.ts 的 dispatchAgent）的关系：同一
// 通道、同一完成回写语义。本模块只抽**原始调用**（返回 key/where 供派发
// 记账用）；share.ts 那份是产品层（@别名解析 + toast + shareToUid 标记），
// 2026-10-25 并行会话在改，故未强行合并——新代码一律走这里，勿再抄 fetch。
import { validExecution } from "../../shared/execution.mjs";
import { DEFAULT_EXECUTION, type AgentExecution } from "./agent-execution";
import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { gwFreshToken } from "@/lib/platform-auth";
import { logDiag } from "@/lib/diag";
import { tCurrent } from "@/i18n";

export interface AgentDispatchArgs {
  execution?: AgentExecution;
  /** 目标项目目录（**远端视角**，如 /home/ubuntu/projects/unified-collector；
   *  cchive 自动反映射到 Mac 本地项目目录）。 */
  cwd: string;
  /** 任务书（条目正文 + 回写指令），≤8000 字符。 */
  text: string;
  assignment?: { ids: string[]; project: string; create: boolean; reservedAt?: number };
  /** 目标设备别名（cchive v4）；缺省 = 本地优先（Mac 在线投 Mac，离线
   *  hong1 自己跑）。 */
  device?: string;
  /** 派回既有会话（待阅「继续」2026-10-31）：真身 session id（agentSessions
   *  行的 sid，hook 回写）——cchive 侧活进程直接复用、死会话 --resume 复活
   *  （上下文完整延续）、jsonl 已清降级新会话；device 必须与会话所在侧一致
   *  （resume 只在本机路径查 jsonl，定向错了静默降级丢上下文）。 */
  resume?: string;
  /** 团队共享 Agent 标记（2026-11-03 collector_9ba8eb90 @team-agent）：
   *  "team-agent" = 请求来自团队共享派活，worker 按 appId 的 settings
   *  teamAgent 行放行（不走 CCHIVE_AGENT_ALLOWED 成员白名单——开关即
   *  owner 的显式共享授权）。 */
  via?: "team-agent";
  /** 共享派活所属团队（via=team-agent 时必带；多租户下逐团队开关）。 */
  appId?: string;
}

export interface AgentDispatchResult {
  /** The authenticated desktop queue will commit this exact reservation. */
  reservedAt?: number;
  execution?: AgentExecution;
  /**
   * 桌面排队时已有回执编号。旧通道等待 Mac 时可能为空串。
   */
  key: string;
  /** 落点 "mac" | "local"；排队受理 = "waiting-mac"（cchive-agent 原值）。 */
  where: string;
  /**
   * 排队受理：cchive-agent 的「等 Mac 上线」队列（CCHIVE_DISPATCH_WAIT_MAC，
   * 2026-11-21）已收下任务——未定向 dispatch 遇 Mac 离线时不再立即落本机，
   * 而是回 `{where:"waiting-mac", queued:true, waitSec}`（**没有 key**），
   * 每 30s 探一次，窗口内上线即投 Mac，超时转本机跑并发 warn 通知。
   * ⚠️ 这不是失败（2026-11-26 collector_1b85f528 实锤：待阅「继续」当晚被
   * 报「响应缺少派发 key（HTTP 200）」，30s 后任务其实已投到 Mac 开跑；
   * 同日手动路由、通知续做各中一次）——此刻没有会话也没有 key，调用方
   * 按已受理处理，**不得提示重试**（重试＝同一个任务起两个会话）。
   */
  queued?: boolean;
  /** 执行端找不到原记录，已按新会话受理。 */
  resumeDropped?: boolean;
  /** 排队等待窗口（秒），仅 queued 时有。 */
  waitSec?: number;
}

// Only a versioned, owner-authorized desktop assignment is safe to repeat.
// Losing the response does not grant permission to undo the server's claim.
export class ReceiptUnknown extends Error {}

/** 执行端明确在启动原会话前拒绝了请求，尚未送入用户指令。 */
export class ResumeRejected extends Error {}

// CCHive 本地 start 和 Mac 中转的错误前缀不同。只认启动阶段的明确拒绝，
// 不从网络异常、Mac send 失败或带有回执的响应推断能安全另开会话。
const RESUME_REJECTED = /^(?:Mac start 失败:\s*)?(?:运行中的会话配置不同，请新建会话|会话不存在|session not found|(?:原会话|运行中的会话)?(?:不支持|无法|不能)切换模型(?:，请新建会话)?)$/i;

export async function postAgentDispatch(
  args: AgentDispatchArgs
): Promise<AgentDispatchResult> {
  const base = GW_URL ? ticketEndpoint(GW_URL) : "";
  const url = base ? `${base}/api/agent-dispatch` : "/api/agent-dispatch";
  // 「当次可用」凭据（2026-11-27 collector_2f2ac974 实锤：桌面数据面走
  // rt-bridge，稳定连接时整天不触发平台票懒刷新，12h 过期后通知「下一步
  // 指令」拿死票打 gw → 401 unauthorized，用户只看到裸 401）。与 ASR/askAI
  // 同一个修法（collector_89e5ad21 / 06d62d31）：临期/过期先刷新，再发。
  const token = await gwFreshToken();
  const versioned = args.execution?.agent === "codex" && !!args.assignment?.reservedAt;
  const send = () => fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ op: "dispatch", args: { ...args, execution: args.execution ?? DEFAULT_EXECUTION } }),
    signal: AbortSignal.timeout(30_000),
  });
  let res: Response;
  try {
    if (versioned) {
      const first = await send().catch(() => null);
      res = first && first.status < 500 ? first : await send();
    } else res = await send();
  } catch (e) {
    // 网络层失败（断网/中转不可达/超时）——同款留痕（collector_8e653c94：这类
    // 失败此前零痕迹，用户只看到 toast 一闪）
    const msg = e instanceof Error ? e.message : String(e);
    if (versioned) {
      logDiag("agent-dispatch", `桌面回执待确认：${msg}`, "warn");
      throw new ReceiptUnknown(msg);
    }
    logDiag("agent-dispatch", `派发请求未达：${msg}`, "error");
    throw e;
  }
  // 先取文本再解析：解析失败（中转错误页/空体）与「JSON 但缺 key」是两类
  // 问题，日志里要分得开（此前一律吞成 `{}`，报出来只剩「响应缺少派发 key」，
  // 看不出上游到底回了什么）
  const raw = await res.text().catch(() => "");
  let parsed = false;
  let j: {
    ok?: boolean;
    data?: { reservedAt?: number; desktop?: boolean; execution?: unknown; where?: string; key?: string; queued?: unknown; resumeDropped?: boolean; waitSec?: unknown } | null;
    error?: string;
    // gw 错误契约（worker/errors.ts）三键：code/message/error——上游只给
    // message 时也读到人话（别退化成裸 HTTP 码）
    message?: string;
    code?: string;
  } = {};
  try {
    const v = JSON.parse(raw) as typeof j | null;
    if (v && typeof v === "object") {
      j = v;
      parsed = true;
    }
  } catch {
    /* 非 JSON：按解析失败报 */
  }
  const data = j.data && typeof j.data === "object" ? j.data : undefined;
  // 统一失败出口：原因 + HTTP 状态/错误码进设备日志（error）后抛出。
  // 失败原因要能被调用方原样记进日志（2026-10-26 collector_c0809d97）：
  // 上游给了 error/message 也补上 HTTP status 与错误码——只写「HTTP 500」
  // 看不出是鉴权/参数/上游不可达哪一类。
  //（写函数声明 + 显式 never：const 箭头不被 TS 识别为永不返回，收窄不了 data）
  function fail(): never {
    const upstream = [j.error, j.message].find((s) => typeof s === "string" && s.trim());
    // 上游没给原因（HTTP 200 却缺 key）：把回执形状写出来——2026-11-26
    // collector_1b85f528 排查实锤，只有「响应缺少派发 key」一句时无从归因
    const ct = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    const why =
      upstream ??
      (parsed
        ? tCurrent("session.noKey", { where: data?.where ?? "?", keys: Object.keys(data ?? {}).join(",") || "—" })
        : tCurrent("session.notJson", { type: ct.slice(0, 40) || "—" }));
    // 401/403 = gw 鉴权未过（平台票过期/失效——旧实现裸读 gwToken 的经典
    // 形态）。错误文案补一句可执行指引，别让用户对着裸 401 猜
    // （2026-11-27 collector_2f2ac974）。
    const hint =
      res.status === 401 || res.status === 403 ? " · " + tCurrent("err.AUTH_REQUIRED") : "";
    const detail = `${why} (HTTP ${res.status}${j.code ? ` ${j.code}` : ""})${hint}`;
    // 留痕设备诊断日志（2026-11-16 collector_8e653c94「发给 agent 没反应也没
    // 标识」排查实锤：派活失败只弹一下 toast，云端/设备双侧零痕迹——服务端
    // 无请求记录 + 设备日志无条目，无从归因。失败/error 进环形日志随设备上
    // 云，下次「没反应」直接查 get_device_log q:"agent-dispatch"）
    if (versioned && (res.status >= 500 || (res.ok && !parsed))) {
      logDiag("agent-dispatch", `桌面回执待确认：${detail}`, "warn");
      throw new ReceiptUnknown(detail);
    }
    if (args.resume && (res.ok || res.status === 409) && j.ok === false &&
        !data?.key && !data?.queued && upstream && RESUME_REJECTED.test(upstream.trim())) {
      logDiag("agent-dispatch", `原会话拒绝续接：${detail}`, "warn");
      throw new ResumeRejected(detail);
    }
    logDiag("agent-dispatch", `派发失败：${detail}`, "error");
    throw new Error(detail);
  }
  if (!res.ok || !j.ok) fail();
  // Older gateways omit execution. Never erase the reserved selection with undefined.
  const actual = data?.execution && validExecution(data.execution) ? { execution: data.execution } : {};
  if (data?.queued === true) {
    // Desktop queues even when the Mac is online. Only waiting-mac denotes an offline fallback.
    const waitSec =
      typeof data.waitSec === "number" && Number.isFinite(data.waitSec) ? data.waitSec : undefined;
    const where = typeof data.where === "string" && data.where ? data.where : "waiting-mac";
    const desktop = data.desktop === true && where === "mac" && typeof data.key === "string" && !!data.key;
    const reservedAt = desktop && args.execution?.agent === "codex" && data.reservedAt === args.assignment?.reservedAt
      ? data.reservedAt : undefined;
    if (desktop) logDiag("agent-dispatch", `桌面队列已受理 key=${data.key}`);
    else logDiag("agent-dispatch", `已受理排队 where=${where}（Mac 离线，上线后自动投递，最多等 ${waitSec ?? "?"}s）`, "warn");
    return {
      ...actual,
      key: typeof data.key === "string" ? data.key : "",
      where,
      queued: true,
      ...(reservedAt && { reservedAt }),
      ...(waitSec !== undefined ? { waitSec } : {}),
    };
  }
  const key = data?.key;
  if (!key) fail();
  // 成功也留一笔（info 折叠态）——「派过没」的取证依据（与失败同 kind，检索一处全见）
  logDiag("agent-dispatch", `已派出 key=${key} where=${data.where ?? "?"}`);
  return { ...actual, key, where: data.where ?? "", resumeDropped: data.resumeDropped === true };
}

/**
 * 派发回执 → toast 里「落点」文案（各调用点 `{where}` 占位统一走这里）：
 * 排队受理＝排队说明（Mac 暂不在线…），否则 "Mac" / "hong1"。
 * ⚠️ 落点别再手写 `r.where === "mac" ? "Mac" : "hong1"`——排队回执的
 * where 是 "waiting-mac"，三元会把它显示成 hong1。
 */
export function dispatchWhereText(r: Pick<AgentDispatchResult, "where" | "queued" | "waitSec">): string {
  if (r.queued && r.where !== "mac") {
    const min = typeof r.waitSec === "number" && r.waitSec > 0 ? Math.max(1, Math.round(r.waitSec / 60)) : 0;
    return min > 0
      ? tCurrent("misc.dispatchQueuedWhereMin", { min })
      : tCurrent("misc.dispatchQueuedWhere");
  }
  return r.where === "mac" ? "Mac" : "hong1";
}

/** 瞬态失败判据（Mac 反向隧道抖动/离线判定/网络闪断——重试即可能恢复）。 */
export const TRANSIENT_DISPATCH_FAIL = /离线|反向隧道|unreachable|timed?\s?out|Failed to fetch/i;

/** 带退避重试的派发（2026-11-22 collector_a3cf0680 实锤：隧道断线重连
 *  窗口（launchd 重启撞 17884 端口未释放，十几秒不通）里「继续」只重试
 *  一次 2s 即判 Mac 离线 → 续做落云端白干。退避覆盖隧道自愈窗口：2s/6s/
 *  15s 三档（默认总约 25s），非瞬态失败（鉴权/参数）立即抛出不拖沓。
 *  耗尽后照旧抛出，调用方走回落新会话逻辑。 */
export async function postAgentDispatchWithRetry(
  args: AgentDispatchArgs,
  delays: readonly number[] = [2000, 6000, 15000],
): Promise<AgentDispatchResult> {
  let lastErr: unknown;
  for (let i = 0; i <= delays.length; i++) {
    try {
      return await postAgentDispatch(args);
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      if (!TRANSIENT_DISPATCH_FAIL.test(msg)) throw e;
      const wait = delays[i];
      if (wait === undefined) break;
      logDiag("agent-dispatch", `派发瞬态失败，${wait}ms 后第 ${i + 1} 次重试：${msg}`, "warn");
      await new Promise((ok) => setTimeout(ok, wait));
    }
  }
  throw lastErr;
}
