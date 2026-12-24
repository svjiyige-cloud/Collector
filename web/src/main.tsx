import { tCurrent } from "@unified-service/i18n";
import { Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
// 账号数据域守卫必须**首位** import（2026-10-27 collector_3bc70d53「切号要
// 隔离不要清数据」）：模块体先于下方 App 链里的 snapshot/realtime 等数据模块
// 执行——uid 变更即换数据域（旧账号缓存整体停放、新账号缓存同步还原），
// 否则旧账号缓存会先被读走当垫场（串号），新账号首帧也没有自己的数据。
// 模块自身零依赖（platform-auth 会拉起 relay 环，见下方 i18n 注释）。
// ——2026-11-08 起 account-scope 让位半格：admin 代理沙箱（#imp= 窗口
// localStorage → sessionStorage）必须比它更早——数据域守卫得先知道本窗
// 是代理窗；impersonation 模块零依赖、顶执行（见其文件头）。
import "./lib/impersonation";
import "./lib/account-scope";
// 只读分享 API 的 dev mock（可选开关，见 lib/share-mock）：**必须排在 App
// 之前**——模块体在 realtime 首次换票前装好 fetch 垫片（否则假身份被真端点
// 401 清态）。生产构建 DEV=false，模块无副作用整体摇掉。
import "./lib/share-mock";
import App from "./App.tsx";
import { ConfirmDialogHost } from "@unified-service/ui/components/confirm-dialog";
import { useToastsDismissOnOverlay } from "@/lib/toast-dismiss-on-overlay";
import { Toaster } from "@unified-service/ui/components/sonner";
// ⚠️ i18n 必须排在 App 等重链之后（2026-10-25 实锤 TDZ「Cannot access
// 'OVERLAY_ENTRY'」）：它顶层 import platform-auth → relay → settings →
// realtime，而 realtime 顶层回调 relay 的导出——排前面会把 relay 的初始化
// 提前到环上，模块未完成即被访问。import 顺序 = 执行顺序，压尾即破环。
import { I18nProvider } from "@/i18n";
import "./index.css";

// quick 小窗整树 TipTap（520KB）→ lazy 拆包：主窗 bundle 不再静态背它。
// quick 是常驻 WebView（创建后只 hide/show），首拉只在窗口首开发生一次，
// 本地 tauri asset 加载极快；fallback 渲染透明占位（防闪白三件套不受影响）。
const QuickCapture = lazy(() =>
  import("./components/quick-capture.tsx").then((m) => ({ default: m.QuickCapture }))
);

// TODO(debug,查完启动期 unhandledrejection 删):错误双通道——页面底部红条
// (用户可见)+ web_log 转发 Rust stdout(终端跑二进制时直接读)
// 自动消失（2026-10-14 用户实锤「红条一直在，刷新才没」）：错误条 12s 自动
// 移除——瞬时错误（HMR 中间态/一次性 rejection）不再永久挂着；同文错误
// 去重（React 开发模式错误会反复抛）：旧条还在就重置其寿命，不刷屏不堆叠
const ERR_TTL = 12_000;
let lastErrSig = "";
let lastErrPre: HTMLPreElement | null = null;
let lastErrTimer = 0;
function reportError(kind: string, err: unknown) {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : `reason(${typeof err}): ${String(err)}`;
  const sig = `[${kind}] ${msg.split("\n")[0]}`;
  if (lastErrPre && lastErrSig === sig && document.body.contains(lastErrPre)) {
    window.clearTimeout(lastErrTimer);
    lastErrTimer = window.setTimeout(() => lastErrPre?.remove(), ERR_TTL);
    return; // 同错已在展示：续命不重弹
  }
  const pre = document.createElement("pre");
  pre.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;z-index:99999;margin:0;padding:12px;background:#b91c1c;color:#fff;font:12px/1.5 monospace;white-space:pre-wrap;max-height:60vh;overflow:auto;transition:opacity .4s";
  // 关闭按钮（2026-10-07 用户需求「红条要允许关闭」）：float 右上 + sticky
  // 跟随滚动（长 stack 滚动时恒在右上）；多条错误 fixed 同位堆叠，关掉最上
  // 面的露出下一条
  const close = document.createElement("button");
  close.textContent = "✕";
  close.setAttribute("aria-label", tCurrent("ui.errorClose"));
  close.style.cssText =
    "position:sticky;top:0;float:right;margin:-4px -4px 0 8px;padding:2px 8px;background:rgba(255,255,255,.18);color:#fff;border:0;border-radius:6px;font:inherit;cursor:pointer";
  close.onclick = () => pre.remove();
  pre.appendChild(close);
  // 复制按钮（2026-10-14 用户需求「一键 copy 错误信息」——贴给 agent 排查
  // 免手选）：复制全文（kind + message + stack），按钮文字反馈 1.2s；排 ✕ 左侧
  const copy = document.createElement("button");
  copy.textContent = tCurrent("common.copy");
  copy.setAttribute("aria-label", tCurrent("ui.errorCopy"));
  copy.style.cssText = close.style.cssText;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(`[${kind}] ${msg}`);
      copy.textContent = tCurrent("ui.copied");
    } catch {
      copy.textContent = tCurrent("actions.copyFail");
    }
    window.setTimeout(() => (copy.textContent = tCurrent("common.copy")), 1200);
  };
  pre.appendChild(copy);
  pre.appendChild(document.createTextNode(`[${kind}] ${msg}`));
  document.body.appendChild(pre);
  lastErrSig = sig;
  lastErrPre = pre;
  window.clearTimeout(lastErrTimer);
  // 到点淡出移除（hover 悬停阅读时不动——指针移开重新计时）
  const arm = () => {
    window.clearTimeout(lastErrTimer);
    lastErrTimer = window.setTimeout(() => {
      pre.style.opacity = "0";
      window.setTimeout(() => pre.remove(), 400);
    }, ERR_TTL);
  };
  arm();
  pre.addEventListener("mouseenter", () => window.clearTimeout(lastErrTimer));
  pre.addEventListener("mouseleave", arm);
  import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("web_log", { level: kind, msg }))
    .catch(() => {});
}
// vite HMR 客户端的报错（dev server 重启等）不弹红条——纯开发环境噪音
const isViteNoise = (m?: string) => Boolean(m && (m.includes("@vite/client") || m.includes("send was called before connect")));
window.addEventListener("error", (e) => {
  if (isViteNoise(e.message)) return;
  reportError("error", e.error ?? new Error(e.message));
});
window.addEventListener("unhandledrejection", (e) => {
  const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
  if (isViteNoise(msg)) return;
  reportError("unhandledrejection", e.reason);
});

