// ─── 团队（= 平台 realtime app）自助 API（2026-10-28 多租户契约）───
//
// 契约：docs/claude/multi-tenant.md。服务端在 unified-service
// `apps/realtimedb/src/platform/routes-teams.ts`，全部 Bearer 平台票：
//   POST /v1/platform/me/apps                 建团队（配额每账户 owner ≤5）
//   GET  /v1/platform/me/apps                 我的团队（displayName/logo 已并）
//   PUT  /v1/platform/me/apps/<appId>         改名 / 改 logo（owner）
//   POST /v1/platform/me/apps/<appId>/members 批量邀请/迁移（admin+，≤20 邮箱）
//
// 网络层集中在这里（UI 只管状态）：settings 的团队面板与邀请组件共用一个出口，
// 端点/鉴权/超时/错误体解析改动只此一处。
import { apiErrorFrom, readErrorBody } from "@/lib/api-error";
import { currentAppId } from "@/lib/app-scope";
import { getValidToken, myUid } from "@/lib/platform-auth";
import { relayUrl } from "@/lib/relay";
import { readLocalCache, writeLocalCache } from "@/lib/local-cache";

/** 平台自助面（与登录门同域；relayUrl 按中转开关改写）。 */
export const PLATFORM_BASE = "https://api.realtimedb.pro";

/** 默认团队（存量数据/邀请/MCP/PAT 的现状基线，永久保留）。 */
export const DEFAULT_TEAM_ID = "unified-collector";

export interface TeamRow {
	appId: string;
	/** 展示名（服务端 displayName；老 app 无值回落 appId）。 */
	name: string;
	/** 平台角色原文（owner/admin/collaborator）。 */
	role: string;
	/** 团队 logo 公开图片 URL（2026-10-29 collector_4278a0d5）；null = 未设置，
	 *  展示层回落首字母块。 */
	logo: string | null;
}

/** 平台 GET /me/apps 的行形状（驼峰为主；下划线兼容旧端点）。 */
type ApiTeam = {
	appId?: string;
	app_id?: string;
	displayName?: string | null;
	name?: string | null;
	logo?: string | null;
	role?: string;
};

function normTeam(a: ApiTeam): TeamRow | null {
	const appId = a.appId ?? a.app_id;
	if (!appId) return null;
	return {
		appId,
		name: (a.displayName ?? a.name ?? "").trim() || appId,
		role: a.role ?? "",
		logo: a.logo ?? null,
	};
}

/** 平台自助 API 请求（不抛业务错，调用方按 res.ok 分流；网络错照常抛）。 */
export async function teamsApi(path: string, init?: RequestInit): Promise<Response> {
	const token = await getValidToken();
	return fetch(relayUrl(`${PLATFORM_BASE}${path}`), {
		...init,
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			...(init?.headers ?? {}),
		},
		signal: AbortSignal.timeout(15_000),
	});
}

/** 抛错版（成功返回 JSON；失败抛带 code/status 的 Error 供 i18n 文案）。 */
export async function teamsApiJson<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await teamsApi(path, init);
	if (!res.ok) throw apiErrorFrom(res.status, await readErrorBody(res));
	return (await res.json()) as T;
}

/** 本地快照 key（uid 分域——团队列表是账户维度的，换号不串缓存）。 */
const teamsCacheKey = () => `collector:teams-cache:${myUid() ?? ""}`;

/** 同步读团队列表缓存（设置页首帧秒开；未登录/无缓存返回 null）。 */
export function readTeamsCache(): TeamRow[] | null {
	return readLocalCache<TeamRow[]>(teamsCacheKey())?.data ?? null;
}

/** 团队缓存更新事件（fetchTeams 成功落盘后派发）：同步读缓存的渲染位
 *  （收件侧消息卡的团队 logo 回落，2026-10-30 collector_eac280ce）监听它
 *  bump 重渲——首帧缓存未到时先显示兜底形态，logo 到位自动换上，不空等。 */
export const TEAMS_CACHE_EVENT = "collector:teams";
const notifyTeamsCache = () => window.dispatchEvent(new CustomEvent(TEAMS_CACHE_EVENT));

/** 我所属的团队。主端点 = /me/apps（带 displayName）；平台栈还没上线该端点
 *  时回落 /me（memberships 列表）——切换功能不依赖展示名。
 *  本地优先（2026-10-29 collector_b9554bee）：成功即持久化快照；离线/失败
 *  回落上次快照（fetchMembersData 同款——首帧缓存 + 后台刷新覆盖，没网也
 *  能看到之前的团队列表），连快照都没有（首用）才抛。 */
