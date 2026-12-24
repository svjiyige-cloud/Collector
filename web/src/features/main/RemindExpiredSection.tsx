// ─── 提醒视图·已过期分组（2026-10-31 collector_455edd58 用户需求
//    「collector_df09c862，这个已经过期了，就应该放到过期分组，默认折叠」）：
//    提醒分类里 dueAt 已过的未解决条目从主瀑布流分出，收进本分组——默认
//    折叠（标题行恒显计数），点开才挂卡片（ReviewZone 分区同款两拍渲染）。
//    过期不是删除：条目仍在（可顺延/取消/处理），分组只是把「将到来的」与
//    「拖过头的」在视觉上分层。组内按 dueAt 升序——拖得最久的排最前（与
//    到期横幅菜单同序，最紧急优先看到）。
//    折叠态本地记忆（collapse-memory，按团队 app 分域）：用户展开过就保持
//    展开，从没动过开关用默认折叠。
//    受控模式（Main 持有折叠集）：到期横幅跳转目标落在过期组时 Main 预展开
//    （jumpToItem）——折叠不挂载卡片，不预展开定位锚永远找不到。 ───
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlarmClockOff, ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { CardGrid } from "./CardGrid";
import { useT } from "@/i18n";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import { dueOf } from "@/lib/when-parse";
import type { Item } from "@/lib/realtime";

export function RemindExpiredSection({
  items,
  open,
  onToggle,
  children,
}: {
  /** 过期条目（Main 已滤好：dueAt 已过、未解决、提醒分类内）。 */
  items: Item[];
  /** 受控折叠（ReviewZone 同款）：open 态由 Main 的折叠集持有——到期横幅
   *  跳转预展开与标题行点击同一个开关；缺省回落内部自持。 */
  open?: boolean;
  onToggle?: () => void;
  children: (item: Item) => ReactNode;
}) {
  const { t } = useT();
  // 非受控回落（受控时 Main 统一持有；默认折叠 = 初始集含 "expired"）
  const [collapsed, toggleInner] = useCollapsedSet(collapseKey("remindExpired"), [
    "expired",
  ]);
  const isOpen = open ?? !collapsed.has("expired");
  const toggle = () => {
    if (open === undefined) toggleInner("expired");
    onToggle?.();
  };
  /* 展开两拍渲染（ResolvedSection / ReviewZone 同款修法）：open 翻转的首拍
   * 只翻 Chevron + 出加载行，卡片挂载的长任务挪到下一帧——过期条目可能
   * 几十条，点击反馈也零延迟；双 rAF 保证中间真有一帧 paint。 */
  const [committed, setCommitted] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    setCommitted(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setCommitted(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOpen]);
  const showSkeleton = isOpen && !committed;
  // dueAt 升序（最早到期在前——拖得最久的在最上面，与横幅菜单同序）
  const sorted = useMemo(
    () =>
      [...items].sort(
        (a, b) => (dueOf(a.metadata)?.dueAt ?? 0) - (dueOf(b.metadata)?.dueAt ?? 0)
      ),
    [items]
  );
  return (
    <section className="mt-5 flex flex-col gap-3">
      {/* 标题行即分组开关（amber 与到期横幅同调）。⚠️ 不挂 data-zone-head：
          TaskZones 的吸顶行分区检测扫全局 [data-zone-head]，本分组不属于
          它的分区集（claimed/review/inbox），挂了会在吸顶行显示错文案 */}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={t("remind.expiredTitle")}
        onClick={toggle}
        className={cn(
          "flex w-full items-center gap-1.5 px-0.5 py-2.5 text-xs font-medium transition-colors",
          "text-amber-600 hover:text-amber-500 dark:text-amber-400 dark:hover:text-amber-300"
        )}
      >
        <AlarmClockOff className="size-3.5" />
        <span>{t("remind.expiredTitle")}</span>
        <span className="tabular-nums opacity-70">{items.length}</span>
        <ChevronDown
          className={cn("ml-auto size-3.5 transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {showSkeleton ? (
        <div className="flex items-center justify-center py-8 text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
        </div>
      ) : (
        /* 挂载即轻落淡入（2026-10-29 collector_70f721df 动画化） */
        isOpen && (
          <div className="animate-section-in">
            <CardGrid items={sorted}>{children}</CardGrid>
          </div>
        )
      )}
    </section>
  );
}
