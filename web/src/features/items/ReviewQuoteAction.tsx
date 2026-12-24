import { useEffect, useRef, useState, type RefObject } from "react";
import { MessageSquareQuote } from "lucide-react";
import { useQuoteCapture, type QuoteSel } from "@/features/notice/quote-capture";
import { useT } from "@/i18n";

// 按钮留在弹窗内，跟正文一起滚动。用户明确点了引用才聚焦，拖选和复制都不碰草稿。
export function ReviewQuoteAction({ bodyRef, onQuote }: {
  bodyRef: RefObject<HTMLDivElement | null>;
  onQuote: (text: string) => void;
}) {
  const { t } = useT();
  const pop = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<{ sel: QuoteSel; x: number; y: number } | null>(null);
  const { registerDismissed } = useQuoteCapture({
    pop,
    match: node => {
      const root = bodyRef.current;
      const end = document.getSelection()?.focusNode;
      return root?.contains(node) && end && root.contains(end) ? "review" : null;
    },
    onCapture: ({ sel }) => {
      const body = bodyRef.current;
      const pane = body?.closest("[data-ime-body]")?.getBoundingClientRect();
      if (!body || !pane) return;
      const rect = body.getBoundingClientRect();
      const above = sel.top - 42;
      const top = above >= pane.top ? above : Math.min(sel.bottom + 6, pane.bottom - 38);
      setSelection({ sel, x: sel.left + sel.width / 2 - rect.left, y: top - rect.top });
    },
    copyActive: () => !!selection,
    onCopyDismiss: dismiss,
  });

  function dismiss() {
    if (selection) registerDismissed(selection.sel);
    setSelection(null);
  }

  useEffect(() => {
    if (!selection) return;
    const outside = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node)) setSelection(null);
    };
    const collapsed = () => {
      if (document.getSelection()?.isCollapsed && document.activeElement !== pop.current) setSelection(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    document.addEventListener("selectionchange", collapsed);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("selectionchange", collapsed);
    };
  }, [selection]);

  if (!selection) return null;
  return (
    <button
      type="button"
      ref={pop}
      className="absolute z-10 flex h-8 -translate-x-1/2 select-none items-center gap-1.5 whitespace-nowrap rounded-lg bg-foreground px-3 text-xs font-medium text-background shadow-lg hover:bg-foreground/90 focus-visible:outline-2 focus-visible:outline-ring"
      style={{ top: selection.y, left: `clamp(80px, ${selection.x}px, 100% - 80px)` }}
      onMouseDown={e => e.preventDefault()}
      onClick={() => {
        document.getSelection()?.removeAllRanges();
        setSelection(null);
        onQuote(selection.sel.text);
      }}
    >
      <MessageSquareQuote className="size-3.5" />
      {t("actions.review.quote")}
    </button>
  );
}