export async function fetchTeams(): Promise<TeamRow[]> {
	try {
		const res = await teamsApi("/v1/platform/me/apps");
		if (res.ok) {
			const j = (await res.json()) as { apps?: ApiTeam[] };
			const rows = (j.apps ?? []).map(normTeam).filter((x): x is TeamRow => !!x);
			if (rows.length > 0) {
				writeLocalCache(teamsCacheKey(), rows);
				notifyTeamsCache();
				return rows;
			}
		}
	} catch {
		/* 回落 /me（网络问题两边都会失败，统一在下面抛） */
	}
	try {
		const res = await teamsApi("/v1/platform/me");
		if (!res.ok) throw apiErrorFrom(res.status, await readErrorBody(res));
		const j = (await res.json()) as { apps?: ApiTeam[] };
		const rows = (j.apps ?? []).map(normTeam).filter((x): x is TeamRow => !!x);
		// 默认团队恒在列表里（哪怕平台侧还没给我 memberships 行）——否则用户
		// 切出去就没有回来的入口（数据还在，只是看不见）。
		if (!rows.some((r) => r.appId === DEFAULT_TEAM_ID))
			rows.unshift({
				appId: DEFAULT_TEAM_ID,
				name: DEFAULT_TEAM_ID,
				role: "",
				logo: null,
			});
		writeLocalCache(teamsCacheKey(), rows);
		notifyTeamsCache();
		return rows;
	} catch (e) {
		const cached = readTeamsCache();
		if (cached) return cached;
		throw e;
	}
}

/** 当前团队的展示档案（2026-10-29 collector_2cafd643「团队头像不生效」）：
 *  团队身份位（已发送视图组头/发件预览）读这里拿 name + logo——logo 有值
 *  渲染层显圆头像、无值回落首字母块/默认图标。缓存未拉到（readTeamsCache
 *  null 或无当前行）返回 null，调用方维持原默认形态（本地优先，不阻塞）。
 *  缓存由 team-view 设置面板与 useDataBackfills 挂载焐热双路保鲜。 */
export function currentTeamProfile(): { name: string; logo: string | null } | null {
	const appId = currentAppId();
	const row = readTeamsCache()?.find((t) => t.appId === appId);
	return row ? { name: row.name, logo: row.logo } : null;
}

/** 建团队（服务端克隆默认团队的 schema/permissions + 创建者 owner）。 */
export function createTeam(name: string): Promise<{ appId: string; displayName: string }> {
	return teamsApiJson("/v1/platform/me/apps", {
		method: "POST",
		body: JSON.stringify({ name }),
	});
}

/** 改名（owner only；服务端同样把关）。 */
export function renameTeam(appId: string, displayName: string): Promise<{ ok: true }> {
	return teamsApiJson(`/v1/platform/me/apps/${encodeURIComponent(appId)}`, {
		method: "PUT",
		body: JSON.stringify({ displayName }),
	});
}

/** 设置团队 logo（owner only；服务端同样把关）。传 null 清空回默认。 */
export function setTeamLogo(
	appId: string,
	logo: string | null
): Promise<{ ok: true }> {
	return teamsApiJson(`/v1/platform/me/apps/${encodeURIComponent(appId)}`, {
		method: "PUT",
		body: JSON.stringify({ logo }),
	});
}

/** 批量邀请/迁移结果（服务端三态）。`skipped.reason` 是稳定短语：
 *  `invalid-email` / `self` / `already-member`（前端映射文案，未知原样显示）。 */
export interface InviteResult {
	/** 已注册邮箱直加成员（迁移路径，不发邮件）。 */
	added: string[];
	/** 未注册 → 邀请邮件已发。 */
	invited: string[];
	/** 跳过的邮箱 + 原因。 */
	skipped: Array<{ email: string; reason: string }>;
}

/** 批量邀请（≤20 个邮箱；role 默认 collaborator）。 */
export function inviteMembers(
	appId: string,
	emails: string[],
	opts?: { role?: "admin" | "collaborator"; lang?: string }
): Promise<InviteResult> {
	return teamsApiJson(`/v1/platform/me/apps/${encodeURIComponent(appId)}/members`, {
		method: "POST",
		body: JSON.stringify({
			emails,
			role: opts?.role ?? "collaborator",
			...(opts?.lang ? { lang: opts.lang } : {}),
		}),
	});
}
