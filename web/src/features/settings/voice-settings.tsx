import { ModelChoices } from "@/components/model-choices";
// ─── 语音域设置（2026-10-07 从 misc-settings 拆出——设置分组细化「语音」
//     独立成组，设置组件随之归拢；行数守卫顺手达标）───
import { useEffect, useState } from "react";
import { cn } from "@unified-service/ui/lib/utils";
import { Label } from "@unified-service/ui/components/label";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { isWindows } from "@/lib/platform";
import { fetchLearnModels, LEARN_MODEL_DEFAULT, LEARN_MODELS } from "@/lib/cat-learn";
import { SettingCheck } from "./SettingCheck";

/** 保存提示音（2026-10-07 用户需求「创建条目时允许播放铃声」默认开）：
 *  新建保存（快录/语音/编辑器）成功即「叮」——先响后写，确认感在点击
 *  瞬间；仅新建，编辑不响。 */
export function SaveSoundSetting() {
  const [on, setOn] = useSetting<boolean>("saveSound", true);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.voice.saveSound.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.voice.saveSound.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.voice.saveSound.check")}
      </SettingCheck>
    </div>
  );
}

/** 语音转写 AI 整理（2026-10-07 用户需求「流式识别效果不好，要大模型纠正
 *  表达——去语气词、口误修正」默认开）：保存后台整理替换条目，不阻塞
 *  保存/编辑（整理晚于动作用原文）。 */
export function VoiceFixSetting() {
  const [on, setOn] = useSetting<boolean>("voiceFix", true);
  const { t } = useT();
  // 整理模型独立可切（2026-10-07 用户需求「用的哪一个？要允许切换」）——
  // 候选与学习模型同源（fetchLearnModels 每周动态，失败回落静态）
  const [fixModel, setFixModel] = useSetting<string>("voiceFixModel", LEARN_MODEL_DEFAULT);
  const [modelList, setModelList] = useState<Array<[string, string, number?, number?]>>(LEARN_MODELS);
  useEffect(() => {
    void fetchLearnModels().then(setModelList);
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.voice.fix.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.voice.fix.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.voice.fix.check")}
      </SettingCheck>
      <div className="mt-1 flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{t("settings.voice.fix.model")}</span>
        <ModelChoices models={modelList} value={fixModel} onChange={setFixModel} />
        <p className="text-xs text-muted-foreground/70">
          {t("settings.voice.fix.hint")}
        </p>
      </div>
    </div>
  );
}

/** 语音热词白名单（2026-10-13 用户需求「有一些专有名词要留下来，语音输入
 *  经常出错」）：一行一词，云端跨端同步；两处生效——ASR 识别期热词增强
 *  （Seed-ASR context biasing，少识别错）+ AI 整理按白名单纠正同音/近音
 *  错写（识别错了也能纠正回来）。 */
export function VoiceHotwordsSetting() {
  const [words, setWords] = useSetting<string[]>("voiceHotwords", []);
  const list = words ?? [];
  const [draft, setDraft] = useState(list.join("\n"));
  const { t } = useT();
  const parsed = [...new Set(draft.split("\n").map((s) => s.trim()).filter(Boolean))];
  const dirty = parsed.join("\n") !== list.join("\n");
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.voice.hotwords.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.voice.hotwords.desc")}
      </p>
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={4}
        spellCheck={false}
        placeholder={"unified-collector\ncchive\ninstantdb"}
        className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-hidden focus-visible:ring-1 focus-visible:ring-primary/40"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!dirty}
          onClick={() => setWords(parsed)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs transition-colors",
            dirty
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border text-muted-foreground/50"
          )}
        >
          {parsed.length > 0
            ? t("settings.voice.hotwords.save", { n: parsed.length })
            : t("settings.voice.hotwords.clear")}
        </button>
        {list.length > 0 && !dirty && <span className="text-xs text-muted-foreground/70">{t("settings.voice.hotwords.synced")}</span>}
      </div>
    </div>
  );
}

/** 桌面 quick 语音按住键（2026-10-08 用户定案「设置需要：一种是 Option
 *  一种是 Space」）：option（默认）= 松开 Space、按住 Option 说话，松
 * Option 结束；space = 松开 Option、按住 Space 说话（大拇指不累），松
 * Space 结束。 */
export function QuickVoiceKeySetting() {
  const [mode, setMode] = useSetting<"option" | "space">("quickVoiceKey", "option");
  const { t } = useT();
  // 「按住修饰键说」的键名按平台（2026-10-26 Windows 端）：macOS 是 Option、
  // Windows 唤起键是 Alt+Space（2026-11-04 起默认），修饰键槽位对应 Ctrl（Rust 的
  // modifier_state 在 Windows 上把 Ctrl/Alt 任一算作该槽位）。
  const modName = isWindows ? "Ctrl" : "Option";
  const opts: Array<{ id: "option" | "space"; label: string; desc: string }> = [
    {
      id: "option",
      label: t("settings.voice.quickKey.option", { mod: modName }),
      desc: t("settings.voice.quickKey.optionDesc", { mod: modName }),
    },
    {
      id: "space",
      label: t("settings.voice.quickKey.space"),
      desc: t("settings.voice.quickKey.spaceDesc", { mod: modName }),
    },
  ];
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.voice.quickKey.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.voice.quickKey.desc")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setMode(o.id)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs transition-colors",
              mode === o.id
                ? "border-primary bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground/70">{opts.find((o) => o.id === mode)?.desc}</p>
    </div>
  );
}
