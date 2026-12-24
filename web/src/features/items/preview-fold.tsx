// ─── 预览弹窗折叠区原语（2026-11-15 发版行数守卫：SharedPreview 562 /
//     SentPreview 559 行新超限，两壳内三处「切换行 + 0fr↔1fr 折叠壳」
//     逐字重复——抽单点，两壳共用，减行不改行为）───
// 与 schedule-ui 的 Collapse 不同：那个带 visibility + 200ms（表单壳口径），
// 本组是弹窗内容折叠，保持原 duration-300 + 仅 opacity/rows 过渡——动画
// 只碰可插值属性，回收容器的呼吸位由调用方自己打。
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";

/** 折叠壳：grid-rows 0fr↔1fr 高度过渡 + **常挂载**（lazy chunk 预热，
 *  首次展开无 fallback→排版二跳；2026-10-29 collector_dc44b35d）。 */
export function FoldBody({
	open,
	children,
}: {
	open: boolean;
	children: ReactNode;
}) {
	return (
		<div
			className={cn(
				"grid transition-[grid-template-rows,opacity] duration-300 ease-out",
				open ? "[grid-template-rows:1fr] opacity-100" : "opacity-0 [grid-template-rows:0fr]"
			)}
		>
			<div className="min-h-0 overflow-hidden">{children}</div>
		</div>
	);
}

/** 切换行：整行文字钮 + 旋转箭头（无分隔线，2026-10-28
 *  collector_830e1c02「译文上边不要带分隔线」）。dense = py-1.5
 *  （SentPreview 原文对照行原口径），缺省 py-2。 */
export function FoldToggle({
	open,
	onToggle,
	children,
	icon,
	dense = false,
}: {
	open: boolean;
	onToggle: () => void;
	children: ReactNode;
	icon?: ReactNode;
	dense?: boolean;
}) {
	return (
		<button
			type="button"
			onClick={onToggle}
			className={cn(
				"flex w-full items-center justify-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground",
				dense ? "py-1.5" : "py-2"
			)}
		>
			{icon}
			{children}
			<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
		</button>
	);
}
