/**
 * 账户簿（2026-10-26 collector_f09eac3b「头像右侧切换图标」）——本机最近
 * 登录过的账户列表。refreshToken 滑动续期（2026-11-25 服务端起每次 refresh
 * 重签 30d，本文件 patchAccountToken / platform-auth 焐热·切号时回写），
 * 30 天内有活动簿里那份就永不过期；顶栏切换入口据此判断「有没有可切换账
 * 户」；免验证码切换 = 用簿里的 refreshToken 换新 session（见 platform-auth
 * 的 switchAccount）。
 *
 * 独立文件行数守卫：platform-auth.ts 已 489 行不在豁免名单，簿的读写
 * CRUD 拆到这里（纯 localStorage，type-only 依赖 PlatformAuth 无环）。
 */
import type { PlatformAuth } from "@/lib/platform-auth";

const ACCOUNTS_KEY = "collector:platform-accounts";
/** 簿上限：个人设备场景足够，防无限增长（最新在前）。 */
const MAX = 5;

export interface AccountEntry {
	email: string;
	uid: string;
	/** 正常账户 = refreshToken（滑动续期 30d，焐热/切号时回写新值，免验证码
	 *  切回）；只读身份为空串。 */
	refreshToken: string;
	/** 只读分享身份（2026-11-20）：授权票不可 refresh，切回直接复用该票直到
	 *  expiresAt；uid 是合成本地 id（`ro~<ownerUid>`），ownerUid 是库主。 */
	readonly?: boolean;
	token?: string | null;
	expiresAt?: number | null;
	ownerUid?: string | null;
	ownerName?: string | null;
	/** 资料快照（切换弹窗列表展示用；资料焐热时随 upsert 刷新）。 */
	name?: string | null;
	username?: string | null;
	avatarUrl?: string | null;
	/** 资料快照最后焐热时刻（ms）——切换弹窗后台刷新的冷却判定
	 *  （2026-10-30 collector_57458d68：别账户在别处改的资料，主账号会话
	 *  里靠弹窗打开时的后台焐热补进来）。 */
	profileAt?: number | null;
	/** 最后活跃时刻（ms）——排序用。 */
	at: number;
}

export function readAccounts(): AccountEntry[] {
	try {
		const raw = localStorage.getItem(ACCOUNTS_KEY);
		if (!raw) return [];
		const arr = JSON.parse(raw) as AccountEntry[];
		if (!Array.isArray(arr)) return [];
		// 只读身份没有 refreshToken（有授权票即有效）——过滤条件分两路，
		// 否则授权码登录的身份永远进不了切换列表
		return arr.filter((a) =>
			a.readonly ? a.uid && a.token : a.email && a.uid && a.refreshToken
		);
	} catch {
		return [];
	}
}

/** 登录成功/资料焐热时刷新簿内条目（uid 去重、最新在前、截 MAX）。 */
export function upsertAccount(a: PlatformAuth): void {
	const entry: AccountEntry = {
		email: a.email,
		uid: a.uid,
		refreshToken: a.refreshToken,
		readonly: a.readonly === true,
		token: a.readonly === true ? a.platformToken : null,
		expiresAt: a.readonly === true ? a.tokenExp : null,
		ownerUid: a.ownerUid ?? null,
		ownerName: a.ownerName ?? null,
		name: a.name ?? null,
		username: a.username ?? null,
		avatarUrl: a.avatarUrl ?? null,
		profileAt: a.profileAt ?? null,
		at: Date.now(),
	};
	try {
		localStorage.setItem(
			ACCOUNTS_KEY,
			JSON.stringify([entry, ...readAccounts().filter((x) => x.uid !== a.uid)].slice(0, MAX)),
		);
	} catch {
		/* 隐私模式：本机会话内切换不可用（走登录门验码） */
	}
}

/** 就地补某条目的资料快照（2026-10-30 collector_57458d68「切换账号弹窗显示
 *  旧用户名缓存」）——后台焐热专用：只改 name/username/avatarUrl + 记
 *  profileAt（冷却计时），**不动排序与 at**（资料刷新不算「活跃」）。返回
 *  值是否变化（调用方据此决定要不要派事件让切换弹窗重读）。 */
export function patchAccountProfile(
	uid: string,
	p: { name?: string | null; username?: string | null; avatarUrl?: string | null },
): boolean {
	const list = readAccounts();
	const i = list.findIndex((a) => a.uid === uid);
	if (i < 0) return false;
	const cur = list[i]!;
	const norm = (v?: string | null) => v ?? null;
	const changed =
		norm(p.name) !== norm(cur.name) ||
		norm(p.username) !== norm(cur.username) ||
		norm(p.avatarUrl) !== norm(cur.avatarUrl);
	list[i] = {
		...cur,
		name: norm(p.name),
		username: norm(p.username),
		avatarUrl: norm(p.avatarUrl),
		profileAt: Date.now(),
	};
	try {
		localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
	} catch {
		/* 隐私模式：簿不可写，快照保持旧值（展示兜底不变） */
	}
	return changed;
}

/** 就地换某条目的 refreshToken（2026-11-25 滑动续期）——服务端 refresh 每次
 *  重签 30d，焐热/切号拿到新票后回写簿：免验证码切回用的就是这份。写失败
 *  无害（无状态旧票 exp 前仍可刷，下次焐热再补）。不动排序与资料字段。 */
export function patchAccountToken(uid: string, refreshToken: string): void {
	const list = readAccounts();
	const i = list.findIndex((a) => a.uid === uid && !a.readonly);
	if (i < 0) return;
	list[i] = { ...list[i]!, refreshToken };
	try {
		localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
	} catch {
		/* 隐私模式：旧票垫用（exp 前仍可刷），下次再补 */
	}
}
