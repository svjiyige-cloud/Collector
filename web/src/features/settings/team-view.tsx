// ─── 团队（= 平台 realtime app）设置块（2026-10-28 多租户）───
// 契约：docs/claude/multi-tenant.md。语义：
// - 团队 = 独立的数据空间（每个 app 一份 DataDO/SQLite），条目/词表/成员/
//   API key 全按团队隔离；默认团队 `unified-collector` 是存量基线。
// - 本块做「看到有哪些团队 + 切过去 + 建一个（创建即切入）+ 改名 + 批量
//   邀请/迁移成员」；切换本身走 lib/app-scope 的 setCurrentApp（冻结写 →
//   弃跨 app 缓存 → 写 collector:app → 广播 + 全页 reload）。
// - 网络层全在 lib/platform-teams（与 team-invite 共用）；平台栈未上线
//   /me/apps 时列表回落 /me 的 memberships（够切换用）——部署顺序解耦。
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, ImagePlus, Loader2, Pencil, Plus, UserPlus, X } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { Input } from "@unified-service/ui/components/input";
import { Label } from "@unified-service/ui/components/label";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { currentAppId, setCurrentApp, writeSwitchNotice } from "@/lib/app-scope";
import { isSuperAdmin, myUid } from "@/lib/platform-auth";
import {
	createTeam,
	fetchTeams,
	readTeamsCache,
	renameTeam,
	setTeamLogo,
	type TeamRow,
} from "@/lib/platform-teams";
import { uploadTeamLogo } from "@/lib/team-logo";
import { useSetting } from "@/lib/settings";
import { SettingCheck } from "./SettingCheck";
import {
	fetchMembersData,
	readMembersCache,
	type MembersData,
} from "@/features/items/share";
import { aliasFirstDisplayName } from "@/features/items/member-aliases";
import { MemberAvatar } from "@/components/member-avatar";
import { useApiErrorText, useT } from "@/i18n";
import { TeamInvite } from "./team-invite";

/** 角色 → i18n key（模块级常量不能调 hook，渲染处翻译；members-view 同款）。 */
const ROLE_LABEL_KEY: Record<string, string> = {
	owner: "settings.team.roleOwner",
	admin: "settings.team.roleAdmin",
	collaborator: "settings.team.roleCollaborator",
};

/** 能邀请成员的平台角色（服务端 requireRole("admin") 兜底）。 */
function canInvite(role: string): boolean {
	return role === "owner" || role === "admin";
}

