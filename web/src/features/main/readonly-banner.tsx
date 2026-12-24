// ─── 只读分享身份常驻横幅（2026-11-20）───
// 只读身份（授权码登录）下常驻顶部：说明「只读查看 XX 的收集库——输入仅
// 保存在本机，不影响对方」。票过期（≤24h、不可 refresh）现场提示重新
// 输入授权码（事件交给 TopBar 的账户切换弹窗输码视图）。
// 形态照 ImpBanner：流内顶条、border-b、shrink-0；Auth 订阅跟随切号。
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuthState } from "@/lib/platform-auth";
import { openShareLogin } from "@/lib/share-link";
import { useT } from "@/i18n";

export function ReadonlyBanner() {
	const { t, locale } = useT();
	const auth = useAuthState();
	const [now, setNow] = useState(() => Date.now());
	const readonly = auth?.readonly === true;
	// 过期判定要跟时间走（票是死的，时间在动）
	useEffect(() => {
		if (!readonly) return;
		const id = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(id);
	}, [readonly]);
	if (!auth || !readonly) return null;
	const name = auth.ownerName || auth.name || t("share.someone");
	const expired = auth.tokenExp > 0 && now >= auth.tokenExp;
	const until = auth.tokenExp
		? new Date(auth.tokenExp).toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", {
				hour: "2-digit",
				minute: "2-digit",
			})
		: "";
	return (
		<div className="animate-section-in flex shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300">
			<ShieldCheck className="size-3.5 shrink-0" />
			<span className="min-w-0 flex-1 truncate">
				{expired
					? t("share.banner.expired", { time: until })
					: t("share.banner", { name })}
				{!expired && (
					<span className="ml-1 opacity-80">{t("share.banner.local")}</span>
				)}
			</span>
			{expired && (
				<button
					type="button"
					onClick={openShareLogin}
					className="shrink-0 rounded-full border border-amber-500/40 px-2 py-0.5 font-medium transition-colors hover:bg-amber-500/15"
				>
					{t("share.banner.reenter")}
				</button>
			)}
		</div>
	);
}
