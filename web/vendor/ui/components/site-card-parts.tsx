/** site-card 内部件（从 site-card.tsx 拆出，2026-10-21 超 550 行阈值，纯移动零行为变更）：
 *  真实指针检测 + 弹窗生命周期观察（hover 胶囊防伪 hover / 防残留）+ 站点状态徽章。 */

/**
 * 真实指针位置（模块级单例，整页只挂一个 passive 监听）。
 *
 * 弹窗开启/关闭时，遮罩挂载/卸载会改变指针下的元素，浏览器在**指针并未移动**的
 * 情况下重新派发 mouseleave/mouseenter；若照常按 hover 弹胶囊，就会出现「钥匙弹窗
 * 关闭后『前往 XX 镜像』胶囊仍挂着」（2026-10-21 用户报）。真实 hover 必然移动了
 * 指针（mousemove 改变坐标），据此区分：坐标没变的 enter/leave = 伪 hover，忽略。
 */
let lastPointerX = Number.NaN;
let lastPointerY = Number.NaN;
if (typeof window !== "undefined") {
	window.addEventListener(
		"mousemove",
		(e: MouseEvent) => {
			lastPointerX = e.clientX;
			lastPointerY = e.clientY;
		},
		{ capture: true, passive: true }
	);
}

/** 该 hover 事件是否由真实指针移动引起（坐标与上次 mousemove 不同）。
 *  遮罩挂载/卸载只会让指针「原地」重新 enter/leave——坐标不变，不算 hover 意图。
 *  阈值 0.01（只滤「完全没动」）：伪 hover 的 enter 与上次 mousemove 坐标**完全相同**
 *  （差恰为 0）；真实移动哪怕 0.5px 也是 hover 意图。旧阈值 2px 会把慢速真实移动
 *  （每步 1-2px）一起滤掉——慢移从 Basic 行挪到 Pro 行时 enter 全被吞，胶囊冻结在
 *  上一个提示不动（2026-10-31 用户报 beui hover Pro/Basic 都显示 Basic（Free））。 */
export function isRealPointerMove(e?: {
	clientX: number;
	clientY: number;
}): boolean {
	if (!e) return true;
	if (Number.isNaN(lastPointerX)) return true;
	return (
		Math.abs(e.clientX - lastPointerX) > 0.01 ||
		Math.abs(e.clientY - lastPointerY) > 0.01
	);
}

/** 弹窗开/关时清空各卡片胶囊（模块级单 observer + 订阅集合，不给每张卡挂 observer）。
 *  遮罩期间指针 hover 状态不可靠，弹窗生命周期结束时也不该残留任何胶囊。 */
export const hintClearListeners = new Set<() => void>();
let dialogWatchStarted = false;
export function watchDialogLifecycle() {
	if (dialogWatchStarted || typeof window === "undefined") return;
	dialogWatchStarted = true;
	new MutationObserver((records) => {
		for (const record of records) {
			for (const node of [...record.addedNodes, ...record.removedNodes]) {
				if (!(node instanceof Element)) continue;
				const isDialog =
					node.matches('[role="dialog"]') ||
					!!node.querySelector('[role="dialog"]');
				if (!isDialog) continue;
				for (const clear of hintClearListeners) clear();
				return;
			}
		}
	}).observe(document.body, { childList: true, subtree: true });
}

interface SiteStatusBadgeProps {
	labels?: {
		banned?: string;
		repairing?: string;
		paused?: string;
		debug?: string;
		active?: string;
	};
	status?: string;
}

/** 站点状态徽章。默认文案 = 全端统一中文词表（正常/调试中/已被封/维护中/已暂停）；
 *  有 i18n 的调用方（user-dashboard）经 labels 覆盖，英文环境显示英文。 */
export function SiteStatusBadge({ status, labels }: SiteStatusBadgeProps) {
	const isActive = !status || status === "active";

	if (status === "debug") {
		return (
			<span className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 font-medium text-[11px] text-violet-600 dark:text-violet-400">
				<span className="h-1.5 w-1.5 rounded-full bg-violet-500" />
				{labels?.debug ?? "调试中"}
			</span>
		);
	}
	if (status === "banned") {
		return (
			<span className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 font-medium text-[11px] text-red-600 dark:text-red-400">
				<span className="h-1.5 w-1.5 rounded-full bg-red-500" />
				{labels?.banned ?? "已被封"}
			</span>
		);
	}
	if (status === "repairing") {
		return (
			<span className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 font-medium text-[11px] text-blue-600 dark:text-blue-400">
				<span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
				{labels?.repairing ?? "维护中"}
			</span>
		);
	}
	if (!isActive) {
		return (
			<span className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 font-medium text-[11px] text-amber-600 dark:text-amber-400">
				<span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
				{labels?.paused ?? "已暂停"}
			</span>
		);
	}
	return (
		<span className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 font-medium text-[11px] text-emerald-600 dark:text-emerald-400">
			<span className="relative flex h-1.5 w-1.5">
				<span className="ui-ping absolute inline-flex size-full rounded-full bg-emerald-500 opacity-75" />
				<span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
			</span>
			{labels?.active ?? "正常"}
		</span>
	);
}
