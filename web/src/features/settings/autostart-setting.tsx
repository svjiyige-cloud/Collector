// ─── 设置面板：开机自启（2026-10-28 collector_3752e9c6，桌面专属，挂「外观
//     与窗口」组）——开关直接翻转系统登录项（setAutoStart 单点，enable 的
//     --hidden 启动参数由 Rust builder 注入——登录拉起走托盘后台，2026-11-05
//     collector_238ef806），偏好存 localStorage（本机维度，lib/autostart.ts
//     单点，与 Dock 隐藏同层）。 ───
import { useState } from "react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { autoStartPref, setAutoStart, setAutoStartPref } from "@/lib/autostart";
import { Label } from "@unified-service/ui/components/label";
import { SettingCheck } from "./SettingCheck";

export function AutoStartSetting() {
  const [on, setOn] = useState(autoStartPref);
  const { t } = useT();
  const toggle = async (next: boolean) => {
    const prev = on;
    setOn(next);
    try {
      await setAutoStart(next);
      setAutoStartPref(next);
    } catch (e) {
      setOn(prev); // 插件命令失败（非 Tauri 环境等）：回滚 UI，偏好不动
      toast.error(
        t("settings.look.autoStart.fail", {
          msg: e instanceof Error ? e.message : String(e),
        })
      );
    }
  };
  return (
    <div id="set-autoStart" className="flex flex-col gap-2">
      <Label>{t("settings.look.autoStart.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.look.autoStart.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => void toggle(v)}>
        {t("settings.look.autoStart.check")}
      </SettingCheck>
    </div>
  );
}
