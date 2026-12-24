// ─── 远程调试区（2026-11-07 用户定案「留个 admin 调试入口」；2026-11-08
//     澄清定案：调试 = admin 在自己 Mac 上以成员身份直登一个 Collector
//     实例亲自操作，授权流 = 点横幅 chip 卡内确认）───
// 双面组件：
//  - 成员面（所有人）：收到请求时显示原因 + 同意（30 分钟）/拒绝；已授权
//    显示剩余时间并可随时收回（横幅通知里的「同意调试」chip 是同一动作的
//    便捷入口——notice-actions 的 debug-grant）。
//  - admin 面（team 主）：选成员 + 发调试请求；成员同意后「以他的身份打开
//    新窗口」——拿短期平台票（≤30 分钟）开 #imp= 新窗（桌面 Rust 开窗 /
//    web 新标签页），新窗内以成员身份跑完整 Collector（数据/偏好/票缓存
//    全沙箱隔离，见 lib/impersonation.ts）。
import { useCallback, useEffect, useMemo, useState } from "react";
import { ShieldCheck, ShieldAlert, UserCog } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@unified-service/ui/components/select";
import { Button } from "@unified-service/ui/components/button";
import { isAdmin, myUid } from "@/lib/platform-auth";
import { isDesktop } from "@/lib/platform";
import {
	fetchDebugState,
	fetchImpersonation,
	postDebugGrant,
	postDebugRequest,
	type PvDebugState,
} from "@/lib/pv-agent";
import { fetchMembers, memberName, type MemberRow } from "@/features/items/share";

/** 拿成员短期票开代理窗（桌面 Rust / web 新标签页；URL hash 注入）。
 *  旧桌面 App 无 open_imp_window command（invoke 同步报 not found）→ 回落
 *  浏览器窗口打开（功能等价，体验降级；下版桌面打包后原生窗生效）。 */
async function openImpWindow(token: string): Promise<void> {
	const url = `${location.origin}/#imp=${encodeURIComponent(token)}`;
	if (isDesktop) {
		try {
			const { invoke } = await import("@tauri-apps/api/core");
			await invoke("open_imp_window", { url });
			return;
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			if (!/not found|no such|unknown command/i.test(msg)) throw e;
			// 旧 App：command 缺失——回落浏览器
		}
	}
	window.open(url, "_blank", "noopener");
}

export function PvDebugPanel() {
	const { t } = useT();
	const admin = isAdmin();
	const [state, setState] = useState<PvDebugState | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(async () => {
		try {
			setState(await fetchDebugState());
		} catch {
			// 静默（设置页非关键面；下次进入重拉）
		}
	}, []);
	useEffect(() => {
		void load();
	}, [load]);

	const act = async (action: "grant" | "deny" | "revoke") => {
		if (busy) return;
		setBusy(true);
		try {
			await postDebugGrant(action);
			toast.success(t("settings.pvAgent.debugDone"));
			await load();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.debugFail"));
		} finally {
			setBusy(false);
		}
	};

	const req = state?.req;
	const pending = req?.status === "pending";
	const granted = !!state?.granted;
	const leftMin = state?.grant?.until
		? Math.max(0, Math.ceil((state.grant.until - Date.now()) / 60000))
		: 0;

	return (
		<section className="flex flex-col gap-2">
			<h3 className="mb-0 text-sm font-medium">{t("settings.pvAgent.debugTitle")}</h3>
			<p className="text-xs text-muted-foreground">{t("settings.pvAgent.debugHint")}</p>

			{pending && (
				<div className="animate-section-in flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2.5">
					<div className="flex items-start gap-2 text-sm">
						<ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
						<div className="min-w-0 flex-1">
							<div className="font-medium">{t("settings.pvAgent.debugReqPending")}</div>
							<p className="mt-1 text-xs text-muted-foreground">{req?.reason}</p>
						</div>
					</div>
					<div className="flex justify-end gap-2">
						<Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void act("deny")}>
							{t("settings.pvAgent.debugDeny")}
						</Button>
						<Button type="button" size="sm" disabled={busy} onClick={() => void act("grant")}>
							{t("settings.pvAgent.debugGrant")}
						</Button>
					</div>
				</div>
			)}

			{granted && (
				<div className="animate-section-in flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-2.5 text-sm">
					<ShieldCheck className="size-4 shrink-0 text-emerald-500" />
					<span className="min-w-0 flex-1">
						{t("settings.pvAgent.debugGranted")}
						<span className="text-muted-foreground">
							{" · "}
							{t("settings.pvAgent.debugLeft", { v: String(leftMin) })}
						</span>
					</span>
					<Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void act("revoke")}>
						{t("settings.pvAgent.debugRevoke")}
					</Button>
				</div>
			)}

			{!pending && !granted && (
				<p className="text-xs text-muted-foreground/70">{t("settings.pvAgent.debugIdle")}</p>
			)}

			{admin && <AdminDebugFace />}
		</section>
	);
}

