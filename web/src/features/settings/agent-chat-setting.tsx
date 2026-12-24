// ─── @collector 问答设置块（2026-11-04 从 misc-settings.tsx 拆出，行数守卫）───
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { CollectorLogo } from "@/components/collector-logo";
import { Label } from "@unified-service/ui/components/label";
import { SettingCheck } from "./SettingCheck";

/** 设置面板：@collector 问答（2026-11-04 collector_87ecdde3「@collector，
 * 和 collector agent 交互——能调用工具、获取收集库任意数据、回答或触发
 * 动作；回车后可选在右上区放处理中动画指示，设置里关掉就完全静默」）。
 * 开关只管**处理中指示**（默认开）；答案卡片的右上角浮窗不受此开关影响
 * （那是结果的呈现面，关指示=过程静默，不是关结果）。 */
export function AgentChatSetting() {
  const [on, setOn] = useSetting<boolean>("agentChatIndicator", true);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label><CollectorLogo className="size-5" />{t("settings.agentChat.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.agentChat.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.agentChat.check")}
      </SettingCheck>
    </div>
  );
}
