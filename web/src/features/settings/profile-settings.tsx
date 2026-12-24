// ─── 个人资料（2026-10-25 collector_e362ae46 用户资料体系）───
// 账户级资料（平台栈 platform_accounts）：username（英文、@提及生效、全
// 平台唯一）/ 显示名 / 头像（COS 上传）/ 常用语言（@发送自动翻译目标）。
// 读写走平台 API（lib/platform-auth 的 updateProfile/refreshProfile）——
// 保存即焐热本地 auth（品牌个性化 TopBar 即时跟随）。
// 2026-10-25 collector_aea4db5b 视觉重做：头像升为头部主角（大圆头像 +
// 悬停相机入口 + 上传 spinner 蒙层），表单行窄屏纵排全宽、宽屏「label +
// hint 左、控件右」，常用语言换分段控件（同「链接点击」配方）。
// 2026-10-26 collector_8f767329「不要手动点保存」：保存按钮退役——视图
// 卸载（返回目录/切分组/关弹窗）即自动保存 username/name 的未存改动
//（draftRef 镜像最新输入，cleanup 闭包抓不到首渲染后的值）；头像/语言
// 本就即时保存。Enter 保存保留（键盘流）。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { apiErrorText, currentLocale, subscribeLocale, tCurrent, useApiErrorText, useT } from "@/i18n";
import { getStoredLocale } from "@unified-service/i18n";
import { saveLanguage, loadAuth, updateProfile, useAuthState } from "@/lib/platform-auth";
import { invalidateMentionTargets } from "@/lib/quick-mention";
import { fetchMembersData } from "@/features/items/share";
import { uploadAvatar } from "@/lib/avatar";

const USERNAME_RE = /^[a-z][a-z0-9-]{2,31}$/;

/** 表单行：宽屏「label+hint 左、控件右」；窄屏纵排，控件全宽。 */
function Field({
	label,
	hint,
	children,
}: {
	label: string;
	hint?: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
			<div className="flex min-w-0 flex-col gap-1">
				<span className="text-sm font-medium leading-6">{label}</span>
				{hint && <p className="text-xs leading-4 text-muted-foreground">{hint}</p>}
			</div>
			{children}
		</div>
	);
}

const inputCls =
	"h-8 min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

