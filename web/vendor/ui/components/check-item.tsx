import { Check } from "lucide-react";
import type React from "react";

/**
 * 绿色对勾条目：lucide Check 图标（跨系统一致，非文本/emoji）+ 内容。
 * 复用于 PurchaseDialog「购买后您将获得」/ PayDialog 权限预览。
 */
export function CheckItem({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div
			className={`flex items-start gap-1.5${className ? ` ${className}` : ""}`}
		>
			<Check className="mt-0.5 size-3 shrink-0 text-green-600" />
			<span className="min-w-0">{children}</span>
		</div>
	);
}
