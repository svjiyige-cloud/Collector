// ─── 悬浮窗权限缺失行内警示（2026-10-06 改造：原「打开设置即弹授权引导
// 弹窗」误报打扰——perm.flag 读空被当「无权限」+ 弹窗叠弹窗违反单显规矩；
// 改为外观分组悬浮球区块内的警示行，轮询自愈）───
import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { openPermissionSettings, overlayPermission } from "@/lib/floating-ball";
import { Button } from "@unified-service/ui/components/button";

/** 悬浮球开着（on）时挂载：3s 轮询权限状态，缺失显示警示 + 去授权按钮；
 *  用户授权回来提示自动消失（覆盖安装后 canDrawOverlays 短暂误判的窗口
 *  同样自愈）。读不到状态（known:false，external FUSE 偶发读失败）不警示
 *  ——Kotlin IpcFlags.ballState 同款三态教训。 */
export function BallPermWarning({ on }: { on: boolean }) {
  const [miss, setMiss] = useState<{ oppo: boolean } | null>(null);
  const { t } = useT();
  useEffect(() => {
    if (!on) {
      setMiss(null);
      return;
    }
    let alive = true;
    const check = () =>
      void overlayPermission().then((p) => {
        if (alive) setMiss(p.known && !p.ok ? { oppo: p.oppo } : null);
      });
    check();
    const t = setInterval(check, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [on]);
  if (!miss) return null;
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs leading-5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-amber-700 dark:text-amber-400">
          {t("settings.ball.perm.title")}
        </span>
        <Button
          variant="outline"
          size="sm"
          className="h-6 shrink-0 px-2 text-xs"
          onClick={() => void openPermissionSettings(miss.oppo)}
        >
          {t("settings.ball.perm.grant")}
        </Button>
      </div>
      <p className="mt-1 text-muted-foreground">
        {miss.oppo ? t("settings.ball.perm.oppo") : t("settings.ball.perm.other")}
      </p>
      <p className="mt-0.5 text-muted-foreground/70">{t("settings.ball.perm.hint")}</p>
    </div>
  );
}
