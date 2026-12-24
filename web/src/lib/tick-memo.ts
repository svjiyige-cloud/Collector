// ─── 同步任务内复用（tick memo，2026-12-22 collector_482c726b「保存后卡卡的」）───
// 一批「读存储 → 派生值」的读点（loadAuth / inAccountScope 的 authOf /
// isOthersItem 的世代键）被**逐行**调用：一次 React 渲染里全池 5000 行 ×
// 几条过滤链 = 上万次。历次优化（2026-11-08 / 12-08）只缓存了 JSON.parse，
// 存储读取本身每次照读——真机 CPU profile 实锤：保存那一拍的 938ms 长任务里，
// 光 localStorage.getItem 就 123ms、外加为算世代键重复拼字符串的 130ms。
//
// 语义：首次取值后复用，到**当前宏任务的微任务检查点**失效（queueMicrotask）。
// - 同一同步渲染/过滤链内零重复读；
// - 跨任务恒新鲜：他窗 storage 写、异步续体之后都重读；
// - 同任务内的写入由写点显式 [bustTickMemos]（saveAuth 等——读不到的直写
//   才是风险，已知写点都收口）。
// ⚠️ 不适合「取值后同一任务内可能被底层存储改写、且没人调 bust」的读点。
type Reset = () => void;
const resets = new Set<Reset>();
let scheduled = false;

function scheduleReset() {
	if (scheduled) return;
	scheduled = true;
	queueMicrotask(() => {
		scheduled = false;
		for (const r of resets) r();
	});
}

/** 写点调用：同任务内刚写过存储，立刻作废全部 tick memo。 */
export function bustTickMemos(): void {
	for (const r of resets) r();
}

/** 把 get 包成「同任务内只算一次」的读点。 */
export function tickMemo<T>(get: () => T): () => T {
	let has = false;
	let value: T;
	resets.add(() => {
		has = false;
	});
	return () => {
		if (has) return value;
		value = get();
		has = true;
		scheduleReset();
		return value;
	};
}
