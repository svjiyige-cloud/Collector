// ─── markdown 外链点击委托（2026-10-25 collector_8cd20566 连带收口）───
// vendor Markdown（react-markdown）默认渲染裸 <a href>：Android WebView 内
// 点击直接导航离开 app（ask-panel-parts 2026-10-24 修过的同款问题——那边
// 自写 components.a 拦截，vendor 组件不收 components 覆盖，这里走事件
// 委托）。挂在渲染 markdown 的容器 div 上：命中 <a href> 即 preventDefault
// 改走 openExternal（恒系统默认浏览器——2026-12-03 collector_27e8c253 内置
// 浏览形态全线退役），mailto: 等协议的分流在 openExternal 内部。
// ⚠️ 组件层让位（2026-11-20 collector_6d3b0613 双开事故）：MD_IMG_PROPS
// 起 a 渲染件 = MdLink（组件级拦截），凡容器委托与它同挂的地方（回复弹窗
// 左栏/两预览译文/ViewerBody——MdLink 只 preventDefault 不止冒泡），一次
// 链接点击 = 组件 openExternal 一次 + 委托 openExternal 一次 = **两个一模
// 一样的 tab**。修法：MdLink 渲染的 <a> 带 data-md-link 标记，本委托见标记
// 直接放行（普通点击组件已拦截；修饰键点击组件故意放行浏览器默认，委托也
// 不插手）；无标记的裸 <a>（ai-note-block/UpdateDialog/digest 等无
// MD_IMG_PROPS 场景）照旧由本委托兜底。
import { useCallback, type MouseEvent } from "react";
import { toast } from "sonner";
import { openExternal } from "@/features/items/actions";
import { isOpenableHref } from "@/lib/notice-attach";
import { openShareSwitch, switchCodeOf } from "@/lib/share-link";
import { useT } from "@/i18n";

/** markdown 容器外链守卫：返回 onClick 挂到渲染 markdown 的容器 div。 */
export function useMdLinkGuard(): (e: MouseEvent) => void {
  const { t } = useT();
  return useCallback(
    (e) => {
      // 全局外链守卫已在捕获层接管（lib/ext-link-guard.ts，2026-12-05
      // collector_f2e0de8e）——见 defaultPrevented 即让位，防双开
      if (e.defaultPrevented) return;
      const a = (e.target as HTMLElement).closest?.("a[href]");
      const href = a?.getAttribute("href");
      if (!href) return;
      // MdLink 组件层已接管（见文件头注释）——不重复 openExternal
      if (a!.hasAttribute("data-md-link")) return;
      e.preventDefault();
      // 只读分享切换链接（2026-11-20）：应用内确认，不走系统浏览器
      const shareCode = switchCodeOf(href);
      if (shareCode) {
        openShareSwitch(shareCode);
        return;
      }
      // 邮箱链接点击 = **复制地址**（2026-11-14 collector_48f389f7「点击 md
      // 中的邮箱直接复制，不要打开本地邮件应用」）：mailto: 走系统分发会弹
      // 邮件 App，用户要的只是把地址拿到手。mailto:?subject=… 之类的参数剥掉。
      if (/^mailto:/i.test(href)) {
        const addr = decodeURIComponent(href.slice(7).split("?")[0] ?? "").trim();
        if (!addr) return;
        navigator.clipboard
          .writeText(addr)
          .then(() => toast.success(t("common.emailCopied", { email: addr })))
          .catch(() => toast.error(addr));
        return;
      }
      // 相对路径 / hash 路由 / 未知协议（2026-12-24 collector_7dbeeac2）：交给
      // 系统 opener 只会报错——给可读提示（外链只认绝对 http(s)/tel）
      if (!isOpenableHref(href)) {
        toast.info(t("main.attach.unopenableHint"));
        return;
      }
      openExternal(href);
    },
    [t],
  );
}
