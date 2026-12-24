// ─── 可见态推迟 + 合并的落盘排期器（自 snapshot.ts 拆出，2026-12-22 守 550 行线；
//     逻辑不变）───
// 快照写者受理一次变化后不立刻落盘：触发这次变化的往往是用户动作（保存 →
// sheet 退场 + 键盘收起 ~300ms、onCreated 定位/滚动高亮 +320ms），而落盘本体
// 是全库量级的主线程活（IDB 结构化克隆，5000 条真机 77ms）——Android WebView
// 的 JS 与 Activity 同主线程，键盘收起动画由本线程的 insets 回调逐帧驱动，
// 压在动画窗里就是「保存后卡卡的、软键盘下得慢」（collector_482c726b）。
//
// - 可见态：推迟 deferMs 再落，窗内多次受理合并成一次（落的是届时最新值），
//   两次落盘间隔不小于 holdMs；
// - 隐藏态：立即落——后台随时可能被冻，要抢在前面；
// - 页面转隐藏时调用方 flush()：推迟中的定时器在冻结的页面里不会再醒。
export function createDeferredPersist(run: () => void, deferMs: number, holdMs = 0) {
	let timer: number | undefined;
	let lastFire = -Infinity;
	const fire = () => {
		timer = undefined;
		lastFire = Date.now();
		run();
	};
	return {
		schedule() {
			if (timer !== undefined) return;
			if (typeof document === "undefined" || document.visibilityState !== "visible") {
				fire();
				return;
			}
			// holdMs：两次落盘的最小间隔（原 SDK 节流的 trailing 语义——窗口内的变化
			// 合并到窗口尾落最新一次）
			const delay = Math.max(deferMs, holdMs - (Date.now() - lastFire));
			timer = window.setTimeout(fire, delay);
		},
		/** 推迟中的落盘立即执行（没有排期则 no-op）。 */
		flush() {
			if (timer === undefined) return;
			window.clearTimeout(timer);
			fire();
		},
	};
}
