"use client";

import { currentLocale } from "@unified-service/i18n";
import { useT } from "@unified-service/i18n/react";

/**
 * md 表格 → 交互式图表（2026-11-23 collector_b5696e17）：数值形态的 GFM
 * 表格在表体下方亮「图表」入口，展开就地渲染交互图（不叠弹窗——表格多在
 * 弹窗内，弹窗单显规矩；就地展开与收拢走 grid-rows 0fr↔1fr + 透明度，同
 * 应用折叠语言）。
 *
 * 图表规范对齐 dataviz 方法（默认调色板，亮暗双模式已过六项校验）：
 * - 分类色固定顺序 8 槽（第 9 序列不生成新色，弃尾部）；色随列不随名次；
 * - 单轴；线 2px 圆角连接、端点标记 ≥8px 带 2px 表面环；柱 ≤24px、数据端
 *   4px 圆角基底方正、相邻柱 2px 表面缝隙；网格线 1px 实线 recessive；
 * - 文本一律文本色（前景/次级/muted），不穿系列色；≥2 序列带图例（点击
 *   显隐），≤4 序列线端直接标注（放不下则让位图例）；
 * - 悬停层默认配齐：折线十字线找最近 x、一条 tooltip 列全部序列（值为主
 *   次为名，行首短色条）；柱状按带命中整组；命中区大于标记本身；
 * - 表格本身就是 table view（tooltip 不设门槛）；亮模式三槽 <3:1 对比度
 *   走 relief 规则（图例文本 + 原表格兜底）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, LineChart as LineIcon } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import type { TableChartData } from "@unified-service/ui/lib/md-table-data";

/* ── 分类调色板（8 槽固定顺序；字面量类名让 Tailwind JIT 可见）───
 * 亮 [2a78d6 eb6834 1baf7a eda100 e87ba4 008300 6250d6 e34948]
 * 暗 [3987e5 d95926 199e70 c98500 d55181 0ca30c 9085e9 e66767] */
const STROKE_CLS = [
	"stroke-[#2a78d6] dark:stroke-[#3987e5]",
	"stroke-[#eb6834] dark:stroke-[#d95926]",
	"stroke-[#1baf7a] dark:stroke-[#199e70]",
	"stroke-[#eda100] dark:stroke-[#c98500]",
	"stroke-[#e87ba4] dark:stroke-[#d55181]",
	"stroke-[#008300] dark:stroke-[#0ca30c]",
	"stroke-[#6250d6] dark:stroke-[#9085e9]",
	"stroke-[#e34948] dark:stroke-[#e66767]",
];
const FILL_CLS = [
	"fill-[#2a78d6] dark:fill-[#3987e5]",
	"fill-[#eb6834] dark:fill-[#d95926]",
	"fill-[#1baf7a] dark:fill-[#199e70]",
	"fill-[#eda100] dark:fill-[#c98500]",
	"fill-[#e87ba4] dark:fill-[#d55181]",
	"fill-[#008300] dark:fill-[#0ca30c]",
	"fill-[#6250d6] dark:fill-[#9085e9]",
	"fill-[#e34948] dark:fill-[#e66767]",
];
const SWATCH_CLS = [
	"bg-[#2a78d6] dark:bg-[#3987e5]",
	"bg-[#eb6834] dark:bg-[#d95926]",
	"bg-[#1baf7a] dark:bg-[#199e70]",
	"bg-[#eda100] dark:bg-[#c98500]",
	"bg-[#e87ba4] dark:bg-[#d55181]",
	"bg-[#008300] dark:bg-[#0ca30c]",
	"bg-[#6250d6] dark:bg-[#9085e9]",
	"bg-[#e34948] dark:bg-[#e66767]",
];

/** 轴刻度/紧凑值：≥1B x.xB、≥1M x.xM、≥1K x.xK、千分位全量（tooltip 用
 *  全量）。单位一律英文 K/M/B（2026-11-30 collector_c74b69a2 用户点名
 *  「用英文嘛，多少 m、k 这种」，替代原 亿/万）。 */
