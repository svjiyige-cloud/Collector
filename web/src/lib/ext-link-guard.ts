// ─── 全局外链守卫（2026-12-05 collector_f2e0de8e「待阅弹窗链接还在
//     Collector 内部打开——统一在系统默认浏览器打开」根治层）───
// 背景：链接外开此前靠**逐面防守**——MdLink 组件（MD_IMG_PROPS 的 a 渲染件）
// + 各容器挂 useMdLinkGuard 委托。漏挂一个面 = 裸 <a> 点击把 WebView 整页
// 导航走（实锤面：agent 回答块 AgentAnswerBlock / 问答答案卡 AnswerCard；
// 另 MdLink 对修饰键点击（⌘/Ctrl）故意放行浏览器默认——web 端是新标签，
// 桌面 WebView 没有标签，默认动作就是**就地导航**，同样整页换走）。
// 修法反转：document 捕获层一道闸，**任何** http(s) 锚点点击统一改走
// openExternal（Tauri = opener 插件 → 系统默认浏览器；web = window.open），
// 与渲染面解耦——现在/未来的弹窗面零配置继承，漏挂不再等于事故。
//
// 与既有处理方的共存（防双开——collector_6d3b0613 两个一模一样 tab 的教训）：
// 捕获层先到，preventDefault 即「占位」；下游各自见 e.defaultPrevented 让位：
// - MdLink 组件 onClick / useMdLinkGuard 容器委托 / ask-panel 自处理 <a>：
//   均已补 `if (e.defaultPrevented) return`（本次同批改动）；
// - 修饰键：桌面（含移动 app WebView）一律接管（默认动作=就地导航，就是病）；
//   web 端放行浏览器默认（新标签/新窗口本就是外开，体验更对）。
// 刻意不接管的：
// - 编辑器 contenteditable 内的链接（2026-12-01 collector_52b04184 用户定案
//   「点击输入文本中的链接不要触发跳转」——点了只落光标）；
// - 只读分享切换链 `#/switch?code=`（绝对 URL 形态同样让位——应用内确认
//   流程，MdLink 自理）；
// - 非 http(s) 协议（mailto:/img-pending:/blob: 等——各有专门语义与提示）；
// - `#/download` 分享落地页（公网页面语义：直链下载，别换成弹窗）。
import { openExternal } from "@/features/items/actions";
import { relayUrl } from "@/lib/relay";
import { switchCodeOf } from "@/lib/share-link";
import { isAndroidApp, isDesktop, isIOSApp } from "@/lib/platform";

/** 安装全局外链守卫（每窗口一次；main.tsx 渲染前装上，quick/浮窗/overlay
 *  同一份入口自然继承）。幂等——重复调用只挂一次。 */
export function installExtLinkGuard() {
	if (installed) return;
	installed = true;
	document.addEventListener(
		"click",
		(e) => {
			// 只接主键（中键走 auxclick，不在此拦）
			if (e.button !== 0) return;
			if (!(e.target instanceof Element)) return;
			const a = e.target.closest("a[href]");
			if (!a) return;
			const href = a.getAttribute("href") ?? "";
			// 只认绝对 http(s)（md 渲染件产出的即此形态）；应用内 hash 路由
			// 链接（#/…）与相对路径不碰
			if (!/^https?:/i.test(href)) return;
			// 自管链接（data-link-own）：卡片链接行/附件行等自带「点击复制 /
			// ⌘ 打开」偏好（lib/link-click.ts，2026-10-01 用户定案）的锚点——
			// 偏好语义归它自己，守卫不接管（它们的 onClick 恒 preventDefault，
			// 从不裸导航，无需兜底）
			if (a.hasAttribute("data-link-own")) return;
			// 编辑器里的链接点了只落光标（见文件头）——不接管
			if (a.closest('[contenteditable="true"]')) return;
			// 分享落地页是公网页面，保留普通链接语义（直链下载）
			if (location.hash.startsWith("#/download")) return;
			// 只读分享切换：应用内确认流程（hash 形态已 scheme 放行，绝对
			// URL 形态这里补判），MdLink 自理
			if (switchCodeOf(href)) return;
			const tauri = isDesktop || isAndroidApp || isIOSApp;
			// web 端修饰键 = 浏览器默认（新标签/新窗口），体验本就正确
			if (!tauri && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
			// 占位：下游处理方（MdLink/容器委托/ask-panel）见 defaultPrevented
			// 即让位，杜绝双开
			e.preventDefault();
			openExternal(tauri ? relayUrl(href) : href);
		},
		true,
	);
}

let installed = false;