export function TeamSetting() {
	const { t } = useT();
	const errText = useApiErrorText();
	// 本地优先（2026-10-29 collector_b9554bee「每次都要加载团队？」）：初始即
	// 本地快照秒开，挂载后台刷新覆盖；离线时 fetchTeams 回落快照，没网也能
	// 看到之前的团队列表（api-keys-view / MemberRoster 同款模式）。null（首用
	// 无缓存）才显示加载中。
	const [teams, setTeams] = useState<TeamRow[] | null>(() => readTeamsCache());
	const [busy, setBusy] = useState(false);
	const [name, setName] = useState("");
	/** 正在改名的团队（行内输入；WebView 的 window.prompt 不可靠，不用它）。 */
	const [editing, setEditing] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	/** 正在邀请成员的团队（行内展开，见 team-invite.tsx 头注释）。 */
	const [inviting, setInviting] = useState<string | null>(null);
	// logo 上传：logoTarget 记待上传的 appId（选图目标），logoBusy 记上传中的
	// appId（按钮转圈）。隐藏 file input 单例复用（e.target.value 复位允许重选同文件）。
	const logoInputRef = useRef<HTMLInputElement>(null);
	const logoTarget = useRef<string | null>(null);
	const [logoBusy, setLogoBusy] = useState<string | null>(null);
	// t / errText 每次渲染都是新引用——load 的 useCallback([]) 里读最新值走
	// ref（members-view 同款）。⚠️ 别把 errText 写进 deps：它每次渲染都变，
	// load 随之重建、useEffect 跟着重跑，错误态下会无限重试并刷屏 toast
	//（2026-10-28 dev 实测 70 条「未登录」）。
	const errRef = useRef(errText);
	errRef.current = errText;
	const cur = currentAppId();

	const load = useCallback(async () => {
		try {
			setTeams(await fetchTeams());
		} catch (e) {
			setTeams([]);
			toast.error(errRef.current(e));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	/** 切团队（确认弹窗写明会重载——数据域整体换，提示必须显式）。 */
	const switchTo = async (row: TeamRow) => {
		if (row.appId === cur || busy) return;
		const ok = await confirmDialog({
			title: t("settings.team.switchConfirmTitle", { name: row.name }),
			description: t("settings.team.switchConfirmDesc"),
			confirmText: t("settings.team.switch"),
		});
		if (!ok) return;
		setBusy(true);
		// setCurrentApp 内部冻结写入口 + 清缓存 + reload；成功即本页卸载
		const done = await setCurrentApp(row.appId);
		if (!done) {
			setBusy(false);
			toast.error(t("settings.team.switchFail"));
		}
	};

	/** 新建团队（克隆默认团队的 schema/permissions + 创建者 owner）——建完
	 *  **直接切过去**（用户建团队就是要用它；不切则留在原团队看不见新空间，
	 *  还得再找一次列表）。切换会 reload，提示语先落盘由 App 挂载时弹。 */
	const create = async (e: React.FormEvent) => {
		e.preventDefault();
		const nm = name.trim();
		if (!nm || busy) return;
		setBusy(true);
		try {
			const made = await createTeam(nm);
			setName("");
			writeSwitchNotice([made.appId]);
			if (await setCurrentApp(made.appId)) return; // 成功 = 即将 reload
			await load();
			toast.success(t("settings.team.created", { name: made.displayName || nm }));
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setBusy(false);
		}
	};

	/** 改名（owner only；服务端同样把关）。 */
	const commitRename = async (row: TeamRow) => {
		const nm = draft.trim();
		setEditing(null);
		if (!nm || nm === row.name) return;
		setBusy(true);
		try {
			await renameTeam(row.appId, nm);
			await load();
			toast.success(t("settings.team.renamed"));
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setBusy(false);
		}
	};

	/** 选图上传换 logo（owner only；压缩→文件存储→平台元数据，见 lib/team-logo）。 */
	const pickLogo = (appId: string) => {
		logoTarget.current = appId;
		logoInputRef.current?.click();
	};
	const onLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		const appId = logoTarget.current;
		e.target.value = ""; // 复位：允许再次选同一个文件
		if (!file || !appId || logoBusy) return;
		setLogoBusy(appId);
		try {
			const url = await uploadTeamLogo(file);
			await setTeamLogo(appId, url);
			await load();
			toast.success(t("settings.team.logoDone"));
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setLogoBusy(null);
		}
	};

	/** 移除 logo（回默认首字母块）。 */
	const removeLogo = async (row: TeamRow) => {
		if (logoBusy) return;
		const ok = await confirmDialog({
			title: t("settings.team.logoRemoveTitle"),
			description: t("settings.team.logoRemoveDesc"),
			confirmText: t("settings.team.logoRemove"),
		});
		if (!ok) return;
		setLogoBusy(row.appId);
		try {
			await setTeamLogo(row.appId, null);
			await load();
			toast.success(t("settings.team.logoRemoved"));
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setLogoBusy(null);
		}
	};

	return (
		<div id="set-team" className="flex flex-col gap-3">
			<input
				ref={logoInputRef}
				type="file"
				accept="image/*"
				hidden
				onChange={onLogoFile}
			/>
			<div className="flex flex-col gap-1">
				<Label>{t("settings.team.label")}</Label>
				<p className="text-sm text-muted-foreground">{t("settings.team.desc")}</p>
			</div>
			{teams === null ? (
				<div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
					<Loader2 className="size-4 animate-spin" />
					{t("settings.team.loading")}
				</div>
			) : (
				<ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card/50">
					{teams.map((row) => {
						const active = row.appId === cur;
						return (
							<li key={row.appId} className="flex flex-col">
								{/* 行布局 flex-wrap + 名称区保底宽度（2026-10-29
									    collector_b9554bee「团队名称被挤压」移动端适配）：
									    动作按钮（邀请/改名/logo/切换，最多 5 个）平铺时窄屏
									    会把名称区挤到几十像素；wrap 后窄屏按钮组换到第二行，
									    名称保住可用宽度——编辑表单 zl4GPmdb 同款模式。 */}
								<div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
									{/* 团队图标 = 自定义 logo 或首字母块（2026-10-29
									    collector_4278a0d5——同成员头像审美：身份信号，
									    不用人像图标） */}
									<MemberAvatar
										name={row.name}
										avatarUrl={row.logo}
										className="size-5"
									/>
									{editing === row.appId ? (
										// flex-wrap + 输入 min-w（2026-10-28 collector_8ea76d9d 移动端
										// 适配）：窄屏放不下时保存/取消换到第二行，输入框保住可用宽度
										<form
											className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
											onSubmit={(e) => {
												e.preventDefault();
												void commitRename(row);
											}}
										>
											<Input
												autoFocus
												{...NO_IME_SUGGEST}
												value={draft}
												onChange={(e) => setDraft(e.target.value)}
												maxLength={40}
												className="h-8 min-w-[9rem] flex-1"
											/>
											<Button type="submit" size="sm" variant="outline" className="shrink-0">
												{t("settings.team.renameSave")}
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												className="shrink-0"
												onClick={() => setEditing(null)}
											>
												{t("settings.team.renameCancel")}
											</Button>
										</form>
									) : (
										<>
											{/* 名称区保底宽度（collector_b9554bee 移动端适配）：窄屏
											    与动作按钮组放不下同一行时，名称保住可用宽度。 */}
											<div className="flex min-w-[9rem] flex-1 flex-col">
												<span className="flex items-center gap-1.5 truncate text-sm">
													{row.name}
													{active && <Check className="size-3.5 shrink-0 text-primary" />}
												</span>
												<span className="truncate text-xs text-muted-foreground">
													{row.appId}
													{row.role
														? ` · ${t(ROLE_LABEL_KEY[row.role] ?? "settings.team.roleCollaborator")}`
														: ""}
												</span>
											</div>
											{/* 动作按钮成组（collector_b9554bee）：宽屏靠右一行、
											    窄屏整组换到第二行——不逐个散落换行挤压名称。 */}
											<div className="ml-auto flex shrink-0 items-center gap-1">
												{canInvite(row.role) && (
													<Button
														variant="ghost"
														size="icon"
														className="size-7 shrink-0 text-muted-foreground"
														aria-label={t("settings.team.invite")}
														title={t("settings.team.invite")}
														disabled={busy}
														onClick={() =>
															setInviting(inviting === row.appId ? null : row.appId)
														}
													>
														<UserPlus className="size-3.5" />
													</Button>
												)}
												{row.role === "owner" && (
													<Button
														variant="ghost"
														size="icon"
														className="size-7 shrink-0 text-muted-foreground"
														aria-label={t("settings.team.rename")}
														title={t("settings.team.rename")}
														onClick={() => {
															setEditing(row.appId);
															setDraft(row.name);
														}}
													>
														<Pencil className="size-3.5" />
													</Button>
												)}
												{row.role === "owner" && (
													<Button
														variant="ghost"
														size="icon"
														className="size-7 shrink-0 text-muted-foreground"
														aria-label={t("settings.team.logo")}
														title={t("settings.team.logo")}
														disabled={logoBusy !== null}
														onClick={() => pickLogo(row.appId)}
													>
														{logoBusy === row.appId ? (
															<Loader2 className="size-3.5 animate-spin" />
														) : (
															<ImagePlus className="size-3.5" />
														)}
													</Button>
												)}
												{row.role === "owner" && row.logo && (
													<Button
														variant="ghost"
														size="icon"
														className="size-7 shrink-0 text-muted-foreground"
														aria-label={t("settings.team.logoRemove")}
														title={t("settings.team.logoRemove")}
														disabled={logoBusy !== null}
														onClick={() => void removeLogo(row)}
													>
														<X className="size-3.5" />
													</Button>
												)}
												{active ? (
													<span className="shrink-0 text-xs text-muted-foreground">
														{t("settings.team.current")}
													</span>
												) : (
													<Button
														variant="outline"
														size="sm"
														className="shrink-0"
														disabled={busy}
														onClick={() => void switchTo(row)}
													>
														{t("settings.team.switch")}
													</Button>
												)}
											</div>
										</>
									)}
								</div>
								{inviting === row.appId && (
									<div className="px-3 pb-3">
										<TeamInvite
											appId={row.appId}
											onClose={() => setInviting(null)}
										/>
									</div>
								)}
							</li>
						);
					})}
				</ul>
			)}
			{/* 当前团队成员（collector_b4d122dc：全员可见的只读名单，见 MemberRoster）。
			    superAdmin 不渲染（2026-11-02 collector_7b3fe1be「团队那边不是有成员表了
			    嘛，你又整了一份？」）：超管在团队块正下方就有「成员管理」入口（完整
			    管理面），同屏两份成员表就是冗余——本名单只服务没有管理入口的普通
			    成员（collaborator 视角看团队里有谁）。 */}
			{!isSuperAdmin() && (
				<MemberRoster name={teams?.find((x) => x.appId === cur)?.name ?? null} />
			)}
			{/* 团队共享 Agent 开关（2026-11-03 collector_9ba8eb90）：默认关、owner
			    可开——当前团队在列表里的 role 是 owner/admin 才显示（多租户下逐
			    团队独立开关，共用行 teamAgent 随当前 app 数据域走）。 */}
			{(() => {
				const role = teams?.find((x) => x.appId === cur)?.role;
				return role === "owner" || role === "admin" ? <TeamAgentToggle /> : null;
			})()}
			<form className="flex items-end gap-2" onSubmit={create}>
				<div className="flex min-w-0 flex-1 flex-col gap-1">
					<Label htmlFor="team-new">{t("settings.team.createLabel")}</Label>
					<Input
						id="team-new"
						{...NO_IME_SUGGEST}
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder={t("settings.team.createPlaceholder")}
						maxLength={40}
					/>
				</div>
				<Button type="submit" variant="outline" size="sm" disabled={busy || !name.trim()}>
					<Plus className="size-4" />
					{t("settings.team.create")}
				</Button>
			</form>
			<p className="text-xs text-muted-foreground">{t("settings.team.hint")}</p>
		</div>
	);
}

/** 团队共享 Agent 开关（2026-11-03 collector_9ba8eb90「支持团队内共享
 *  agent，默认叫 team-agent，@ 即可触发；默认关闭，owner 可在设置中开启」）。
 * 共用行 teamAgent（setting-scope 的 SHARED_KEYS / 服务端 sharedRowIdPrefixes
 * 双侧放行——owner 写、全员读）；开后全员 @ 名单出现 team-agent 候选（副
 * 文案「团队共享」），@ 即派活到 gw 公共通道（owner 拓扑本地优先，服务端
 * 按本行放行）。仅当前团队 owner/admin 渲染（调用点 gate，多租户逐团队）。 */
function TeamAgentToggle() {
	const { t } = useT();
	const [on, setOn] = useSetting<boolean>("teamAgent", false);
	return (
		<div id="set-team-agent" className="flex flex-col gap-1">
			<SettingCheck checked={on} onChange={(v) => setOn(v)}>
				{t("settings.team.agentToggle")}
			</SettingCheck>
			<p className="pl-8 text-xs text-muted-foreground">{t("settings.team.agentDesc")}</p>
		</div>
	);
}

/** 当前团队成员名单（2026-10-28 collector_b4d122dc「其他团队成员应该要能
 * 看到自己团队的名称，以及团队内的其他成员」）：**全员可见的只读**展示——
 * 设置的成员管理三级视图是超管专属（SENSITIVE_SUBS 门），普通成员在此看到
 * 当前团队（名称随列表行显示）名下有谁，也是 @提及 名单的可见化。数据面
 * 复用 share.ts 的 fetchMembersData（服务端 GET /apps/:id/members 对
 * collaborator+ 放行——@发送菜单同款权限面，邮箱可见性无新增暴露）；本地
 * 优先同 members-view（首帧读缓存秒开 + 挂载后台刷新覆盖，离线回落快照）。
 * 管理动作（邀请/移除/改名）不在此——仍在超管入口，此处纯看。切团队全页
 * reload（setCurrentApp），挂载即当前团队名单，无需跟 cur 变化。 */
function MemberRoster({ name }: { name: string | null }) {
	const { t } = useT();
	// 本地优先：初始即缓存（秒开），后台刷新覆盖；fetch 会抛 = 从未成功过
	const [data, setData] = useState<MembersData | null>(() => readMembersCache());
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		void fetchMembersData(true)
			.then((d) => {
				setData(d);
				setFailed(false);
			})
			.catch(() => setFailed(true));
	}, []);
	const members = data?.members ?? null;
	const me = myUid();
	return (
		<div id="set-team-roster" className="flex flex-col gap-2">
			<h3 className="text-sm font-medium">
				{name ? t("settings.team.rosterTitleNamed", { name }) : t("settings.team.rosterTitle")}
				{members && members.length > 0 && (
					<span className="ml-1.5 text-xs font-normal text-muted-foreground">
						{t("settings.team.rosterCount", { n: members.length })}
					</span>
				)}
			</h3>
			{members === null ? (
				<p className="text-sm text-muted-foreground">
					{failed ? t("settings.team.rosterFail") : t("settings.team.rosterLoading")}
				</p>
			) : members.length === 0 ? (
				<p className="text-sm text-muted-foreground">{t("settings.team.rosterEmpty")}</p>
			) : (
				<ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card/50">
					{members.map((m) => {
						// 展示名口径同 @ 提示（2026-11-02 collector_801358bb 起
						// 别名优先 aliasFirstDisplayName——认人不认账号形态）
						const dn = aliasFirstDisplayName(m);
						return (
						<li key={m.account_id} className="flex items-center gap-2.5 px-3 py-2">
							<MemberAvatar
								name={dn}
								avatarUrl={m.avatar_url ?? null}
								className="size-7"
							/>
							<div className="min-w-0 flex-1">
								<span className="flex items-center gap-1.5 truncate text-sm">
									{dn}
									{m.account_id === me && (
										<span className="shrink-0 text-xs text-primary">
											{t("settings.team.rosterYou")}
										</span>
									)}
								</span>
								<span className="block truncate text-xs text-muted-foreground">{m.email}</span>
							</div>
							<span className="shrink-0 text-xs text-muted-foreground">
								{ROLE_LABEL_KEY[m.role] ? t(ROLE_LABEL_KEY[m.role]) : m.role}
							</span>
						</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
