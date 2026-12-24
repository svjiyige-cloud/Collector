/**
 * 首屏主题初始化：先读 sessionStorage（本次会话手动覆盖），再跟随系统 prefers-color-scheme，避免闪烁。
 * sessionStorage 在标签页/浏览器关闭后自动清除，确保每次新访问都跟随系统主题。
 */
export function ThemeInitScript() {
	const script = `
(function() {
  try {
    var stored = sessionStorage.getItem('theme');
    var dark = stored === 'dark' || (!stored && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);

    if (!stored) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) {
        mq.addEventListener('change', function(e) {
          if (!sessionStorage.getItem('theme')) {
            document.documentElement.classList.toggle('dark', e.matches);
          }
        });
      } else if (mq.addListener) {
        mq.addListener(function(e) {
          if (!sessionStorage.getItem('theme')) {
            document.documentElement.classList.toggle('dark', e.matches);
          }
        });
      }
    }
  } catch (e) {}
})();
`;
	return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
