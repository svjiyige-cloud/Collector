import type React from "react";
import { GithubMark } from "./github-mark";

/**
 * 仓库 badge：GithubMark + repo 名，复用于 SiteCard / PayDialog / PurchaseDialog。
 * invited=true 主色高亮（已加入/已开通），false=muted 边框（待加入）。
 * hasUpdate=true 右上角闪烁红点（新用户「已加入的仓有更新」提醒，与 DownloadBadge
 * 同款 ui-ping 动效）；点击拦截（先弹更新弹窗）由调用方经 aProps 传 onClick 实现。
 * 透传 anchor 属性（onClick/onMouseEnter 等），供 SiteCard 接 hintOn tooltip。
 */
export function RepoBadge({
	repo,
	invited = true,
	hasUpdate,
	label,
	className,
	...aProps
}: {
	repo: string;
	invited?: boolean;
	/** 有未查看的更新：徽标右上角闪烁红点 */
	hasUpdate?: boolean;
	/** 展示名（稳定组件/模板名，repoReleases.displayName）；缺省回落仓库名 name 段 */
	label?: string;
	className?: string;
} & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
	return (
		<a
			className={`relative inline-flex items-center gap-1 rounded-md px-1.5 py-px font-medium text-[11px] transition-colors ${
				invited
					? "bg-primary/[0.06] text-primary hover:bg-primary/[0.12] dark:bg-primary/10 dark:hover:bg-primary/20"
					: "border border-border/50 text-muted-foreground hover:border-primary/30 hover:text-foreground"
			}${className ? ` ${className}` : ""}`}
			href={`https://github.com/${repo}`}
			rel="noopener noreferrer"
			target="_blank"
			{...aProps}
		>
			<GithubMark className="size-3" />
			{label ?? repo.split("/")[1] ?? repo}
			{hasUpdate && (
				// 右上角闪烁红点（一半叠在徽标上，DownloadBadge / SiteStatusBadge 同款）
				<span className="absolute -top-1 -right-1 flex size-2">
					<span className="ui-ping absolute inline-flex size-full rounded-full bg-red-500 opacity-75" />
					<span className="relative inline-flex size-2 rounded-full bg-red-500" />
				</span>
			)}
		</a>
	);
}
