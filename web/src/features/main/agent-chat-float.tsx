import { useEffect, useRef } from "react";
import { isDesktop } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";
import { agentChatOf } from "@/lib/agent-chat";
import { useAgentChatFeed } from "./agent-chat-pop";

/**
 * Agent 回答浮窗 watcher（桌面主窗挂载，2026-11-04 collector_734fa2c5
 * 「回答悬浮到整个屏幕右上角」）：@collector 问答的处理中/答案到达 →
 * 自动 spawn 独立置顶小窗 #/agent-float（Rust get-or-create，通知型不抢
 * 焦点、不动主窗可见性）。主窗隐藏在托盘时 React 照常跑（WebView 不销毁），
 * 订阅活着——quick 窗发的问、别端的问，答案照样弹浮窗。
 *
 * 抑制重弹：浮窗手动关闭（叉号/Esc/系统关闭）→ Rust emit agent-float-
 * suppressed → 这里记时刻；此后只有**更新的**内容（agentChat.at 晚于该
 * 时刻）才再 spawn——否则关了立刻被 watcher 回弹（内容还在未读集里）。
 * 「知道了」清空内容的自然退场（浮窗自毁，suppress:false）不记抑制。
 *
 * spawn 防抖：只在 shouldSpawn 布尔 false→true 翻转时 invoke 一次——
 * live query 每帧推数据不会反复打 IPC；浮窗自毁后再有新内容会再翻转再弹。
 */
export function AgentFloatWatcher() {
	const [indicator] = useSetting<boolean>("agentChatIndicator", true);
	const { loading, processing, answers } = useAgentChatFeed();

	// 手动关闭时刻（0 = 未抑制）。浮窗是独立 WebView，抑制标记由 Rust 事件
	// 直达主窗（跨窗 localStorage 时序不可靠），存内存 ref 即可——主窗销毁
	// = app 退出，抑制语义随会话终止没有损失
	const suppressedAtRef = useRef(0);
	useEffect(() => {
		if (!isDesktop) return;
		let un: (() => void) | undefined;
		(async () => {
			try {
				const { listen } = await import("@tauri-apps/api/event");
				un = await listen("agent-float-suppressed", () => {
					suppressedAtRef.current = Date.now();
				});
			} catch {
				// 非 tauri 环境静默（web 版无浮窗）
			}
		})();
		return () => un?.();
	}, []);

	// 内容判定与 spawn：处理中受 agentChatIndicator gate（关 = 处理过程完全
	// 静默，浮窗只在答案到达时弹）；退场快照不算（那是主窗浮层的渲染细节，
	// 浮窗内容清空由浮窗自毁收尾）
	const hasContent = (indicator && processing.length > 0) || answers.length > 0;
	// 内容里最新的时刻（agentChat.at ?? createdAt）：晚于抑制时刻才算「新内容」
	const latestAt = (() => {
		let m = 0;
		for (const it of processing) {
			const at = agentChatOf(it)?.at ?? it.createdAt ?? 0;
			if (at > m) m = at;
		}
		for (const { it, chat } of answers) {
			const at = chat.at ?? it.createdAt ?? 0;
			if (at > m) m = at;
		}
		return m;
	})();
	const shouldSpawn = !loading && hasContent && latestAt > suppressedAtRef.current;

	// spawn 触发：shouldSpawn 翻转（false→true）**或 latestAt 前进**（新内容
	// 到达——浮窗可能正隐在屏缘，Rust spawn 侧联动 untuck 滑回屏内，通知不
	// 漏；2026-11-20 collector_2fdca3a3 失焦隐入边缘的配套）。spawn_agent_
	// float 幂等（get-or-create + show），latestAt 前进时多打一次无副作用。
	const spawnedAtRef = useRef(0);
	useEffect(() => {
		if (!isDesktop) return;
		if (shouldSpawn && latestAt > spawnedAtRef.current) {
			spawnedAtRef.current = latestAt;
			import("@tauri-apps/api/core")
				.then(({ invoke }) => invoke("spawn_agent_float"))
				.catch(() => {});
		}
		// shouldSpawn=false（内容清空/全知道了）不重置 spawnedAt：再来内容必
		// 然 at 更晚，latestAt > 保留值仍成立
	}, [shouldSpawn, latestAt]);

	return null;
}