export function ProfileSetting() {
	const auth = useAuthState();
	const { t } = useT();
	const errText = useApiErrorText();
	const [username, setUsername] = useState(auth?.username ?? "");
	const [name, setName] = useState(auth?.name ?? "");
	// 语言三态（2026-10-25 i18n 分片 C）：「跟随系统」= null。检测链账号 lang
	// 优先于本机 localStorage，故账号有值时以账号为准；未登录只写本机。
	const localLang = useSyncExternalStore(subscribeLocale, getStoredLocale, getStoredLocale);
	const [langBusy, setLangBusy] = useState(false);
	// busy 拆分（2026-10-25 collector_56ea10ca 实锤「保存用户名转的是头像
	// 按钮的圈」）：头像事务（上传/移除）与资料保存（用户名/显示名/语言）
	// 各自独立——单 busy 会让任意一处进行中把另一处的按钮也拖进 Loading。
	const [avatarBusy, setAvatarBusy] = useState(false);
	const [saveBusy, setSaveBusy] = useState(false);
	const fileRef = useRef<HTMLInputElement>(null);
	const avatarUrl = auth?.avatarUrl ?? null;
	const normLang = (v: string | null | undefined) => (v === "zh" || v === "en" ? v : null);
	const chosenLang = normLang(auth?.lang) ?? normLang(localLang);
	// 头部主名（显示名 → 用户名 → 邮箱前缀）与次行（@用户名 · 邮箱）
	const primary =
		name || username || auth?.email.split("@")[0] || t("settings.profile.unnamed");
	const secondary = [username ? `@${username}` : null, auth?.email]
		.filter(Boolean)
		.join(" · ");

	/** 执行体（无守卫——头像链路在自己的 avatarBusy 事务内复用）。 */
	const doSave = async (patch: Parameters<typeof updateProfile>[0], ok: string) => {
		try {
			await updateProfile(patch);
			toast.success(ok);
		} catch (e) {
			toast.error(errText(e));
		}
	};
	const save = async (patch: Parameters<typeof updateProfile>[0], ok: string) => {
		if (saveBusy) return;
		setSaveBusy(true);
		try {
			await doSave(patch, ok);
		} finally {
			setSaveBusy(false);
		}
	};
	/** 头像事务（移除头像走它；上传在 file input onChange 内联同款）。 */
	const removeAvatar = async () => {
		if (avatarBusy) return;
		setAvatarBusy(true);
		try {
			await doSave({ avatarUrl: null }, t("settings.profile.avatarRemoved"));
		} finally {
			setAvatarBusy(false);
		}
	};
	/** 语言切换：本机总线即时生效（全窗跟随），登录态同步云端账户语言。 */
	const chooseLang = async (v: "zh" | "en" | null) => {
		if (langBusy || v === chosenLang) return;
		setLangBusy(true);
		try {
			await saveLanguage(v);
			toast.success(tCurrent(auth && !auth.readonly ? "settings.profile.langSaved" : "settings.profile.langLocal"));
		} catch (e) {
			toast.error(apiErrorText(currentLocale(), e));
		} finally {
			setLangBusy(false);
		}
	};

	// 关闭即保存（2026-10-26 collector_8f767329）：draftRef 镜像最新输入
	//（cleanup 闭包抓的是首渲染的 state，必须走 ref）；toast 文案用 tCurrent
	//（cleanup 里的 t 也是旧引用，语言在本视图切过会用旧语言文案）。
	const draftRef = useRef({ username, name });
	draftRef.current = { username, name };
	useEffect(
		() => () => {
			const a = loadAuth();
			if (!a) return;
			const { username: u, name: n } = draftRef.current;
			if (u !== (a.username ?? "")) {
				if (USERNAME_RE.test(u))
					void updateProfile({ username: u })
						.then(() => {
							toast.success(tCurrent("settings.profile.usernameSaved"));
							// username 是 @提及/发送 token（2026-10-28 @ 即发送）：改完即
							// 刷成员镜像（任何端 @ 这个新 username 立即可高亮可发送——
							// 修「刚设完 username 测 @ 不高亮」的镜像惰性时滞）
							invalidateMentionTargets();
							void fetchMembersData(true).catch(() => {});
						})
						.catch((e) => toast.error(apiErrorText(currentLocale(), e)));
				else toast.error(tCurrent("settings.profile.usernameInvalid"));
			}
			if (n !== (a.name ?? "")) {
				void updateProfile({ name: n })
					.then(() => {
						toast.success(tCurrent("settings.profile.nameSaved"));
						// 展示名是 @ 建议 chip 的主文本（2026-10-28 collector_352e5a51
						// 「头像 + 展示名」）——改完即刷成员镜像（同 username 分支的
						// 时滞修复，@ 提示里旧显示名即时换新）
						invalidateMentionTargets();
						void fetchMembersData(true).catch(() => {});
					})
					.catch((e) => toast.error(apiErrorText(currentLocale(), e)));
			}
		},
		[]
	);

	return (
		<div className="flex flex-col gap-6">
			{/* 头部主角：大圆头像（点头像或按钮换图）+ 身份 + 动作——窄屏居中、宽屏横排 */}
			<div className="flex flex-col gap-2">
				<div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-card/60 p-5 text-center sm:flex-row sm:gap-5 sm:p-6 sm:text-left">
					<button
						type="button"
						aria-label={t("settings.profile.avatarChange")}
						disabled={avatarBusy}
						onClick={() => fileRef.current?.click()}
						className="group relative size-20 shrink-0 rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed sm:size-24"
					>
						{avatarUrl ? (
							// eslint-disable-next-line @next/next/no-img-element
							<img
								src={avatarUrl}
								alt={t("settings.profile.avatarAlt")}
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
					<div className="flex min-w-0 flex-1 flex-col items-center gap-0.5 sm:items-start">
						<span className="max-w-full truncate text-lg font-semibold tracking-tight">
							{primary}
						</span>
						<span className="max-w-full truncate text-xs text-muted-foreground">
							{secondary}
						</span>
					</div>
					<div className="flex shrink-0 items-center gap-1.5 sm:ml-auto">
						<Button
							variant="outline"
							size="sm"
							disabled={avatarBusy}
							onClick={() => fileRef.current?.click()}
						>
							{avatarBusy ? (
								<Loader2 className="size-3.5 animate-spin" />
							) : (
								<Camera className="size-3.5" />
							)}
							{t("settings.profile.avatarChange")}
						</Button>
						{avatarUrl && (
							<Button
								variant="ghost"
								size="sm"
								className="text-muted-foreground"
								disabled={avatarBusy}
								onClick={() => void removeAvatar()}
							>
								{t("settings.profile.avatarRemove")}
							</Button>
						)}
					</div>
				</div>
				<p className="text-xs leading-4 text-muted-foreground">
					{t("settings.profile.avatarHint")}
				</p>
				<input
					ref={fileRef}
					type="file"
					accept="image/*"
					className="hidden"
					onChange={(e) => {
						const f = e.target.files?.[0];
						e.target.value = "";
						if (!f || !auth?.uid) return;
						// 压缩+COS 上传抽公共 lib/avatar（2026-10-28 与首登完善资料
						// 弹窗共用，两处同一条链路）
						setAvatarBusy(true);
						void (async () => {
							try {
								const url = await uploadAvatar(auth.uid, f, t("settings.profile.imgFail"));
								await doSave({ avatarUrl: url }, t("settings.profile.avatarUpdated"));
							} catch (e) {
								toast.error(errText(e));
							} finally {
								setAvatarBusy(false);
							}
						})();
					}}
				/>
			</div>
			<div className="flex flex-col gap-5">
				<Field
					label={t("settings.profile.username")}
					hint={t("settings.profile.usernameHint")}
				>
					<input
						className={cn(inputCls, "w-full")}
						value={username}
						placeholder={auth?.email.split("@")[0] ?? t("settings.profile.usernamePlaceholder")}
						onChange={(e) => setUsername(e.target.value.toLowerCase())}
						onKeyDown={(e) => {
							if (e.key === "Enter" && USERNAME_RE.test(username))
								void save({ username }, t("settings.profile.usernameSaved"));
						}}
					/>
				</Field>
				<Field label={t("settings.profile.name")} hint={t("settings.profile.nameHint")}>
					<input
						className={cn(inputCls, "w-full")}
						value={name}
						placeholder={auth?.email.split("@")[0] ?? ""}
						onChange={(e) => setName(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") void save({ name }, t("settings.profile.nameSaved"));
						}}
					/>
				</Field>
				{/* 语言 Language（2026-10-25 i18n 分片 C）：界面 + 邮件 + @发送
				    翻译目标三合一；跟随系统 / 中文 / English 三态即时生效 */}
				<Field label={t("settings.profile.lang")} hint={t("settings.profile.langHint")}>
					<div className="flex w-full rounded-lg border border-border bg-card/80 p-0.5 shadow-sm sm:w-fit">
						{(
							[
								[null, t("settings.profile.langSystem")],
								["zh", t("settings.profile.langZh")],
								["en", t("settings.profile.langEn")],
							] as const
						).map(([v, label]) => (
							<button
								key={String(v)}
								type="button"
								aria-pressed={chosenLang === v}
								disabled={langBusy}
								onClick={() => void chooseLang(v)}
								className={cn(
									"flex flex-1 items-center justify-center rounded-md px-4 py-1.5 text-sm transition-colors sm:flex-none",
									chosenLang === v
										? "bg-muted font-medium text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground"
								)}
							>
								{label}
							</button>
						))}
					</div>
				</Field>
			</div>
		</div>
	);
}
