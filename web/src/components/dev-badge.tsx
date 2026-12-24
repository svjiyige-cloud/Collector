/** dev 实例标识（2026-10-12 用户需求「dev 和生产实例共存的时候，不知道
 *  哪个是哪个」）：vite dev / tauri dev 下恒渲染琥珀色 mono 小 chip，生产
 *  构建被 tree-shake 掉零痕迹。主窗 logo 菜单顶部 dev 行（主窗唯一的 dev
 *  辨识位——2026-12-24 collector_e3e4b0f8 版本行移出 logo 菜单后不再挂在
 *  版本号旁）+ quick 弹窗 header 两处挂——桌面 tauri dev 窗与正式
 *  Collector.app、浏览器 :5174 与线上页，一眼可辨。 */
export function DevBadge() {
  if (!import.meta.env.DEV) return null;
  return (
    <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
      dev
    </span>
  );
}
