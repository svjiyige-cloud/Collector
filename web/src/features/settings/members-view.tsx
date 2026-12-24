// ─── 成员管理（2026-10-25 多用户）───
// 设置弹窗壳内三级视图（admin+ 可达）：成员列表/移除 + 邀请（发邮箱验证
// 邮件）/撤销——全部走平台栈 /v1/platform/apps/<当前团队>/*（2026-10-28 多租户：
// 每个团队一份成员表），服务端
// 角色门卫把关（邀请/撤销 = admin+；移除 = owner 或 admin 移 collaborator）。
// 列表本地优先（2026-10-26 collector_b9b13be1）：首帧读 share.ts 的本地
// 快照秒开、挂载后台刷新覆盖、离线回落上次快照（不再裸等网络）。
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AtSign, Bot, EyeOff, Loader2, PenLine, UserMinus, X } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { Input } from "@unified-service/ui/components/input";
import { cn } from "@unified-service/ui/lib/utils";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@unified-service/ui/components/select";
import { MemberAvatar } from "@/components/member-avatar";
import { apiErrorFrom, readErrorBody } from "@/lib/api-error";
import { useImeAwareDialog } from "@/lib/ime-aware-dialog";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { getValidToken, uiLang } from "@/lib/platform-auth";
import { relayUrl } from "@/lib/relay";
import { useSetting } from "@/lib/settings";
import { useApiErrorText } from "@/i18n";
import { useT } from "@/i18n";
import { memberDisplayNameOf, memberMentionTokens } from "@/features/items/mention-targets";
import { rebuildMemberMentionRows } from "@/features/items/member-aliases";
import {
	DEFAULT_AGENT_TARGETS,
	platformAppBase,
	fetchMembersData,
	memberName,
	readMembersCache,
	type AgentTarget,
	type MemberRow,
	type MembersData,
} from "@/features/items/share";


/** 角色 → i18n key（模块级常量不能调 hook，渲染处翻译）。 */
const ROLE_LABEL_KEY: Record<string, string> = {
	owner: "settings.members.roleOwner",
	admin: "settings.members.roleAdmin",
	collaborator: "settings.members.roleCollaborator",
};

