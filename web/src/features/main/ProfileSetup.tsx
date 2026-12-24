// ─── 首登资料设置弹窗（2026-10-26 collector_b620918c）───
// 新成员（或从未设置过资料的账户）首次邮箱登录进来后弹一次：设置头像
//（2026-10-28 collector_ed5191da：点头像选图即传即存——COS 直传 +
// updateProfile({avatarUrl})，与设置页共用 lib/avatar 链路，@提及/成员
// 列表/TopBar 全端跟随）、用户名与显示名（管理员邀请时指定的预设用户名已
// 在服务端写进账户 username——预填且可改）、确认登录邮箱（只读——改登录
// 邮箱牵涉新邮箱所有权验证，v1 不做）。
// 完成 → updateProfile({setupDone:true}) 打 profile_setup_at → 不再弹；
// 「稍后再说」= 会话门闩烧毁（本会话不再弹），下次冷启动再弹（温和坚持，
// 给 username 冲突/断网留逃生口——对齐 onboarding 的防死锁感）。
//
// 判定纪律（对齐 Onboarding「settings 已返回才判定」）：profileAt（资料已
// 从服务端拉到）之前不判定——区分「新账户」与「没拉到」，离线冷启动不误弹。
// 判定源是 profileSetupAt 而非「username 为空」：接受邀请被写入 preset
// username 的账户照样弹（preset 是管理员给的默认值，成员确认过才算设置完）。
//
// 弹窗单显：与 UpdateDialog / Onboarding 互斥——updOpen 先开则等；本弹窗
// 开着则压住 onboarding（Main 接线传 profileSetupOpen 门控）——需求定序
// 「设置好后，再弹新人指引」由这层互斥保证。
import { useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Input } from "@unified-service/ui/components/input";
import { cn } from "@unified-service/ui/lib/utils";
import { useApiErrorText, useT } from "@/i18n";
import { updateProfile, useAuthState } from "@/lib/platform-auth";
import { uploadAvatar } from "@/lib/avatar";

const USERNAME_RE = /^[a-z][a-z0-9-]{2,31}$/;

/** 挂 Main：资料已拉到且无完成标记 → 弹一次。updOpen = 更新弹窗先开着（等）。 */
export function useProfileSetup(updOpen: boolean) {
	const auth = useAuthState();
	const [open, setOpen] = useState(false);
	const shownRef = useRef(false);
	useEffect(() => {
		if (open || shownRef.current || updOpen) return; // 单显：更新弹窗优先
		if (!auth || auth.profileAt == null) return; // 资料未拉到：连上再判定
		// 只有「显式 null」才弹：数字=已设置过（含存量回填的老账户）；
		// undefined=服务端新列未部署（键不存在）——不弹（部署顺序解耦，前端
		// 先上不会全员误弹）
		if (auth.profileSetupAt !== null) return;
		shownRef.current = true;
		const t = setTimeout(() => setOpen(true), 600); // 等首屏稳定再进
		return () => clearTimeout(t);
	}, [auth, updOpen, open]);
	const setup = open ? (
		<ProfileSetupDialog onClose={() => setOpen(false)} />
	) : null;
	return { profileSetupOpen: open, profileSetup: setup };
}

const inputCls =
	"h-8 min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

/** 导出供组件级渲染验证（页面内动态 import + createRoot）；运行时唯一消费
 *  方是 useProfileSetup 的条件渲染。 */
