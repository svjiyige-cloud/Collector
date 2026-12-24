/**
 * 认证/引导页氛围背景：细网格（径向 mask 向四周渐隐）+ 顶部 primary 光晕。
 *
 * 纯装饰层（aria-hidden + pointer-events-none），置于页面根容器首个子元素；
 * 内部自带 overflow-hidden 裁剪光晕溢出，父级只需 relative（min-h-svh 常见容器即可）。
 * 参考实现源自 admin 登录页，登录/注册/发货引导等全屏卡片区页面通用。
 */
export function AuthBackdrop() {
	return (
		<div
			aria-hidden="true"
			className="pointer-events-none absolute inset-0 overflow-hidden"
		>
			<div className="absolute inset-0 bg-[linear-gradient(to_right,#80808011_1px,transparent_1px),linear-gradient(to_bottom,#80808011_1px,transparent_1px)] bg-[size:40px_40px] [mask-image:radial-gradient(ellipse_at_center,black_35%,transparent_75%)]" />
			<div className="absolute -top-32 left-1/2 size-[480px] -translate-x-1/2 rounded-full bg-primary/15 opacity-0 blur-3xl transition-opacity duration-300 dark:opacity-100" />
		</div>
	);
}
