// ─── 公共收集箱（2026-11-14 collector_12346555 多收集箱；2026-11-20
//     collector_80ea40d8 用户定案「公共项目应该改为公共收集箱，可以选择
//     加入成员，里边放的是同一主题的东西，不一定需要绑 github 仓库——
//     新的架构有点类似于频道」）───
// 第三种「项目」概念（与前两种互斥）：
//   ① @<项目名> 派活到本地代码目录（mention-targets projectTargets，设备本地）
//   ② 业务分类/子类（category，个人库组织——归类 = 收纳）
//   ③ 公共收集箱（本模块）：团队内按主题共享的命名收集箱（频道模型）——
//      每个频道可以选成员（缺省全员开放），成员往里推同主题条目；loop
//      Agent 的「多收集箱」工作面（MCP 默认拉取含可见频道条目，见
//      src/tools/search-items.ts 的 isProjectRow 豁免与 proj 参数）。
//
// 数据形态（条目侧零 schema 变更）：
//   - roster：projects 实体（realtime-app.json，成员可建——create 实体级
//     admin + selfWriteUidFields ownerUid 行级兜底；改名/归档/改成员仅
//     创建者与 admin）；id 走 proj_ 前缀 8 位 base62（newProjectId，同
//     items 短 id 纪律）；members = 成员 uid 数组（**null/空 = 全员开放**，
//     存量行兼容；非空 = 创建者+名单内成员可见可推——频道化 2026-11-20）
//   - 条目：shareToUid="__team__"（白嫖既有全员哨兵——服务端行级全员可见、
//     成员 App live 推送零权限引擎改动；**成员制是应用层视野口径**，服务端
//     仍是全员哨兵）+ metadata.project=<proj_ id> + metadata.projectName=
//     <名快照>（roster 未达/改名后的显示兜底，replyTitle 快照同模式）
// ⚠️ 判定与 MCP src/project.ts 的 isProjectRow/projectRefOf **同源镜像**
//   （isAgentShare/isPersonSharedRow 双侧同款纪律）：改这里必改那边。
import { useMemo } from "react";
import { db, type Item } from "@/lib/realtime";
import { myUid } from "@/lib/platform-auth";
import { dropPersonalOnShare } from "@/lib/task-list";
import { REMIND_CAT } from "@/lib/cats";
import { normalizeGithubRepo } from "@/lib/github-repo";
import { TEAM } from "./share";
import { writePushMirror } from "./project-push-mirror";

// 归一化纯函数已拆 lib/github-repo（2026-11-21 行数守卫）；re-export 保持
// 既有 import 路径稳定
export { normalizeGithubRepo };

/** projects 实体行（roster）。archived = 停用（软归档——条目引用不断链，
 * v1 不提供硬删：删桶会让桶内条目变孤儿，停用 = 菜单/视图不再出现）。
 * repo = 绑定的远程 GitHub 仓库（canonical https URL；2026-11-20 起
 * **可选**——「不一定需要绑 github 仓库」，收集箱定位是主题收集不是项目
 * 协作，绑了才校验归一）。
 * members = 频道成员 uid 数组（null/[] = 全员开放——存量与默认形态；
 * 非空 = 仅创建者+成员可见可推，创建者恒在权限内不重复入列）。
 * routerVisible = 云端路由视野开关（2026-11-21 collector_7f7f0c32「允许
 * 控制某个收集箱是否进入云端路由的视野，默认不进入」）：true = 该频道的
 * 条目进云端路由（collector-router）巡检候选、会被自动判定派发；null/false
 * = 不进（默认——频道条目只归 loop 拉取，云端路由不审视）。 */
export interface Project {
	id: string;
	name: string;
	repo?: string | null;
	members?: string[] | null;
	ownerUid?: string | null;
	archived?: boolean | null;
	routerVisible?: boolean | null;
	createdAt?: number;
}

/** 该条目是否公共收集箱条目（推送到某频道的行）。任务流口径：
 *  不进「发给我的/已发送」（人际协作流量谓词各自排除本类），不占首页
 *  收集箱（isOffInboxItem 排除——专属入口 = logo 菜单「公共收集箱」视图）。 */
