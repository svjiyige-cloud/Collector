// ─── AI 能力域设置块（2026-11-04 从 misc-settings.tsx 拆出，行数守卫）───
import { ListOrdered } from "lucide-react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { Button } from "@unified-service/ui/components/button";
import { Label } from "@unified-service/ui/components/label";
import { cn } from "@unified-service/ui/lib/utils";
import { SettingCheck } from "./SettingCheck";

/** 设置面板：Jev 自动归类（云端偏好 autoCat，默认开，2026-10-06 用户需求
 *  539d4e66）——新增条目由后台判断模型（OpenRouter 的 Jev，System One 不
 *  生成文本只做带置信度的选择）挑分类：**置信度 ≥85% 才自动归入**（用户
 *  定调，2026-10-06 二轮），没啥匹配留收集箱（不硬分）。每次判断写条目
 *  metadata.autoCat 留档，「查看记录」随时可查可撤销。批量导入不参与；
 *  离线保存不受阻（联网后补分类）。 */
export function AutoCategorySetting({
  onOpenCatLog,
}: {
  /** 打开归类记录（设置弹窗壳内切换视图——不叠第二层弹窗，2026-10-06
   *  用户定规矩「每次最多看到一个弹窗」）。 */
  onOpenCatLog: () => void;
}) {
  const [on, setOn] = useSetting<boolean>("autoCat", true);
  // 置信度阈值（2026-10-07 用户需求「全局可调」）：≥ 它给建议（pending
  // 审查制），低于留箱——lib/auto-category 的 sweep 读镜像生效
  const [threshold, setThreshold] = useSetting<number>("autoCatThreshold", 0.85);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.ai.autoCat.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.ai.autoCat.desc", { pct: Math.round(threshold * 100) })}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.ai.autoCat.check")}
      </SettingCheck>
      <div className="mt-1 flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{t("settings.ai.threshold")}</span>
        <div className="flex flex-wrap gap-1.5">
          {[0.7, 0.8, 0.85, 0.9, 0.95].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setThreshold(v)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs tabular-nums transition-colors",
                threshold === v
                  ? "border-primary bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {Math.round(v * 100)}%
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="w-fit" onClick={onOpenCatLog}>
          <ListOrdered className="h-4 w-4" /> {t("settings.ai.catLog")}
        </Button>
      </div>
    </div>
  );
}

/** 设置面板：总结自动弹出（云端偏好 digestAuto，默认开，2026-11-14 用户
 *  需求「不管我用什么方式关掉，只要关掉就别给我弹了」）——任何方式关闭
 *  总结弹窗（✕/Esc/知道了/FAB 收起）都会自动关掉此开关：云端行跨端压制
 *  （日报每天新窗口、已读水位端级，「当天不弹」挡不住每天每端各弹一次的
 *  连环弹）；关 = 起床触发器不再自动弹，回看走设置首页快捷入口与顶栏
 *  菜单；重新打开 = 次日起照常弹（当日已看过的不补弹——水位照推）。 */
export function DigestAutoSetting() {
  const [on, setOn] = useSetting<boolean>("digestAuto", true);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.ai.digestAuto.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.ai.digestAuto.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.ai.digestAuto.check")}
      </SettingCheck>
    </div>
  );
}
