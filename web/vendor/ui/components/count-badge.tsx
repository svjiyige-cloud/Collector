import { cn } from "@unified-service/ui/lib/utils";
import type { ReactNode } from "react";

/**
 * 计数 / 文字角标（dock 图标右上角、通知铃铛、维护日志等场景）。
 *
 * - 计数模式（默认，传 count）：count <= 0 不渲染；超过 max 显示 `${max}+`，
 *   并自动从圆形（size-4）切到胶囊椭圆（h-4 min-w-4 px-1），避免多字符挤在圆里。
 * - 文字模式（传 children，如 "New"）：自适应宽度的小药丸。
 * - color 控制语义色（red / blue / primary），默认 red。
 * - 定位（absolute -top-* -right-*）由调用方经 className 传入：
 *   不同父按钮尺寸需要的探出量不同，故不在组件内置。
 */
const colorClasses = {
	red: "bg-red-500 text-white",
	blue: "bg-blue-500 text-white",
	primary: "bg-primary text-primary-foreground",
};

export function CountBadge({
	count,
	max = 9,
	color = "red",
	children,
	className,
}: {
	count?: number;
	max?: number;
	color?: keyof typeof colorClasses;
	children?: ReactNode;
	className?: string;
}) {
	// 文字模式（如 "New"）
	if (children !== undefined) {
		return (
			<span
				className={cn(
					"inline-flex items-center justify-center rounded-full px-1.5 py-[3px] font-semibold text-[9px] leading-none",
					colorClasses[color],
					className
				)}
			>
				{children}
			</span>
		);
	}

	// 计数模式：0 或负数不渲染
	if (!count || count <= 0) return null;
	const overflow = count > max;
	return (
		<span
			className={cn(
				"flex items-center justify-center rounded-full font-bold text-[10px] leading-none",
				colorClasses[color],
				overflow ? "h-4 min-w-4 px-1" : "size-4",
				className
			)}
		>
			{overflow ? `${max}+` : count}
		</span>
	);
}