export function MembersView() {
	const errText = useApiErrorText();
	// 本地优先：初始即本地快照（秒开），null 才显示加载中；后台刷新覆盖
	const [data, setData] = useState<MembersData | null>(() => readMembersCache());
	const members = data?.members ?? null;
	const invites = data?.invites ?? [];
	const [email, setEmail] = useState("");
	// 邀请预设用户名（2026-10-28 collector_75c6c420）：拉人时就指定——服务端
	// preset_username 链路早已就绪（接受邀请时写入新成员账户），此处接 UI。
	const [invUsername, setInvUsername] = useState("");
	const [role, setRole] = useState<"admin" | "collaborator">("collaborator");
	const [busy, setBusy] = useState(false);
	// 行内编辑用户名（2026-10-28 collector_75c6c420「事后指定或修改」）：
	// edit = 正在编辑的成员 id + 输入值 + 字段（username 走平台 PUT；
	// alias = @ 别名走 settings，2026-11-02 collector_9c61ada4）
	const [edit, setEdit] = useState<{ id: string; value: string; field: "username" | "alias" } | null>(
		null,
	);
	const [savingName, setSavingName] = useState(false);
	// @ 别名（2026-11-02 collector_9c61ada4「用户名 Edz 整一个 edan 的别名，
	// 下次 @edan 也能触发生效」）：云端 settings 跨端；进 @ 名单 token 域后
	// 高亮/建议/发送/语音归一全链路生效（rebuildMemberMentionRows 单点）
	const [aliases, setAliases] = useSetting<Record<string, string>>("memberAliases", {});
	// 键盘感知（2026-10-28 collector_b6789420）：键盘弹出时设置壳弹窗上移
	// 收缩进可视区（svh 不随 ime 缩，见 lib/ime-aware-dialog.ts），并把正在
	// 编辑的行滚到列表顶——autoFocus 的自动滚动只滚到滚动容器边缘，不知道
	// 弹窗下半被键盘盖住；对齐列表顶 = 弹窗上半恒可见区
	// 2026-10-29 collector_ef8e2c23 真机二连修：壳弹窗收缩后（可视高 ~400px）
	// shrink-0 的邀请表单/Agent 别名把 flex-1 成员列表挤到 0 高——编辑行在
	// 0 高容器里被 overflow 裁剪，几何在视口内但渲染不可见（「顶到看不见的
	// 地方」真身，上轮只修了弹窗定位没修内层空间分配）。键盘态收拢这两块
	// 把空间让给列表；焦点已在某块内（正在邀请/别名框打字）则保那块不收，
	// 防「打着字输入框被收掉」。
	const [kbOn, setKbOn] = useState(false);
	const [kbHold, setKbHold] = useState({ invite: false, agent: false });
	const rootRef = useRef<HTMLDivElement>(null);
	const editRowRef = useRef<HTMLFormElement | null>(null);
	const inviteFormRef = useRef<HTMLFormElement>(null);
	const agentBlockRef = useRef<HTMLDivElement>(null);
	useImeAwareDialog(rootRef, (on) => {
		setKbOn(on);
		// 焦点判定在键盘弹出沿（vv resize 先于焦点变化，focus 早已建立）
		const a = on ? document.activeElement : null;
		setKbHold({
			invite: !!a && !!inviteFormRef.current?.contains(a),
			agent: !!a && !!agentBlockRef.current?.contains(a),
		});
		if (!on || !editRowRef.current) return;
		editRowRef.current.scrollIntoView({ block: "start" });
		// IME 升起动画 ~300ms 内 visualViewport 逐帧缩、弹窗逐帧重排——首次
		// 对齐后补一次，动画落定仍贴列表顶（也是收拢动画 ~200ms 落定后列表
		// 拿回空间时的最终对齐）
		window.setTimeout(() => editRowRef.current?.scrollIntoView({ block: "start" }), 300);
	});
	const collapseInvite = kbOn && !kbHold.invite;
	const collapseAgent = kbOn && !kbHold.agent;
	const { t } = useT();
	// t 每次渲染新引用——useCallback([]) 里读最新翻译走 ref（直接列 t 会让
	// load 引用每次变 → 下方 effect 无限重拉）
	const tRef = useRef(t);
	tRef.current = t;
	/** 邀请角色下拉（Select items：触发器按 value 解析显示 label）。 */
	const roleItems = [
		{ value: "collaborator", label: t("settings.members.roleCollaborator") },
		{ value: "admin", label: t("settings.members.roleAdmin") },
	] as const;

	const load = useCallback(async () => {
		try {
			setData(await fetchMembersData(true));
		} catch {
			// 离线回落：fetchMembersData 已兜底返回缓存，走到这里的 catch =
			// 首用从未成功过（无任何缓存），才提示
			toast.error(tRef.current("settings.members.loadFail"));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const call = async (path: string, init?: RequestInit) => {
		const res = await fetch(relayUrl(`${platformAppBase()}${path}`), {
			...init,
			headers: {
				Authorization: `Bearer ${await getValidToken()}`,
				"Content-Type": "application/json",
				...(init?.headers ?? {}),
			},
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) throw apiErrorFrom(res.status, await readErrorBody(res));
		await load();
	};

	const invite = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!email.trim().includes("@") || busy) return;
		const preset = invUsername.trim().toLowerCase();
		if (preset && !/^[a-z][a-z0-9-]{2,31}$/.test(preset)) {
			toast.error(t("settings.members.inviteUsernameInvalid"));
			return;
		}
		setBusy(true);
		try {
			await call("/invites", {
				method: "POST",
				// lang = 邀请人当前界面语言（服务端优先用被邀请人账户的常用语言，
				// 没有账户时用它作近似——2026-10-25 邀请邮件多语言）
				body: JSON.stringify({
					email: email.trim().toLowerCase(),
					role,
					lang: uiLang(),
					...(preset ? { username: preset } : {}),
				}),
			});
			toast.success(t("settings.members.inviteSent"));
			setEmail("");
			setInvUsername("");
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setBusy(false);
		}
	};

	/** 撤销移除（2026-10-27 collector_d131b7d2）：服务端成员面没有「直接加回
	 *  成员」的接口，撤销 = 同邮箱同角色重新发邀请——对方接受邀请邮件即恢复
	 *  成员身份（移除后列表里同时出现 pending 邀请行，不静默）。 */
	const reinvite = async (m: MemberRow) => {
		try {
			await call("/invites", {
				method: "POST",
				body: JSON.stringify({ email: m.email, role: m.role, lang: uiLang() }),
			});
			toast.success(t("settings.members.reinvited", { name: memberName(m) }));
		} catch (e2) {
			toast.error(errText(e2));
		}
	};

	/** 移除成员：危险操作先确认（destructive），成功后 toast 带撤销。
	 *  2026-10-27 collector_d131b7d2（用户需求「移除团队成员怎么也没有个
	 *  确认呢？移除后也要支持 toast 撤销」）。 */
	const removeMember = async (m: MemberRow) => {
		const ok = await confirmDialog({
			title: t("settings.members.removeConfirmTitle", { name: memberName(m) }),
			description: t("settings.members.removeConfirmDesc"),
			confirmText: t("settings.members.remove"),
			destructive: true,
		});
		if (!ok) return;
		try {
			await call(`/members/${m.account_id}`, { method: "DELETE" });
			// 全局 toast 1.8s 太快点不到撤销，单独放长（同 optimize-display 撤回）
			toast.success(t("settings.members.removed"), {
				duration: 8000,
				action: { label: t("actions.undo"), onClick: () => void reinvite(m) },
			});
		} catch (e2) {
			toast.error(errText(e2));
		}
	};

	/** 外部隐藏切换（2026-11-02 collector_fa28bb43「test 内部调试用户」）：
	 *  team 主/admin 把 collaborator 标为「外部隐藏（内部可见）」——服务端
	 *  GET /members 对非管理层整行剔除（@ 提及/发送名单天然不见），本端
	 *  拿全量可管理。owner/admin 目标服务端拒绝（管理层恒内部可见）。 */
	const toggleHidden = async (m: MemberRow) => {
		const next = !m.hidden;
		try {
			await call(`/members/${m.account_id}/hidden`, {
				method: "PUT",
				body: JSON.stringify({ hidden: next }),
			});
			toast.success(next ? t("settings.members.hiddenOn") : t("settings.members.hiddenOff"));
		} catch (e2) {
			toast.error(errText(e2));
		}
	};

	/** 给成员指定/修改用户名（2026-10-28 collector_75c6c420）：行内编辑 →
	 *  平台 PUT /apps/<app>/members/<account>/profile（服务端 admin+ 门卫、
	 *  admin 仅 collaborator、username 全平台唯一 409）。保存后 call 内的
	 *  load() 刷新成员表，@提及名单镜像随 fetchMembersData 一并更新。 */
	const saveUsername = async (m: MemberRow) => {
		if (!edit || edit.id !== m.account_id || edit.field !== "username" || savingName) return;
		const u = edit.value.trim().toLowerCase();
		if (!/^[a-z][a-z0-9-]{2,31}$/.test(u)) {
			toast.error(t("settings.members.inviteUsernameInvalid"));
			return;
		}
		setSavingName(true);
		try {
			await call(`/members/${m.account_id}/profile`, {
				method: "PUT",
				body: JSON.stringify({ username: u }),
			});
			toast.success(t("settings.members.usernameSaved"));
			setEdit(null);
		} catch (e2) {
			toast.error(errText(e2));
		} finally {
			setSavingName(false);
		}
	};

	/** 保存 @ 别名（2026-11-02 collector_9c61ada4）：settings memberAliases
	 *  （按 uid 键，本地写 + 云端同步）；空值 = 清除。保存后即时重写 @ 名单
	 *  镜像（别名进 token 域，高亮/建议/发送立刻生效——不重拉成员表）。
	 *  撞名守卫：别名与其他成员的任何 @ token（邮箱前缀/name/username/别名）
	 *  小写撞车即拒——撞了发送会错人，宁拒不猜。 */
	const saveAlias = (m: MemberRow) => {
		if (!edit || edit.id !== m.account_id || edit.field !== "alias") return;
		const a = edit.value.trim().toLowerCase();
		if (a && !/^[\w.\-一-鿿]{1,32}$/.test(a)) {
			toast.error(t("settings.members.memberAliasInvalid"));
			return;
		}
		if (a && members) {
			const taken = new Set<string>();
			for (const x of members) {
				if (x.account_id === m.account_id) continue;
				for (const tok of memberMentionTokens([x])) taken.add(tok.toLowerCase());
				const al = aliases[x.account_id];
				if (al) taken.add(al.toLowerCase());
			}
			if (taken.has(a)) {
				toast.error(t("settings.members.memberAliasTaken"));
				return;
			}
		}
		const next = { ...aliases };
		if (a) next[m.account_id] = a;
		else delete next[m.account_id];
		setAliases(next);
		if (members) rebuildMemberMentionRows(members, next);
		toast.success(a ? t("settings.members.memberAliasSaved") : t("settings.members.memberAliasCleared"));
		setEdit(null);
	};

	return (
		<div ref={rootRef} className="flex min-h-0 flex-1 flex-col gap-4">
			<p className="text-sm text-muted-foreground">
				{t("settings.members.desc")}
			</p>
			<div className="min-h-0 flex-1 overflow-y-auto">
				<h3 className="mb-2 text-sm font-medium">{t("settings.members.title")}</h3>
				<div className="flex flex-col gap-1.5">
					{members === null ? (
						<p className="text-sm text-muted-foreground">{t("settings.members.loading")}</p>
					) : members.length === 0 ? (
						<p className="text-sm text-muted-foreground">{t("settings.members.empty")}</p>
					) : (
						members.map((m) => (
							<div
								key={m.account_id}
								className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
							>
								{/* 成员头像（2026-11-02 collector_9c61ada4「成员管理那边，我要能
								    看到成员设置的头像」）：@ 建议条/发送菜单同款 MemberAvatar
								    （平台头像 → 首字母块回落），编辑态恒显（头像与编辑字段无关） */}
								<MemberAvatar
									name={memberDisplayNameOf(m)}
									avatarUrl={m.avatar_url}
									className="size-8 shrink-0"
								/>
								{edit?.id === m.account_id ? (
									// 行内编辑（单显规矩：不叠第二层弹窗）。2026-10-28 collector_b6789420
									//  重排：编辑态角色/图标按钮退场、表单独占整行——旧形态一行同挤输入+
									//  保存+取消+角色+两图标按钮，窄屏输入框被挤成一条缝、键盘再盖半屏就
									//  没法用了；移动端改输入全宽 + 按钮第二行右对齐（配合 useImeAwareDialog
									//  弹窗上移收缩 + 本行滚列表顶），sm+ 恢复单行（zl4GPmdb 的 flex-wrap
									//  方案退役）。2026-11-02 collector_9c61ada4 起 field 分流：username
									//  （平台 PUT）| alias（settings memberAliases，本地即存）
									<form
										ref={editRowRef}
										className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center"
										onSubmit={(e) => {
											e.preventDefault();
											if (edit.field === "alias") saveAlias(m);
											else void saveUsername(m);
										}}
									>
										<Input
											{...NO_IME_SUGGEST}
											value={edit.value}
											onChange={(e) =>
												setEdit({ ...edit, value: e.target.value })
											}
											placeholder={
												edit.field === "alias"
													? t("settings.members.memberAliasPlaceholder")
													: t("settings.members.usernamePlaceholder")
											}
											className="w-full sm:flex-1"
											autoFocus
											disabled={savingName && edit.field === "username"}
										/>
										{/* 保存加载态（2026-10-28 collector_1afad51b）：此前仅 disabled 变灰
										 *  无任何反馈，网络慢时像没反应——对齐邀请按钮「邀请中…」模式：转圈
										 *  + 文案切换。别名保存本地即存（无网络往返）不转圈。 */}
										<div className="flex items-center justify-end gap-1.5 sm:justify-start">
											<Button
												type="button"
												variant="ghost"
												size="sm"
												className="shrink-0"
												disabled={savingName && edit.field === "username"}
												onClick={() => setEdit(null)}
											>
												{t("settings.members.cancel")}
											</Button>
											<Button
												type="submit"
												size="sm"
												className="shrink-0"
												disabled={savingName && edit.field === "username"}
											>
												{savingName && edit.field === "username" ? (
													<>
														<Loader2 className="size-3.5 animate-spin" />
														{t("settings.members.saving")}
													</>
												) : (
													t("settings.members.save")
												)}
											</Button>
										</div>
									</form>
								) : (
									<div className="min-w-0 flex-1">
										{/* 名字行（2026-12-13 collector_ee8d873c「『内部』标识放在
										    user-name 右侧，不要放到下边」）：改 flex 行——内层
										    truncate 只截名字，徽标 shrink-0 钉在名字右侧不再
										    掉到下一行；@ 别名徽标同迁（原在 truncate span 内，
										    长名时会被省略号吞掉） */}
										<span className="flex min-w-0 items-baseline">
											<span className="min-w-0 truncate">{memberName(m)}</span>
											{/* @ 别名徽标（2026-11-02 collector_9c61ada4）：设了别名
											    在名字旁可见——@edan 与 @Edz 同人可对照 */}
											{aliases[m.account_id] && (
												<span className="ml-1.5 shrink-0 text-xs text-sky-600 dark:text-sky-400">
													@{aliases[m.account_id]}
												</span>
											)}
											{/* 外部隐藏徽标（2026-11-02 collector_fa28bb43）：内部
											    调试用户——对其他成员不可见，管理层照常可见可切换 */}
											{!!m.hidden && (
												<span className="ml-1.5 inline-flex shrink-0 items-center gap-0.5 text-xs text-amber-600 dark:text-amber-400">
													<EyeOff className="size-3" />
													{t("settings.members.hiddenBadge")}
												</span>
											)}
										</span>
										{/* 常用语言（2026-11-02 collector_4b13a236）：发送内容
										    预译的目标语言——「未设置」正是「发给 TA 的条目没有
										    译文」的根因（发送侧无从预译，对方 App 按设备语言
										    自译）；title 给出设置路径，触屏看不到 title 也不
										    影响主信息 */}
										<span
											className="block truncate text-xs text-muted-foreground"
											title={
												m.lang
													? undefined
													: t("settings.members.langUnsetHint")
											}
										>
											{m.email}
											<span className="mx-1.5 opacity-40">·</span>
											{m.lang === "zh"
												? t("settings.members.langZh")
												: m.lang === "en"
													? t("settings.members.langEn")
													: m.lang
														? m.lang
														: t("settings.members.langUnset")}
										</span>
									</div>
								)}
								{/* 角色与操作按钮：编辑态退场给输入让位（见上注释） */}
								{edit?.id !== m.account_id && (
									<>
									<span className="shrink-0 text-xs text-muted-foreground">
										{ROLE_LABEL_KEY[m.role] ? t(ROLE_LABEL_KEY[m.role]) : m.role}
									</span>
									{m.role !== "owner" && (
										<>
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												aria-label={t("settings.members.editAlias")}
												title={t("settings.members.editAlias")}
												onClick={() =>
													setEdit({
														id: m.account_id,
														value: aliases[m.account_id] ?? "",
														field: "alias",
													})
												}
											>
												<AtSign className="size-4" />
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												aria-label={t("settings.members.editUsername")}
												title={t("settings.members.editUsername")}
												onClick={() =>
													setEdit({
														id: m.account_id,
														value: m.username ?? "",
														field: "username",
													})
												}
											>
												<PenLine className="size-4" />
											</Button>
											{m.role === "collaborator" && (
												<Button
													type="button"
													variant="ghost"
													size="icon-sm"
													aria-label={t("settings.members.hiddenToggle")}
													title={t("settings.members.hiddenToggle")}
													onClick={() => void toggleHidden(m)}
												>
													<EyeOff
														className={cn(
															"size-4",
															m.hidden ? "text-amber-500 dark:text-amber-400" : "opacity-60"
														)}
													/>
												</Button>
											)}
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												aria-label={t("settings.members.remove")}
												title={t("settings.members.remove")}
												onClick={() => void removeMember(m)}
											>
												<UserMinus className="size-4" />
											</Button>
									</>
								)}
									</>
								)}
							</div>
						))
					)}
				</div>
				{invites.length > 0 && (
					<>
						<h3 className="mt-4 mb-2 text-sm font-medium">{t("settings.members.invites")}</h3>
						<div className="flex flex-col gap-1.5">
							{invites.map((inv) => (
								<div
									key={inv.id}
									className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm"
								>
									<div className="min-w-0 flex-1">
										<span className="block truncate">{inv.email}</span>
									</div>
									<span className="shrink-0 text-xs text-muted-foreground">
										{ROLE_LABEL_KEY[inv.role] ? t(ROLE_LABEL_KEY[inv.role]) : inv.role}
									</span>
									<Button
										type="button"
										variant="ghost"
										size="icon-sm"
										aria-label={t("settings.members.revoke")}
										title={t("settings.members.revoke")}
										onClick={() =>
											call(`/invites/${inv.id}`, { method: "DELETE" })
												.then(() => toast.success(t("settings.members.revoked")))
												.catch((e2) => toast.error(errText(e2)))
										}
									>
										<X className="size-4" />
									</Button>
								</div>
							))}
						</div>
					</>
				)}
			</div>
			{/* 移动端纵排（2026-10-28 collector_8ea76d9d「输入框都被挤没了」）：
			 *  邮箱独占一行全宽（输入是主操作不被 Select/按钮挤），角色+邀请
			 *  并排第二行；sm+ 恢复单行。预设用户名仍独占一行（可选项不挤主行）。
			 *  外层 KbCollapse（2026-10-29 collector_ef8e2c23）：键盘态收拢让位
			 *  成员列表——夹在中间的块，收拢时负 margin 抵掉两侧 gap 残留 */}
			<KbCollapse collapsed={collapseInvite} className={collapseInvite ? "-my-4" : undefined}>
			<form ref={inviteFormRef} onSubmit={invite} className="flex shrink-0 flex-col gap-2">
				<div className="flex flex-col gap-2 sm:flex-row sm:items-center">
					<Input
						type="email"
						// 邮箱框禁 autofill（2026-10-27 collector_bd1ebaad「说了多少次
						// 了」）：本视图新建时漏套 NO_IME_SUGGEST；且 Chromium/Android
						// WebView 对 type=email + autocomplete=off 仍会弹历史邮箱建议
						// ——new-password 是被广泛尊重的硬禁值，覆盖 spread 里的 off
						{...NO_IME_SUGGEST}
						autoComplete="new-password"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						placeholder={t("settings.members.invitePlaceholder")}
						disabled={busy}
						className="w-full sm:flex-1"
					/>
					<div className="flex items-center gap-2">
						<Select
							value={role}
							onValueChange={(v) => v && setRole(v as "admin" | "collaborator")}
							items={roleItems}
						>
							<SelectTrigger aria-label={t("settings.members.roleAria")}>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="collaborator">{t("settings.members.roleCollaborator")}</SelectItem>
								<SelectItem value="admin">{t("settings.members.roleAdmin")}</SelectItem>
							</SelectContent>
						</Select>
						<Button type="submit" className="shrink-0" disabled={!email.trim().includes("@") || busy}>
							{busy ? t("settings.members.inviting") : t("settings.members.invite")}
						</Button>
					</div>
				</div>
				<Input
					{...NO_IME_SUGGEST}
					value={invUsername}
					onChange={(e) => setInvUsername(e.target.value)}
					placeholder={t("settings.members.inviteUsernamePlaceholder")}
					disabled={busy}
					className="flex-1"
				/>
			</form>
			</KbCollapse>
			<KbCollapse collapsed={collapseAgent}>
				<div ref={agentBlockRef}>
					<AgentTargetsSetting />
				</div>
			</KbCollapse>
		</div>
	);
}

/** 键盘态收拢容器（2026-10-29 collector_ef8e2c23）：grid-rows 0fr↔1fr 可
 *  插值高度（notice.tsx 通知卡同款收拢手法），软键盘弹出时把 shrink-0 的
 *  附属区块收掉、空间让给 flex-1 成员列表。 */
function KbCollapse({
	collapsed,
	className,
	children,
}: {
	collapsed: boolean;
	className?: string;
	children: React.ReactNode;
}) {
	return (
		<div
			className={cn(
				"grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out",
				collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]",
				className,
			)}
		>
			<div className="min-h-0 overflow-hidden">{children}</div>
		</div>
	);
}

/** 云端 Agent 别名管理（2026-10-25 collector_f8dae2a2：@hong-gz 派活）——
 *  settings agentTargets（admin 写）；@发送菜单与成员同框（share.ts 融合）。 */
function AgentTargetsSetting() {
	const [targets, setTargets] = useSetting<AgentTarget[]>("agentTargets", DEFAULT_AGENT_TARGETS);
	const [alias, setAlias] = useState("");
	const [name, setName] = useState("");
	const { t } = useT();
	const add = (e: React.FormEvent) => {
		e.preventDefault();
		const a = alias.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
		if (!a || !name.trim()) return;
		setTargets([...targets.filter((t) => t.alias !== a), { alias: a, name: name.trim() }]);
		setAlias("");
		setName("");
	};
	return (
		<div className="flex shrink-0 flex-col gap-2 border-t border-border pt-3">
			<h3 className="text-sm font-medium">{t("settings.members.agents")}</h3>
			<div className="flex flex-col gap-1.5">
				{targets.map((tg) => (
					<div key={tg.alias} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
						<span className="flex min-w-0 flex-1 items-center gap-1.5">
							<Bot className="size-3.5 shrink-0 text-muted-foreground" />
							<span className="min-w-0 truncate">{tg.name}</span>
							<span className="shrink-0 text-xs text-muted-foreground">
								@{tg.alias}
							</span>
						</span>
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label={t("settings.members.removeAlias")}
							title={t("settings.members.removeAlias")}
							onClick={() => setTargets(targets.filter((x) => x.alias !== tg.alias))}
						>
							<X className="size-4" />
						</Button>
					</div>
				))}
			</div>
			{/* 移动端 grid 两列 + 按钮整行（2026-10-28 collector_8ea76d9d）：
			 *  别名/显示名都是短输入，两列各半即可；sm+ 恢复单行三件套 */}
			<form onSubmit={add} className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
				<Input {...NO_IME_SUGGEST} value={alias} onChange={(e) => setAlias(e.target.value)} placeholder={t("settings.members.aliasPlaceholder")} className="min-w-0" />
				<Input {...NO_IME_SUGGEST} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("settings.members.aliasNamePlaceholder")} className="min-w-0" />
				<Button type="submit" className="col-span-2 sm:col-span-1 sm:shrink-0" disabled={!alias.trim() || !name.trim()}>
					{t("settings.members.add")}
				</Button>
			</form>
		</div>
	);
}
