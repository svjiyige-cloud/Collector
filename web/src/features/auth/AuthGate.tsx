// 进入形态：无登录态时全屏登录门（邮箱验证码两步，验证通过才进主界面）；
// 顶栏 🔑 = 退出（清登录态回登录门）。全端统一（桌面也平台登录——root key
// 只留在 MCP/运维侧，2026-10-25 多用户切换，替代旧 TokenGate 密码门）。
// 表单本体 2026-10-27 抽至 auth-form.tsx（logo 菜单「添加账户」弹窗共用
// 同一套状态机/键盘纪律/端点策略），本文件只剩全屏壳 + logo 标题区。
import { isMacMain } from "@/lib/platform";
import { dragZoneMouseDown } from "@/lib/drag-zone";
import { CollectorLogo } from "@/components/collector-logo";
import { AuthForm } from "./auth-form";

export function AuthGate({ onPass }: { onPass: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6">
      {isMacMain && <div aria-hidden data-drag-zone onMouseDown={dragZoneMouseDown} className="fixed inset-x-0 top-0 h-10" />}
      <AuthForm
        className="collector-auth max-w-sm rounded-2xl border bg-card p-7 shadow-sm sm:p-9 [&_input]:h-11 [&_input]:rounded-xl [&_button[type=submit]]:h-11 [&_button[type=submit]]:rounded-xl"
        header={
          <>
            <CollectorLogo className="size-13" />
            <h1 className="text-2xl font-semibold tracking-tight">Collector</h1>
          </>
        }
        onPass={() => onPass()}
      />
    </div>
  );
}