export function isProjectItem(
	it: Pick<Item, "shareToUid" | "metadata">
): boolean {
	if (it.shareToUid !== TEAM) return false;
	const m = it.metadata as Record<string, unknown> | null | undefined;
	return typeof m?.project === "string" && m.project.length > 0;
}

/** 条目的项目引用（proj_ 短 id；非项目行 null）。 */
export function projectRefOf(
	it: Pick<Item, "shareToUid" | "metadata">
): string | null {
	return isProjectItem(it)
		? ((it.metadata as Record<string, unknown>).project as string)
		: null;
}

/** 条目的项目显示名：roster 权威 → projectName 快照 → 裸 id 保底（永不空——
 *  桶被停用/roster 未达时身份仍可辨）。 */
export function projectNameOfItem(
	it: Pick<Item, "shareToUid" | "metadata">,
	roster: readonly Project[] = readProjectsCache()
): string | null {
	const ref = projectRefOf(it);
	if (!ref) return null;
	return roster.find((p) => p.id === ref)?.name ?? projectNameSnapshotOf(it) ?? ref;
}

function projectNameSnapshotOf(
	it: Pick<Item, "metadata">
): string | null {
	const snap = (it.metadata as Record<string, unknown> | null | undefined)
		?.projectName;
	return typeof snap === "string" && snap ? snap : null;
}

// ─── roster 订阅（db.useQuery + 模块级缓存）───
// 缓存供指令式入口（右键菜单/推送菜单——非 React 上下文）读暖值；订阅挂在
// Main（常驻），SDK 查询缓存（SWR）跨 reload 垫场——离线时 roster = 最后
// 已知帧，推送写入本就离线入队，断网全链可用。
let projectsCache: Project[] = [];
let projectsVersion = 0;

/** roster 快照（订阅未达 = 空数组——菜单入口据此提示）。 */
export function readProjectsCache(): Project[] {
	return projectsCache;
}

/** roster 版本号（外部 forceUpdate 信号用）。 */
export function projectsVersionOf(): number {
	return projectsVersion;
}

function normProjectRows(rows: unknown): Project[] {
	return (Array.isArray(rows) ? rows : [])
		.filter(
			(r): r is Project =>
				!!r && typeof (r as Project).id === "string" && typeof (r as Project).name === "string"
		)
		.map((r) => ({
			id: r.id,
			name: r.name,
			repo: typeof r.repo === "string" && r.repo ? r.repo : null,
			members: Array.isArray(r.members)
				? r.members.filter((u): u is string => typeof u === "string" && !!u)
				: null,
			ownerUid: r.ownerUid ?? null,
			archived: r.archived ?? false,
			routerVisible: r.routerVisible === true,
			createdAt: r.createdAt,
		}));
}

/** roster 订阅 hook（Main 常驻挂载暖缓存；别的组件要数据也用它）。 */
export function useProjects(): { projects: Project[]; active: Project[] } {
	const r = db.useQuery({ projects: {} });
	const rows = normProjectRows(
		(r.data as Record<string, unknown[]> | null)?.projects
	);
	// 渲染期同步暖缓存（模块级写入，无 React 状态参与——指令式菜单读恒最新；
	// 版本号只跟随 id 序，名单本身须同步改名、停用和成员变更）
	if (
		rows.length !== projectsCache.length ||
		rows.some((p, i) => p.id !== projectsCache[i]?.id)
	) {
		projectsVersion++;
	}
	projectsCache = rows;
	const active = useMemo(() => rows.filter((p) => !p.archived), [rows]);
	// push 名单跨窗镜像（quick 小窗的数据面，见上方镜像段）：主窗订阅
	// 常驻跑这里 = 唯一写点；串比较短路，渲染期直调无害
	writePushMirror();
	return { projects: rows, active };
}

// ─── 动作 ───

/** 新项目 id：proj_ + 8 位 base62（newItemId 同款生成器，前缀区分域）。 */
function newProjectId(): string {
	const b = crypto.getRandomValues(new Uint8Array(8));
	const A = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
	let s = "";
	for (const x of b) s += A[x % 62];
	return `proj_${s}`;
}

