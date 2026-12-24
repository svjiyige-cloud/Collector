// ─── 分享消息处理状态（2026-11-08 collector_5ebc340d「应该给条目增加状态机：
//     显示条目或任务的认领状态……方便筛查和观察进展」）───
// 成员把 bug 反馈发给 team 主后，在「已发送」视图能一路看到进展：
// **未读（静默）→ 已读（双勾，既有）→ 处理中（本模块）→ 已处理（推导）**。
//
// 两个状态源，各归各：
// - **claimed（处理中）落库**：metadata.shareProc（原件上，gw 旁路
//   /api/share-proc 写回——收件人对别人的行无直写权，readReceipt 同款通道）。
//   写点 = 「交给 Agent 处理」确认（shared-agent.tsx 派活成功后）——收件人
//   把消息交给 Agent 就是认领动作本身。
// - **done（已处理）推导**：可见池里出现**别人的**回复挂在本条线程上
//   （replyOf 链根相同）——owner 手动回复 / Agent 完成回执都算，无需落库。
//   推导在 Main 算好逐条喂布尔（sentProcDone，卡片/预览组件不拿池子）。
//
// 收件侧（SharedPreview）读 shareProcOf 显示「已交给 Agent 处理」提示条
// （防重复派活）；发送侧（SentCard / SentPreview）读 shareProcPhaseOf 显示
// 状态徽标。
import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { gwToken, myUid } from "@/lib/platform-auth";
import { currentAppId } from "@/lib/app-scope";
import type { Item } from "@/lib/realtime";

/** 处理状态留档（metadata.shareProc，gw /api/share-proc 写入）。 */
export interface ShareProc {
	/** claimed = 已认领处理中；done 预留（当前终态靠推导，不落库）。 */
	status: "claimed" | "done";
	/** 认领时刻 ms。 */
	at: number;
	/** 认领人 uid（留档，展示层暂不展开）。 */
	by?: string;
}

/** 脏数据防御读出：shareProc 形状不对按无档处理（旧端/存量行不受影响）。 */
export function shareProcOf(it: Pick<Item, "metadata">): ShareProc | null {
	const meta = it.metadata as Record<string, unknown> | null;
	const p = meta?.shareProc;
	if (!p || typeof p !== "object") return null;
	const o = p as Record<string, unknown>;
	const status = o.status;
	const at = o.at;
	if (status !== "claimed" && status !== "done") return null;
	if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) return null;
	return { status, at, ...(typeof o.by === "string" && o.by ? { by: o.by } : {}) };
}

/** 发送侧处理阶段（已发送视图的状态徽标）：
 *  "done" = 线程上已有别人的回复（或留档 done）——已处理；
 *  "claimed" = 已认领处理中（留档）；
 *  null = 尚无处理信号（只看已读三态，见 share-read.ts）。
 *  replied 由 Main 的线程推导喂入（sentProcDone）。 */
export type ShareProcPhase = "done" | "claimed" | null;

export function shareProcPhaseOf(
	it: Pick<Item, "metadata">,
	replied: boolean
): ShareProcPhase {
	if (replied) return "done";
	const p = shareProcOf(it);
	if (!p) return null;
	return p.status;
}

/** 上报处理状态（「交给 Agent 处理」成功后 fire-and-forget，不抛错不阻塞
 *  ——失败只影响发送方晚一点看到「处理中」，同 markSharedRead 口径）。
 *  只标**别人的**条目（自己的行服务端也会拒）。 */
export async function markSharedProc(
	item: Pick<Item, "id" | "ownerUid" | "shareToUid">,
	status: "claimed"
): Promise<void> {
	if (item.ownerUid === myUid()) return;
	const base = GW_URL ? ticketEndpoint(GW_URL) : "";
	const url = base ? `${base}/api/share-proc` : "/api/share-proc";
	try {
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${gwToken()}` },
			body: JSON.stringify({ id: item.id, status, appId: currentAppId() }),
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) throw new Error(String(res.status));
	} catch {
		/* 离线/网关不可达——状态缺失无害：回复到达即推导 done，中间态晚些再标 */
	}
}
