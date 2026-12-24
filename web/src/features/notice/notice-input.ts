import { useLayoutEffect, useRef } from "react";

/** 新内核由 field-sizing 处理软换行。旧 WebView 仅测量已展开的输入框。 */
export function useNoticeInput(open: boolean, text: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el || CSS.supports("field-sizing", "content")) return;
    const resize = () => {
      const scroll = el.scrollTop;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
      el.scrollTop = scroll;
    };
    resize();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, text]);
  return ref;
}
