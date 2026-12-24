// ─── items 行 tags 运行时归一（2026-11-08 collector_95e9833c 已发送视图崩溃）───
// 根因：agent 直写库（/v1/mutate）的行 tags 可以是 JSON 字符串等脏形态
// （实锤行 collector_7d90fd1b：tags:"[]"——序列化字符串而非数组），类型声明
// 挡不住运行时数据，`(e.tags ?? []).map` 对字符串直接 TypeError 炸整个视图
// （SentCard 标签行首撞；MCP 侧同日已修 rowTags，src/project.ts）。
// 数据出口统一过本模块：干净行原引用返回（零开销、不破下游 memo 引用比较），
// 字符串形态尝试 JSON.parse 恢复（agent 序列化产物多是合法数组字面量），
// 恢复不了丢弃为「无 tags」——宁漏勿崩，tags 只是组织性信息。
// 覆盖面：rt-bridge pushData（桌面/Android 全部订阅出口）+ useItems 行集
// （web 直连 SDK 路径的主数据面）；旁路直连订阅（web 端 quick/浮层等）不
// 过这里，写侧纪律（shared-agent 任务书明确 tags 形态）是那层的防线。

/** tags 值归一：干净形态原样（含 null/undefined），字符串尝试解析，脏丢弃。 */
export function normItemTags(tags: unknown): string[] | null | undefined {
	if (tags == null || Array.isArray(tags)) return tags as string[] | null | undefined;
	if (typeof tags === "string") {
		try {
			const p: unknown = JSON.parse(tags);
			if (Array.isArray(p) && p.every((t) => typeof t === "string")) return p;
		} catch {
			/* 非数组字面量字符串 → 丢弃 */
		}
	}
	return undefined; // 脏形态兜底：视为无 tags（`tags ?? []` 自然兜空）
}

/** 行级归一：tags 脏时 copy 新行，干净行原引用返回。 */
export function normItemRow<T extends { tags?: unknown }>(row: T): T {
	const t = row.tags;
	if (t == null || Array.isArray(t)) return row;
	return { ...row, tags: normItemTags(t) };
}

/** 行集归一：有脏行才 map（干净集原数组引用返回，不破下游 memo/引用稳定）。 */
export function normItemRows<T extends { tags?: unknown }>(rows: T[]): T[] {
	return rows.some((r) => r != null && r.tags != null && !Array.isArray(r.tags))
		? rows.map(normItemRow)
		: rows;
}
