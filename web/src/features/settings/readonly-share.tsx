// ─── 设置 · 只读分享（2026-11-20）───
// 生成临时授权码（默认 24h，可调 1h/72h/168h），对方用授权码登录后以
// **只读身份**查看本库（写只落对方本机草稿）；有效码列表 + 撤销 + 一键复制
// 切换链接（#/switch?code=…，域名沿用落地页口径 SITE_URL）。
// 契约与 API 见 lib/share-auth；只读身份自己不可再分享（入口隐藏）。
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { useAuthState } from "@/lib/platform-auth";
import { useT } from "@/i18n";
import {
	createShareCode,
	listShareCodes,
	revokeShareCode,
	type ShareCode,
} from "@/lib/share-auth";
import { switchLinkOf } from "@/lib/share-link";

const TTL_CHOICES = [1, 24, 72, 168] as const;

export function ReadonlyShareSetting() {
	const { t, locale } = useT();
	const signedIn = !!useAuthState();
	const [ttl, setTtl] = useState<number>(24);
	const [codes, setCodes] = useState<ShareCode[] | null>(null);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);

	const load = useCallback(async () => {
		try {
			setCodes(await listShareCodes());
			setErr(null);
		} catch (e) {
			setErr(e instanceof Error ? e.message : String(e));
		}
	}, []);

	useEffect(() => {
		if (signedIn) void load();
	}, [load, signedIn]);

	const generate = async () => {
		if (busy) return;
		setBusy(true);
		setErr(null);
		try {
			const c = await createShareCode(ttl);
			toast.success(t("share.settings.created"));
			// 生成后直接给复制链接（最常用下一步）
			void copyLink(c.code);
			await load();
		} catch (e) {
			setErr(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(false);
		}
	};

	const copyLink = async (code: string) => {
		try {
			await navigator.clipboard.writeText(switchLinkOf(code));
			toast.success(t("share.settings.copied"));
		} catch {
			toast.error(t("share.settings.copyFail"));
		}
	};

	const revoke = async (code: string) => {
		const ok = await confirmDialog({
			title: t("share.settings.revokeTitle"),
			description: t("share.settings.revokeDesc"),
			confirmText: t("share.settings.revoke"),
			cancelText: t("share.cancel"),
			destructive: true,
		});
		if (!ok) return;
		try {
			await revokeShareCode(code);
			toast.success(t("share.settings.revoked"));
			await load();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : String(e));
		}
	};

	const fmt = (ms: number) =>
		ms
			? new Date(ms).toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
					month: "numeric",
					day: "numeric",
					hour: "2-digit",
					minute: "2-digit",
				})
			: "—";

	return (
		<div className="share-settings">
			<p className="text-muted-foreground">{t("share.settings.hint")}</p>
			<div className="share-controls">
				<fieldset>
					<legend>{t("share.settings.ttl")}</legend>
					<div id="share-ttl" className="settings-segment">
						{TTL_CHOICES.map(h => (
							<label key={h}>
								<input type="radio" name="share-ttl" className="sr-only" value={h}
									checked={ttl === h} onChange={() => setTtl(h)} />
								<span>{h === 1 ? t("share.settings.hour") : h === 24 ? t("share.settings.day") :
									t("share.settings.days", { n: String(h / 24) })}</span>
							</label>
						))}
					</div>
				</fieldset>
				<Button className="share-create" disabled={!signedIn || busy} onClick={() => void generate()}>
					{busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
					{t("share.settings.generate")}
				</Button>
			</div>
			{!signedIn && <p className="share-signin text-muted-foreground">{t("share.settings.signIn")}</p>}
			{signedIn && err && <p role="alert" className="text-xs text-destructive">{err}</p>}
			{signedIn && (codes !== null || !err) && <div className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-muted-foreground">
					{t("share.settings.active")}
				</span>
				{codes === null ? (
					<div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
						<Loader2 className="size-3.5 animate-spin" />
						{t("share.settings.loading")}
					</div>
				) : codes.length === 0 ? (
					<p className="py-1 text-xs text-muted-foreground">{t("share.settings.empty")}</p>
				) : (
					codes.map((c) => (
						<div
							key={c.code}
							className="flex items-center gap-2 rounded-lg border border-border/60 px-2.5 py-2"
						>
							<span className="min-w-0 flex-1">
								<span className="block font-mono text-sm tracking-wider">{c.code}</span>
								<span className="block text-xs text-muted-foreground">
									{t("share.settings.expiresAt", { time: fmt(c.expiresAt) })}
								</span>
							</span>
							<Button
								variant="ghost"
								size="sm"
								className="shrink-0"
								title={t("share.settings.copyLink")}
								onClick={() => void copyLink(c.code)}
							>
								<Copy className="size-3.5" />
								<span className="ml-1 hidden sm:inline">{t("share.settings.copyLink")}</span>
							</Button>
							<Button
								variant="ghost"
								size="sm"
								className="shrink-0 text-destructive"
								title={t("share.settings.revoke")}
								onClick={() => void revoke(c.code)}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					))
				)}
			</div>}
		</div>
	);
}
