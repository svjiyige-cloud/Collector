/**
 * 通知中心「在开期间新到」队列（2026-11-30 collector_3a8c0371 用户实锤
 * 「我在看着系统通知，突然来了一个新的，就把我正在看的给移走了。不能这样，
 * 加新的可以，但不能影响我正在看的」）：
 *
 * 旧行为（2026-10-29 collector_9fad8129）＝新到未读**即时 prepend** 进面板
 * 列表。prepend 会把用户正在读的卡整体下移——macOS WKWebView 没有 CSS
 * scroll anchoring（WebKit 从未实现），滚动位置不补偿，视口里正在看的内容
 * 被换走。新行为＝新到只进**队列**（列表顶部浮出「N 条新通知」胶囊），用户
 * 点它才合流（prepend + 滚回顶部）——TUzhnAuQ 的「新通知要能进当前弹窗」
 * 照旧成立，但在用户主动动作前视口纹丝不动。
 *
 * 纯函数提取供 components/notice.tsx 与 .cmp-test/notice-queue.mjs 共用
 * （notice-select 同款单测先例）：只算不插，插入时机由组件决定。
 */

/** 有 id 的最小行形状（不依赖 Item 类型——realtime 域的环不进本文件）。 */
export interface QueueRow {
	id: string;
}

/** 面板在开期间待合流的新到列出集：live 未读里**面板还没展示**的那些
 *  （未读序已是 newest first）。队列每次从 live 未读重算——用户在别端把某条
 *  标已读、条目被删除/归档，都会自然掉出队列；面板内已展示的（shown）永不
 *  被本函数抽走（只增不减语义只保留在移除侧）。 */
export function noticeQueueNext<T extends QueueRow>(
	shown: readonly T[],
	unread: readonly T[]
): T[] {
	const have = new Set(shown.map((x) => x.id));
	return unread.filter((x) => !have.has(x.id));
}

/** 队列内容是否未变（id 序列相等）——相等就复用旧数组，避免每次 live 帧
 *  都造新引用触发面板重渲。 */
export function sameNoticeIds<T extends QueueRow>(a: readonly T[], b: readonly T[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i]!.id !== b[i]!.id) return false;
	return true;
}

/** 点胶囊合流：新到（newest first）prepend 到列表顶部，返回新列表。 */
export function mergeQueuedNotices<T extends QueueRow>(queued: readonly T[], shown: readonly T[]): T[] {
	return [...queued, ...shown];
}