// #/quick = 桌面 ⌘Space 快捷输入小窗（独立 WebView，同一份代码）
const isQuick = window.location.hash.startsWith("#/quick");

// quick 窗 toast 全局转发（2026-11-07 collector_b5fe21d1）：桌面 quick 窗把
// 本窗一切 sonner toast patch 走 pop_toast → 屏幕右上角全局 toast 浮窗——
// 保存即关窗的 quick 里，窗内 toast 根本看不见。须在渲染前安装（模块顶层
// 副作用）；installed 后本窗不渲染 ThemedToaster（见文末）。
import { quickToastRelayInstalled } from "@/lib/quick-toast-relay";

// 全局外链守卫（2026-12-05 collector_f2e0de8e「统一在系统默认浏览器打开」）：
// 任何 http(s) 锚点点击在 document 捕获层统一改走 openExternal（系统默认
// 浏览器），与渲染面解耦——漏挂守卫的弹窗面（agent 回答块等）零配置继承。
// 渲染前安装；编辑器内链接/分享切换链/落地页按语义让位（见 ext-link-guard.ts）。
import { installExtLinkGuard } from "@/lib/ext-link-guard";
installExtLinkGuard();

// 已有条目 metadata 补丁的常驻排水（2026-12-23 collector_17b46b03 / collector_
// jmB1k4g1）：只挂主窗 / 浮层（App 渲染树）。待发箱跨窗口共享——quick 窗入箱
// 后若窗口被销毁 / 挂起，补丁由这里按服务端最新行落库（lib/meta-patch）。
const isAppTree = !isQuick && !/toast-float|todo-float|agent-float|download/.test(
  window.location.hash.slice(0, 16),
);
if (isAppTree) void import("@/lib/meta-patch").then((m) => m.ensureMetaPatchFlusher()).catch(() => {});

