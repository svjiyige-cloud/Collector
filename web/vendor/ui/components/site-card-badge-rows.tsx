/**
 * 站点卡片辅助徽章行（自 site-card.tsx 拆出，550 行守卫）：
 * 内容标签行（这个站主要卖什么）+ scopes 权限徽章行。纯展示。
 */

/** 内容标签行（2026-11-16 collector_zhz7qd7m）：比 scopes 权限徽章更「内容向」，
 *  不点开网站即可辨别；最多展示 4 个，其余 +N 折叠（title 列全量） */
export function SiteCardContentTags({ tags }: { tags?: string[] }) {
	if (!tags || tags.length === 0) return null;
	return (
		<div className="flex flex-wrap items-center gap-1 pl-[52px]">
			{tags.slice(0, 4).map((tag) => (
				<span
					className="inline-flex items-center rounded-full bg-secondary px-1.5 py-px font-medium text-[10px] text-secondary-foreground/80"
					key={tag}
				>
					{tag}
				</span>
			))}
			{tags.length > 4 && (
				<span
					className="inline-flex items-center rounded-full bg-muted px-1.5 py-px text-[10px] text-muted-foreground"
					title={tags.slice(4).join("、")}
				>
					+{tags.length - 4}
				</span>
			)}
		</div>
	);
}

/** scopes 权限徽章行（2026-11-01 用户定稿两轮）：纯展示不可点——比原版小一档淡一档，
 *  但保持独立小颗粒形态（细描边 + 微底），不做无边框纯文本横排堆砌 */
export function SiteCardScopes({ scopes }: { scopes?: string[] }) {
	if (!scopes || scopes.length === 0) return null;
	return (
		<div className="flex flex-wrap gap-1 pl-[52px]">
			{scopes.map((scope) => (
				<span
					className="inline-flex cursor-default items-center rounded border border-border/40 bg-muted/20 px-1 py-px font-medium text-[10px] text-muted-foreground/60"
					key={scope}
				>
					{scope === "*" || scope === "admin" ? "admin(*)" : scope}
				</span>
			))}
		</div>
	);
}
