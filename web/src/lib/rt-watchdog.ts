/**
 * Rust 数据层僵死看门狗（2026-11-15 collector_8f00bf16「connecting 永挂、
 * 手动重连老样子」实锤）。
 *
 * 缺口背景：桌面/Android 的 WS 连接跑在 Rust rtstore（crate 有 20s 握手
 * + 150s 帧静默看门狗），但**crate 任务本身死亡**（握手挂死期 panic 等）后
 * 状态回调永不再来——前端只收到最后一条状态（常是 connecting），桥接层
 * setStatus 按值去重，此后零事件零变化：UI 永挂「连接中」，rt_wake 轻唤醒
 * 的 try_send 对死任务静默失败，用户怎么点都是老样子。
 *
 * 判据：Rust supervise 每 30s 无条件广播一次 rt-status（心跳，store.rs
 * ticker）——**任何 rt-status 超过阈值未到 = 数据层僵死**（无论停在哪个状态
 * 值，open 也一样覆盖：任务死了状态回调同样停摆）。触发动作由调用方注入
 * （桥接层 = rt_full_reset 全量重置；连续多次仍僵死 = toast 提示重启）。
 *
 * 纯状态机（无 timer 依赖——时钟注入，可裸 node 自测）：beat() 喂心跳，
 * tick() 周期检查。JS SDK 路径不需要它（SDK 自带 20s 看门狗保证状态机不死）。
 */
/** 挂起判定阈值（ms）：两拍间隔超它 = JS 环境被冻结过（睡眠/webview 挂起），
 * 当拍不判死只喂狗。须 < heartbeatMs（唤醒当拍即识别）且远大于 interval
 * 节拍的正常抖动。 */
const SUSPEND_TICK_GAP_MS = 60_000;

export interface RtWatchdogOpts {
	/** 心跳超时（ms）：超过该时长未 beat 判僵死。须 ≥ 2× Rust 心跳间隔。 */
	heartbeatMs: number;
	/** 连续自动重置上限：达到后进入冷却（不再触发 reset，由调用方提示用户）。 */
	maxAutoResets: number;
	/** 冷却时长（ms）：期满后计数清零重新开始自动重置。 */
	cooldownMs: number;
	/** 僵死动作。round = 本次是第几轮自动重置（1 起）；frozen = true 表示已到
	 *  上限进入冷却——本轮**不**触发 reset，调用方应给用户可见提示。 */
	onStuck: (round: number, frozen: boolean) => void;
	/** 时钟注入（测试用；缺省 Date.now）。 */
	now?: () => number;
}

export interface RtWatchdog {
	/** 收到任何 Rust 事件（rt-status 等）时喂一下——重置僵死时钟。 */
	beat(): void;
	/** 周期检查（桥接层 15s 一拍）。返回当前连续重置轮数（测试断言用）。 */
	tick(): number;
}

export function createRtWatchdog(o: RtWatchdogOpts): RtWatchdog {
	const now = o.now ?? Date.now;
	let lastBeat = now();
	let resets = 0;
	let lastStuckAt = 0;
	let lastTick = 0;
	return {
		beat() {
			lastBeat = now();
		},
		tick() {
			const t = now();
			// 挂起感知（2026-11-29 collector_8662aa47 根治）：两拍间隔远超节拍 =
			// 本 JS 环境被冻结过（系统睡眠 / WKWebView 挂起）——lastBeat 停在
			// 冻结前，而 Rust 30s ticker 首拍还没到，唤醒后当拍必误判「数据层
			// 僵死」触发全量重置（11-28 diag 环现存的每一轮 ws-stuck 都精确落在
			// 系统唤醒后 15~18s，与入睡时刻一一对拍，Rust 层全程健康）。判据
			// 时基被冻结污染时不可信：喂狗重开
			// 观察窗，真僵死下一拍照样检出（检出延迟 ≤1 心跳周期，能力不降）。
			// 阈值 60s：正常 timer 抖动远低于它；真实冻结必超过它且 <90s 心跳
			// 阈值——冻结恢复的当拍即识别。半挂起态（timer 以 60s+ 偶跑）每拍
			// 喂狗不判死：此形态 Rust 事件同样到不了 webview，重置无意义。
			if (lastTick > 0 && t - lastTick > SUSPEND_TICK_GAP_MS) {
				lastBeat = t;
			}
			lastTick = t;
			if (t - lastBeat <= o.heartbeatMs) return resets;
			// 僵死确认。冷却判定：到过上限且冷却未满 → frozen（提示、不重置）
			if (resets >= o.maxAutoResets && t - lastStuckAt < o.cooldownMs) {
				o.onStuck(resets, true);
				return resets;
			}
			if (t - lastStuckAt >= o.cooldownMs) resets = 0; // 冷却期满重新计数
			resets += 1;
			lastStuckAt = t;
			lastBeat = t; // 给重置动作一个心跳周期观察窗（防同拍连触发）
			o.onStuck(resets, false);
			return resets;
		},
	};
}
