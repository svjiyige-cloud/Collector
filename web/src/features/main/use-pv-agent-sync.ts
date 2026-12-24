// ─── 私有 Agent 名单镜像后台刷新（2026-11-01 三轮「@ 派活接私有 Agent」）───
// @ 候选/高亮/语音口述归一/保存消费读 localStorage 镜像（mention-targets 的
// readPvAgentMention，按 uid 分域），写点在 lib/pv-agent.ts 的 fetchPvConfig
// 成功处——设置视图之外没有常驻刷新点，Main 挂本 hook 后台拉（挂载一次 +
// 5min 节拍；fetchPvConfigCached 的 60s TTL 门内零网络）。失败静默（离线/
// 中转不可达保留上次镜像）；quick/todo-float 独立窗不挂（镜像跨窗共享）。
import { useEffect } from "react";
import { fetchPvConfig } from "@/lib/pv-agent";

export function usePvAgentSync(): void {
	useEffect(() => {
		const tick = () => void fetchPvConfig().catch(() => {});
		tick();
		const iv = setInterval(tick, 5 * 60_000);
		return () => clearInterval(iv);
	}, []);
}
