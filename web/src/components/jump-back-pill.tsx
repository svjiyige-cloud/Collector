// ─── 「跳回原位」浮钮（2026-10-24 collector_2d9452ea）───
// 定位跳转（scrollToItemFlash）拽走浏览位置后右下角浮出的轻量回程口：
// 黑白极简（muted 小号、不抢焦点），6s 不点自然消。
// ⚠️ 独立 fixed 元素而非 toast——不进「弹层出现即清 toast」通道
// （main.tsx useToastsDismissOnOverlay，2026-10-23），用户先开个菜单再
// 回头点它也还在；菜单/弹窗（z-50）打开时被蒙层盖住属可接受降级。
// 位置：移动端让位 FAB（right-4 bottom-1.5rem size-14 → 顶边 ≈5rem+安全
// 区，浮钮挂 6rem 留 1rem 呼吸）；桌面无 FAB 落 bottom-6。
import { useEffect, useSyncExternalStore } from "react";
import { Undo2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useExitKeep } from "@/lib/enter-exit";
import {
  clearJumpBack,
  getJumpBack,
  subscribeJumpBack,
  takeJumpBack,
  type JumpBackSnap,
} from "@/lib/jump-back";
import { useT } from "@/i18n";

const AUTO_HIDE_MS = 6000;

export function JumpBackPill({ onBack }: { onBack: (s: JumpBackSnap) => void }) {
  const { t } = useT();
  const snap = useSyncExternalStore(subscribeJumpBack, getJumpBack);
  // 自然消计时随快照重置（连跳替换目标 = 重新计时）；卸载即清。时长随
  // 快照 ttlMs（新建保存定位 1 分钟，2026-11-04 collector_3a9c764f），缺省 6s
  useEffect(() => {
    if (!snap) return;
    const t = setTimeout(clearJumpBack, snap.ttlMs ?? AUTO_HIDE_MS);
    return () => clearTimeout(t);
  }, [snap]);
  // 进出场动画（2026-10-29 collector_70f721df「以后都要动画化」）：出现
  // 轻落淡入、消失（点击/6s 自消）淡出下落——useExitKeep 延迟卸载播完
  const { visible, leaving } = useExitKeep(snap != null, 200);
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={() => {
        const s = takeJumpBack();
        if (s) onBack(s);
      }}
      // 跟随主题的暗底胶囊（2026-10-24 collector_368badc3 用户推翻同日早间
      // 的「暗色反色白底」——「不要一直用白色，要适应主题色」）：浅暗两态
      // 都用 bg-background/90 毛玻璃底，暗色下以亮边框（border-foreground/30）
      // 与前景字保证可见度，不再反色
      className={cn(
        "fixed right-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-40 flex items-center gap-1.5 rounded-full border border-border/60 bg-background/90 px-3 py-1.5 text-xs text-foreground/80 shadow-md backdrop-blur transition-colors hover:border-foreground/40 hover:text-foreground dark:border-foreground/30 dark:bg-background/90 dark:text-foreground/90 sm:bottom-6",
        leaving ? "pill-leave" : "animate-pill-in"
      )}
    >
      <Undo2 className="size-3.5" />
      {t("misc.jumpBack")}
    </button>
  );
}
