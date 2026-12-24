// ─── 快捷键相关设置块（新建快捷键 / 全局双槽快捷键）───
import { useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { isWindows } from "@/lib/platform";
import { useNewShortcut, recordShortcut, formatShortcut } from "@/lib/new-shortcut";
import { Button } from "@unified-service/ui/components/button";
import { Label } from "@unified-service/ui/components/label";

// ─── 快捷键序列化（"super+Space"）↔ 展示（"⌘ Space" / "Ctrl + Space"） ───
// 平台分支（2026-10-26 Windows 端）：Windows 上 super = Win 键、不显示 ⌘/⌥
// 符号——用 Ctrl/Alt/Shift/Win 全称 + "+" 连接（与系统设置一致）。
const MOD_SYMBOLS: Record<string, string> = { ctrl: "⌃", alt: "⌥", shift: "⇧", super: "⌘" };
const MOD_SYMBOLS_WIN: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  super: "Win",
};
const MOD_ORDER = ["ctrl", "alt", "shift", "super"];
function prettyShortcut(s: string) {
  const parts = s.split("+");
  const key = parts.pop() ?? "";
  const keyLabel = key === "Space" ? "Space" : key.replace(/^Key/, "").replace(/^Digit/, "");
  const sorted = parts.slice().sort((a, b) => MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b));
  if (isWindows) return [...sorted.map((m) => MOD_SYMBOLS_WIN[m] ?? m), keyLabel].join("+");
  return [...sorted.map((m) => MOD_SYMBOLS[m] ?? m), keyLabel].join(" ");
}

/** 设置面板：新建快捷键（应用内，云端偏好 newShortcut 默认 n）——录制
 *  下一个组合键（Esc 取消），裸键也允许（输入框聚焦时不触发）。 */
export function NewShortcutSetting() {
  const [combo, setCombo] = useNewShortcut();
  const [recording, setRecording] = useState(false);
  const { t } = useT();
  useEffect(() => {
    if (!recording) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(false);
        return;
      }
      const rec = recordShortcut(e);
      if (rec) {
        setCombo(rec);
        setRecording(false);
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [recording]);
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.keys.newShortcut.label")}</Label>
      <p className="text-sm text-muted-foreground">{t("settings.keys.newShortcut.desc")}</p>
      <div className="mt-1 flex items-center gap-3">
        <kbd className="min-w-24 rounded-md border bg-muted px-3 py-1.5 text-center font-mono text-sm font-medium shadow-sm">
          {recording ? t("settings.keys.newShortcut.recording") : formatShortcut(combo)}
        </kbd>
        {recording ? (
          <Button variant="outline" size="sm" onClick={() => setRecording(false)}>
            {t("settings.keys.newShortcut.cancel")}
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setRecording(true)}>
            <Monitor className="h-4 w-4" /> {t("settings.keys.newShortcut.record")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** 全局快捷键设置块（泛型，quick/main 双槽共用，2026-09-27）：显示当前
 *  生效键（Rust 权威——含被占用后的回退）、录制新组合（invoke set_shortcut
 *  which 槽位）、偏好云端同步（最后录制赢）。 */
export function GlobalShortcutSetting({
  which,
  label,
  desc,
  usePref,
}: {
  which: "quick" | "main";
  label: string;
  desc: string;
  usePref: () => [string | null, (name: string) => void];
}) {
  const [cur, setCur] = useState("");
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [, setPref] = usePref();
  const { t } = useT();

  // 挂载即读当前生效键（Rust 权威：默认注册 + 回退后的实际值）
  useEffect(() => {
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const [q, m] = (await invoke<[string, string | null]>("get_shortcuts")) ?? ["", null];
        setCur((which === "main" ? m : q) ?? "");
      } catch {
        // ignore
      }
    })();
  }, [which]);

  // 录制模式：捕获下一次组合键
  useEffect(() => {
    if (!recording) return;
    const h = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(false);
        setError("");
        return;
      }
      if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return; // 还在按修饰键
      const mods: string[] = [];
      if (e.metaKey) mods.push("super");
      if (e.ctrlKey) mods.push("ctrl");
      if (e.altKey) mods.push("alt");
      if (e.shiftKey) mods.push("shift");
      if (!mods.length) {
        setError(t("settings.keys.shortcut.needMod"));
        return;
      }
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const name = await invoke<string>("set_shortcut", { which, mods, key: e.code });
        setCur(name);
        setPref(name); // 云端同步（+ 本机缓存兜底），见 shortcut-pref.ts
        setError("");
        setRecording(false);
        toast.success(t("settings.keys.shortcut.updated", { label, key: prettyShortcut(name) }));
      } catch (err) {
        setError(typeof err === "string" ? err : String(err));
        setRecording(false);
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [recording, which, label, setPref]);

  return (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <p className="text-sm text-muted-foreground">{desc}</p>
      <div className="mt-1 flex items-center gap-3">
        <kbd className="min-w-24 rounded-md border bg-muted px-3 py-1.5 text-center font-mono text-sm font-medium shadow-sm">
          {recording ? t("settings.keys.newShortcut.recording") : cur ? prettyShortcut(cur) : "—"}
        </kbd>
        {recording ? (
          <Button variant="outline" size="sm" onClick={() => setRecording(false)}>
            {t("settings.keys.newShortcut.cancel")}
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => { setRecording(true); setError(""); }}>
            {t("settings.keys.shortcut.change")}
          </Button>
        )}
      </div>
      {recording && (
        <p className="text-xs text-muted-foreground">
          {t("settings.keys.shortcut.recordHint")}
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