function fmtTick(v: number): string {
	const a = Math.abs(v);
	if (a >= 1e9) return `${trim1(v / 1e9)}B`;
	if (a >= 1e6) return `${trim1(v / 1e6)}M`;
	if (a >= 1e3) return `${trim1(v / 1e3)}K`;
	return v.toLocaleString(currentLocale());
}
const fmtFull = (v: number) => v.toLocaleString(currentLocale());
const trim1 = (v: number) =>
	(Math.round(v * 10) / 10).toLocaleString(currentLocale(), { maximumFractionDigits: 1 });

/** Y 轴刻度文本在 10px 字号下的估宽（ASCII≈6.5、CJK≈10，+8 呼吸位）——
 *  供 left 边距预留，估窄 = 标签左溢被裁（见 yLabelW 注释）。 */
const tickLabelW = (s: string): number => {
	let w = 8;
	for (const ch of s) w += ch.charCodeAt(0) > 0xff ? 10 : 6.5;
	return w;
};

/** 干净刻度：[1,2,2.5,5]×10^k 步长取 ~4 档，含端点。 */
function niceTicks(min: number, max: number): number[] {
	if (min === max) {
		const pad = Math.abs(min) || 1;
		min -= pad * 0.1;
		max += pad * 0.1;
	}
	const step0 = (max - min) / 4;
	const mag = Math.pow(10, Math.floor(Math.log10(step0)));
	const norm = step0 / mag;
	const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
	const lo = Math.floor(min / step) * step;
	const hi = Math.ceil(max / step) * step;
	const out: number[] = [];
	for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
	return out;
}

/** 容器实测宽（ResizeObserver；首帧 596 兜底，SSR/隐藏容器安全）。 */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
	const ref = useRef<T | null>(null);
	const [w, setW] = useState(596);
	useEffect(() => {
		const el = ref.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => setW(el.clientWidth || 596));
		ro.observe(el);
		setW(el.clientWidth || 596);
		return () => ro.disconnect();
	}, []);
	return [ref, w];
}

type Mode = "line" | "bar";

export function MdTableChart({ data }: { data: TableChartData }) {
	const { t } = useT();
	const [open, setOpen] = useState(false);
	const [ever, setEver] = useState(false); // 首开后保持挂载（收拢只裁剪不卸载）
	const [mode, setMode] = useState<Mode>("line");
	const [hidden, setHidden] = useState<Set<number>>(new Set());
	const visible = data.series.map((s, i) => ({ s, i })).filter(({ i }) => !hidden.has(i));
	const toggleSeries = (i: number) => {
		// 至少留一条可见（全隐 = 空图，无意义）
		if (!hidden.has(i) && visible.length <= 1) return;
		setHidden((prev) => {
			const next = new Set(prev);
			if (next.has(i)) next.delete(i);
			else next.add(i);
			return next;
		});
	};
	const onOpen = () => {
		setOpen((v) => !v);
		setEver(true);
	};
	return (
		<div className="mt-1.5">
			<button
				type="button"
				onClick={onOpen}
				aria-expanded={open}
				className="outline-hidden inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				<BarChart3 className="size-3" />
				{open ? t("ui.hideChart") : t("ui.chart")}
			</button>
			<div
				className={cn(
					"grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
					open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
				)}
			>
				<div className="min-h-0 overflow-hidden">
					{ever && (
						<ChartPanel
							data={data}
							mode={mode}
							onMode={setMode}
							hidden={hidden}
							visibleIdx={visible.map(({ i }) => i)}
							onToggleSeries={toggleSeries}
						/>
					)}
				</div>
			</div>
		</div>
	);
}

