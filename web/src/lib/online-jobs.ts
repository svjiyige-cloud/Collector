// ─── 关窗也要跑完的联网序列登记（2026-12-23 collector_17b46b03）───
// 保存面有一批「保存动作之后才在后台跑完」的联网序列：直派项目的
// 占位写 → 派发 → 终态 / 回滚（features/items/share）、@ 派活、metadata 补丁
// 排水（lib/meta-patch）。它们此前完全寄生于发起窗口的 JS 存活：⌘N 派生的
// 多窗保存 300ms 后即销毁，序列被拦腰斩断——占位已落服务端、派发请求与终态 /
// 回滚都没了，条目永远停在「派发中」（collector_9bf2abd8 实锤：占位写入后
// 再无任何写入，设备日志连一条派发成败都没有）。
// 本登记是这类序列的单一账本：发起处包一层 trackOnlineJob，窗口在收起 /
// 销毁前问一句 onlineJobsPending——还有在途的就先藏后关，等序列落地再销毁
// （components/quick-capture 的 hide）。
const pending = new Set<Promise<unknown>>();

/** 等在途序列的硬上限：直派一跳（取票 + 30s 请求超时）之外再留足余量。 */
export const ONLINE_JOBS_MAX_WAIT_MS = 60_000;

/** 登记一段联网序列（原样返回该 promise，调用方照旧 void / await）。 */
export function trackOnlineJob<T>(job: Promise<T>): Promise<T> {
	pending.add(job);
	const done = () => {
		pending.delete(job);
	};
	job.then(done, done);
	return job;
}

export function onlineJobsPending(): boolean {
	return pending.size > 0;
}

/**
 * 等在途序列全部落地。maxWaitMs 是硬上限——序列挂死（取票不返回之类）时不
 * 陪着等，到点照常放行（残留由直派占位兜底排水接手）。
 */
export function whenOnlineJobsIdle(maxWaitMs: number): Promise<void> {
	if (!pending.size) return Promise.resolve();
	return new Promise((resolve) => {
		const startedAt = Date.now();
		const timer = setInterval(() => {
			if (!pending.size || Date.now() - startedAt >= maxWaitMs) {
				clearInterval(timer);
				resolve();
			}
		}, 100);
	});
}
