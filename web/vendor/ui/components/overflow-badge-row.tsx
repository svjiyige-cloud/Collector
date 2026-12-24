"use client";

import { ChevronUp } from "lucide-react";
import {
	Children,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

/**
 * 徽标行溢出收纳（2026-10-16）：仓库徽标过多时收成一行——放不下的折进「+N」
 * 数字圈圈；hover 圈圈（临时展开，鼠标可下移到第二行继续点徽标）或点击圈圈
 * （固定展开）时溢出徽标**动画展开**到下一行（grid-rows 0fr→1fr 过渡），
 * 再点圈圈收起。默认折叠。
 *
 * 测量式截断：首帧全渲染（与 SSR 输出一致，无 hydration mismatch），
 * useLayoutEffect 在 paint 前逐项测 offsetLeft+offsetWidth 得可见数并截断；
 * 溢出项保留渲染但 visibility:hidden（占位可测，容器变宽能重新纳回）；
 * ResizeObserver 跟随容器宽度重算（响应式断点 / 窗口缩放）。
 */
export function OverflowBadgeRow({
	children,
	className,
	/** +N 圈圈预留宽度（含 gap，测量用） */
	chipReserve = 44,
	moreTitle,
	collapseTitle,
}: {
	children: ReactNode;
	/** 行 className（含 pl-[52px] 缩进等，两行共用） */
	className?: string;
	chipReserve?: number;
	/** 圈圈 hover title（如「还有 N 个仓库，点击展开」） */
	moreTitle?: (count: number) => string;
	/** 展开态圈圈 title（收起） */
	collapseTitle?: string;
}) {
	const items = useMemo(
		() => Children.toArray(children).filter(Boolean),
		[children]
	);
	const [visibleCount, setVisibleCount] = useState(items.length);
	// 点击圈圈固定展开（hover 离开不收）；hover 临时展开（离开即收）
	const [pinned, setPinned] = useState(false);
	const [hovered, setHovered] = useState(false);
	const rowRef = useRef<HTMLDivElement>(null);
	const itemRefs = useRef<(HTMLElement | null)[]>([]);

	// 只读 refs（每次 render 同步），不闭包 items——ResizeObserver 回调里调它无过期闭包问题
	const measure = useCallback(() => {
		const row = rowRef.current;
		if (!row) return;
		const avail = row.clientWidth;
		const els = itemRefs.current.filter(Boolean) as HTMLElement[];
		const fits = (budget: number) => {
			let n = 0;
			for (const el of els) {
				if (el.offsetLeft + el.offsetWidth > budget) break;
				n++;
			}
			return n;
		};
		// 先给 +N 圈圈预留宽度；若预留后仍全放下，再试无预留（不为一个用不上的圈圈挤掉徽标）
		let n = fits(avail - chipReserve);
		if (n >= els.length) n = fits(avail);
		setVisibleCount(Math.max(1, Math.min(n, els.length)));
	}, [chipReserve]);

	// 每次 render 后同步测（setState 同值 React bail out，无重渲染循环）
	useLayoutEffect(measure);
	useLayoutEffect(() => {
		const row = rowRef.current;
		if (!row) return;
		const ro = new ResizeObserver(() => measure());
		ro.observe(row);
		return () => ro.disconnect();
	}, [measure]);

	const hiddenCount = items.length - visibleCount;
	const open = hiddenCount > 0 && (pinned || hovered);
	// hover 触发 = 圈圈；保持 = 整张站点卡片（展开后鼠标在卡片任意位置都不收，
	// 离开卡片才收）——native mouseleave 不冒泡，挂卡片元素正合边界语义
	useEffect(() => {
		if (!hovered) return;
		const card = rowRef.current?.closest<HTMLElement>(".group");
		if (!card) return;
		const onCardLeave = () => setHovered(false);
		card.addEventListener("mouseleave", onCardLeave);
		return () => card.removeEventListener("mouseleave", onCardLeave);
	}, [hovered]);
	const hoverZone = {
		onMouseEnter: () => setHovered(true),
	};

	return (
		<div>
			{/* 第一行：nowrap 单行。圈圈紧贴最后一个可见徽标（gap 即间距），
			    溢出项排在圈圈之后 visibility:hidden 占位（可测、变宽可纳回）。
			    overflow-x-clip（非 hidden）：水平裁掉溢出占位（SSR 首帧不撑破
			    卡片），垂直不裁——徽标右上角外凸的更新红点（-top-1）完整可见；
			    relative 锚定下方展开浮层 */}
			<div
				// pr-px：右缘 1px 余量（2026-11-03 threeui AI Tools badge 实报）——
				// 徽标恰好排满行宽时右边框压在 overflow-x-clip 裁剪线上，hover
				// 边框变色后可见「右侧边框被截」；padding 区在 clip 边界内，留
				// 1px 让贴边徽标的边框完整渲染
				className={`relative flex gap-1.5 overflow-x-clip pr-px ${className ?? ""}`}
				ref={rowRef}
			>
				{items.slice(0, visibleCount).map((item, i) => (
					<span
						className="inline-flex shrink-0"
						key={i}
						ref={(el) => {
							itemRefs.current[i] = el;
						}}
					>
						{item}
					</span>
				))}
				{hiddenCount > 0 && (
					<button
						aria-expanded={open}
						className="inline-flex h-[19px] w-[19px] shrink-0 items-center justify-center self-center rounded-full border border-border/50 bg-muted/50 font-medium text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
						onClick={(e) => {
							e.stopPropagation();
							if (pinned) {
								// 收起：同步清 hover 展开态——鼠标还停在圈圈上，
								// hovered=true 会把 open 顶住，出现「图标变回
								// +N 但行不收起」（2026-11-05 用户实报）
								setPinned(false);
								setHovered(false);
							} else {
								setPinned(true);
							}
						}}
						title={
							pinned
								? (collapseTitle ?? "收起")
								: (moreTitle?.(hiddenCount) ??
									`还有 ${hiddenCount} 个，点击展开`)
						}
						type="button"
						{...hoverZone}
					>
						{pinned ? <ChevronUp className="size-3" /> : `+${hiddenCount}`}
					</button>
				)}
				{items.slice(visibleCount).map((item, j) => (
					<span
						aria-hidden
						className="inline-flex shrink-0"
						key={visibleCount + j}
						ref={(el) => {
							itemRefs.current[visibleCount + j] = el;
						}}
						style={{ visibility: "hidden" }}
					>
						{item}
					</span>
				))}
			</div>
			{/* 展开层：卡片内占流推挤，grid-rows 高度平滑动画（展开/收起都顺滑——
			    「最开始」的交互形态），visibility 随过渡收尾切换（收起态不可点不可聚焦）。
			    「先收后开导致整体闪」已由卡片级保持解决（同卡两行不会互相抢高度），高度
			    动画无需牺牲。minmax(0,…) 而非 0fr：WebKit 给 0fr 保底 min-content，Safari
			    折叠态不塌缩（2026-10-18 购买弹窗 SKU 卡片同坑实报），Chrome 插值不变 */}
			<div
				aria-hidden={!open}
				className={`grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out ${
					open
						? "visible grid-rows-[minmax(0,1fr)] opacity-100"
						: "invisible grid-rows-[minmax(0,0fr)] opacity-0"
				}`}
				{...hoverZone}
			>
				<div className="overflow-hidden">
					<div className={`flex flex-wrap gap-1.5 pt-1.5 ${className ?? ""}`}>
						{items.slice(visibleCount).map((item, i) => (
							<span className="inline-flex shrink-0" key={i}>
								{item}
							</span>
						))}
					</div>
				</div>
			</div>
		</div>
	);
}
