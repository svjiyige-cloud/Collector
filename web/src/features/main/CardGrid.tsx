// ─── 卡片网格（瀑布流）：三视图（首页/归档/已处理）统一容器 ───
// 渲染函数由 Main 组装（三视图的卡片回调差异：首页 onResolve/onArchive、
// 归档 onRestore、已处理 onReopen/onArchive——公共回调见 Main 的 cardCommon）。
import type { ReactNode } from "react";
import { Masonry } from "@/components/masonry";
import { firstScreen, itemIds } from "@/components/viewport-card";
import { estimateCardHeight } from "@/lib/cards";
import type { Item } from "@/lib/realtime";
import {
  EmptyMedia,
} from "@unified-service/ui/components/empty";

export function CardGrid({
  items,
  children,
  emptyText,
  emptyIcon,
  emptyVisual,
}: {
  items: Item[];
  children: (item: Item) => ReactNode;
  /** 列表空时的居中占位（2026-10-07 用户需求「收集箱空了不能一片空白」；
   *  已处理分组/描述横幅还在下方，不进 EmptyState 整页态）。2026-10-08
   *  用户二轮：占位要**垂直居中**在顶栏与已处理分隔线之间（flex-1 吃满
   *  中间区域，COL_FLEX 链上）+ 配插图（emptyIcon，EmptyState 的 EmptyMedia
   *  同语言）。 */
  emptyText?: string;
  emptyIcon?: ReactNode;
  /** 大尺寸插图占位（2026-11-21 collector_33ba0000：收集箱空态用插图替代
   *  小图标）——传了就不再套 EmptyMedia 的 size-10 图标底盒，直接占位。 */
  emptyVisual?: ReactNode;
}) {
  if (items.length === 0)
    return emptyText ? (
      <div className="animate-section-in flex flex-1 flex-col items-center justify-center gap-3 py-10">
        {emptyVisual ?? (emptyIcon && <EmptyMedia variant="icon">{emptyIcon}</EmptyMedia>)}
        <p className="text-center text-sm text-muted-foreground">{emptyText}</p>
      </div>
    ) : null;
  return (
    <Masonry viewport={firstScreen(itemIds)(items.length)} items={items} estimate={estimateCardHeight} keyOf={(it) => it.id}>
      {children}
    </Masonry>
  );
}