/** admin 面：发起请求 + 授权后开代理窗。 */
function AdminDebugFace() {
	const { t } = useT();
	const [members, setMembers] = useState<MemberRow[] | null>(null);
	const [target, setTarget] = useState("");
	const [reason, setReason] = useState("");
	const [busy, setBusy] = useState(false);
	const me = myUid();

	useEffect(() => {
		void fetchMembers()
			.then((ms) => setMembers(ms.filter((m) => m.account_id !== me)))
			.catch(() => setMembers([]));
	}, [me]);

	const choice = useMemo(
		() => members?.find((m) => m.account_id === target) ?? null,
		[members, target]
	);

	const request = async () => {
		if (busy || !target) return;
		setBusy(true);
		try {
			await postDebugRequest(target, reason.trim() || t("settings.pvAgent.debugDefaultReason"));
			toast.success(t("settings.pvAgent.debugReqSent"));
			setReason("");
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.debugFail"));
		} finally {
			setBusy(false);
		}
	};

	const open = async () => {
		if (busy || !target) return;
		setBusy(true);
		try {
			const r = await fetchImpersonation(target);
			if (!r.platformToken) throw new Error(t("settings.pvAgent.debugNotGranted"));
			await openImpWindow(r.platformToken);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.debugFail"));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="mt-1 flex flex-col gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2.5">
			<div className="flex items-center gap-1.5 text-xs font-medium text-foreground/80">
				<UserCog className="size-3.5" />
				{t("settings.pvAgent.debugAdminTitle")}
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<Select value={target} onValueChange={value => setTarget(value ?? "")}>
					<SelectTrigger size="sm" className="min-w-32 max-w-full rounded-lg" aria-label={t("settings.pvAgent.debugPickMember")}>
						<SelectValue className="truncate">{choice ? memberName(choice) : t("settings.pvAgent.debugPickMember")}</SelectValue>
					</SelectTrigger>
					<SelectContent className="rounded-xl p-1" alignItemWithTrigger={false}>
						<SelectItem value="" className="rounded-lg">{t("settings.pvAgent.debugPickMember")}</SelectItem>
						{(members ?? []).map(m => (
							<SelectItem key={m.account_id} value={m.account_id} className="rounded-lg">{memberName(m)}</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button type="button" size="sm" variant="secondary" disabled={!target || busy} onClick={() => void request()}>
					{t("settings.pvAgent.debugRequestBtn")}
				</Button>
				<Button type="button" size="sm" disabled={!target || busy} onClick={() => void open()}>
					{t("settings.pvAgent.debugOpenAs")}
				</Button>
			</div>
			<input
				value={reason}
				onChange={(e) => setReason(e.target.value)}
				placeholder={t("settings.pvAgent.debugReasonPh")}
				className="h-8 w-full rounded-md border border-border bg-transparent px-2 text-xs outline-none focus-visible:border-ring"
			/>
			{choice && (
				<p className="text-[11px] text-muted-foreground">{t("settings.pvAgent.debugAdminHint")}</p>
			)}
		</div>
	);
}
