// ─── 直派占位兜底排水（2026-12-23 collector_17b46b03「过了四十多分钟了，还显示
//     run.dispatching？这个又是什么鬼？」）───
// 直派项目 / @项目 / @mac 的派发是「占位写（claimed + metadata.agentDispatch，
// key 空）→ 请求派发 → 终态（写回会话 key）/ 失败回滚」三段。占位一落服务端
// 就是持久状态，可后两段寄生在发起窗口的 JS 里：⌘N 多窗保存 300ms 后销毁、
// 浮层面板收起即冻、应用被杀——占位留在服务端，回执永远不来，条目无限期
// 「派发中」（collector_9bf2abd8 实锤：占位写入后再无任何写入）。
//
// 这里是服务端视角的兜底：主窗每 30s 扫一遍，占位过了宽限（DISPATCH_STUCK_
// AFTER_MS）仍无回执、也没会话领取的，接管补派——加派发锁（与路由器同一把，
// 多个窗口 / 设备同时打开也只有一个补）→ 重读服务端行复核 → 用与发起侧同一
// 份任务书补派 → 回执按服务端最新行写回（lib/meta-patch）。补派不出去就按
// 发起侧失败回滚同口径放回收集箱并提示，绝不留一个永远转圈的占位。
// 任何一台开着的设备都能兜（代码全端共用），不依赖发起设备还活着。
import { useEffect } from "react";
import { toast } from "sonner";
import { tCurrent } from "@/i18n";
import type { Item } from "@/lib/realtime";
import { isAdmin } from "@/lib/platform-auth";
import { mergedSnapshot } from "@/lib/snapshot";
import { logDiag } from "@/lib/diag";
import { acquireDispatchLock } from "../../../shared/dispatch-lock.mjs";
import { projectTransport } from "@/lib/reserve-dispatch";
import { ReceiptUnknown, postAgentDispatch, type AgentDispatchResult } from "@/lib/agent-dispatch";
import { queueMetaPatch, type MetaPatch } from "@/lib/meta-patch";
import { trackOnlineJob } from "@/lib/online-jobs";
import { PROJECT_EXECUTION, dispatchStuck, executionOf } from "@/lib/agent-execution";
import { validExecution } from "../../../shared/execution.mjs";
import { directBriefFor, directCwdFor } from "./share";

type Meta = Record<string, unknown>;
/** metadata.agentDispatch 的占位形态（发起侧三处写入的并集）。 */
interface DirectMark extends Record<string, unknown> {
	alias?: unknown;
	mac?: unknown;
	proj?: unknown;
	newProject?: unknown;
	key?: unknown;
	where?: unknown;
	at?: unknown;
	execution?: unknown;
}

type Transport = Awaited<ReturnType<typeof projectTransport>>;
interface Deps {
	/** 本地条目池（主窗快照——发现候选用，真伪由随后的服务端重读复核）。 */
	items: () => Item[];
	transport: () => Promise<Transport>;
	dispatch: typeof postAgentDispatch;
	lock: typeof acquireDispatchLock;
	patch: (id: string, patch: MetaPatch) => void;
	notify: (text: string) => void;
}
const defaults = (): Deps => ({
	items: mergedSnapshot,
	transport: () => projectTransport("dispatch-backstop"),
	dispatch: postAgentDispatch,
	lock: acquireDispatchLock,
	patch: queueMetaPatch,
	notify: (text) => toast.error(text),
});

/** 补派任务书尾部追加的一段：原请求其实已到、会话已起只是回执没落的窄窗口里，
 *  补发的会话别去接管在办会话的活。 */
export const BACKSTOP_NOTE =
	"\n\n【兜底补派】原派发窗口中途关闭，这一条由系统自动补发。若 search_items 显示该条目已被别的会话持有（held_by 非空且不是你），说明原派发其实已成功——不要接管、不要重复处理，直接结束并说明。";

/** 卡住的直派占位（见 lib/agent-execution 的 dispatchStuck）里本模块管得了的：
 *  直派项目 / @项目 / @mac（有项目别名才拼得出任务书）。 */
export function stuckDirectDispatches(items: Item[], now = Date.now()): Item[] {
	return items.filter((it) => {
		if (it.resolved || it.archived || !dispatchStuck(it, now)) return false;
		const a = (it.metadata ?? {}).agentDispatch as DirectMark | undefined;
		return !!a && (a.proj === true || a.mac === true) && typeof a.alias === "string" && a.alias.length > 0;
	});
}

/** 占位态里属于这次派发的键（回滚时清掉，条目回收集箱原位）。 */
const DISPATCH_KEYS = ["agentDispatch", "claimedBy", "heldBy", "needsHuman", "routeNow"];

/** 补派成功后写回的终态（与发起侧三处的终态同形：直派项目带 router 留痕，
 *  @项目 / @mac 只补会话 key）。 */
export function backstopFinalMeta(
	fresh: Meta,
	a: DirectMark,
	r: Pick<AgentDispatchResult, "key" | "where" | "queued" | "execution">,
	now = Date.now(),
): Meta {
	return {
		...(a.proj === true && !!fresh.claimedBy
			? { router: { status: "dispatched", manual: true, at: now, project: a.alias, ...(r.execution && { execution: r.execution }), key: r.key, where: r.where, v: 1 } }
			: {}),
		agentDispatch: { ...a, ...(r.execution && { execution: r.execution }), key: r.key, where: r.where, ...(r.queued ? { queued: true } : {}) },
	};
}

