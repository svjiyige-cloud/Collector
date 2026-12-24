// ─── 卡片「稍后」徽标（2026-11-17 collector_2540a4e9 起先是 item-card 里的
//     内联 span；2026-11-26 collector_a14db82e 抽成组件 + 定时取消展示）───
// 三个形态，同一枚橙系药丸：
// - 永久稍后：「稍后」（原样）；
// - 定时稍后：「稍后 · 今天 14:20」——取消时刻直出（用户原话「也看不到什么
//   时候会取消啊」），title 给完整说明；
// - 已到期：「稍后已到期」——取消时刻已过、路由器下轮巡检才清键，这几十秒
//   到几分钟里数据没变不触发重渲，徽标自己定时醒来切态（不能等下一帧数据）。
// 点击 = 打开「稍后到…」弹窗（2026-11-26 collector_9d2d63dc 用户定案「点击
// 稍后徽标，能自定义到期时间，移除稍后等」）：弹窗里可改期，页脚也带
// 「取消稍后」（toast 撤销）；右键 / 长按菜单同样有放回与调整入口。
// 进出场动画（UI 一律动画化）：外层 grid 横向收拢 + 淡入淡出，类在
// motions.css（.defer-pill-wrap / .defer-pill-in / .defer-pill-out）；徽标
// 独占标签行时整行跟着收拢/展开（DeferRowAnim）。
import { useEffect, useState, type ReactNode } from "react";
import { Hourglass } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { deferExpired, deferUntilOf } from "@/lib/defer";
import { formatWhen } from "@/lib/when-parse";
import { openDeferTime } from "@/features/items/actions";
import type { Item } from "@/lib/realtime";

/** 标签行容器（仅「稍后」徽标独占一行、且这一行的出现/消失由稍后引起时才
 *  动画——mode 由 item-card 判定）：卡片是 flex 列（gap-2），标签行是直接
 *  子元素——grid-rows 1fr↔0fr 真插值收拢高度，负 margin-top 抵掉列 gap
 *  （收拢后其余内容无跳变）。mode 为空 = 普通 flex-wrap 行，零结构变化
 *  （其余徽标撑着的行不受影响）。两种模式都是挂载即播的 keyframes：套壳
 *  那一帧就是动画起点，不需要「先展开态再翻折叠态」的两拍状态机。 */
export function DeferRow({
	mode,
	onMouseLeave,
	children,
}: {
	mode: "in" | "out" | null;
	onMouseLeave?: () => void;
	children: ReactNode;
}) {
	const row = (
		<div className="flex flex-wrap items-center gap-1.5" onMouseLeave={onMouseLeave}>
			{children}
		</div>
	);
	if (!mode) return row;
	return (
		<div className={cn("defer-row", mode === "out" ? "defer-row-out" : "defer-row-in")}>
			<div className="min-w-0 overflow-hidden">{row}</div>
		</div>
	);
}

export function DeferBadge({
	item,
	/** 退场中（item-card 的 useExitKeep 给）：播收拢淡出，播完由父级卸载。 */
	leaving = false,
	/** 进场动画：只在这一张卡挂好之后才标上稍后时为 true（item-card 给）。
	 *  列表首帧 / 切视图整卡新挂载时不播——那一帧所有卡片同时在落位，
	 *  徽标再各自横移展开只会让邻位徽标跟着抖。 */
	enter = false,
}: {
	item: Pick<Item, "id" | "metadata"> & Partial<Pick<Item, "title" | "body">>;
	leaving?: boolean;
	enter?: boolean;
}) {
	const { t, locale } = useT();
	const until = deferUntilOf(item.metadata);
	// 到点自醒：数据没变（路由器下轮才清键）不触发重渲，自己定时切「已到期」
	// 态。now 进 deps：长定时（> 24.8 天，setTimeout 溢出上限）到点重挂续期，
	// 已过取消时刻即停
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (until == null || until <= now) return;
		const wait = Math.min(until - Date.now() + 50, 2 ** 31 - 1);
		const id = window.setTimeout(() => setNow(Date.now()), wait);
		return () => window.clearTimeout(id);
	}, [until, now]);
	const expired = deferExpired(until, now);
	const when = until != null ? formatWhen(until, new Date(now), locale) : null;
	const title =
		expired
			? t("card.defer.titleExpired")
			: when != null
				? t("card.defer.titleUntil", { when })
				: t("card.defer.title");
	return (
		// 收拢裁剪层（grid item，min-w-0 overflow-hidden）：药丸的边框是 border
		// （画在 border box 内侧）且无阴影，裁剪边贴齐不吃两侧——不需要
		// outset ring 那套呼吸位
		<div className={cn("defer-pill-wrap", leaving ? "defer-pill-out" : enter && "defer-pill-in")}>
			<div className="min-w-0 overflow-hidden">
				<span
					role="button"
					tabIndex={0}
					title={title}
					aria-label={title}
					onClick={(e) => {
						e.stopPropagation();
						openDeferTime(item);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.stopPropagation();
							e.preventDefault();
							openDeferTime(item);
						}
					}}
					className={cn(
						"inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border py-0.5 pl-2 pr-2 text-[11px] leading-4 transition-colors",
						expired
							? "border-orange-600/20 bg-orange-500/[0.06] text-orange-600/70 dark:text-orange-400/70"
							: "border-orange-600/30 bg-orange-500/10 text-orange-600 hover:bg-orange-500/20 dark:text-orange-400"
					)}
				>
					<Hourglass className="size-3 shrink-0" />
					<span className="min-w-0 truncate tabular-nums">
						{expired ? t("card.defer.expired") : when != null ? t("card.defer.until", { when }) : t("card.defer.label")}
					</span>
				</span>
			</div>
		</div>
	);
}
