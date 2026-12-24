/**
 * 写失败 toast 文案（本地化，2026-10-26 collector_cf12aa23）。
 *
 * 服务端（realtime 数据面）拒绝写时下发的是**协议串**：
 * `{ code: "forbidden", error: "forbidden:items.update for user" }`——
 * 直接把 error 塞进 toast 会让英文用户看到中英混杂/机器可读的契约文本。
 * 权限类拒绝给一句人话说明（同一条消息在中英各自本地化），其余照旧带原文
 * （未知错误保留原文便于排障；原文同时已进诊断日志）。
 *
 * 纯函数 + tCurrent（当前语言），web（SDK 回调）与 Tauri（rt-bridge 事件）
 * 两个写失败出口共用，避免两份文案各自漂移。
 */
import { tCurrent } from "@/i18n";
import { toast } from "sonner";
import { rejectState } from "./rejected-state";
import { rejectReceiptRows } from "./notice-seen";
import { currentScopeTag } from "./account-scope";

export function saveErrorText(input: {
	code?: string;
	msg?: string;
}): string {
	const code = (input.code ?? "").toLowerCase();
	const raw = (input.msg ?? "").trim();
	// forbidden / forbidden-field + 兜底文本特征（rt-bridge 只拿得到字符串）
	if (
		code.startsWith("forbidden") ||
		/^forbidden\b/i.test(raw) ||
		/\bforbidden:/i.test(raw)
	) {
		return tCurrent("net.saveDenied");
	}
	return tCurrent("net.saveFail", { msg: raw.replace(/^[a-z-]+:\s*/i, "") });
}

/** 同一批删除在直发、离线补发和 Web SDK 拒绝时共用提示，替换掉撤销按钮。 */
export function deleteToastId(ids: string[]) {
	return "delete:" + JSON.stringify(ids);
}

export function reportWriteFailure(
	input: Parameters<typeof saveErrorText>[0],
	ops?: unknown[],
	recover?: (ids: string[], row?: string) => void,
) {
	const ids: string[] = [];
	const receipts: string[] = [];
	let row: string | undefined;
	for (const raw of ops ?? []) {
		const op = raw as { op?: string; entity?: string; id?: string };
		if (typeof op?.id !== "string") continue;
    if (op.entity === "settings" && /(^|:)state:/.test(op.id)) rejectState(op.id);
		if (op.entity === "settings" && op.id.includes(":noticeRead:")) receipts.push(op.id);
		if (op.entity === "items" && op.op === "delete") ids.push(op.id);
		if (op.entity === "settings" && /(^|:)deletions$/.test(op.id)) row = op.id;
	}
	if (receipts.length) rejectReceiptRows(receipts, currentScopeTag()?.split("/")[1] ?? null);
	if (!ids.length) {
		toast.error(saveErrorText(input));
		return;
	}
	toast.error(tCurrent("actions.deleteFailed"), { id: deleteToastId(ids), action: null });
	// realtime 的初始化依赖本模块，失败时再加载回收站以避免反向依赖。
	void import("./trash").then(({ rollbackDelete }) => {
		rollbackDelete(ids);
		recover?.(ids, row);
	});
}
