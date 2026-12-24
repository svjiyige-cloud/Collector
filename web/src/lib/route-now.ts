// ─── 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4 用户定案
//     「改造 Collector，所有的记录放到收集箱，默认不交给路由 Agent 处理，
//     要交给它，必须显式指定。记录这边，要有显式的开关（默认关），一旦开，
//     就立即进入路由 Agent」）───
// 数据面与路由器同键同义（scripts/collector-router/lib/candidates.mjs
// isCandidate 的显式路由闸门）：
// - metadata.routeNow = true —— 该条目**显式**交给云端路由 Agent 自动分拣；
//   写入的瞬间 update 刷 updated_at，router 的 SSE 订阅秒级唤醒巡检循环
//   （不等 5 分钟节拍）——「一旦开，立即进入路由 Agent」。
// - 不带该键（默认）= 留收集箱，路由 Agent 不碰——疑问/待办/探索的自动
//   分类分流也一并停（那些都是路由判定会话的产物）；要分拣请显式打开。
// 写入面：快录/编辑面板的开关（components/route-agent-row 的 RouteAgentRow，
// 四保存面同款）、卡片菜单「交给路由 Agent」（features/items/actions 的
// markRouteNow——顺带作废旧 metadata.router 判定痕迹，曾判留箱的条目
// router.at 会让 isCandidate 永远拦下，releaseDueDefers 同款清理）。
// 本文件只放**纯函数**（键读写），不碰 db 与 UI——与 lib/defer.ts 同构。
//
// ⚠️ 与「稍后」（deferRoute）是反义对：两键同挂时路由器 defer 判定在前，
// 稍后优先（暂缓压过提交）；markRouteNow 会顺带清掉两稍后键，反向的
// markDefer 不清 routeNow（稍后本来就会赢，无需动手）。

export type RouteNowMeta = Record<string, unknown> | null | undefined;

/** 条目是否已显式提交给路由 Agent。 */
export function routeNowOf(metadata: RouteNowMeta): boolean {
	return (metadata as { routeNow?: unknown } | null | undefined)?.routeNow === true;
}

/** 置位键的增量形态（新建保存面 spread 进 metadata 用）。 */
export function routeNowKeys(): { routeNow: true } {
	return { routeNow: true };
}

/** 显式两态合并（编辑/召回保存面用）：on = 置位，off = 摘键（开关显示的就是
 *  条目现状，拨 off 保存必须是真解除——与 `/稍后` token 的「缺席不洗」不同：
 *  token 无负向表达，开关有）。off 且原无键 = 无操作（幂等）。 */
export function withRouteNowKeys(meta: RouteNowMeta, on: boolean): Record<string, unknown> {
	const next = { ...(meta ?? {}) };
	if (on) {
		next.routeNow = true;
		if ((next.router as { status?: string })?.status === "unrouted") delete next.router;
		delete next.directFailed;
	} else delete next.routeNow;
	return next;
}