// ─── GitHub 仓库绑定（2026-11-16 collector_91e1b333「新建项目的时候必须
//     绑定远程 github 仓库啊，不然怎么协作」）───
// 归一化纯函数在 lib/github-repo.ts（2026-11-21 行数守卫拆出；形态校验
// 说明见彼处注释）。

/** createProject 的结果：失败原因区分（UI toast 文案分岔——重名与仓库地址
 *  非法是两种不同的用户错）。 */
export type CreateProjectResult =
	| { ok: true; project: Project }
	| { ok: false; reason: "emptyName" | "dupName" | "badRepo" };

/**
 * 创建公共收集箱（owner 或成员都可——行级权限 ownerUid=本人兜底放行）。
 * - 重名守卫：活跃项目里已有同名（忽略大小写/首尾空白）→ dupName（桶名是
 *   推送目标的唯一语义，重名会让 》token 与菜单选择含糊）。
 * - repo **可选**（2026-11-20 collector_80ea40d8「不一定需要绑 github 仓库」
 *   ——推翻 2026-11-16 必填口径）：填了先归一化，形态非法 → badRepo；
 *   空值 = 不绑（主题收集不必然对应代码仓）。
 * - members 可选（频道化）：uid 数组去重；null/空数组 = 全员开放频道。
 * 写入离线安全（transact 入队）。
 */
export function createProject(
	name: string,
	repoInput: string,
	members?: string[] | null
): CreateProjectResult {
	const n = name.trim().slice(0, 40);
	if (!n) return { ok: false, reason: "emptyName" };
	const repoTrim = repoInput.trim();
	const repo = repoTrim ? normalizeGithubRepo(repoTrim) : null;
	if (repoTrim && !repo) return { ok: false, reason: "badRepo" };
	if (
		readProjectsCache().some(
			(p) => !p.archived && p.name.trim().toLowerCase() === n.toLowerCase()
		)
	)
		return { ok: false, reason: "dupName" };
	const memberList = [...new Set((members ?? []).map((u) => u.trim()).filter(Boolean))];
	const p: Project = {
		id: newProjectId(),
		name: n,
		repo,
		members: memberList.length > 0 ? memberList : null,
		ownerUid: myUid() ?? null,
		archived: false,
		// 全布尔初值纪律（items 的 archived/resolved 四爆同源教训）：显式落
		// false，不裸靠 NULL——语义本就默认不进路由视野，写死初值防漂。
		routerVisible: false,
		createdAt: Date.now(),
	};
	db.transact([
		{
			op: "update" as const,
			entity: "projects" as const,
			id: p.id,
			data: {
				name: p.name,
				repo: p.repo,
				members: p.members,
				ownerUid: p.ownerUid,
				archived: false,
				routerVisible: false,
				createdAt: p.createdAt,
			},
		},
	]);
	return { ok: true, project: p };
}

/** renameProject 的结果（与 CreateProjectResult 同款失败分岔——重名与空名
 *  是两种用户错，UI toast 分岔）。 */
export type RenameProjectResult =
	| { ok: true; name: string }
	| { ok: false; reason: "emptyName" | "dupName" };

/** 改收集箱名（2026-12-11 collector_5b0de7e0「要允许改名」）：仅创建者/
 *  team 主（权限同停用/成员管理——update 行级 ownerUid 兜底，别人改不动）。
 *  - 重名守卫与 createProject 同口径：活跃频道内已有同名（忽略大小写/
 *    首尾空白）→ dupName（桶名是 》token 与菜单推送目标的唯一语义）；
 *    排除自己——改成自身大小写变体（如首字母大写）放行。
 *  - 改名后按名消费处全部实时生效（roster 权威）：组头/计数、》token
 *    名单（pushableProjectNames）、MCP proj 参数、推送镜像 localStorage。
 *  - 条目侧 metadata.projectName 快照无需批量回写——它本就是「roster
 *    未达/改名后的显示兜底」（projectNameOfItem 先查 roster），旧快照
 *    仅在 roster 行缺失的孤儿兜底路径出现。
 * 写入离线安全（transact 入队）。 */
