// ─── 设置面板用常量 ───
// （链接打开方式选项已随 inapp 内置浏览一起退役——2026-12-03
//   collector_27e8c253「点击链接全部改开默认浏览器」，无偏好可选）

// ─── 悬浮球外观（Android）：色板预设（透明度/隐入深度另配滑条）───
// 第一项「跟随应用主色」= 缺省（2026-12-23 collector_f334cd1c「fab 在应用外的
// 颜色和应用内的不一致」）：悬浮球是「应用外的 FAB」，与应用内 FAB 同色、随
// 系统深浅切换（原生解析，见 lib/floating-ball.ts 的 BALL_COLOR_AUTO）。其余
// 是自选固定色。旧缺省品牌绿不再入板——它只是当年的缺省，不是谁挑的。
import { BALL_COLOR_AUTO } from "@/lib/floating-ball";

export const BALL_COLORS = [
  BALL_COLOR_AUTO, "#1F1F1F", "#FFFFFF", "#2563EB", "#0284C7",
  "#0D9488", "#7C3AED", "#D97706", "#DB2777", "#DC2626",
];
/** 色板圆点的底色：跟随主色画成「浅色主色 / 深色主色」对半（一眼看出它随主题，
 *  不与自选的固定蓝混淆——色值只从 index.css 的变量取，这里不抄数字）。 */
export const ballSwatchCss = (c: string) =>
  c === BALL_COLOR_AUTO
    ? "linear-gradient(135deg, var(--primary-light) 50%, var(--primary-dark) 50%)"
    : c;
/** 与原生 FloatingBallService.isLightColor 同款亮度公式——check 图标
 *  深浅随底色，与球内 +/- 文字色保持一致。 */
export const isLightColor = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return (
    (((n >> 16) & 0xff) * 299 + ((n >> 8) & 0xff) * 587 + (n & 0xff) * 114) / 1000 >= 150
  );
};

// ─── 删除确认偏好（设置面板与删除 action 共用）───
// 2026-11-23 collector_27e1bed9 用户实锤「我勾选了删除无需确认，怎么桌面端
// 删除通知还要确认」：旧实现只写本机 localStorage——在一端（web/手机）勾选，
// 桌面端读不到，删除照弹确认。偏好属于用户个人偏好（不是机器状态），按
// lib/settings 的存储分层原则上云跨端同步。
//
// 读路径保持**同步**（confirmAndDelete 在事件回调里直接调）：useSetting 会把
// 云端有效值双写 localStorage 镜像 `collector:setting:<key>`，这里镜像优先；
// 云端尚未拉取/旧版本升级首启时回落旧本机键（历史上只存过本机）。
export const SKIP_DELETE_KEY = "collector:skipDeleteConfirm";

/** 旧版本的本机键（迁移与老客户端兼容用）。 */
export const legacySkipDeleteConfirm = () => localStorage.getItem(SKIP_DELETE_KEY) === "1";

/** 是否跳过删除确认（镜像优先 → 旧本机键兜底）。 */
export const skipDeleteConfirm = (): boolean => {
  try {
    const raw = localStorage.getItem("collector:setting:skipDeleteConfirm");
    if (raw != null) return JSON.parse(raw) === true;
  } catch {
    // 镜像损坏按未设置处理，回落旧键
  }
  return legacySkipDeleteConfirm();
};
