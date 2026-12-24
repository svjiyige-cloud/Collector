/**
 * 徽标右上角「有更新 / 新功能」闪烁红点（一半叠在徽标上：size-2 圆点 -1（4px）偏移）。
 * ui-ping 扩散动效与 SiteStatusBadge「正常」绿点同款（红色）——下载徽标（DownloadBadge
 * hasUpdate）、dash KeyLink（MCP 代理新功能提示，collector_974aafc7）与 AI Tools
 * 大括号入口（新发 MCP key 慢闪提示，collector_1a15d220 起统一本组件，不再各处
 * 手搓）共用同一组件，保证观感一致。哑组件：亮灭由调用方条件渲染；
 * pointer-events-none 不挡徽标点击。
 *
 * small（2026-11-21 collector_1a15d220「可以稍微小一点」）：小一号档
 * size-1.5（6px），偏移按「一半叠在图标上」同比例收窄——挂在 Braces 这类
 * 小尺寸入口时用，默认档不变。
 */
export function UpdateDot({ small = false }: { small?: boolean }) {
	const box = small
		? "-top-0.75 -right-0.75 z-10 flex size-1.5"
		: "-top-1 -right-1 z-10 flex size-2";
	const dot = small ? "size-1.5" : "size-2";
	return (
		<span aria-hidden className={`pointer-events-none absolute ${box}`}>
			<span className="ui-ping absolute inline-flex size-full rounded-full bg-red-500 opacity-75" />
			<span className={`relative inline-flex ${dot} rounded-full bg-red-500`} />
		</span>
	);
}