/** 补派失败的回滚 metadata：清掉这次派发的痕迹，留「直派未成功」与未路由判定
 *  （发起侧失败回滚同口径——卡片出徽标，用户可重新指定项目）。 */
export function backstopRollbackMeta(fresh: Meta, reason: string, now = Date.now()): Meta {
	const rest = { ...fresh };
	for (const k of DISPATCH_KEYS) delete rest[k];
	return { ...rest, directFailed: true, router: { status: "unrouted", at: now, reason } };
}

const inFlight = new Set<string>();
let running = false;

/**
 * 扫一轮：每轮最多接管 3 条（防会话风暴）。同上下文并发调用只跑一轮。
 * 返回本轮补派成功 / 回滚的条目 id（自测与设备日志用）。
 */
export async function dispatchBackstopTick(
	deps: Partial<Deps> = {},
): Promise<{ adopted: string[]; rolledBack: string[] }> {
	const out = { adopted: [] as string[], rolledBack: [] as string[] };
	if (running) return out;
	running = true;
	try {
		// 直派是 owner 专属（发起侧 isAdmin 同口径）；成员端只看不做
		if (!isAdmin()) return out;
		const d = { ...defaults(), ...deps };
		const stuck = stuckDirectDispatches(d.items()).filter((it) => !inFlight.has(it.id)).slice(0, 3);
		for (const it of stuck) {
			inFlight.add(it.id);
			try {
				const r = await adoptStuck(it.id, d);
				if (r === "dispatched") out.adopted.push(it.id);
				else if (r === "rolled-back") out.rolledBack.push(it.id);
			} finally {
				inFlight.delete(it.id);
			}
		}
		if (out.adopted.length || out.rolledBack.length)
			logDiag("dispatch-backstop", `本轮：补派 ${out.adopted.join(",") || "无"}；放回收集箱 ${out.rolledBack.join(",") || "无"}`);
	} catch (e) {
		logDiag("dispatch-backstop", `本轮扫描异常：${e instanceof Error ? e.message : String(e)}`, "warn");
	} finally {
		running = false;
	}
	return out;
}

async function adoptStuck(id: string, d: Deps): Promise<"dispatched" | "rolled-back" | null> {
	const { post, mutate } = await d.transport();
	// 加锁失败（别的窗口 / 设备正在补，或路由器持有）= 抛出，本条让给持锁方
	const release = await d.lock([id], mutate);
	try {
		const fresh = ((await post("query", { query: { items: { $: { where: { id }, limit: 1 } } } })) as {
			data?: { items?: Item[] };
		}).data?.items?.[0];
		// 重读复核：期间已收尾 / 已被会话领取 / 用户已撤回的不再动
		if (!fresh || fresh.resolved || fresh.archived || !dispatchStuck(fresh)) return null;
		const freshMeta = (fresh.metadata ?? {}) as Meta;
		const a = freshMeta.agentDispatch as DirectMark;
		if (typeof a?.alias !== "string" || !a.alias) return null;
		const execution = validExecution(a.execution) ? a.execution : executionOf(freshMeta) ?? PROJECT_EXECUTION;
		logDiag("dispatch-backstop", `接管卡住的直派占位 id=${id} project=${a.alias} 占位于 ${new Date(Number(a.at)).toISOString()}`);
		try {
			const r = await d.dispatch({
				execution,
				cwd: directCwdFor({ alias: a.alias, mac: a.mac === true, newProject: a.newProject === true }),
				assignment: { ids: [fresh.id], project: a.mac ? "mac" : a.alias, create: !!(a.mac || a.newProject),
					...(execution?.agent === "codex" && typeof a.at === "number" && { reservedAt: a.at }) },
				text: directBriefFor(fresh, { alias: a.alias, mac: a.mac === true, newProject: a.newProject === true }) + BACKSTOP_NOTE,
				device: "mac",
			});
			if (!r.reservedAt) d.patch(id, { set: backstopFinalMeta(freshMeta, a, r) });
			return "dispatched";
		} catch (e) {
			if (e instanceof ReceiptUnknown) return null;
			const reason = e instanceof Error ? e.message : String(e);
			// 补派不出去（Mac 离线 / 鉴权失败…）：按发起侧失败回滚同口径放回
			// 收集箱——基线是刚重读的服务端行，持锁期间写，整列安全
			await mutate([
				{
					op: "update",
					entity: "items",
					id,
					data: {
						shareToUid: null,
						claimed: false,
						metadata: backstopRollbackMeta(freshMeta, tCurrent("run.directFailed")),
					},
				},
			]);
			d.notify(tCurrent("ed.share.projFailed", { msg: reason }));
			logDiag("dispatch-backstop", `补派失败，已放回收集箱 id=${id}：${reason}`, "warn");
			return "rolled-back";
		}
	} finally {
		await release().catch(() => {});
	}
}

/** 主窗挂载：启动扫 + 30s 节拍 + 重新联网补一轮。 */
export function useDispatchBackstop(): void {
	useEffect(() => {
		const kick = () => void trackOnlineJob(dispatchBackstopTick()).catch(() => {});
		kick();
		const timer = setInterval(kick, 30_000);
		window.addEventListener("online", kick);
		return () => {
			clearInterval(timer);
			window.removeEventListener("online", kick);
		};
	}, []);
}
