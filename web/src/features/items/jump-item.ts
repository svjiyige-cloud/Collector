// ─── 跳转到条目事件（跨模块定位通道）───
// 模块级代码（share.ts / notice-actions 等）够不到 Main 的 jumpToItem，经
// 事件直达（ai-note-focus 同模式）；Main 挂监听执行切视图 + 定位闪环。
// 历史备注（2026-10-30 collector_9879f48b）：本通道最早服务于「转存」的
// 「查看」action——转存已整体退役（2026-11-07 collector_89b1565d），事件
// 保留给通知的可操作项等调用方。
export const JUMP_ITEM_EVENT = "collector:jump-item";

/** 派发跳转（id 必填；cat 缺省收集箱）。select = 落选中态
 *  （2026-11-07 collector_3d2e551b 通知「定位条目」：跳到目标任务条目即带
 *  工具条，通知→定位→控制一步到位——到期横幅跳转同款口径）。sent = 发送
 *  条目（2026-11-08 collector_0a76a6c8 新建 toast 的「查看」action）：跳
 *  「我发送的」视图——收集箱滤 shareToUid，错视图锚点找不到。 */
export function jumpToItemEvent(id: string, cat: string | null = null, select = false, sent = false) {
	window.dispatchEvent(new CustomEvent(JUMP_ITEM_EVENT, { detail: { id, cat, select, sent } }));
}
