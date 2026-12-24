// ─── 开机自启（2026-10-28 collector_3752e9c6）：桌面专属登录项 ───
// 偏好是本机维度（登录项随设备走，不进云端 settings——分层原则同 Dock 隐藏，
// 见 lib/settings.ts 头注释），localStorage 只记「显式关闭」：缺省 = 开
// （默认开启）。应用层单点：主窗挂载时 ensureAutoStart 把偏好落到系统登录项
// （首次安装/更新后启动即注册）；设置开关（autostart-setting.tsx）翻转时直
// 接改系统状态。macOS = LaunchAgent（~/Library/LaunchAgents 的
// ProgramArguments），Windows = 注册表 Run 键（`"exe" --hidden`），由
// tauri-plugin-autostart 提供。
//
// --hidden 后台启动（2026-11-05 collector_238ef806）：登录拉起走托盘后台
// （主窗不弹，通知照收）。启动参数由 Rust builder 配置（JS 的 enable() 无
// 参——v2 API 形态），但 isEnabled() 只查登录项**存在**不比对参数：2026-11-05
// 之前注册的存量登录项不带 --hidden，靠 ARGV 标记检测后 disable+enable 重注
// 册一次带上（标记 = 注册时的参数形态版本，每次改启动参数语义就 bump）。
import { isDesktop } from "@/lib/platform";

const KEY = "collector:autoStart";
/** 注册参数形态版本（重注册检测用，改启动参数语义时 bump）。 */
const ARGV_KEY = "collector:autoStartArgV";
const ARGV_VER = "1"; // 1 = 带 --hidden（托盘后台启动）

/** 偏好读取：缺省 = 开（默认开启），"0" = 用户显式关闭。 */
export const autoStartPref = () => localStorage.getItem(KEY) !== "0";

/** 偏好写入：开 = 删键回到默认态，关 = 落 "0"。 */
export const setAutoStartPref = (on: boolean) => {
  if (on) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, "0");
};

/** 主窗挂载时把偏好同步到系统登录项（默认开启的落地点）：偏好开 → 未注册
 *  则注册；已注册但参数形态旧（存量无 --hidden 登录项）→ 重注册一次带上。
 *  偏好关 → 不动（关闭已在开关翻转时处理）。仅生产构建——dev 二进制在
 *  target/debug 下，注册到登录项会在 clean 后变死链、还会登录双开。 */
export async function ensureAutoStart(): Promise<void> {
  if (!isDesktop || import.meta.env.DEV || !autoStartPref()) return;
  try {
    const { isEnabled } = await import("@tauri-apps/plugin-autostart");
    if (!(await isEnabled())) {
      await setAutoStart(true);
    } else if (localStorage.getItem(ARGV_KEY) !== ARGV_VER) {
      // 存量登录项参数旧：重注册（先删后建，新登录项带上 --hidden）
      await setAutoStart(false);
      await setAutoStart(true);
    }
  } catch {
    // 非 Tauri 环境或插件命令失败：静默（设置面板的开关翻转有可见反馈兜底）
  }
}

/** 登录项注册/注销单点（设置开关翻转与 ensureAutoStart 共用）：enable 的启
 *  动参数由 Rust builder 注入（带 --hidden，JS enable() 无参——v2 API），
 *  注册成功后写参数形态标记（下次挂载据此跳过多余重注册）；注销顺带清标
 *  记（下次开启走全新注册路径）。 */
export async function setAutoStart(on: boolean): Promise<void> {
  const { enable, disable } = await import("@tauri-apps/plugin-autostart");
  await (on ? enable() : disable());
  if (on) localStorage.setItem(ARGV_KEY, ARGV_VER);
  else localStorage.removeItem(ARGV_KEY);
}
