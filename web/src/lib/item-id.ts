// ─── 条目 id 的展示形态（2026-11-07 collector_cbf91a43 用户定案「任何地方，
//     显示的 Collector ID，都不要显示前缀，复制的时候带上就成」）───
// 显示层统一走这里：`collector_` 前缀剥掉，只露 8 位随机段；
// 复制 / 存储 / 传给 MCP 的工具参数一律用**原始完整 id**（带前缀）。
// 存量 uuid 条目不带前缀，原样返回（展示位自行 truncate / 取前 8 位）。

export const COLLECTOR_ID_PREFIX = "collector_";

/** 去前缀的展示形态（不动复制与数据面）。 */
export function displayItemId(id: string): string {
	return id.startsWith(COLLECTOR_ID_PREFIX) ? id.slice(COLLECTOR_ID_PREFIX.length) : id;
}
