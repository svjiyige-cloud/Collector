// ─── admin 代理会话横幅（2026-11-08 调试入口）───
// 本窗以成员身份跑（#imp= 注入，lib/impersonation.ts）时常驻顶部明示：
// 谁的身份 · 剩余分钟 · 退出。非代理窗零渲染。倒计时每 30s 刷新一次；
// 票过期（授权窗尽）自动退出重载回登录门。
import { useEffect, useState } from "react";
import { UserCog } from "lucide-react";
import { useT } from "@/i18n";
import { exitImpersonation, impersonationOf } from "@/lib/impersonation";

export function ImpBanner() {
	const { t } = useT();
	const [imp, setImp] = useState(() => impersonationOf());

	useEffect(() => {
		if (!impersonationOf()) return;
		const id = window.setInterval(() => {
			const cur = impersonationOf();
			if (!cur) {
				// 授权窗尽：整页重载回登录门（代理票已失效，停留只会满屏 401）
				exitImpersonation();
				return;
			}
			setImp(cur);
		}, 30_000);
		return () => window.clearInterval(id);
	}, []);

	if (!imp) return null;
	const leftMin = Math.max(0, Math.ceil((imp.until - Date.now()) / 60000));
	return (
		<div className="animate-section-in flex shrink-0 items-center gap-2 border-b border-violet-500/30 bg-violet-500/10 px-4 py-1.5 text-xs text-violet-700 dark:text-violet-300">
			<UserCog className="size-3.5 shrink-0" />
			<span className="min-w-0 flex-1 truncate">
				{t("imp.banner", { email: imp.email, v: String(leftMin) })}
			</span>
			<button
				type="button"
				onClick={exitImpersonation}
				className="shrink-0 rounded-full border border-violet-500/40 px-2 py-0.5 font-medium transition-colors hover:bg-violet-500/15"
			>
				{t("imp.exit")}
			</button>
		</div>
	);
}
