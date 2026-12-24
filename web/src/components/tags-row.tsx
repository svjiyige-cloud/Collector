// 桌面标签通过 portal 放在视图标题下方，手机上随内容滚动。
import type { ReactNode } from "react";
import { cn } from "@unified-service/ui/lib/utils";

export function tagsRowShell(inner: ReactNode, pinned: boolean) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2",
        !pinned && "mb-4"
      )}
    >
      {inner}
    </div>
  );
}
