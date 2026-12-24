import { ModelChoices } from "@/components/model-choices";
// ─── AI 能力域设置块（2026-11-04 从 misc-settings.tsx 拆出，行数守卫）───
import { useEffect, useState } from "react";
import { Activity, ListOrdered } from "lucide-react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { ensureItemAsk } from "@/lib/ask";
import { fetchLearnModels, LEARN_MODEL_DEFAULT, LEARN_MODELS } from "@/lib/cat-learn";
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
  onOpenLearnLog,
}: {
  /** 打开归类记录（设置弹窗壳内切换视图——不叠第二层弹窗，2026-10-06
   *  用户定规矩「每次最多看到一个弹窗」）。 */
  onOpenCatLog: () => void;
  /** 打开学习调用记录（输入/输出/耗时，2026-10-06 用户需求）。 */
  onOpenLearnLog: () => void;
}) {
  const [on, setOn] = useSetting<boolean>("autoCat", true);
  // 置信度阈值（2026-10-07 用户需求「全局可调」）：≥ 它给建议（pending
  // 审查制），低于留箱——lib/auto-category 的 sweep 读镜像生效
  const [threshold, setThreshold] = useSetting<number>("autoCatThreshold", 0.85);
  // 纠正即学（2026-10-07 用户需求「拒绝 AI 结果后立即重学描述，默认开」）：
  // 拒绝建议/改派 AI 归类/留箱补归 → force 重学对应分类（绕 gap/冷却）
  const [learnOnFix, setLearnOnFix] = useSetting<boolean>("learnOnFix", true);
  // 学习模型（2026-10-06 用户需求「设置中切换模型」）：生成分类描述的那个
  // glm 家族；Jev 判断模型固定不动。改完下一轮学习生效。列表动态拉取
  //（每周更新，失败回落静态）
  const [learnModel, setLearnModel] = useSetting<string>(
    "learnModel",
    LEARN_MODEL_DEFAULT
  );
  const [modelList, setModelList] = useState<Array<[string, string, number?, number?]>>(LEARN_MODELS);
  const { t } = useT();
  useEffect(() => {
    void fetchLearnModels().then(setModelList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.ai.autoCat.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.ai.autoCat.desc", { pct: Math.round(threshold * 100) })}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.ai.autoCat.check")}
      </SettingCheck>
      <SettingCheck checked={learnOnFix} onChange={(v) => setLearnOnFix(v)}>
        {t("settings.ai.learnOnFix")}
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
      <div className="mt-1 flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{t("settings.ai.learnModel")}</span>
        <ModelChoices models={modelList} value={learnModel} onChange={setLearnModel} />
      </div>
      <div className="mt-1 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="w-fit" onClick={onOpenCatLog}>
          <ListOrdered className="h-4 w-4" /> {t("settings.ai.catLog")}
        </Button>
        <Button variant="outline" size="sm" className="w-fit" onClick={onOpenLearnLog}>
          <Activity className="h-4 w-4" /> {t("settings.ai.learnLog")}
        </Button>
      </div>
    </div>
  );
}

/** 设置面板：疑问自动处理（云端偏好 askAuto，默认开，2026-11-04
 *  collector_8b001a95 用户需求「疑问要允许不处理，可以在设置中关闭」——
 *  有些疑问用户想拿去别处问（比如 ChatGPT），个人偏好不同）——关 = 归入
 *  「疑问」分类不再后台自动 AI 问询（主窗 watcher 与 quick 即时问询都停），
 *  条目静默归入等用户自己处理；Q&A 面板手动「立即问一下」不受影响。 */
export function AskAutoSetting() {
  const [on, setOn] = useSetting<boolean>("askAuto", true);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.ai.askAuto.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.ai.askAuto.desc")}
      </p>
      <SettingCheck
        checked={on}
        onChange={(v) => {
          setOn(v);
          // 切换即生效：关 → 立即给存量「疑问无档案」条目补占位（挡旧版端
          // 自动问询，不等下一次 items 变化）；开 → 恢复正常问询扫描
          ensureItemAsk();
        }}
      >
        {t("settings.ai.askAuto.check")}
      </SettingCheck>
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
