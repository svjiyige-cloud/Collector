import { Download } from "lucide-react";
import type React from "react";
import { UpdateDot } from "./update-dot";

/**
 * 站内仓库下载徽标（2026-09-30 GitHub 邀请不稳定替代入口）：**替换**原 GitHub
 * RepoBadge 渲染（老用户 + 已发布仓库），同尺寸同风格：Download 图标 + 仓库名。
 *
 * 状态语义（与 GitHub 徽标相反——那个默认暗、加入仓库后亮）：
 * - lit：可下载（从未下载过，或 5 分钟窗口内可重复下载）
 * - dim：当前版本已下载且窗口已过（禁用，等下次更新重点亮）
 * - hasUpdate：有未下载的更新 → 徽标右上角闪烁红点（ui-ping，与状态徽章同款
 *   动效）；点击弹更新弹窗
 *
 * 哑组件：状态推导在调用方（dash 侧 deriveBadgeState），这里只渲染。
 */
export function DownloadBadge({
	repo,
	state,
	hasUpdate,
	label,
	onClick,
	className,
	...aProps
}: {
	repo: string;
	state: "lit" | "dim";
	/** 有未下载的更新：徽标右上角闪烁红点（lit-new 由调用方拆成 lit + hasUpdate） */
	hasUpdate?: boolean;
	/** 展示名（稳定组件/模板名，repoReleases.displayName）；缺省回落仓库名 name 段 */
	label?: string;
	onClick?: () => void;
	className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
	const dim = state === "dim";
	return (
		<button
			className={`relative inline-flex items-center gap-1 rounded-md px-1.5 py-px font-medium text-[11px] transition-colors ${
				dim
					? "cursor-not-allowed border border-border/40 text-muted-foreground/60"
					: "bg-primary/[0.06] text-primary hover:bg-primary/[0.12] dark:bg-primary/10 dark:hover:bg-primary/20"
			}${className ? ` ${className}` : ""}`}
			disabled={dim}
			onClick={(e) => {
				e.stopPropagation();
				if (dim) return;
				onClick?.();
			}}
			type="button"
			{...aProps}
		>
			<Download className="size-3" />
			{label ?? repo.split("/")[1] ?? repo}
			{hasUpdate && (
				// 右上角闪烁红点（UpdateDot 共享组件：ui-ping 动效，与 MCP 代理
				// 新功能红点同款，SiteStatusBadge「正常」绿点也是同款动效）
				<UpdateDot />
			)}
		</button>
	);
}
