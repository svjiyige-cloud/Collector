import { useLayoutEffect, type RefObject } from "react";
import type { QuoteSel } from "./quote-capture";

const EDGE = 8;
const GAP = 12;

/** Range 和 fixed 坐标都相对布局视口。软键盘、缩放和视口平移会改变可见边界。 */
export function useQuotePosition(ref: RefObject<HTMLElement | null>, sel: QuoteSel | null) {
  useLayoutEffect(() => {
    const pop = ref.current;
    if (!pop || !sel) return;
    const vv = window.visualViewport;
    let anchor: Pick<QuoteSel, "left" | "width" | "top" | "bottom"> = sel;
    const place = () => {
      const x = (vv?.offsetLeft ?? 0) + EDGE;
      const y = (vv?.offsetTop ?? 0) + EDGE;
      const width = Math.max(0, (vv?.width ?? window.innerWidth) - EDGE * 2);
      const height = Math.max(0, (vv?.height ?? window.innerHeight) - EDGE * 2);
      pop.style.width = Math.min(360, width) + "px";
      pop.style.maxHeight = height + "px";
      pop.style.setProperty("--quote-height", height + "px");

      const r = sel.range?.getBoundingClientRect();
      if (r && (r.width || r.height)) anchor = r;
      // offsetHeight 不受进场缩放影响。始终选空间较大的一侧，避免输入增高时突然上下翻转。
      const h = pop.offsetHeight;
      const w = pop.offsetWidth;
      const above = anchor.top - GAP - y;
      const below = y + height - anchor.bottom - GAP;
      const top = above >= below
        ? anchor.top - GAP - h : anchor.bottom + GAP;
      const left = anchor.left + (anchor.width - w) / 2;
      pop.style.left = Math.max(x, Math.min(left, x + width - w)) + "px";
      pop.style.top = Math.max(y, Math.min(top, y + height - h)) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(pop);
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
    };
  }, [ref, sel]);
}
