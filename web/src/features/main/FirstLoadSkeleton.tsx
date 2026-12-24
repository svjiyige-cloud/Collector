// ─── 首屏加载骨架（2026-10-27 collector_44373477「怎么一进来先是空白？！一
// 进来就要能看到数据！本账号的数据！」）───
// 触发面：本地快照为空且首个数据帧未到（useItems 的 firstLoading）——典型场景
// 是换到一个**本机从没用过**的账号，或新装设备首登。此前这种时刻直接渲空态
// （「还没有内容」），用户读到的却是「我的数据呢」；骨架明确表达「正在载入
// 本账号的数据」，且高度/圆角与真实卡片同族（rounded-2xl），数据到达时没有
// 布局跳变。
// 有本地快照的账号根本不会走到这里：切号走 account-scope 的按账号隔离，切
// 回来首帧直接就是本账号的条目。
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";

/** 三种高度轮转——模仿卡片的自然错落，不要整齐方块（不像内容像加载器）。 */
const SHAPES = ["h-48", "h-64", "h-44", "h-56", "h-52", "h-48"];

export function FirstLoadSkeleton() {
  const { t } = useT();
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SHAPES.map((h, i) => (
          <div
            key={i}
            className={cn(
              "img-shimmer rounded-2xl border border-border",
              h
            )}
          />
        ))}
      </div>
      <p className="text-center text-xs text-muted-foreground">{t("main.loading")}</p>
    </div>
  );
}
