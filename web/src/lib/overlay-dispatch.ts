// ─── 浮层直派任务（Android 悬浮 FAB → 快录 sheet →「直派项目」）───
// 2026-12-22 collector_da47a8b9「浮层 sheet 点击派发后怎么一直等着呀，不是说了
// 要乐观更新嘛」：旧实现让浮层 sheet 停在「派发中」等三趟网络（取票 → 在线占位
// 写 → 派发回执，真机实测 8.8 秒，整块面板 inert 点不动）。现在点保存即收起：
// 前端只组装任务书并交给原生，**联网序列一步不在 WebView 里跑**。
//
// 为什么必须是原生（两条真机证据，缺一条都会退回「JS 后台续跑」的错误方案）：
// ① 浮层 WebView 随面板收起即冻结——旧版收起前发出的终态写（会话 key / where /
//    router 留痕）从未到达服务端，条目永远停在「进行中但没有会话」；
// ② 服务端重放挡板（unified-service replay-guard）把「带 createdAt/ownerUid 的
//    update」降级成只应用内容字段——整包写回的终态同样落不下。所以占位必须拆成
// 「内容 + 状态」两段 op，状态段单独成 op 才不被降级。
//
// 分工：前端 = 组任务书 + 落盘移交；原生 OverlayDispatcher.kt（:ball 前台进程的
// 后台线程，任务先落盘再执行）= 占位写 → 派发 → 终态 / 回滚，附跨进程文件锁与
// 阶段标记（进程被杀后按标记续跑，不重复起会话）。
import type { AgentExecution } from "./agent-execution";
import { ReceiptUnknown, postAgentDispatch } from "./agent-dispatch";
import { projectTransport } from "./reserve-dispatch";
import { tCurrent } from "@/i18n";
import { toast } from "sonner";

/** 一条浮层直派的完整任务书（前端组装，原生只做 HTTP 与 JSON 合并）。 */
export interface OverlayDispatchJob {
	id: string;
	/** 任务创建时刻（派发序号，超时判据）。 */
	at: number;
	project: string;
	/** 第一段 op：条目内容（行不存在时建行）。 */
	content: Record<string, unknown>;
	/** 第二段 op：已派发标记（独立成 op——见文件头②）。 */
	reserved: { shareToUid: string; claimed: true; metadata: Record<string, unknown> };
	/** 派发请求（gw /api/agent-dispatch 的 args，前端已组装好任务书正文）。 */
	args: { assignment: { ids: string[]; project: string; create: boolean; reservedAt?: number }; cwd: string; text: string; device: "mac"; execution: AgentExecution };
	/** 终态模板：原生把回执的 key / where（排队受理另带 queued / waitSec）合并进去。 */
	final: { router: Record<string, unknown>; agentDispatch: Record<string, unknown> };
	/** 回滚写入（派发失败：条目回收集箱等待重试）。 */
	rollback: { shareToUid: string | null; claimed: boolean; metadata: Record<string, unknown> | null };
	/** 回滚留痕的原因文案。 */
	reason: string;
	/** 原生提示文案（按前端当前语言渲染）：成功 / 失败模板（`{msg}` 占位）。 */
	okToast: string;
	failToast: string;
}

type DispatchBridge = {
	dispatchItem?: (json: string) => boolean;
	readDispatchStatus?: () => string | null;
};

const bridge = (): DispatchBridge | undefined =>
	(window as unknown as { CollectorBridge?: DispatchBridge }).CollectorBridge;

/** 移交原生：任务书先落盘再由后台线程执行，同步返回是否接住。 */
export function handoffOverlayDispatch(job: OverlayDispatchJob): boolean {
	const b = bridge();
	if (!b?.dispatchItem) return false;
	try {
		return b.dispatchItem(JSON.stringify(job)) === true;
	} catch {
		return false;
	}
}

/** 最近一条任务的执行结果（读删；浮层打开面板时取走写进设备日志
 *  `overlay-dispatch` kind——原生侧的成败在云端 get_device_log 可查）。 */
export function readOverlayDispatchStatus(): string | null {
	try {
		return bridge()?.readDispatchStatus?.() ?? null;
	} catch {
		return null;
	}
}

/** 终态写入：占位态 metadata + router 留痕 + 回执合并进 agentDispatch。 */
export function overlayFinalState(
	job: OverlayDispatchJob,
	r: { key: string; where: string; execution?: AgentExecution; queued?: boolean; waitSec?: number },
): { shareToUid: string; claimed: true; metadata: Record<string, unknown> } {
	return {
		shareToUid: job.reserved.shareToUid,
		claimed: true,
		metadata: {
			...job.reserved.metadata,
			router: { ...job.final.router, ...(r.execution && { execution: r.execution }), key: r.key, where: r.where },
			agentDispatch: { ...job.final.agentDispatch, ...r },
		},
	};
}

/** 无原生桥时的 JS 孪生实现（浏览器调试 / 组件测试用；真机恒走原生，见文件头）。
 *  与 Kotlin OverlayDispatcher 同序：占位写（两段 op）→ 派发 → 终态 / 回滚。 */
export async function runOverlayDispatchJob(job: OverlayDispatchJob): Promise<void> {
	const state = (data: Record<string, unknown>) => ({ op: "update", entity: "items", id: job.id, data });
	const fail = (msg: string) => toast.error(job.failToast.replace("{msg}", msg));
	const { mutate } = await projectTransport();
	try {
		await mutate([state(job.content), state(job.reserved)]);
	} catch {
		fail(tCurrent("ed.share.channelDown"));
		return;
	}
	try {
		const r = await postAgentDispatch(job.args);
		if (!r.reservedAt) void mutate([state(overlayFinalState(job, r))]).catch(() => {});
		toast.success(job.okToast);
	} catch (e) {
		if (e instanceof ReceiptUnknown) return;
		void mutate([state(job.rollback)]).catch(() => {});
		fail(e instanceof Error ? e.message : tCurrent("ed.share.channelDown"));
	}
}
