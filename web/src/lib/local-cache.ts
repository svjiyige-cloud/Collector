// ─── 本地优先小缓存（2026-10-26 collector_b9b13be1）───
// 平台栈 HTTP 列表（成员/邀请、API key）的本地快照：挂载即读缓存秒开、
// 后台刷新覆盖、离线回落上次快照——Collector 本地优先原则，任何列表视图
// 不该裸等网络（数据在 realtime 数据面的视图走 live query + snapshot，
// 不在此列）。结构小、低频变更，localStorage 直读直写足够（items 大快照
// 才需要 IDB 双层，见 snapshot.ts）。key 由调用方按 uid 分域（防换号串缓存）。
export interface LocalCacheDoc<T> {
	at: number;
	data: T;
}

/** 读缓存（同步——首帧渲染用；缺失/脏数据返回 null）。 */
export function readLocalCache<T>(key: string): LocalCacheDoc<T> | null {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const v = JSON.parse(raw) as LocalCacheDoc<T> | null;
		if (!v || typeof v.at !== "number" || v.data === undefined) return null;
		return v;
	} catch {
		return null;
	}
}

/** 写缓存（quota/隐私模式静默——缓存失败绝不影响业务路径）。 */
export function writeLocalCache<T>(key: string, data: T): void {
	try {
		localStorage.setItem(
			key,
			JSON.stringify({ at: Date.now(), data } satisfies LocalCacheDoc<T>)
		);
	} catch {
		/* 静默 */
	}
}
