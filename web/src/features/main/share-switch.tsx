// ─── 只读分享深链确认（2026-11-20）───
// `#/switch?code=XXX` / 站内消息卡点击切换链接 → App 壳弹出确认：
// 「以只读身份查看 <库主> 的收集库？你的输入只保存在本机」→ 确认即授权码
// 登录 + 切到只读身份（整页 reload 重建数据连接，与切号同语义）。
// 未登录也能用（share-login 是公开端点）——登录门之上直接弹。
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { useT } from "@/i18n";
import { commitShareLogin, shareLogin, type ShareLoginResult } from "@/lib/share-auth";
import { clearPendingSwitchCode } from "@/lib/share-link";

type Phase =
	| { kind: "loading" }
	| { kind: "confirm"; result: ShareLoginResult }
	| { kind: "error"; message: string };

export function ShareSwitchDialog({
	code,
	onClose,
}: {
	code: string | null;
	onClose: () => void;
}) {
	const { t } = useT();
	const [phase, setPhase] = useState<Phase>({ kind: "loading" });
	const startedRef = useRef<string | null>(null);

	useEffect(() => {
		if (!code) return;
		if (startedRef.current === code) return;
		startedRef.current = code;
		setPhase({ kind: "loading" });
		let dead = false;
		shareLogin(code)
			.then((result) => {
				if (!dead) setPhase({ kind: "confirm", result });
			})
			.catch((e: unknown) => {
				if (!dead)
					setPhase({
						kind: "error",
						message: e instanceof Error ? e.message : String(e),
					});
			});
		return () => {
			dead = true;
		};
	}, [code]);

	const close = () => {
		startedRef.current = null;
		clearPendingSwitchCode();
		onClose();
	};

	return (
		<Dialog open={!!code} onOpenChange={(v) => !v && close()}>
			<DialogContent className="flex max-h-[80svh] flex-col gap-3 sm:w-fit">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-1.5 text-sm">
						<ArrowLeftRight className="size-3.5" />
						{t("share.switch.title")}
					</DialogTitle>
				</DialogHeader>
				{phase.kind === "loading" ? (
					<div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
						<Loader2 className="size-4 animate-spin" />
						{t("share.switch.checking")}
					</div>
				) : phase.kind === "error" ? (
					<>
						<p className="max-w-80 text-sm text-destructive">{phase.message}</p>
						<div className="flex justify-end">
							<Button variant="outline" size="sm" onClick={close}>
								{t("share.close")}
							</Button>
						</div>
					</>
				) : (
					<>
						<div className="flex max-w-80 items-start gap-2.5 py-1">
							<ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
							<div className="flex min-w-0 flex-col gap-1">
								<p className="text-sm">
									{t("share.switch.confirm", { name: phase.result.ownerName })}
								</p>
								<p className="text-xs text-muted-foreground">
									{t("share.readonlyHint")}
								</p>
							</div>
						</div>
						<div className="flex justify-end gap-2">
							<Button variant="outline" size="sm" onClick={close}>
								{t("share.cancel")}
							</Button>
							<Button size="sm" onClick={() => commitShareLogin(phase.result)}>
								{t("share.switch.confirmBtn")}
							</Button>
						</div>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
