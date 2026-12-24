// ─── 团队内批量邀请 / 成员迁移（2026-10-28 多租户契约）───
//
// 与「成员管理」（members-view，只管**当前团队**、单邮箱、走 /invites 邀请链）
// 的分工：这里是**任意团队**的批量通道（POST /me/apps/<appId>/members）——
// 已注册邮箱直接加 membership（= 迁移，默认团队身份不动、不发邮件），未注册
// 走邀请邮件，已是成员幂等跳过。owner/admin 可见（服务端 requireRole 兜底）。
//
// 刻意**不做弹窗**：设置本身已是一层 Dialog，叠第二层违反单显规矩——行内
// 展开（团队面板里点「邀请」在该团队行下方铺开）。
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@unified-service/ui/components/select";
import { useApiErrorText, useT } from "@/i18n";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { uiLang } from "@/lib/platform-auth";
import { inviteMembers, type InviteResult } from "@/lib/platform-teams";

/** 一次提交的邮箱上限（与服务端 MEMBER_BATCH_MAX 同口径）。 */
const MAX_EMAILS = 20;

/** 从自由文本里拆邮箱（逗号/分号/空白/换行都可作分隔，全角逗号也认）。 */
function parseEmails(raw: string): string[] {
	const seen = new Set<string>();
	for (const part of raw.split(/[\s,;，；]+/)) {
		const e = part.trim().toLowerCase();
		if (e) seen.add(e);
	}
	return [...seen];
}

/** 服务端 skip 原因 → i18n 键（未知原因原样显示，别吞掉服务端的解释）。 */
const SKIP_KEY: Record<string, string> = {
	"invalid-email": "settings.team.skipInvalid",
	self: "settings.team.skipSelf",
	"already-member": "settings.team.skipMember",
};

export function TeamInvite({ appId, onClose }: { appId: string; onClose: () => void }) {
	const { t } = useT();
	const errText = useApiErrorText();
	const [raw, setRaw] = useState("");
	const [role, setRole] = useState<"admin" | "collaborator">("collaborator");
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<InviteResult | null>(null);
	const emails = parseEmails(raw);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (busy || emails.length === 0) return;
		if (emails.length > MAX_EMAILS) {
			toast.error(t("settings.team.inviteTooMany", { max: MAX_EMAILS }));
			return;
		}
		setBusy(true);
		try {
			const r = await inviteMembers(appId, emails, { role, lang: uiLang() });
			setResult(r);
			setRaw("");
			// 三态一次说清（0 的项不提，全 0 时说明没有新变化）
			const parts: string[] = [];
			if (r.added.length) parts.push(t("settings.team.inviteAdded", { n: r.added.length }));
			if (r.invited.length)
				parts.push(t("settings.team.inviteInvited", { n: r.invited.length }));
			if (r.skipped.length)
				parts.push(t("settings.team.inviteSkipped", { n: r.skipped.length }));
			toast.success(
				parts.length ? parts.join(" · ") : t("settings.team.inviteNothing")
			);
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setBusy(false);
		}
	};

	const roleItems = [
		{ value: "collaborator", label: t("settings.team.roleCollaborator") },
		{ value: "admin", label: t("settings.team.roleAdmin") },
	] as const;

	return (
		<form
			className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3"
			onSubmit={submit}
		>
			<p className="text-xs text-muted-foreground">{t("settings.team.inviteDesc")}</p>
			<textarea
				value={raw}
				onChange={(e) => setRaw(e.target.value)}
				onKeyDown={(e) => {
					// ⌘/Ctrl+Enter 触发邀请（2026-11-07 collector_4bb3cc56「command+
					// enter 直接触发主动作」）：多行邮箱输入 Enter 是换行，主动作走
					// 组合键；requestSubmit 走 form onSubmit（与点提交按钮同链路，
					// busy/空邮箱守卫在 submit 内与按钮 disabled 同口径）
					if (!isPrimarySubmit(e)) return;
					e.preventDefault();
					e.currentTarget.form?.requestSubmit();
				}}
				placeholder={t("settings.team.invitePlaceholder")}
				disabled={busy}
				rows={3}
				className="w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
			/>
			{/* 移动端（2026-10-28 collector_8ea76d9d）：计数提示独占一行垫在
			 *  操作行上方（order-first + w-full 强制换行），角色+关闭+发送并排；
			 *  sm+ order-none 回 DOM 序 = 原单行布局（Select 左、计数中间 truncate） */}
			<div className="flex flex-wrap items-center gap-2">
				<Select value={role} onValueChange={(v) => v && setRole(v as typeof role)} items={roleItems}>
					<SelectTrigger className="h-8 w-28" aria-label={t("settings.members.roleAria")}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="collaborator">
							{t("settings.team.roleCollaborator")}
						</SelectItem>
						<SelectItem value="admin">{t("settings.team.roleAdmin")}</SelectItem>
					</SelectContent>
				</Select>
				<span className="order-first w-full text-xs text-muted-foreground sm:order-none sm:min-w-0 sm:w-auto sm:flex-1 sm:truncate">
					{emails.length > 0 ? t("settings.team.inviteCount", { n: emails.length }) : ""}
				</span>
				<Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>
					{t("settings.team.inviteClose")}
				</Button>
				<Button
					type="submit"
					size="sm"
					// ⚠️ 定宽（UpdateDialog「两个稍后」同款纪律，2026-11-07
					// collector_20e0037a）：「邀请」→「发送中…」文案变宽会把左侧
					// 按钮推移，WKWebView 残影看着像多出按钮
					className="min-w-16 shrink-0"
					disabled={busy || emails.length === 0}
				>
					{busy ? t("settings.team.inviteSending") : t("settings.team.inviteSend")}
				</Button>
			</div>
			{result && result.skipped.length > 0 && (
				<ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
					{result.skipped.map((s) => (
						<li key={s.email} className="truncate">
							{s.email} — {t(SKIP_KEY[s.reason] ?? "settings.team.skipOther")}
						</li>
					))}
				</ul>
			)}
		</form>
	);
}