// #/todo-float = 桌面待办浮窗（2026-10-19，独立 WebView）：主窗收起后右上角
// 常驻显示进行中/待处理条目。lazy 拆包同 quick——只读列表不背 TipTap。
const isTodoFloat = window.location.hash.startsWith("#/todo-float");
const TodoFloat = lazy(() =>
  import("./components/todo-float.tsx").then((m) => ({ default: m.TodoFloat }))
);

// #/agent-float = 桌面 Agent 回答浮窗（2026-11-04 collector_734fa2c5，独立
// WebView）：@collector 问答答案的屏幕右上角置顶小窗（todo-float 同款）。
// lazy 拆包同上——答案卡片自带 markdown lazy chunk，不背编辑器。
const isAgentFloat = window.location.hash.startsWith("#/agent-float");
const AgentFloat = lazy(() =>
  import("./components/agent-float.tsx").then((m) => ({ default: m.AgentFloat }))
);

// #/toast-float = 全局 toast 浮窗（2026-11-07 collector_b5fe21d1，独立
// WebView）：quick 窗 toast 转发的落点——屏幕右上角黑底白字通知条（通知型
// 浮窗，show 不抢焦点；lazy 拆包同上，纯展示不背数据面）。
const isToastFloat = window.location.hash.startsWith("#/toast-float");
const ToastFloat = lazy(() =>
  import("./components/toast-float.tsx").then((m) => ({ default: m.ToastFloat }))
);

// #/download = 分享落地页（2026-10-26 collector_6d23f242）：无需登录的公开
// 下载页（app 内设置页脚「分享 Collector」复制的就是这个链接——2026-10-26
// collector_dcac8592 从 logo 菜单挪出）。lazy 拆包
// ——落地页刻意不背数据面（realtime/auth），独立 chunk 访客秒开。
const isDownload = window.location.hash.startsWith("#/download");
const DownloadLanding = lazy(() =>
  import("./features/download/DownloadLanding.tsx").then((m) => ({ default: m.DownloadLanding }))
);

// Android 返回键协商（MainActivity.onBackPressed 调用）：有弹层开着（Base UI
// Dialog/Sheet 渲染 role=dialog，关闭即 unmount）→ 派发 Esc 让其自关并返回
// true 吞掉返回键；无弹层返回 false 走原生默认（退出）。Esc 双发 document/
// window——组件库的 keydown 监听层级两种都覆盖。data-back-close = 标记了
// 「返回键可退」的非弹层视图（2026-09-28：归档页——返回键回首页，不用点 logo）。
(window as unknown as { __collectorBack?: () => boolean }).__collectorBack = () => {
  const open = document.querySelector(
    '[role="dialog"], [data-slot="sheet-content"], [data-back-close]'
  );
  // 搜索激活（搜索框有值，2026-10-14 用户需求「搜索时返回则清空搜索回首页」）
  // ——等同弹层：派 Esc（Main 的 Esc 处理清搜索 + 摘焦点）并吞掉返回键
  const searching = Boolean((document.querySelector('input[type="search"]') as HTMLInputElement | null)?.value);
  if (!open && !searching) return false;
  for (const t of [document, window])
    t.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return true;
};

// 主题初始化不在这层：index.html 内联脚本 + AnimatedThemeToggler 自洽闭环（同 user-dash）。
// Toaster 无法用那个协议（vendor 依赖 next-themes 的 useTheme），这里观察 html.dark
// 把实际主题传下去——toast 深浅色与界面手动切换保持一致。
function useHtmlTheme(): "light" | "dark" {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light"
  );
  useEffect(() => {
    const read = () => (document.documentElement.classList.contains("dark") ? "dark" : "light");
    // Android 状态栏图标外观跟随（2026-10-12 修「暗色模式状态栏文本被覆盖成
    // 暗色」）：app 主题可手动切（会话级），html.dark 才是真值——变化即通知
    // 原生（MainActivity ThemeBridge）；非 Android 环境桥不存在，静默。
    const bridge = (window as unknown as { __collectorTheme?: { setDark: (b: boolean) => void } })
      .__collectorTheme;
    const push = () => bridge?.setDark(read() === "dark");
    push(); // 挂载即同步一次（初始化脚本已把 class 定型）
    const ob = new MutationObserver(() => {
      setTheme(read());
      push();
    });
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => ob.disconnect();
  }, []);
  return theme;
}