export function renameProject(p: Project, name: string): RenameProjectResult {
	const n = name.trim().slice(0, 40);
	if (!n) return { ok: false, reason: "emptyName" };
	if (
		readProjectsCache().some(
			(x) =>
				x.id !== p.id && !x.archived && x.name.trim().toLowerCase() === n.toLowerCase()
		)
	)
		return { ok: false, reason: "dupName" };
	db.transact([
		{
			op: "update" as const,
			entity: "projects" as const,
			id: p.id,
			data: { name: n },
		},
	]);
	return { ok: true, name: n };
}

/** 停用/恢复收集箱（创建者或 team 主；行级权限兜底——别人改不动）。 */
export function setProjectArchived(p: Project, archived: boolean): void {
	db.transact([
		{
			op: "update" as const,
			entity: "projects" as const,
			id: p.id,
			data: { archived },
		},
	]);
}

/** 云端路由视野开关（2026-11-21 collector_7f7f0c32，创建者/team 主——权限
 *  同停用/成员管理）：true = 该频道条目进云端路由（collector-router）巡检
 *  候选、自动判定派发；false = 退出视野（默认——频道条目只归 loop 拉取）。
 *  云端 router 侧 TTL 拉 roster 消费本列（lib/candidates.mjs routerSeesProjectRow
 *  同源镜像），开关后 ~2 分钟内生效。 */
export function setProjectRouterVisible(p: Project, on: boolean): void {
	db.transact([
		{
			op: "update" as const,
			entity: "projects" as const,
			id: p.id,
			data: { routerVisible: on },
		},
	]);
}

/** 编辑频道成员（创建者/team 主）：null/空数组 = 恢复全员开放；写入去重。
 *  创建者不在名单也恒有权限（可见性判定含 ownerUid，无需入列）。 */
export function setProjectMembers(p: Project, members: string[] | null): void {
	const memberList = members ? [...new Set(members.map((u) => u.trim()).filter(Boolean))] : [];
	db.transact([
		{
			op: "update" as const,
			entity: "projects" as const,
			id: p.id,
			data: { members: memberList.length > 0 ? memberList : null },
		},
	]);
}

/** 拉新成员 → 横幅引导通知（2026-11-20 collector_311357a6 用户需求「公共
 *  收集箱添加了某个成员，就给这个成员发一个横幅通知，告诉他怎么把内容
 *  放进来，重点讲隐藏的快速归属方式」）。
 *  通知行 ownerUid 须落成员本人（横幅在对方首页）——前端行级写不了别人
 *  的行，走 gw 旁路 /api/project-notify（平台票 → 服务端校验创建者 →
 *  root 代写，文案在服务端拼——正文带 `》名` 隐藏语法指引）。**fire-and-
 *  forget**：保存已经成功，通知是引导增强——失败静默不阻塞不报错打扰
 *  （写ShareTranslation 同款容错口径，但无 watcher 重试：下次再编辑成员
 *  新增时会再发，事件幂等性足够）。 */
