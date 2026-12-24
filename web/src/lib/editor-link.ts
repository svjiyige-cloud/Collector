// ─── 编辑器 Link 扩展统一配方（三编辑器共用）───
// 起源：2026-12-01 collector_52b04184「在编辑 sheet 输入的时候，点击输入文本中
// 的链接，不要触发链接跳转」。根因：tiptap（3.31.3）Link 的 openOnClick 默认
// true，且 clickHandler 插件**无条件注册**——可编辑视图里点到 <a> 就
// window.open(href, target)。桌面（WKWebView）上这是一次新窗口请求：用户正在
// 输入，点到链接就被甩去外部浏览器。
//
// 实测（chromium-1255 / webkit-2388，真实鼠标事件）：contenteditable 内点击
// 链接——含 ⌘/⇧/⌥/Ctrl 修饰——浏览器原生行为一律**只落光标、不跟随**；对照组
//（编辑区外的链接）同 harness 下能看到新窗口请求。即编辑器里唯一的跳转源就是
// 这个扩展选项：关掉即根治，不必再叠防御代码。
//
// 要打开链接去卡片/预览视图点（md 正文链接点了就该出去看——components/md-link）。
import type { StarterKitOptions } from "@tiptap/starter-kit";
import { shouldAutoLinkUrl } from "@/lib/md-normalize";

type StarterKitLinkOptions = Exclude<StarterKitOptions["link"], false>;

/** StarterKit.configure({ link: EDITOR_LINK_OPTIONS })。新增编辑器一律走这里，
 *  别再手写 link 配置——协议白名单 / 自动转链守卫 / 编辑态不跳转三项必须同源
 *  （历史上三处各抄一份，漏一项就是一次事故）。 */
export const EDITOR_LINK_OPTIONS: StarterKitLinkOptions = {
  // 附件占位链接（2026-10-25 collector_3f7a574b）：上传中的附件以
  // `[文件名](img-pending:<id>)` 存文档，Link 扩展默认只放行 http(s)/mailto…
  // 白名单——不登记这个 scheme，重新打开条目时 markdown 解析会把链接 mark
  // 丢掉（内容变纯文本，outbox 再也找不到 marker 回填，文件永久丢链）。
  // 实测确认：登记后插入/序列化/重新解析三态都保留 href。
  protocols: [{ scheme: "img-pending" }],
  // 裸域名/CJK 误吞链守卫（2026-11-23 collector_ee02be1f 整段划线根因）
  shouldAutoLink: shouldAutoLinkUrl,
  // 编辑态点链接 = 只落光标（2026-12-01 collector_52b04184）——见文件头
  openOnClick: false,
};
