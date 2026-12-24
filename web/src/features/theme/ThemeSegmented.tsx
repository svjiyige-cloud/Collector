// ─── 主题三段选择（设置面板；桌面顶栏仍是 AnimatedThemeToggler）───
// 设置内直接切换，避免全屏 View Transition 截获下一次点击导致弹窗误关。
import { useState } from "react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useT } from "@/i18n";
import { readThemePref, systemDark, type ThemePref } from "./prefs";

const THEME_OPTIONS = [
  { id: "light", labelKey: "theme.light", icon: Sun },
  { id: "dark", labelKey: "theme.dark", icon: Moon },
  { id: "system", labelKey: "theme.system", icon: Monitor },
] as const;

export function ThemeSegmented() {
  const { t } = useT();
  const [pref, setPref] = useState<ThemePref>(readThemePref);

  const apply = (id: ThemePref) => {
    setPref(id);
    const nextDark = id === "system" ? systemDark() : id === "dark";
    const html = document.documentElement;
    if (id === "system") sessionStorage.removeItem("theme");
    else sessionStorage.setItem("theme", id);
    localStorage.setItem("collector:theme", id);
    html.classList.toggle("dark", nextDark);
  };

  return (
    <div className="theme-options">
      {THEME_OPTIONS.map(o => (
        <button key={o.id} type="button" data-theme={o.id} aria-pressed={pref === o.id}
          onClick={() => apply(o.id)}>
          <span className="theme-sample" aria-hidden>
            <span className="sample-window"><i /><i /><i /></span>
            {pref === o.id && <Check />}
          </span>
          <span className="theme-name"><o.icon aria-hidden />{t(o.labelKey)}</span>
        </button>
      ))}
    </div>
  );
}