export async function notifyProjectMembersAdded(
	project: Pick<Project, "id" | "name">,
	addedUids: string[]
): Promise<void> {
	if (addedUids.length === 0) return;
	try {
		const { GW_URL, ticketEndpoint } = await import("@/lib/relay");
		const { gwToken } = await import("@/lib/platform-auth");
		const { currentAppId } = await import("@/lib/app-scope");
		const base = GW_URL ? ticketEndpoint(GW_URL) : "";
		const url = base ? `${base}/api/project-notify` : "/api/project-notify";
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${gwToken()}` },
			body: JSON.stringify({ projId: project.id, appId: currentAppId(), addedUids }),
			signal: AbortSignal.timeout(15_000),
		});
		if (!res.ok) {
			const { logDiag } = await import("@/lib/diag");
			logDiag("project-notify", `HTTP ${res.status}（成员引导通知未发出，不影响保存）`);
		}
	} catch (e) {
		try {
			const { logDiag } = await import("@/lib/diag");
			logDiag("project-notify", `发送失败：${String(e)}`);
		} catch {
			/* 静默 */
		}
	}
}

/** 补绑/改绑/清除 GitHub 仓库绑定（2026-11-20 collector_7c54e92d 补绑+改绑；
 *  2026-12-11 collector_5b0de7e0 追加清除——推翻旧「不提供解绑」口径：仓库
 *  转可选后解绑不伤语义）：非空输入归一化（normalizeGithubRepo 三形态同收，
 *  非法 → false，调用方 toast badRepo）；空输入 = 清除绑定写 null（仅已绑
 *  行——未绑无绑可解，false 静默由按钮 disabled 把关）。权限同改名/停用
 *  （创建者行级兜底 + team 主）。 */
export function setProjectRepo(p: Project, repoInput: string): boolean {
	const t = repoInput.trim();
	if (!t && !p.repo) return false;
	const repo = t ? normalizeGithubRepo(t) : null;
	if (t && !repo) return false;
	db.transact([
		{
			op: "update" as const,
			entity: "projects" as const,
			id: p.id,
			data: { repo },
		},
	]);
	return true;
}

// ─── 频道可见性（2026-11-20 collector_80ea40d8 成员制——应用层口径）───
// 服务端行级仍是 __team__ 全员哨兵（零平台栈部署），「成员制」落在这里的
// 视野过滤：全员开放频道（members 空）人人可见可推；成员制频道仅创建者+
// 名单内成员——**严格圈，admin 不穿透**（与 MCP isProjectRowVisibleToOwners
// 同口径：owner 圈外的频道 App 不可见、loop 也不拉——两侧一致才不困惑；
// 行级管理权不受影响，圈外频道的管理走 root 通道）。推送权与可见权同口径
// （看不见的频道推不进去，》token 不命中 = 普通文本）。

/** 该频道是否全员开放（members 空/缺省——存量行与默认形态）。 */
export function isProjectOpen(p: Pick<Project, "members">): boolean {
	return !p.members || p.members.length === 0;
}

/** 指定用户对该频道是否有访问权（可见 ∪ 可推同口径；uid=null 未登录 =
 *  仅全员开放频道——主窗订阅对匿名 web 访客也成立）。 */
export function canAccessProject(
	p: Pick<Project, "ownerUid" | "members">,
	uid: string | null
): boolean {
	if (isProjectOpen(p)) return true;
	if (!uid) return false;
	return p.ownerUid === uid || !!p.members?.includes(uid);
}

/** 我（当前登录用户）对某频道条目的可见判定（roster 权威；引用未知的
 *  孤儿条目按全员处理——roster 未达时不误藏）。 */
export function canViewItem(
	it: Pick<Item, "shareToUid" | "metadata">,
	roster: readonly Project[] = readProjectsCache()
): boolean {
	const ref = projectRefOf(it);
	if (!ref) return false;
	const p = roster.find((x) => x.id === ref);
	if (!p) return true; // roster 未达/引用悬空：先放行（快照名仍可辨）
	return canAccessProject(p, myUid());
}

/** 我可推的活跃频道（右键菜单/直加入口的数据面；推送权 = 访问权同口径）。 */
export function pushableProjects(roster: readonly Project[] = readProjectsCache()): Project[] {
	const uid = myUid();
	return roster.filter((p) => !p.archived && canAccessProject(p, uid));
}

/** 》token 的匹配名单（Editor/QuickEntry/quick-sheet 三处同款调用点——
 *  单一 helper 防漂移；不在圈内的频道名不进名单 = token 不命中留正文）。 */
export function pushableProjectNames(roster: readonly Project[] = readProjectsCache()): string[] {
	return pushableProjects(roster).map((p) => p.name);
}

// ─── push 名单跨窗镜像：2026-12-11 拆至 ./project-push-mirror.ts（行数
//     守卫）——writePushMirror/readPushMirror/PushMirrorRow 都在彼处；本
//     模块 useProjects 仍是唯一写点（quick 窗只读）。 ───

/**
 * 推送自己的条目到公共收集箱（别人的行推不动——行级权限写仅 ownerUid=本人，
 * 菜单入口对 isOthersItem 行不出现）。
 * - shareToUid=__team__ + metadata.project/projectName；
 * - **发送即脱个人标志**（与 @发送 share_to 同纪律——sendTo/dropPersonalOnShare
 *   同款）：todo/todayAt/提醒键族全清；提醒分类一并脱离（桶是共享工作面，
 *   不该在别人的提醒横幅弹响）。
 * - 写入离线安全（transact 入队）。
 */
export function pushItemsToProject(
	items: readonly Pick<Item, "id" | "metadata" | "category">[],
	project: Project
): void {
	db.transact(
		items.map((item) => ({
			op: "update" as const,
			entity: "items" as const,
			id: item.id,
			data: {
				shareToUid: TEAM,
				metadata: dropPersonalOnShare(
					{
						...((item.metadata as Record<string, unknown> | null) ?? {}),
						project: project.id,
						projectName: project.name,
					},
					TEAM
				),
				...(item.category === REMIND_CAT && { category: null }),
			},
		}))
	);
}

/**
 * 收回自己的推送（条目回我的收集箱：shareToUid 置 null + 清项目两键）。
 * 与「撤回发送」语义对称，但项目推送没有收件人通知面（桶是拉模型——
 * loop/成员自己去拉），收回静默即可。
 */
export function retractProjectItem(item: Pick<Item, "id" | "metadata">): void {
	const next = { ...((item.metadata as Record<string, unknown> | null) ?? {}) };
	delete next.project;
	delete next.projectName;
	db.transact([
		{
			op: "update" as const,
			entity: "items" as const,
			id: item.id,
			data: { shareToUid: null, metadata: next },
		},
	]);
}

// ─── 视图分组（公共项目视图的数据整形）───

export interface ProjectGroup {
	/** 组键 = 项目 id（proj_ 短 id）。 */
	key: string;
	/** 项目显示名（roster 权威，条目快照兜底）。 */
	name: string;
	project?: Project;
	items: Item[];
}

/** 按频道分组（**可见性过滤版**，2026-11-20 频道化）：活跃 roster 各一组
 *  （空桶也保留组——创建后的桶要可见可推；**仅列我有访问权的频道**——
 *  成员制频道对圈外人整组不可见），条目按 createdAt 倒序；组按组内最新
 *  条目时刻倒序、空桶按创建时刻垫底（活动多的桶在上）。孤儿条目（引用的
 *  桶已停用/不存在）归「已停用」尾组不丢数据（停用不是删除；孤儿按全员
 *  处理——roster 行缺失时不误藏）。 */
export function projectGroupsOf(items: Item[], roster: readonly Project[]): ProjectGroup[] {
	const uid = myUid();
	const byId = new Map<string, Item[]>();
	const names = new Map<string, string>();
	for (const it of items) {
		const ref = projectRefOf(it);
		if (!ref) continue;
		const p = roster.find((x) => x.id === ref);
		if (p && !canAccessProject(p, uid)) continue; // 圈外频道条目不可见
		let list = byId.get(ref);
		if (!list) byId.set(ref, (list = []));
		list.push(it);
		const snap = projectNameSnapshotOf(it);
		if (snap && !names.has(ref)) names.set(ref, snap);
	}
	// 圈外频道整组不出现（空桶也不列——成员制频道对圈外人不存在）
	const active = roster.filter((p) => !p.archived && canAccessProject(p, uid));
	const groups: ProjectGroup[] = [];
	for (const p of active) {
		const list = (byId.get(p.id) ?? []).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
		groups.push({ key: p.id, name: p.name, project: p, items: list });
		byId.delete(p.id);
	}
	// 活跃组排序：有条目的组按最新条目倒序在前，空桶垫底（创建时刻倒序）
	groups.sort((a, b) => {
		const av = a.items[0]?.createdAt ?? 0;
		const bv = b.items[0]?.createdAt ?? 0;
		if (av !== bv) return bv - av;
		if ((av === 0) !== (bv === 0)) return av === 0 ? 1 : -1; // 空桶恒垫底
		return (b.project?.createdAt ?? 0) - (a.project?.createdAt ?? 0);
	});
	// 孤儿组（桶停用/不存在）：数据不丢，收尾
	if (byId.size > 0) {
		const orphan: Item[] = [];
		for (const list of byId.values()) orphan.push(...list);
		orphan.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
		const ref = projectRefOf(orphan[0]!) ?? "orphan";
		groups.push({ key: "orphan", name: names.get(ref) ?? ref, items: orphan });
	}
	return groups;
}
