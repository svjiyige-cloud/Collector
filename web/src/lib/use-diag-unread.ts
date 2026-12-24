// ─── 日志未读红点订阅（2026-10-26 collector_1h2vw774）───
// 拆成独立文件：lib/diag.ts 被 platform-auth / realtime 顶层引用，保持它
// 零 React 依赖（node 纯函数冒烟也不该拉 React）。订阅源在 diag.ts。
import { useSyncExternalStore } from "react";
import { hasUnreadDiag, subscribeDiag } from "@/lib/diag";

const getSnapshot = () => hasUnreadDiag();
const getServerSnapshot = () => false;

/** 是否存在未读异常日志（日志入口红点）。 */
export function useDiagUnread(): boolean {
	return useSyncExternalStore(subscribeDiag, getSnapshot, getServerSnapshot);
}
