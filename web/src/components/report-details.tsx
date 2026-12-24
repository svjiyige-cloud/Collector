import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ViewerBody } from "@/components/viewer-dialog";
import { splitNoticeBody } from "@/lib/notice-body";
import { useT } from "@/i18n";

/** 只折叠明确标出的详情，普通长文不自动截短。 */
export const ReportBody = memo(function ReportBody({ text }: { text: string }) {
  const { core, detail } = splitNoticeBody(text);
  if (!detail) return <ViewerBody report text={core} />;
  return (
    <ReportDetails detail={detail}>
      <ViewerBody report text={core} />
    </ReportDetails>
  );
});

/** 只负责展开、收起和阅读位置。通知和 AI 备注各自决定分段方式。
 *  render = 详情正文的自定义渲染（缺省 ViewerBody；通知正文借此回填外文块
 *  译文）；onOpenChange = 展开态回调（调用方据此决定详情里的外文要不要翻——
 *  收起时不为看不见的内容花 AI 调用）。 */
export function ReportDetails({ children, detail, replace = false, render, onOpenChange }: {
  children: ReactNode;
  detail: string | null;
  replace?: boolean;
  render?: (detail: string) => ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const before = useRef<number | null>(null);
  const id = useId();
  const restoreFocus = useRef(false);
  // 回调存 ref：调用方每次渲染新建箭头函数时，effect 不跟着重跑
  const notifyOpen = useRef(onOpenChange);
  notifyOpen.current = onOpenChange;
  useEffect(() => {
    notifyOpen.current?.(open);
  }, [open]);
  const flip = (event: MouseEvent<HTMLButtonElement>) => {
    // 主按钮展开后仍在原位。只有键盘从底部收起时，焦点才需要回到主按钮。
    restoreFocus.current = event.detail === 0 && event.currentTarget !== toggle.current;
    if (!open) before.current = toggle.current?.getBoundingClientRect().top ?? null;
    setOpen(v => !v);
  };
  // 只调整当前弹窗的正文滚动位置。靠近底部展开时给首屏详情留空间，收起后回到入口。
  useLayoutEffect(() => {
    const button = toggle.current;
    const pane = button?.closest<HTMLElement>("[data-ime-body]");
    if (before.current == null || !pane || !button) return;
    if (restoreFocus.current) button.focus({ preventScroll: true });
    const top = button.getBoundingClientRect().top;
    if (!open) {
      pane.scrollTop += top - before.current;
      before.current = null;
      return;
    }
    // 上半屏展开保持阅读位置，靠近底部时才向上滚动。
    const y = top - pane.getBoundingClientRect().top;
    const limit = pane.clientHeight * 0.55;
    if (y > limit) pane.scrollTop += y - limit;
    else if (y < 0) pane.scrollTop += y - 12;
  }, [open]);
  return (
    <>
      {(!open || !replace) && children}
      {detail && (
        <>
          <button type="button" ref={toggle} className="notice-toggle" aria-expanded={open} aria-controls={id} onClick={flip}>
            <ChevronDown size={14} />{t(open ? "workspace.hideDetail" : "workspace.showDetail")}
          </button>
          <div id={id} hidden={!open} className="notice-detail">
            {open && <>
              {render ? render(detail) : <ViewerBody report text={detail} />}
              {(detail.length > 260 || detail.split("\n").length > 10) && <button type="button" className="notice-toggle" onClick={flip}>
                <ChevronUp size={14} />{t("workspace.hideDetail")}
              </button>}
            </>}
          </div>
        </>
      )}
    </>
  );
}