function ChartPanel({
	data,
	mode,
	onMode,
	hidden,
	visibleIdx,
	onToggleSeries,
}: {
	data: TableChartData;
	mode: Mode;
	onMode: (m: Mode) => void;
	hidden: Set<number>;
	visibleIdx: number[];
	onToggleSeries: (i: number) => void;
}) {
	const [ref, width] = useWidth<HTMLDivElement>();
	const [hover, setHover] = useState<number | null>(null);
	const n = data.labels.length;
	const single = data.series.length === 1;

	const { t } = useT();
	// 几何（x 类目轴：索引刻度；y 值轴含 0 的柱状域 / 数据域的折线域）
	const H = 236;
	const top = 10;
	const bottom = 20;
	const directLabels = mode === "line" && visibleIdx.length <= 4;
	const right = directLabels ? 64 : 14;
	const yTicks = useMemo(() => {
		const vals = visibleIdx.flatMap((i) =>
			data.series[i]!.values.filter((v): v is number => v != null)
		);
		if (!vals.length) return [0, 1];
		let lo = Math.min(...vals);
		let hi = Math.max(...vals);
		if (mode === "bar") {
			lo = Math.min(0, lo);
			hi = Math.max(0, hi);
		}
		if (lo === hi) hi = lo + 1;
		// 只向上留呼吸（下方交给 niceTicks 取整——线图数据全为正时刻度
		// 落到 0 为止，不因对称 pad 凿出半幅负值空区）
		const pad = (hi - lo) * 0.06;
		return niceTicks(lo, hi + pad);
	}, [data, visibleIdx, mode]);
	// Y 轴标签估宽（collector_c74b69a2 根因）：text-[10px] 下 ASCII 数字/字母
	// 实宽 ≈6.5px、CJK ≈10px；原「length×6.2+4」低估（CJK 万/亿 与千分位逗号
	// 都吃亏），textAnchor=end 的标签左溢出 SVG 被裁——「100 万」只剩「00 万」。
	// 逐字符按码位宽度累计 + 8px 呼吸位，刻度换 K/M/B 后全 ASCII 更稳。
	const yLabelW = Math.max(36, ...yTicks.map((t) => tickLabelW(fmtTick(t))));
	const left = Math.max(30, yLabelW);
	const W = Math.max(260, width);
	const pw = W - left - right;
	const ph = H - top - bottom;
	const yMin = yTicks[0]!;
	const yMax = yTicks[yTicks.length - 1]!;
	const yOf = (v: number) => top + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;
	// x 类目位置：柱状=带中心；折线=等距节点（单点居中）
	const xCenter = (i: number) => left + ((i + 0.5) / n) * pw;
	const xNode = (i: number) => (n === 1 ? left + pw / 2 : left + (i / (n - 1)) * pw);
	const xOf = mode === "bar" ? xCenter : xNode;

	// x 标签抽稀（标签估宽超轴宽 → 隔 step 个显示一个）
	const xLabels = data.labels.map((s) => (s.length > 9 ? `${s.slice(0, 8)}…` : s));
	const maxLbl = Math.max(...xLabels.map((s) => s.length), 1) * 6.4;
	const step = Math.max(1, Math.ceil((maxLbl * n) / pw));

	// 折线路径（null 断开成段）
	const linePaths = visibleIdx.map((si) => {
		const segs: string[] = [];
		let cur = "";
		data.series[si]!.values.forEach((v, i) => {
			if (v == null) {
				if (cur) segs.push(cur);
				cur = "";
				return;
			}
			const p = `M${xNode(i).toFixed(1)} ${yOf(v).toFixed(1)}`;
			cur = cur ? `${cur}L${xNode(i).toFixed(1)} ${yOf(v).toFixed(1)}` : p;
		});
		if (cur) segs.push(cur);
		return { si, segs };
	});

	// 柱组几何：组内可见序列并排，柱 ≤24px、相邻 2px 表面缝
	const bandW = pw / n;
	const barW = Math.min(24, Math.max(3, bandW / Math.max(1, visibleIdx.length) - 2));

	// 线端直接标注（≤4 序列）：按端点 y 排序做 12px 最小间距避让
	const endLabels = useMemo(() => {
		if (!directLabels) return [];
		const pts = visibleIdx
			.map((si) => {
				const vals = data.series[si]!.values;
				let li = vals.length - 1;
				while (li >= 0 && vals[li] == null) li--;
				if (li < 0) return null;
				return { si, x: xNode(li), y: yOf(vals[li] as number), name: data.series[si]!.name };
			})
			.filter((p): p is NonNullable<typeof p> => p != null)
			.sort((a, b) => a.y - b.y);
		let prevY = -Infinity;
		return pts.map((p) => {
			const y = Math.max(Math.min(p.y, top + ph - 4), prevY + 12);
			prevY = y;
			return { ...p, y: Math.min(y, top + ph - 2), skip: p.name.length > 8 };
		});
	}, [directLabels, visibleIdx, data, yOf, top, ph]);

	// 悬停：最近类目（命中区=整条竖带，大于标记本身）
	const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const x = ((e.clientX - rect.left) / rect.width) * W;
		const i = Math.round(((x - left) / pw) * n - 0.5);
		setHover(i >= 0 && i < n ? i : null);
	};

	const hoverLbl = hover != null ? data.labels[hover] : null;

	return (
		<div ref={ref} className="relative mt-1.5 rounded-lg border border-border bg-card p-3">
			{/* 头行：类型切换（单序列时序列名代副题）+ 图例（≥2 序列；点击显隐） */}
			<div className="mb-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
				<div className="flex items-center gap-0.5 rounded-md border border-border p-0.5">
					{(["line", "bar"] as const).map((m) => (
						<button
							key={m}
							type="button"
							aria-pressed={mode === m}
							onClick={() => onMode(m)}
							title={m === "line" ? t("ui.lineChart") : t("ui.barChart")}
							className={cn(
								"outline-hidden flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors",
								mode === m
									? "bg-muted text-foreground"
									: "text-muted-foreground hover:text-foreground"
							)}
						>
							{m === "line" ? <LineIcon className="size-3" /> : <BarChart3 className="size-3" />}
							{m === "line" ? t("ui.line") : t("ui.bar")}
						</button>
					))}
				</div>
				{single && (
					<span className="min-w-0 truncate text-[11px] text-muted-foreground">
						{data.series[0]!.name}
					</span>
				)}
				{!single && (
					<div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
						{data.series.map((s, i) => (
							<button
								key={i}
								type="button"
								aria-pressed={!hidden.has(i)}
								onClick={() => onToggleSeries(i)}
								className={cn(
									"outline-hidden flex min-w-0 items-center gap-1 rounded text-[11px] transition-opacity",
									hidden.has(i)
										? "text-muted-foreground/50 line-through"
										: "text-muted-foreground hover:text-foreground"
								)}
							>
								{mode === "line" ? (
									<span className={cn("h-0.5 w-3.5 shrink-0 rounded-full", SWATCH_CLS[i])} />
								) : (
									<span className={cn("size-2.5 shrink-0 rounded-[3px]", SWATCH_CLS[i])} />
								)}
								<span className="max-w-28 truncate">{s.name}</span>
							</button>
						))}
					</div>
				)}
			</div>
			<svg
				width={W}
				height={H}
				className="block touch-pan-y"
				onPointerMove={onMove}
				onPointerLeave={() => setHover(null)}
			>
				{/* 网格 + y 刻度（recessive：1px 实线一步离表面） */}
				{yTicks.map((t) => (
					<g key={t}>
						<line
							x1={left}
							x2={left + pw}
							y1={yOf(t)}
							y2={yOf(t)}
							className="stroke-border/60"
							strokeWidth={1}
						/>
						<text
							x={left - 6}
							y={yOf(t) + 3}
							textAnchor="end"
							className="fill-muted-foreground text-[10px] tabular-nums"
						>
							{fmtTick(t)}
						</text>
					</g>
				))}
				{/* x 标签（抽稀） */}
				{xLabels.map((s, i) =>
					i % step === 0 ? (
						<text
							key={i}
							x={xOf(i)}
							y={H - 6}
							textAnchor="middle"
							className="fill-muted-foreground text-[10px]"
						>
							{s}
						</text>
					) : null
				)}
				{/* 柱状：组内并排 + 数据端 4px 圆角、基底方正、2px 表面缝 */}
				{mode === "bar" &&
					visibleIdx.map((si, k) =>
						data.series[si]!.values.map((v, i) => {
							if (v == null) return null;
							const y0 = yOf(Math.max(0, yMin));
							const y1 = yOf(v);
							const gy0 = Math.min(y0, y1);
							const h = Math.max(1, Math.abs(y1 - y0));
							const gx = left + i * bandW + bandW / 2 - (visibleIdx.length * (barW + 2) - 2) / 2 + k * (barW + 2);
							const r = Math.min(4, barW / 2, h);
							const roundTop = v >= 0;
							const d = roundTop
								? `M${gx} ${gy0 + h}V${gy0 + r}Q${gx} ${gy0} ${gx + r} ${gy0}H${gx + barW - r}Q${gx + barW} ${gy0} ${gx + barW} ${gy0 + r}V${gy0 + h}Z`
								: `M${gx} ${gy0}V${gy0 + h - r}Q${gx} ${gy0 + h} ${gx + r} ${gy0 + h}H${gx + barW - r}Q${gx + barW} ${gy0 + h} ${gx + barW} ${gy0 + h - r}V${gy0}Z`;
							return (
								<path
									key={`${si}-${i}`}
									d={d}
									className={cn(FILL_CLS[si], hover === i && "opacity-80")}
								/>
							);
						})
					)}
				{/* 折线：2px 圆角连接 */}
				{mode === "line" &&
					linePaths.map(({ si, segs }) =>
						segs.map((d, k) => (
							<path
								key={`${si}-${k}`}
								d={d}
								fill="none"
								strokeWidth={2}
								strokeLinecap="round"
								strokeLinejoin="round"
								className={STROKE_CLS[si]}
							/>
						))
					)}
				{/* 折线端点标记：r4 + 2px 表面环（点密时省略，十字线承担悬停） */}
				{mode === "line" &&
					n <= 32 &&
					visibleIdx.map((si) =>
						data.series[si]!.values.map((v, i) =>
							v == null ? null : (
								<g key={`${si}-${i}`}>
									<circle cx={xNode(i)} cy={yOf(v)} r={6} className="fill-card" />
									<circle
										cx={xNode(i)}
										cy={yOf(v)}
										r={4}
										className={FILL_CLS[si]}
									/>
								</g>
							)
						)
					)}
				{/* 悬停十字线 + 各序列强调点（一条 tooltip 列全部序列） */}
				{hover != null && mode === "line" && (
					<g>
						<line
							x1={xOf(hover)}
							x2={xOf(hover)}
							y1={top}
							y2={top + ph}
							className="stroke-foreground/25"
							strokeWidth={1}
						/>
						{visibleIdx.map((si) => {
							const v = data.series[si]!.values[hover];
							return v == null ? null : (
								<circle
									key={si}
									cx={xNode(hover)}
									cy={yOf(v)}
									r={4.5}
									strokeWidth={2}
									className={cn(FILL_CLS[si], "stroke-card")}
								/>
							);
						})}
					</g>
				)}
				{/* 线端直接标注（≤4 序列、放得下才画；名称超长让位图例） */}
				{endLabels.map(
					(p) =>
						!p.skip && (
							<text
								key={p.si}
								x={p.x + 8}
								y={p.y + 3}
								className="fill-foreground/70 text-[10px]"
							>
								{p.name}
							</text>
						)
				)}
			</svg>
			{/* tooltip：值为主（强）、名次之（muted）、行首系列短色条；textContent 语义（React 节点无 innerHTML） */}
			{hoverLbl != null && (
				<div
					className="pointer-events-none absolute top-2 z-10 min-w-28 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs shadow-md"
					style={{
						left: Math.min(
							Math.max((xOf(hover!) / W) * 100, 2),
							(1 - 160 / W) * 100
						) + "%",
					}}
				>
					<div className="mb-1 max-w-40 truncate text-[11px] text-muted-foreground">
						{hoverLbl}
					</div>
					{visibleIdx.map((si) => {
						const v = data.series[si]!.values[hover!];
						return (
							<div key={si} className="flex items-center justify-between gap-3 py-px">
								<span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
									<span className={cn("h-0.5 w-3 shrink-0 rounded-full", SWATCH_CLS[si])} />
									<span className="max-w-28 truncate">{data.series[si]!.name}</span>
								</span>
								<span className="font-medium tabular-nums text-foreground">
									{v == null ? "—" : fmtFull(v)}
								</span>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
