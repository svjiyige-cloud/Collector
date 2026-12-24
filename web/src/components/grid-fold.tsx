// ─── 折叠收拢容器（2026-11-21 collector_7182f078 收敛三处同配方）───
// grid-rows 0fr↔1fr 可插值高度 + 透明度随高度一起过渡：分组折叠/展开不瞬消，
// 对齐「UI 一律动画化」红线（2026-10-29）。
//
// ⚠️ 呼吸位铁律（2026-10-30 collector_62480efb 用户实锤「一搞分组可折叠就
//    把卡片两边裁掉一部分」）：卡片壳的「边框」是 outset ring（ring-1 =
//    box-shadow）+ 阴影，画在 border box 外侧——裁剪层的 overflow 边就是它
//    自己的 padding box，`-mx-2 px-2` 必须打在**裁剪层本身**才能外推 ring；
//    内层垫 div 推不动裁剪边。纵向 padding 仅展开态挂、收拢态归零并随高度
//    过渡（残 py 会顶住 0fr 收拢）。
//
// 消费方：TodoGroupSection（自建分组）/ TodayExecSection（今日执行）/
// TodayOverdueSection（今日计划过期滚动——昨日/前日/N 日前未完成）/
// TaskZones（待办视图「其他待办」主瀑布流）。
import type { ReactNode } from "react";
import { cn } from "@unified-service/ui/lib/utils";

export function GridFold({
  open,
  children,
  className,
  bodyClassName,
}: {
  /** true = 展开；false = 收拢到 0 高度（内容保持挂载，不卸载） */
  open: boolean;
  children: ReactNode;
  className?: string;
  /** 裁剪层附加 class（如缩进/额外留白） */
  bodyClassName?: string;
}) {
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-300 ease-out",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        className
      )}
    >
      <div
        className={cn(
          "min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
          open ? "py-1.5" : "py-0",
          bodyClassName
        )}
      >
        {children}
      </div>
    </div>
  );
}
