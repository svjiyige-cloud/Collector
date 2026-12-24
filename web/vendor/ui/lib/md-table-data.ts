/**
 * md 表格 → 图表数据（2026-11-23 collector_b5696e17 用户需求「表格自动识别
 * 数据，可视化，下边放个按钮打开交互式图表」）：从 react-markdown 渲染到
 * MdTable 的 children（thead/tbody → tr → th/td 的 React 元素树）抽出行列
 * 文本矩阵，再识别「标签列 + 数值列」形态——可画图才亮图表入口。
 *
 * 纯函数零依赖（不拉 React 运行时，类型-only import）；判定保守：数值列要
 * 求绝大多数非空格可解析（千分位逗号 / 百分号 / 万亿单位 / **加粗** /
 * ⚠️ 表情前缀都容），标签列取第一个非数值列（日期「11-16」天然不是数值）。
 */
import type { ReactNode } from "react";

/** 扁平化 ReactNode → 纯文本（字符串/数字/数组/元素 children 递归；元素
 *  本身的 tag 不重要——strong/em/code 里的文字都算单元格内容）。 */
export function nodeText(n: ReactNode): string {
	if (n == null || typeof n === "boolean") return "";
	if (typeof n === "string") return n;
	if (typeof n === "number") return String(n);
	if (Array.isArray(n)) return n.map(nodeText).join("");
	if (typeof n === "object" && "props" in (n as unknown as Record<string, unknown>)) {
		const props = (n as { props?: { children?: ReactNode } }).props;
		return nodeText(props?.children);
	}
	return "";
}

/** 从 MdTable 的 children 抽出行列文本矩阵；不是表格形态（无 tr）返回 null。 */
export function tableMatrix(children: ReactNode): string[][] | null {
	const rows: string[][] = [];
	const walk = (n: ReactNode): void => {
		if (n == null || typeof n === "boolean") return;
		if (Array.isArray(n)) {
			n.forEach(walk);
			return;
		}
		if (typeof n === "object" && "props" in (n as unknown as Record<string, unknown>)) {
			const el = n as { type?: unknown; props?: { children?: ReactNode } };
			if (el.type === "tr") {
				const cells: string[] = [];
				const cellWalk = (c: ReactNode): void => {
					if (c == null || typeof c === "boolean") return;
					if (Array.isArray(c)) {
						c.forEach(cellWalk);
						return;
					}
					if (
						typeof c === "object" &&
						"props" in (c as unknown as Record<string, unknown>)
					) {
						const cel = c as { type?: unknown; props?: { children?: ReactNode } };
						if (cel.type === "th" || cel.type === "td") {
							cells.push(nodeText(cel.props?.children).trim());
							return;
						}
						cellWalk(cel.props?.children);
					}
				};
				cellWalk(el.props?.children);
				if (cells.length) rows.push(cells);
				return;
			}
			walk(el.props?.children);
		}
	};
	walk(children);
	return rows.length ? rows : null;
}

/** 表情/装饰符剥离：⚠️▲▼ 一类 pictographic 与 ≈~≥≤±>< 前缀符号。 */
const PICTO = /[\p{Extended_Pictographic}️‍]/gu;
const NOISE = /^[≈~≥≤±><]+|[≈~≥≤±><]+$/g;

/** 单元格 → 数值：千分位 / 百分号 / 万亿与 k/M 单位 / **加粗** / 表情修饰
 *  都归一；不是「以数为主」的格子返回 null（表头、N/A、文字说明）。 */
export function cellNumber(raw: string): number | null {
	if (!raw) return null;
	let s = raw
		.replace(/\*\*/g, "")
		.replace(PICTO, "")
		.replace(NOISE, "")
		.trim();
	if (!s) return null;
	const m = /^([+\-]?\d[\d,]*(?:\.\d+)?)(\s*(?:万|亿|[kKmM]))?\s*%?$/.exec(s);
	if (!m) return null;
	const v = Number(m[1]!.replace(/,/g, ""));
	if (!Number.isFinite(v)) return null;
	const unit = m[2]?.trim();
	if (unit === "万") return v * 1e4;
	if (unit === "亿") return v * 1e8;
	if (unit === "k" || unit === "K") return v * 1e3;
	if (unit === "m" || unit === "M") return v * 1e6;
	return v;
}

/** 数值列图表数据形态（md-chart 消费）。 */
export interface TableChartData {
	/** x 轴标签（首列文本或合成序号）。 */
	labels: string[];
	/** 数值序列（name=表头；values 与 labels 对齐，解析失败的格子为 null）。 */
	series: { name: string; values: (number | null)[] }[];
}

const NUMERIC_RATIO = 0.8;
/** 数值序列上限（分类调色板 8 槽封顶——第 9 序列不生成新色，弃尾部）。 */
export const MAX_SERIES = 8;

/** 识别可画图形态：≥2 数据行 + ≥1 数值列；label 列 = 第一个非数值列。
 *  全数值表（无标签列）用合成序号做 x。不满足返回 null（不亮入口）。 */
export function chartDataOf(matrix: string[][]): TableChartData | null {
	if (matrix.length < 3) return null; // 表头 + ≥2 数据行
	const header = matrix[0]!;
	const body = matrix.slice(1);
	const width = Math.min(...matrix.map((r) => r.length));
	if (width < 2) return null;
	// 列数值率（非空格中可解析占比；列数值率过线 = 数值列）
	const numericCol: boolean[] = [];
	for (let c = 0; c < width; c++) {
		const cells = body.map((r) => r[c] ?? "").filter((s) => s !== "");
		const hits = cells.filter((s) => cellNumber(s) !== null).length;
		numericCol.push(cells.length >= 2 && hits / cells.length >= NUMERIC_RATIO);
	}
	const labelCol = numericCol.findIndex((v) => !v);
	const labels =
		labelCol >= 0
			? body.map((r) => (r[labelCol] ?? "").trim() || "—")
			: body.map((_, i) => `#${i + 1}`);
	const series: TableChartData["series"] = [];
	for (let c = 0; c < width && series.length < MAX_SERIES; c++) {
		if (c === labelCol || !numericCol[c]) continue;
		series.push({
			name: (header[c] ?? "").trim() || `#${c + 1}`,
			values: body.map((r) => cellNumber(r[c] ?? "")),
		});
	}
	return series.length && labels.length >= 2 ? { labels, series } : null;
}
