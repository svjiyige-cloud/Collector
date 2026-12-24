/**
 * 写失败日志的 op 摘要（2026-10-28）：定位「哪个 op 打了哪条行」——validation
 * 弃单只报缺列（required column(s) title, body, createdAt）看不出毒 op 目标；
 * 只列 op/entity/id/字段名，值（body 等大字段）不进日志。Rust 弃单事件与
 * invoke 本地失败两路共用（rt-bridge 从本文件 import——它已被行数守卫顶线）。
 */
export function opsBrief(ops?: unknown[]): string {
	if (!Array.isArray(ops) || ops.length === 0) return "";
	const parts = ops.map((raw) => {
		const o = raw as {
			op?: string;
			entity?: string;
			id?: string;
			lookup?: unknown;
			fields?: string[];
		};
		if (!o?.op) return "?";
		const target = o.id
			? `${o.entity}/${o.id}`
			: `${o.entity}@${JSON.stringify(o.lookup)}`;
		const f = o.fields?.length ? `[${o.fields.join(",")}]` : "";
		return `${o.op} ${target}${f}`;
	});
	return ` ‹ops: ${parts.join(" | ")}›`;
}
