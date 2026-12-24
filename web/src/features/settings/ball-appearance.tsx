// ─── 悬浮球外观调校块（2026-10-06 从 SettingsEntry 拆出控行数）───
// 透明度/隐入屏幕/颜色：改动即写 ball-appearance.json（preview=true，原生
// Service 100ms 轮询应用——球实时变样现身预览，关弹窗即回常规显隐）。
import { Check } from "lucide-react";
import { useT } from "@/i18n";
import { BALL_COLORS, ballSwatchCss, isLightColor } from "./consts";
import { BALL_COLOR_AUTO, type BallLook } from "@/lib/floating-ball";

export function BallAppearanceSetting({
  ballLook,
  applyBallLook,
}: {
  ballLook: BallLook;
  applyBallLook: (next: BallLook, immediate?: boolean) => void;
}) {
  const { t } = useT();
  return (
                    <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-border bg-card/50 p-3">
                      <div className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-xs text-muted-foreground">{t("settings.ball.opacity")}</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={ballLook.opacityPct}
                          onChange={(e) =>
                            applyBallLook({ ...ballLook, opacityPct: Number(e.target.value) })
                          }
                          className="flex-1 accent-foreground"
                        />
                        <span className="w-9 text-right font-mono text-xs text-muted-foreground">
                          {ballLook.opacityPct}%
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-xs text-muted-foreground">{t("settings.ball.inset")}</span>
                        <input
                          type="range"
                          min={0}
                          max={24}
                          step={2}
                          value={ballLook.insetDp}
                          onChange={(e) =>
                            applyBallLook({ ...ballLook, insetDp: Number(e.target.value) })
                          }
                          className="flex-1 accent-foreground"
                        />
                        <span className="w-9 text-right font-mono text-xs text-muted-foreground">
                          {ballLook.insetDp}dp
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-14 shrink-0 text-xs text-muted-foreground">{t("settings.ball.color")}</span>
                        <div className="flex flex-1 flex-wrap gap-2">
                          {BALL_COLORS.map((c) => {
                            // 首项 = 跟随应用主色：与球内文字同款，对勾用主色前景
                            const auto = c === BALL_COLOR_AUTO;
                            const on = ballLook.color === c;
                            return (
                              <button
                                key={c}
                                type="button"
                                aria-label={
                                  auto ? t("settings.ball.colorAuto") : t("settings.ball.colorAria", { c })
                                }
                                aria-pressed={on}
                                onClick={() => applyBallLook({ ...ballLook, color: c }, true)}
                                style={{ background: ballSwatchCss(c) }}
                                className={`flex size-7 items-center justify-center rounded-full border shadow-sm transition-transform active:scale-90 ${
                                  on ? "border-foreground ring-2 ring-ring ring-offset-1" : "border-border"
                                }`}
                              >
                                {on && (
                                  <Check
                                    className={`size-3.5 ${
                                      auto ? "" : isLightColor(c) ? "text-black" : "text-white"
                                    }`}
                                    style={auto ? { color: "var(--primary-foreground)" } : undefined}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
  );
}