// 弹层出现即清 toast（2026-10-23 collector_f6b55808；选择器白名单与两路
// DOM 观察的来龙去脉见 lib/toast-dismiss-on-overlay.ts——2026-10-26
// collector_5cf7523b 起补了 keepMounted 弹层的 hidden 翻转观察）
function ThemedToaster() {
  const theme = useHtmlTheme();
  useToastsDismissOnOverlay();
  // duration：全局 toast 1.8s——提示快进快出，别赖着（用户定的调性）
  return <Toaster position="bottom-center" theme={theme} duration={1800} />;
}

// ⌘A 全选事件（2026-10-24「quick 窗输入框无法全选」修复）：macOS 的 ⌘-
// 组合键先经 app 主菜单 key equivalent 分发——默认菜单的 Select All 吃掉
// ⌘A 转发 selectAll: action，WKWebView 不响应且 DOM keydown 不触发。Rust
// 侧自建菜单把该项换成自定义事件（edit-select-all → 焦点窗口）；三入口
// （主窗/quick/待办浮窗）共用本文件——各自的聚焦编辑器都能全选。
// execCommand("selectAll") 对 contentEditable 生效（PM 经 DOM 观察同步选
// 区）；input/textarea 再补原生 .select()。
if ("__TAURI_INTERNALS__" in globalThis) {
  import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen("edit-select-all", () => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return;
        const field =
          el.tagName === "INPUT" || el.tagName === "TEXTAREA";
        if (!el.isContentEditable && !field) return;
        document.execCommand("selectAll");
        if (field) (el as HTMLInputElement).select();
      })
    )
    .catch(() => {});
}

/** 启动封面摘除（见 index.html 里 boot-splash 那段的来龙去脉）。
 *  首次 commit 之后淡出移除——它只是替 WebView 首帧前的空白垫一层品牌底，
 *  不挡任何渲染；index.html 另有 6s 兜底自摘（包拉不起来也不会滞留）。
 *  非 Android / 浮层、快捷窗入口没有这个节点，空转。 */
function BootSplashExit() {
  useEffect(() => {
    const el = document.getElementById("boot-splash");
    if (!el) return;
    el.style.opacity = "0";
    const t = window.setTimeout(() => el.remove(), 200);
    return () => window.clearTimeout(t);
  }, []);
  return null;
}

createRoot(document.getElementById("app")!).render(
  // I18nProvider 挂根（2026-10-25 collector_d65f9ebd）：三形态（主窗/quick/
  // 待办浮窗）同一渲染树全覆盖；quick 跨窗经 storage 事件即时跟随
  <I18nProvider>
    <BootSplashExit />
    {isQuick ? (
      <Suspense fallback={<div style={{ minHeight: "100vh" }} />}>
        <QuickCapture />
      </Suspense>
    ) : isTodoFloat ? (
      <Suspense fallback={<div style={{ minHeight: "100vh" }} />}>
        <TodoFloat />
      </Suspense>
    ) : isAgentFloat ? (
      <Suspense fallback={<div style={{ minHeight: "100vh" }} />}>
        <AgentFloat />
      </Suspense>
    ) : isToastFloat ? (
      <Suspense fallback={<div style={{ minHeight: "100vh" }} />}>
        <ToastFloat />
      </Suspense>
    ) : isDownload ? (
      <Suspense fallback={<div style={{ minHeight: "100vh" }} />}>
        <DownloadLanding />
      </Suspense>
    ) : (
      <App />
    )}
    <ConfirmDialogHost />
    {/* quick 窗 toast 已被 relay 全量转发到全局浮窗（quick-toast-relay），
        本窗不再渲染 Toaster——浏览器 dev 的 quick（未安装 relay）照常本地显示 */}
    {quickToastRelayInstalled ? null : <ThemedToaster />}
  </I18nProvider>
);
// trigger