export function ProfileSetupDialog({ onClose }: { onClose: () => void }) {
	const { t } = useT();
	const errText = useApiErrorText();
	const auth = useAuthState();
	const emailPrefix = auth?.email.split("@")[0] ?? "";
	// 用户名预填链：账户 username（管理员邀请指定的 preset 已由服务端写入）
	// → 邮箱前缀。显示名初始空（preset 不冒充成员自报的显示名）。
	const [username, setUsername] = useState(auth?.username ?? emailPrefix);
	const [name, setName] = useState(auth?.name ?? "");
	const [busy, setBusy] = useState(false);
	// 头像事务独立 busy（2026-10-28 collector_ed5191da「完善资料弹窗要支持
	// 自定义头像」）：选图即传即存（不等 Done），与资料保存互不拖 Loading
	//（同 profile-settings 的 busy 拆分纪律）
	const [avatarBusy, setAvatarBusy] = useState(false);
	const fileRef = useRef<HTMLInputElement>(null);
	const usernameOk = username === "" || USERNAME_RE.test(username);

	const submit = async () => {
		if (busy || !usernameOk) return;
		setBusy(true);
		try {
			await updateProfile({
				...(username ? { username: username.trim().toLowerCase() } : {}),
				name: name.trim() || null,
				setupDone: true,
			});
			toast.success(t("ps.saved"));
			onClose();
		} catch (e) {
			toast.error(errText(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent showCloseButton={false} className="gap-0 overflow-hidden p-0 sm:max-w-sm">
				<DialogTitle className="sr-only">{t("ps.title")}</DialogTitle>
				<div className="p-5 pb-3">
					<h3 className="text-base font-medium text-foreground">{t("ps.title")}</h3>
					<p className="mt-1.5 text-sm leading-6 text-muted-foreground">{t("ps.desc")}</p>
				</div>
				<div className="flex flex-col gap-4 px-5 pb-4">
					{/* 自定义头像（collector_ed5191da）：点头像选图即传即存（COS 直传
					    + updateProfile，lib/avatar 共用链路）；上传后 useAuthState live
					    推新 avatarUrl 即时刷新，Done 只管 username/name/setupDone */}
					<div className="flex justify-center">
						<button
							type="button"
							aria-label={t("ps.avatarChange")}
							disabled={avatarBusy}
							onClick={() => fileRef.current?.click()}
							className="group relative size-20 shrink-0 rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed"
						>
							{auth?.avatarUrl ? (
								// eslint-disable-next-line @next/next/no-img-element
								<img
									src={auth.avatarUrl}
									alt=""
									referrerPolicy="no-referrer"
									className="size-full rounded-full object-cover ring-1 ring-border"
								/>
							) : (
								<span className="flex size-full items-center justify-center rounded-full bg-muted text-xl font-medium text-muted-foreground ring-1 ring-border">
									{auth?.email?.[0]?.toUpperCase() ?? "?"}
								</span>
							)}
							{avatarBusy ? (
								<span className="absolute inset-0 flex items-center justify-center rounded-full bg-background/60">
									<Loader2 className="size-5 animate-spin text-foreground" />
								</span>
							) : (
								<span className="absolute inset-0 flex items-center justify-center rounded-full bg-foreground/45 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
									<Camera className="size-5 text-background" />
								</span>
							)}
						</button>
					</div>
					<input
						ref={fileRef}
						type="file"
						accept="image/*"
						className="hidden"
						onChange={(e) => {
							const f = e.target.files?.[0];
							e.target.value = "";
							if (!f || !auth?.uid) return;
							setAvatarBusy(true);
							void (async () => {
								try {
									const url = await uploadAvatar(auth.uid, f, t("ps.imgFail"));
									await updateProfile({ avatarUrl: url });
									toast.success(t("ps.avatarUpdated"));
								} catch (err) {
									toast.error(errText(err));
								} finally {
									setAvatarBusy(false);
								}
							})();
						}}
					/>
					<label className="flex flex-col gap-1.5">
						<span className="text-sm font-medium leading-5">{t("ps.username")}</span>
						<Input
							value={username}
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							onChange={(e) => setUsername(e.target.value.toLowerCase())}
							className={cn(inputCls, "h-9 w-full", !usernameOk && "border-destructive")}
						/>
						<span className="text-xs leading-4 text-muted-foreground">
							{usernameOk ? t("ps.usernameHint") : t("ps.usernameInvalid")}
						</span>
					</label>
					<label className="flex flex-col gap-1.5">
						<span className="text-sm font-medium leading-5">{t("ps.name")}</span>
						<Input
							value={name}
							placeholder={emailPrefix}
							onChange={(e) => setName(e.target.value)}
							className={cn(inputCls, "h-9 w-full")}
						/>
						<span className="text-xs leading-4 text-muted-foreground">{t("ps.nameHint")}</span>
					</label>
					<div className="flex flex-col gap-1.5">
						<span className="text-sm font-medium leading-5">{t("ps.email")}</span>
						<div className="flex h-9 items-center rounded-md border border-border bg-muted/40 px-2.5 text-sm text-muted-foreground">
							<span className="truncate">{auth?.email}</span>
						</div>
						<span className="text-xs leading-4 text-muted-foreground">{t("ps.emailHint")}</span>
					</div>
				</div>
				<div className="flex items-center justify-end gap-2 px-5 pb-5">
					<Button type="button" variant="ghost" size="sm" onClick={onClose}>
						{t("ps.skip")}
					</Button>
					<Button type="button" size="sm" disabled={busy || !usernameOk} onClick={() => void submit()}>
						{t("ps.done")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
