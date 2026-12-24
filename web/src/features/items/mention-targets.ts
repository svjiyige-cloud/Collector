// ─── @提及目标名单（2026-10-25 collector_84c68653「不是成员/Agent 的 @xxx
//     不能直接高亮」）───
// 可 @ 对象三类：团队成员（fetchMembers 成功处写镜像）+ 云端 Agent 别名
// （settings agentTargets 的 useSetting 镜像）+ @team 群发哨兵。quick 窗是
// 独立 WebView 拿不到主窗组件态——全走 localStorage 镜像跨窗共享
// （readAgentTargets 同款模式）。本模块**纯轻依赖**（localStorage + 纯函数
// 掩蔽链）：写侧 share.ts 与读侧 quick-mention.ts（TipTap chunk）共用而不
// 互相拖链。AgentTarget 类型/默认值从 share.ts 挪来（share re-export 保持
// 调用方不动）。
import { maskInlineCode, maskQuoted } from "@/lib/text-mask";
import { isDesktop } from "@/lib/platform";
import { readLocalProjectNames } from "@/lib/local-projects";

export interface AgentTarget {
	/** @别名（小写字母-数字，如 hong-gz）。 */
	alias: string;
	/** 显示名（如 鸿腾讯·广州）。 */
	name: string;
	/** 派活 cwd（远端视角，如 /home/ubuntu/projects/unified-collector——
	 *  cchive dispatch 自动反映射到 Mac ~/.p/projects/）。缺省回落主项目。 */
	cwd?: string;
	/** 派活目标设备（cchive v4 device_routing：别名命中即投那台——
	 *  @谁发谁，2026-10-25 用户定调；缺省回落 alias 自身）。 */
	device?: string;
	/** 自己的私有 Agent（2026-11-01 三轮「@ 派活接私有 Agent」）：dispatchAgent
	 *  见此标记走 gw /api/pv-agent/dispatch（按当前用户配置转发），不走全局
	 *  hong1 通道；alias=配置的 Agent 名、name=显示名（2026-11-02 起=Agent
	 *  名同 alias——host 域名不进显示面，collector_be5469d2）。 */
	pv?: true;
	/** 团队共享 Agent（2026-11-03 collector_9ba8eb90「支持团队内共享 agent，
	 *  默认叫 team-agent，@ 即可触发；默认关闭，owner 可在设置中开启」）：
	 *  dispatchAgent 见此标记走 gw /api/agent-dispatch 公共通道（owner 拓扑
	 *  本地优先），服务端按该团队 settings teamAgent 行放行——成员未配私有
	 *  Agent 也能 @（共享的语义本就如此）。 */
	team?: true;
	/** 内置 Collector 问答 Agent（2026-11-04 collector_87ecdde3「@collector，
	 *  和 collector agent 交互——能调用工具、获取收集库任意数据、回答或
	 *  触发动作」）：dispatchAgent 见此标记走问答派发（任务书要 agent 用
	 *  collector MCP 工具查数据/执行动作，答案写回 metadata.agentChat.reply，
	 *  前端右上角浮窗消费）。owner 走 gw 公共通道（本地优先）/成员走自己的
	 *  私有 Agent——见 share.ts 的 dispatchCollectorAgent。 */
	collector?: true;
	/** 内置 @mac 直派（2026-11-04 collector_162a93ca「支持 @mac 直接派发给
	 *  本地的 mac 执行」）：dispatchAgent 见此标记定向投 Mac 本机（device
	 *  "mac"），cwd = Mac ~/.p/projects/ 项目根——任务书要求 Agent 在那里
	 *  自建子目录（新项目）并实现。**仅 owner（数据面 admin）可用**（Mac 是
	 *  owner 的机器，成员没有对应落点）——见 share.ts 的 dispatchMacAgent。 */
	mac?: true;
	/** 本地项目派活（2026-11-04 collector_f0874721「@ 本地的项目名，在对应
	 *  的项目下派活（本地执行）」）：dispatchAgent 见此标记定向投 Mac 本机
	 *  （device:"mac"），cwd = 该项目目录（远端视角 /home/ubuntu/projects/
	 *  <name>，cchive 反映射到 Mac ~/.p/projects/<name>）。**仅桌面端 +
	 *  owner**（同 @mac 的 fail-closed 门——projects 根是 owner Mac 的镜像
	 *  约定，成员/移动端/Web 无落点）。newProject = 尾 + 形态（@<name>+ /
	 *  @+，用户定案的「没有就新建」语法）：cwd = projects 根，任务书要求
	 *  Agent 先自建子目录再实现（@+ 名字留空 = Agent 自起，与 @mac 同义）。 */
	proj?: true;
	newProject?: boolean;
}

/** cwd 缺省回落（旧镜像数据无 cwd 字段时的派活落点）。 */
export const DEFAULT_AGENT_CWD = "/home/ubuntu/projects/unified-collector";

/** 私有 Agent（成员服务器）派活的通用落点（2026-11-07 collector_dce3716c
 *  example-member 实锤「始终提示 Mac 不在线」根治）：**不能用** DEFAULT_AGENT_CWD——
 *  那是 owner hong1 视角的绝对路径，成员服务器上不存在；agent 侧的目录
 *  缺失兜底是「请 Mac 推代码」，成员机没有 Mac 反向隧道 → 永远报
 *  「Mac 离线」。`~/` 前缀 = agent 侧约定的「通用任务落点」：展开为该机
 *  homedir 下的固定子目录、缺失时 mkdir 直接跑（见 cchive-agent dispatch
 *  的 ~ 处理），成员机/owner 机同一语义，不依赖任何机器的目录布局。 */
export const PV_AGENT_CWD = "~/collector-agent";

// ── 团队共享 Agent（2026-11-03 collector_9ba8eb90）──
// 团队级能力：owner 在设置 → 团队开「teamAgent」共用行（sharedRowIdPrefixes
// 全员可读），开后全员 @team-agent 派活到 gw 公共通道（owner 拓扑本地优先，
// 服务端按行放行——前端名单/高亮只是可见性闸，鉴权在 worker）。默认关。
/** 共享 Agent 的固定 @别名（用户原话「默认叫 team-agent」）。 */
export const TEAM_AGENT_ALIAS = "team-agent";

// ── 内置 Collector 问答 Agent（2026-11-04 collector_87ecdde3）──
// @collector = 与收集库本身对话的固定别名，**无需配置恒可用**（内置身份，
// 不依赖私有 Agent 镜像/团队开关）：提问/下指令 → 后台 agent 会话用
// collector MCP 工具查数据或执行动作 → 答案写回条目 metadata.agentChat，
// 前端右上角浮窗展示（features/main/agent-chat-pop.tsx）。
/** 问答 Agent 的固定 @别名。 */
export const COLLECTOR_AGENT_ALIAS = "collector";

/** 问答 Agent 的内置 target（恒定——名单/候选/消费三口径共用）。 */
export function collectorAgentTarget(): AgentTarget {
	return { alias: COLLECTOR_AGENT_ALIAS, name: "Collector agent", collector: true };
}

// ── 内置 @mac 直派（2026-11-04 collector_162a93ca）──
// @mac = 直派**本地 Mac** 新开项目会话：cwd 固定 Mac ~/.p/projects/ 项目根
// （远端视角 /home/ubuntu/projects/——cchive dispatch 反映射），任务书要求
// Agent 在根下自建子目录（新项目）并着手实现。仅 owner 可用（Mac 是 owner
// 的机器；成员的 @ 落点只有自己的私有 Agent）。
/** @mac 的固定别名。 */
export const MAC_AGENT_ALIAS = "mac";
/** @mac 的派活 cwd（远端视角 projects 根；cchive 反映射到 Mac ~/.p/projects/）。 */
export const MAC_AGENT_CWD = "/home/ubuntu/projects/";

/** 当前是否数据面 admin（零依赖直读 auth 落盘的 role——platform-auth
 *  isAdmin() 同口径；本模块不 import platform-auth（会拖起 relay→settings→
 *  realtime 环），@mac 的 owner-only 名单门用）。 */
function mentionIsAdmin(): boolean {
	try {
		const a = JSON.parse(localStorage.getItem("collector:platform-auth") ?? "null") as
			| { role?: unknown }
			| null;
		return a?.role === "admin";
	} catch {
		return false;
	}
}

/** @mac 的内置 target（非 owner 返回 null——名单/候选/高亮全链路不出现，
 *  手打 @mac 走 unknown 提示；fail-closed 同 teamAgentTarget 模式）。 */
export function macAgentTarget(): AgentTarget | null {
	return mentionIsAdmin()
		? { alias: MAC_AGENT_ALIAS, name: "Mac", cwd: MAC_AGENT_CWD, device: "mac", mac: true }
		: null;
}

// ── @<项目名> 本地派活（2026-11-04 collector_f0874721「@ 本地的项目名，在
//    对应的项目下派活（本地执行）；默认在 ~/.p/projects/ 找，没有就 @<name>+
//    新建；@ 后边输入边匹配提示」）──
// 名源 = ~/.p/projects/ 一层子目录镜像（lib/local-projects.ts：桌面 Tauri
// readdir + 60s TTL，性能红线不递归）；@<项目名> 定向投 Mac 本机（device
// "mac"，Mac 离线 toast 不降级），cwd = 远端视角 projects/<name>。不存在的
// 名字用尾 + 形态（@<name>+ 新建指定名 / @+ Agent 自起名）——**新建不依赖
// 镜像**（classify 对 + token 现场判定）。仅桌面端 + owner（用户定案「仅限
// 桌面端，移动端就不用了」；成员没有 Mac 落点——@mac 同款 fail-closed）。
/** @项目 的派活 cwd 前缀（远端视角 projects 根——@mac 同源，cchive 反映射）。 */
const PROJECTS_ROOT = MAC_AGENT_CWD;

/** @<项目名> 通道是否可用（桌面端 + 数据面 admin）：候选/chip/高亮/classify/
 *  resolve 全链路的单一门——关着的时候项目 token 一律走 unknown（手打也不
 *  触发派活），新建 + 形态同拦。dev 浏览器可用 ?desktop=1 模拟桌面态做
 *  e2e（生产构建 import.meta.env.DEV 恒 false，门不松）。 */
export function localProjectMentionsEnabled(): boolean {
	const devSim =
		import.meta.env.DEV &&
		typeof location !== "undefined" &&
		new URLSearchParams(location.search).has("desktop");
	return (isDesktop || devSim) && mentionIsAdmin();
}

/** 镜像项目名的派活 target 全集（enabled=false 空集）。仅既有项目形态——
 *  尾 + 新建形态不进名单（任意名字可新建，classify 现场判定）。 */
export function projectTargets(): AgentTarget[] {
	if (!localProjectMentionsEnabled()) return [];
	return readLocalProjectNames().map((n) => ({
		alias: n,
		name: n,
		cwd: PROJECTS_ROOT + n,
		device: "mac",
		proj: true,
	}));
}

/** 新建项目名的合法性（比镜像 NAME_RE 宽：允许中文——任务书会让 Agent 落成
 *  kebab-case 目录名；但必须词字符开头，拒绝 `..`/`-x` 这类病态名进任务书）。 */
const NEW_PROJECT_NAME_RE = /^[\w一-鿿][\w.\-一-鿿]{0,63}$/;

/** 尾 + token（@<name>+ / @+）→ 新建项目 target（enabled=false 返回 null
 *  ——通道关着就是普通文本）。@+（名字空）= Agent 自起名，语义与 @mac 全同
 *  ——直接复用 macAgentTarget()，派发走 dispatchMacAgent 现成链路。 */
function plusTokenTarget(tok: string): AgentTarget | null {
	if (!tok.endsWith("+") || !localProjectMentionsEnabled()) return null;
	const base = tok.slice(0, -1);
	if (!base) {
		// @+（名字空）= Agent 自起名，语义与 @mac 全同——复用 macAgentTarget
		// 并叠加 proj/newProject 标记（dispatchAgent 的 mac 分支在前照走
		// dispatchMacAgent；projectMentionOf 靠 proj 计入提示行，generic 走
		// @mac 文案）
		const mac = macAgentTarget();
		return mac ? { ...mac, proj: true, newProject: true } : null;
	}
	if (!NEW_PROJECT_NAME_RE.test(base)) return null; // 病态名：按 unknown 走
	return { alias: base, name: base, cwd: PROJECTS_ROOT, device: "mac", proj: true, newProject: true };
}

/** 开关镜像读（useSetting 的 collector:setting:teamAgent 裸名镜像——owner
 *  写共用行、全员订阅焐热；quick 窗独立 WebView 同 agentTargets 模式吃镜像）。
 *  坏值/缺省一律 false（fail-closed：名单不出现，手打 token 走 unknown 提示）。 */
export function teamAgentEnabled(): boolean {
	try {
		const raw = localStorage.getItem("collector:setting:teamAgent");
		if (!raw) return false;
		return JSON.parse(raw) === true;
	} catch {
		return false;
	}
}

/** 共享 Agent 的派活 target（开关关时 null——名单/候选/消费都不认）。 */
export function teamAgentTarget(): AgentTarget | null {
	return teamAgentEnabled() ? { alias: TEAM_AGENT_ALIAS, name: TEAM_AGENT_ALIAS, team: true } : null;
}

export const DEFAULT_AGENT_TARGETS: AgentTarget[] = [
	{ alias: "hong-gz", name: "鸿腾讯·广州", cwd: DEFAULT_AGENT_CWD, device: "hong-gz" },
];

const AGENT_MIRROR_KEY = "collector:setting:agentTargets";
const MEMBER_MIRROR_KEY = "collector:memberMentions";

/** 成员提及镜像行（2026-10-27 collector_69e5737b「@ 人要用头像」）：每成员
 *  一行——tokens = 该成员全部可 @ token（邮箱前缀/name/username），name =
 *  显示名（username 优先口径，share 写侧算好传入），avatarUrl = 平台头像
 *  （无 = null，展示层回落首字母块，不再用人像图标）。uid（2026-10-28
 *  collector_ff833ffe「@ 即发送」）：@ 消费要写 shareToUid=<收件人 uid>，
 *  拍平 token 不够；也是「@ 自己=忽略」判定的依据。 */
export interface MemberMentionRow {
	tokens: string[];
	/** 展示名（写侧 memberDisplayName：name → username → 邮箱前缀）——@ 建议
	 *  chip 的主文本（2026-10-28 collector_352e5a51「头像 + 展示名」）。 */
	name: string;
	avatarUrl: string | null;
	/** 平台账户 id（@ 发送的收件人；旧镜像缺 uid 时 @ 不触发发送，写点
	 *  刷新后自然补全）。 */
	uid?: string;
	/** 点选插入的 token（写侧 mentionPrimaryToken：展示名合法即插展示名，
	 *  否则 username → 邮箱前缀）；旧镜像缺省回落 tokens[0]。 */
	primary?: string;
}

export function readAgentTargets(): AgentTarget[] {
	try {
		const raw = localStorage.getItem(AGENT_MIRROR_KEY);
		// ⚠️ DEFAULT 必须返回**拷贝**——mentionList 会在返回数组上 push 私有
		// Agent（pv + 泛指）；返回常量引用会原地污染模块级 DEFAULT（实测症状：
		// 候选列表每 5s 缓存过期后多两条重复 agent、越积越多）
		if (!raw) return [...DEFAULT_AGENT_TARGETS];
		const v = JSON.parse(raw) as AgentTarget[] | null;
		if (Array.isArray(v) && v.length > 0 && v.every((t) => t?.alias && t?.name))
			return v.map((t) => ({
				alias: String(t.alias),
				name: String(t.name),
				...(typeof t.cwd === "string" && t.cwd.trim() ? { cwd: t.cwd.trim() } : {}),
				...(typeof t.device === "string" && t.device.trim()
					? { device: t.device.trim() }
					: { device: String(t.alias) }), // 缺省=别名自身（@谁发谁）
			}));
		return [];
	} catch {
		return [...DEFAULT_AGENT_TARGETS];
	}
}

// ── 自己的私有 Agent 名单镜像（2026-11-01 三轮「@ 派活接私有 Agent」）──
// 配置真源在 gw（settings u:<uid>:pvAgent，root 通道），前端 fetchPvConfig
// 成功处写本镜像（lib/pv-agent.ts 唯一写点；Main 后台 5min 刷新 + 设置保存
// 即写）——@ 候选/高亮/语音口述归一/保存消费全走这里，零额外 HTTP。镜像按
// uid 分域（切号不串上一域的私有 Agent——错名高亮会把活派错通道）。
export interface PvAgentMention {
	/** 配置的 Agent 名（@token、显示名与 device 定向锚点，install.sh 别名同源）。 */
	name: string;
	/** 服务器 host（服务器地址——2026-11-02 起不进 @ 显示面/命中域，仅设置页与部署链路用）。 */
	host: string;
}

const pvMentionKey = () => {
	const uid = currentMentionUid();
	return uid ? `collector:pvAgentMention:${uid}` : "";
};

/** 读自己的私有 Agent 镜像（未配置/未登录返回 null）。 */
export function readPvAgentMention(): PvAgentMention | null {
	try {
		const key = pvMentionKey();
		if (!key) return null;
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const v = JSON.parse(raw) as PvAgentMention | null;
		return v && typeof v.name === "string" && /^[\w-]{1,40}$/.test(v.name)
			? { name: v.name, host: typeof v.host === "string" ? v.host : "" }
			: null;
	} catch {
		return null;
	}
}

/** 写镜像（configured=false 传 null = 清除）。quota/隐私模式静默。 */
export function writePvAgentMention(v: PvAgentMention | null): void {
	try {
		const key = pvMentionKey();
		if (!key) return;
		if (v) localStorage.setItem(key, JSON.stringify(v));
		else localStorage.removeItem(key);
	} catch {
		/* 静默——名单回落上次镜像 */
	}
}

/** 自己的私有 Agent 派活 target（镜像未配置返回 null）。 */
export function pvAgentTarget(): AgentTarget | null {
	const m = readPvAgentMention();
	// 显示名 = 配置的 Agent 名（2026-11-02 collector_be5469d2「我不是给 agent
	// 设置了一个别名，叫 hong1 嘛，为什么你输入框下边还提示域名？！」）：
	// host 是服务器地址不是称呼——@ 建议 chip / 发送菜单 / 派活 toast 一律
	// 显示用户起的名字，域名只在私有 Agent 设置页可见。
	return m ? { alias: m.name, name: m.name, pv: true } : null;
}

/** @token 字符集（MENTION_SCAN 的 token 域）：展示名要直接作插入 token 须
 *  整体合法——含空格/特殊字符的名字进正文会是扫不出的死 token。 */
const MENTION_TOKEN_RE = /^[\w.\-一-鿿]+$/;

/** 成员展示名（name → username → 邮箱前缀，2026-10-28 collector_352e5a51
 *  「@ 提示改成头像 + 展示名」）——share.ts 的 memberDisplayName 权威实现
 *  挪到本轻模块（2026-11-02 collector_9c61ada4：别名镜像重建
 *  member-aliases.ts 要用，share 链太重）；share re-export 保持调用方不动。 */
export function memberDisplayNameOf(m: {
	email: string;
	name: string | null;
	username?: string | null;
}): string {
	return m.name?.trim() || m.username?.trim() || m.email.split("@")[0]!;
}

/** @ 提示点选插入的 token（2026-10-28 collector_352e5a51「头像 + 展示名」）：
 *  展示名是合法 token 时插展示名（正文里 @乘风 可读、高亮/发送与手打同名
 *  等价——名字本就在 memberMentionTokens 的 token 域），否则 username →
 *  邮箱前缀。 */
export function mentionPrimaryToken(
	m: { email: string; name: string | null; username?: string | null }
): string {
	const n = m.name?.trim();
	if (n && MENTION_TOKEN_RE.test(n)) return n;
	return m.username?.trim() || m.email.split("@")[0]!;
}

/** 成员 → 可 @ token（邮箱本地部分 + 显示名 + username——2026-10-25 用户
 *  资料体系：英文 username 是 @提及 的正式形态，各取非空）。 */
export function memberMentionTokens(
	rows: { email: string; name: string | null; username?: string | null }[]
): string[] {
	const s = new Set<string>();
	for (const m of rows) {
		const pre = m.email.split("@")[0]?.trim();
		if (pre) s.add(pre);
		const n = m.name?.trim();
		if (n) s.add(n);
		const u = m.username?.trim();
		if (u) s.add(u);
	}
	return [...s];
}

/** 写成员镜像（fetchMembers 成功处唯一写点；2026-10-27 起存行结构——
 *  候选要带头像/显示名，拍平 token 丢失「哪个成员」的关联）。 */
export function writeMemberMentionRows(rows: MemberMentionRow[]) {
	try {
		localStorage.setItem(MEMBER_MIRROR_KEY, JSON.stringify({ at: Date.now(), rows }));
	} catch {
		/* quota/隐私模式静默——名单回落上次镜像 */
	}
}

/** 读成员镜像行（新格式）；旧拍平 tokens 格式（升级前残留）降级为无名
 *  无头像行——写点刷新后（fetchMembers 成功即写）自然升级，不迁移。 */
export function readMemberMentionRows(): MemberMentionRow[] {
	try {
		const raw = localStorage.getItem(MEMBER_MIRROR_KEY);
		if (!raw) return [];
		const v = JSON.parse(raw) as
			| { rows?: unknown; tokens?: unknown }
			| null;
		if (Array.isArray(v?.rows))
			return v.rows.flatMap((r): MemberMentionRow[] => {
				const row = r as Partial<MemberMentionRow> | null;
				const tokens = Array.isArray(row?.tokens)
					? row.tokens.filter((t): t is string => typeof t === "string" && t.length > 0)
					: [];
				return tokens.length
					? [{
							tokens,
							name: typeof row?.name === "string" ? row.name : "",
							avatarUrl: typeof row?.avatarUrl === "string" ? row.avatarUrl : null,
							...(typeof row?.uid === "string" && row.uid ? { uid: row.uid } : {}),
							...(typeof row?.primary === "string" && row.primary ? { primary: row.primary } : {}),
						}]
					: [];
			});
		// 旧格式（{ at, tokens }）：token 逐条成行，无关联信息
		if (Array.isArray(v?.tokens))
			return v.tokens
				.filter((t): t is string => typeof t === "string" && t.length > 0)
				.map((t) => ({ tokens: [t], name: "", avatarUrl: null }));
	} catch {
		/* 脏数据回落空名单 */
	}
	return [];
}

export function readMemberMentionTokens(): string[] {
	return readMemberMentionRows().flatMap((r) => r.tokens);
}

/** 全量可 @ token（小写）：@team + Agent 别名 + 成员 token——**排除自己**
 *  （2026-10-28 用户定稿「不允许自己发给自己」：自己不高亮不进建议不可发；
 *  与保存消费的 mentionList().valid 同源，经 5s TTL 缓存）。 */
export function buildMentionTargets(): Set<string> {
	return new Set(mentionList().valid);
}

// ─── @ 输入建议候选（2026-10-26 collector_9WgJbzv「@输入时根据前缀自动
//     提示，快速选择」）：比 buildMentionTargets 的扁平 token 集多带
//     kind/显示名——建议条要区分「Agent（带名字）/成员/全团队」并展示
//     副文本。名单三源同 buildMentionTargets（team 哨兵 + Agent 镜像 +
//     成员 token 镜像），本模块纯 localStorage 零重依赖原则不变。───

export type MentionKind = "team" | "agent" | "member" | "project";

/** 建议 chip 的一条候选：token 即插入文本（@ 已由用户输入），name =
 *  显示名（Agent 显示名 / 成员展示名——2026-10-28 collector_352e5a51 起
 *  成员 chip 主文本），avatarUrl = 成员平台头像（2026-10-27
 *  collector_69e5737b「@ 人用头像」——无头像展示层回落首字母块）。 */
export interface MentionCandidate {
	token: string;
	name?: string;
	kind: MentionKind;
	avatarUrl?: string | null;
	/** 前缀过滤的命中域（小写化在过滤侧）：成员行按人聚合后全部 token
	 *  （邮箱前缀/username/展示名）仍要能按前缀命中；Agent 行缺省（别名即
	 *  全部命中域）。 */
	matches?: string[];
	/** 团队共享 Agent 标记（2026-11-03）：chip 副文案「团队共享」的判据。 */
	team?: boolean;
	/** 内置 Collector 问答 Agent 标记（2026-11-04）：chip 副文案「查询/操作
	 *  收集库」的判据。 */
	collector?: boolean;
	/** 内置 @mac 直派标记（2026-11-04）：chip 副文案「Mac 上开新项目」的判据。 */
	mac?: boolean;
	/** 本地项目标记（2026-11-04 collector_f0874721）：chip 副文案「Mac 本地
	 *  项目」的判据；create = 尾 + 新建形态（副文案「新建本地项目」）。 */
	proj?: boolean;
	create?: boolean;
}

/** 全量候选（顺序即默认展示序：team → Agent（设置里定义的序）→ 成员）。
 *  成员按**人**聚合（2026-10-28 collector_352e5a51「@ 提示改成头像 + 展示名」：
 *  此前每 token 一条候选——同成员邮箱前缀/username/展示名各出一条 chip，
 *  token 与显示名同形（feng/feng）时一行里显示两遍）——一条 chip = 一个
 *  人：主文本=展示名、点选插入=primary、过滤命中域=全部 token。 */
export function mentionCandidates(): MentionCandidate[] {
	const out: MentionCandidate[] = [{ token: "team", kind: "team" }];
	// 内置 Collector 问答 Agent（2026-11-04 collector_87ecdde3）：恒可用，排
	// 在私有 Agent 之前——@collector 提问/下指令，答案右上角浮窗展示
	out.push({
		token: COLLECTOR_AGENT_ALIAS,
		name: collectorAgentTarget().name,
		kind: "agent",
		collector: true,
	});
	// 内置 @mac 直派（2026-11-04 collector_162a93ca）：owner-only（非 owner
	// 名单不出现），排在 @collector 之后——「Mac 上开新项目」副文案见 suggest
	const mac = macAgentTarget();
	if (mac) out.push({ token: mac.alias, name: mac.name, kind: "agent", mac: true });
	// @ 的 agent 候选只认自己的私有 Agent（2026-11-01 三轮定案：全局通道在
	// @ 场景退役——readAgentTargets 不再进候选）；泛指「agent」不进候选
	//（与实名候选同指一台，冗余；未配置用户 @agent 候选不可用——手打后保
	// 存消费时 dispatchAgent toast 指引）
	const pv = pvAgentTarget();
	if (pv) out.push({ token: pv.alias, name: pv.name, kind: "agent" });
	// 团队共享 Agent（2026-11-03 collector_9ba8eb90）：开关开才进候选——chip
	// 带「团队共享」副文案（mention-suggest 按 team 标记），排序上排在私有
	// Agent 之后、成员之前（@ 建议的默认序 team → Agent → 成员不破）
	const team = teamAgentTarget();
	if (team) out.push({ token: team.alias, name: team.name, kind: "agent", team: true });
	// 自己不可发（2026-10-28 用户定稿）——插入 token 命中自己的名单即整行
	// 不列（点了也只会按「@ 自己」忽略；高亮/建议/发送三口径同源）
	const self = mentionList().selfTokens;
	for (const r of readMemberMentionRows()) {
		const tok = r.primary || r.tokens[0];
		if (!tok || self.has(tok.toLowerCase())) continue;
		out.push({
			token: tok,
			name: r.name || undefined,
			kind: "member",
			avatarUrl: r.avatarUrl,
			matches: r.tokens,
		});
	}
	// 本地项目候选（2026-11-04 collector_f0874721）：@<项目名> 派活到 Mac
	// 本机对应项目目录。排序在成员之后（裸 @ 全量时项目多、让位主名单；
	// 输入前缀时按 filterMentionCandidates 命中分自然前浮）。与内置/私有
	// Agent 别名撞名的项目不列（保存消费按内置优先，chip 会说谎——镜像层
	// 已滤 team/agent/mac/collector，这里再兜 pv 别名等同名 Agent）。
	const builtinLow = new Set(
		mentionList().agents.filter((a) => !a.proj).map((a) => a.alias.toLowerCase())
	);
	for (const p of projectTargets()) {
		if (builtinLow.has(p.alias.toLowerCase())) continue;
		out.push({ token: p.alias, name: p.name, kind: "project", proj: true });
	}
	return out;
}

/** 前缀过滤候选（2026-10-28 collector_b2b7cdfc「提前高亮，然后回车补全」）：
 *  建议条排序 / 回车补全 / 输入中提前高亮三处共用同一口径——完整匹配排最前
 *  （输完想收口时它就在手边），其余 startsWith 按名单默认序（team → Agent →
 *  成员 → 本地项目），2026-11-08 起子串命中兜第三级（输差异后缀即命中）；
 *  无匹配返回空。空前缀（刚敲 @）= 全量。
 *  尾 + = 新建项目意图（2026-11-04 collector_f0874721「@<name>+ / @+」）：
 *  唯一候选「新建项目」chip（名字不依赖镜像——新建本就不要求已存在）；
 *  基名撞人/内置别名时**收起**不给 chip（保存消费走成员/内置优先级，chip
 *  会说谎——不如不引导）。 */
export function filterMentionCandidates(prefix: string): MentionCandidate[] {
	const raw = prefix.trim();
	const p = raw.toLowerCase();
	if (p.endsWith("+")) {
		if (!localProjectMentionsEnabled()) return [];
		// 项目名保留用户大小写（目录名区分大小写——小写化只用于撞名判定）
		const rawName = raw.slice(0, -1);
		const name = rawName.toLowerCase();
		// 撞名守卫：成员/自己/内置别名（含 team 哨兵与私有 Agent 名）——
		// 这些名字的 + 形态保存时按原语义消费（人/内置优先），新建 chip 是误导
		const list = mentionList();
		if (list.memberUid.has(name) || list.selfTokens.has(name) || name === "team") return [];
		if (list.agents.some((a) => !a.proj && a.alias.toLowerCase() === name)) return [];
		return [
			{
				token: rawName ? rawName + "+" : "+",
				name: rawName || undefined,
				kind: "project",
				proj: true,
				create: true,
			},
		];
	}
	const scored: { c: MentionCandidate; s: number }[] = [];
	for (const c of mentionCandidates()) {
		if (!p) {
			scored.push({ c, s: 1 });
			continue;
		}
		// 命中域 = 插入 token + 成员全 token（matches——按人聚合后 @feng/@乘风
		// 命中同一条）+ 显示名（Agent 名同享，@鸿 也能命中 hong-gz）。
		// 子串命中（2026-11-08 collector_56c37591「输 uni 出两个项目，只是
		// 后边的不同嘛，能不能少打点字」）＝第三级降级命中：打差异后缀也能
		// 命中（serv → unified-service、coll → unified-collector），排前缀
		// 命中之后、不打乱名单默认序
		const hay = [c.token, ...(c.matches ?? []), ...(c.name ? [c.name] : [])].map((s) =>
			s.toLowerCase()
		);
		const s = hay.includes(p)
			? 0
			: hay.some((h) => h.startsWith(p))
				? 1
				: hay.some((h) => h.includes(p))
					? 2
					: -1;
		if (s >= 0) scored.push({ c, s });
	}
	scored.sort((a, b) => a.s - b.s);
	return scored.map((x) => x.c);
}

/** @token 扫描正则（装饰与保存路径派活判定共用一处口径）：@ 前是非词字符
 *  即识别（全角标点后也认——中文语境 @ 几乎总跟在，。、后），token =
 *  词字符/中文/点/横线；尾可带单个 `+`（2026-11-04 collector_f0874721 新建
 *  项目语法 @<name>+ / @+——+ 是 token 的收口标记，不是 token 字符：域内
 *  只允许出现在末位）。 */
export const MENTION_SCAN = /(?<![\w.\-一-鿿@+])@([\w.\-一-鿿]*\+|[\w.\-一-鿿]+)/g;

/** 扫文本里的第一个已知 Agent 别名——已随 2026-10-28 @ 即发送退役（保存
 *  路径统一走 resolveMentions 的分类消费，agent target 直传 dispatchAgent）。
 *  掩蔽口径（fence/引号/行内 code）已并入 resolveMentions 的 maskLine。 */

// ─── @ 即发送（2026-10-28 collector_ff833ffe 用户两次定案「不要什么长按，
//     我 @ 就是要发的意思」「@feng 高亮了保存就应该改成发送」+ 第三次定稿
//     「@ 自己就提示一下忽略，不允许自己发给自己」）───
// 保存路径（三编辑器 + QuickEntry 语音）扫有效 @token：命中成员/team →
// shareToUid；命中 agent 别名 → dispatchAgent 派活（可与成员 shareToUid
// 并存——@hong-gz 干活 + @feng 通知）；已消费 token 从正文剥除（发送指令
// 不进内容）。**@ 自己 = 完全忽略但提示**（MentionHintBar 点名「是你自己」，
// 不高亮不发送不剥）。分类单点 classifyMentions 是唯一判定源：高亮装饰
// （quick-mention）/HintBar（self 提示）/保存消费（resolveMentions）/按钮
// 文案（hasMentionIntent）四处同口径，杜绝两套漂移。

/** 当前登录 uid（零依赖直读 auth 落盘——本模块不 import platform-auth，
 *  那会拖起 relay→settings→realtime 环；形态同 myUid() 的 loadAuth）。 */
export function currentMentionUid(): string | null {
	try {
		const a = JSON.parse(localStorage.getItem("collector:platform-auth") ?? "null") as
			| { uid?: unknown }
			| null;
		return typeof a?.uid === "string" && a.uid ? a.uid : null;
	} catch {
		return null;
	}
}

export type MentionClass = "team" | "member" | "agent" | "self" | "unknown";

/** @token 的分类结果（member 带 uid；agent 带 target——消费方直接派活）。 */
export interface MentionHit {
	token: string;
	cls: MentionClass;
	uid?: string;
	agent?: AgentTarget | null; // null = 泛指 @agent 词面（无镜像 target，意图仍在）
}

/** 名单分类视图（5s TTL 缓存——按钮文案每 keystroke 判定的高频路径；
 *  invalidateMentionTargets（quick-mention）与 resetMentionListCache 双清）。 */
interface MentionList {
	/** 高亮/有效集（小写）：team + agent 别名 + 他人成员 token——@自己不在。 */
	valid: Set<string>;
	/** token → 成员 uid（小写；不含自己——@自己不发送）。 */
	memberUid: Map<string, string>;
	/** 自己的 token 集（小写）——HintBar 点名提示用。 */
	selfTokens: Set<string>;
	agents: AgentTarget[];
}

let listCache: { at: number; list: MentionList } | null = null;

/** 名单失效（镜像刷新/账号切换后调；quick-mention 的 invalidateMentionTargets 同步调它）。 */
export function resetMentionListCache(): void {
	listCache = null;
}

/** 自己的 token 集（高亮/HintBar 的 self 判定——quick-mention 消费）。 */
export function mentionSelfTokens(): Set<string> {
	return mentionList().selfTokens;
}

function mentionList(): MentionList {
	if (listCache && Date.now() - listCache.at < 5_000) return listCache.list;
	const self = currentMentionUid();
	const valid = new Set<string>(["team"]);
	const memberUid = new Map<string, string>();
	const selfTokens = new Set<string>();
	for (const row of readMemberMentionRows()) {
		const isSelf = !!self && row.uid === self;
		for (const t of row.tokens) {
			const low = t.toLowerCase();
			if (!low) continue;
			if (isSelf) {
				selfTokens.add(low);
				continue; // 自己不可发（用户定稿），不高亮不进有效集
			}
			if (row.uid && !memberUid.has(low)) memberUid.set(low, row.uid);
			// 无 uid 的行（旧镜像/异常）：高亮照旧（视觉反馈），发送判定走
			// memberUid（无 uid 不进 = 保存不消费——宁可不发不可错发）
			valid.add(low);
		}
	}
	// ── @ 场景的 agent 名单（2026-11-01 三轮用户定案「没有配置的用户，就
	//    不允许 @agent 了嘛」）：@ 只认**自己的私有 Agent**——全局 agentTargets
	//    （hong-gz）退出 @ 名单（它的内部消费面 route-assign/auto-run/待阅继续
	//    走 /api/agent-dispatch 不受影响，只是 @ 不再触发）；@agent 泛指全员
	//    有效：configured → 同义映射自己的 Agent，未配置 → 消费时 dispatchAgent
	//    toast 指引（不静默发空）。
	const agents: AgentTarget[] = [];
	// 内置 Collector 问答 Agent（2026-11-04）：恒进名单（classify/resolve/
	// valid 高亮全链路生效；@agent 泛指语义不抢——collector 是独立别名）
	agents.push(collectorAgentTarget());
	// 内置 @mac 直派（2026-11-04）：owner-only 进名单（非 admin 手打 @mac
	// 走 unknown；Mac 是 owner 的机器，成员没有对应落点）
	const mac = macAgentTarget();
	if (mac) agents.push(mac);
	// 团队共享 Agent（2026-11-03 collector_9ba8eb90）：开关开才进名单——与
	// 私有 Agent 并列（都开时可各自 @；泛指 @agent 仍指自己的私有 Agent，
	// team-agent 恒全名触发，不抢泛指语义）
	const team = teamAgentTarget();
	if (team) agents.push(team);
	const pv = pvAgentTarget();
	if (pv) {
		agents.push(pv);
		if (pv.alias.toLowerCase() !== "agent") agents.push({ ...pv, alias: "agent" }); // 泛指同义
	} else {
		// 未配置：泛指裸 target（无 pv 标记）——高亮/消费照常，派活在
		// dispatchAgent 层拦截指引
		agents.push({ alias: "agent", name: "agent" });
	}
	// 本地项目 target（2026-11-04 collector_f0874721）：追加在内置/私有 Agent
	// 之后；与已注册别名撞名的跳过（agentByLow 后入者胜——内置语义必须优先；
	// 镜像层已滤 team/agent/mac/collector，这里兜 pv 别名等同名）。尾 + 新建
	// 形态不进名单（任意名字可新建，classify 的 plusTokenTarget 现场判定）。
	const taken = new Set(agents.map((a) => a.alias.toLowerCase()));
	for (const p of projectTargets()) {
		if (taken.has(p.alias.toLowerCase())) continue;
		agents.push(p);
	}
	for (const a of agents) valid.add(a.alias.toLowerCase());
	// @+ 通用新建（Agent 自起名）：进高亮集；@<name>+ 形态无法逐名入集——
	// 装饰/unknown 判定用「尾 + 且通道开」的形态判定（quick-mention 同口径）
	if (localProjectMentionsEnabled()) valid.add("+");
	const list = { valid, memberUid, selfTokens, agents };
	listCache = { at: Date.now(), list };
	return list;
}

/** 掩蔽一行文本（等长）：引号内 + 行内 code（含未闭合吞到行尾——@ 专属）。
 *  等长保证 match 偏移直接映射回原行，剥离在原文坐标做。 */
const maskLine = (ln: string): string => maskInlineCode(maskQuoted(ln), true);

/** 扫全部 @token 分类（逐行；fence 内行跳过）。文本 = 序列化 markdown。
 *  skip = 编辑器里点击取消的 token（小写，quick-mention 的取消集）——取消过
 *  的视为纯文本，不参与分类（2026-11-02 collector_77003df4）。
 *  尾 + 形态（2026-11-04 collector_f0874721）：基名（去 +）优先按原语义
 *  消费——人/内置别名优先于「新建项目」（@feng+ 是发给 feng，不是建项目
 *  feng；@mac+/@collector+ 走内置）；其余名字 = 新建项目（plusTokenTarget，
 *  不依赖镜像）。 */
export function classifyMentions(text: string, skip?: Set<string>): MentionHit[] {
	const list = mentionList();
	const agentByLow = new Map(list.agents.map((a) => [a.alias.toLowerCase(), a] as const));
	const builtinByLow = new Map(
		list.agents.filter((a) => !a.proj).map((a) => [a.alias.toLowerCase(), a] as const)
	);
	const out: MentionHit[] = [];
	let fence = false;
	for (const ln of text.split("\n")) {
		if (/^\s*(?:```|~~~)/.test(ln)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		for (const m of maskLine(ln).matchAll(MENTION_SCAN)) {
			const tok = m[1]!;
			const low = tok.toLowerCase();
			if (skip?.has(low)) continue; // 点击取消的 @：纯文本（不发送）
			const plus = tok.endsWith("+");
			const baseLow = plus ? low.slice(0, -1) : low;
			if (low === "team" || (plus && baseLow === "team")) out.push({ token: tok, cls: "team" });
			else if (list.memberUid.has(low) || (plus && list.memberUid.has(baseLow)))
				out.push({
					token: tok,
					cls: "member",
					uid: list.memberUid.get(low) ?? list.memberUid.get(baseLow)!,
				});
			else if (list.selfTokens.has(low) || (plus && list.selfTokens.has(baseLow)))
				out.push({ token: tok, cls: "self" });
			else if (agentByLow.has(low)) out.push({ token: tok, cls: "agent", agent: agentByLow.get(low)! });
			// + 形态撞内置别名（@mac+/@collector+）：内置优先（项目不该抢
			// 内置名的 + 变体——plusTokenTarget 不认内置名也到不了这里）
			else if (plus && builtinByLow.has(baseLow))
				out.push({ token: tok, cls: "agent", agent: builtinByLow.get(baseLow)! });
			else if (plus) {
				const t = plusTokenTarget(tok);
				out.push(t ? { token: tok, cls: "agent", agent: t } : { token: tok, cls: "unknown" });
			}
			// 泛指 @agent 词面恒判 agent 意图（2026-11-02 定时触发：owner 未配
			// 私有 Agent 时 @agent 判 unknown 会连定时提示/登记一起断——镜像只
			// 决定 target 细节，词面意图不该依赖配置；即时派活仍在 dispatchAgent
			// 的 pvNotConfigured 被拦，行为不变）
			else if (low === "agent") out.push({ token: tok, cls: "agent", agent: agentByLow.get(low) ?? null });
			else out.push({ token: tok, cls: "unknown" });
		}
	}
	return out;
}

/** 保存消费结果：stripped = 剥掉已消费 token 的文本；shareToUid 单值
 *  （__team__ > 首个成员——群发是显式更强表达）；agent 独立叠加；selfTok
 *  = 命中自己的 token（HintBar 提示，保存不消费不剥）。 */
export interface MentionResolution {
	stripped: string;
	shareToUid: string | null;
	agent: AgentTarget | null;
	/** 泛指 @agent 词面命中但无可用 target（owner 未配私有 Agent 的常见态）：
	 *  定时意图分流（dispatchAgent 内部）不需要 target，即时派活会在
	 *  pvNotConfigured 被拦——四保存面的派活判定用 (agent || agentIntent)。 */
	agentIntent?: boolean;
	selfTok: string | null;
	consumed: string[];
}

/** 保存路径消费 @（剥离 + 分类）。掩蔽口径与高亮装饰完全同源（maskLine +
 *  fence 跳过）；剥离只动「@token + 后随一个空格」，@ 前字符与行结构原样。
 *  skip = 编辑器里点击取消的 token（小写）——取消过的视为纯文本：不消费、
 *  不剥除、不发送（2026-11-02 collector_77003df4「视为纯文本，不实际发送」）。 */
export function resolveMentions(text: string, skip?: Set<string>): MentionResolution {
	const list = mentionList();
	const agentByLow = new Map(list.agents.map((a) => [a.alias.toLowerCase(), a] as const));
	const builtinByLow = new Map(
		list.agents.filter((a) => !a.proj).map((a) => [a.alias.toLowerCase(), a] as const)
	);
	// shareToUid 单值裁决后置：team 出现在**任意位置**都优先于首个成员
	//（群发是显式更强的表达——「@example-member @team 都发」按 team 群发）
	let hasTeam = false;
	let firstMemberUid: string | null = null;
	let agent: AgentTarget | null = null;
	let agentIntent = false;
	let selfTok: string | null = null;
	const consumed: string[] = [];
	const outLines: string[] = [];
	let fence = false;
	for (const ln of text.split("\n")) {
		if (/^\s*(?:```|~~~)/.test(ln)) {
			fence = !fence;
			outLines.push(ln);
			continue;
		}
		if (fence) {
			outLines.push(ln);
			continue;
		}
		const masked = maskLine(ln);
		// 命中区间收集（等长掩蔽 = 原行坐标）
		const cuts: { at: number; end: number }[] = [];
		for (const m of masked.matchAll(MENTION_SCAN)) {
			const tok = m[1]!;
			const low = tok.toLowerCase();
			if (skip?.has(low)) continue; // 点击取消的 @：纯文本（不剥不发送）
			const plus = tok.endsWith("+");
			const baseLow = plus ? low.slice(0, -1) : low;
			// m.index 即 @ 的位置（lookbehind 断言不消费、不在 m[0] 内）；
			// end = @ + token 本体（原文大小写长度；+ 形态的 + 计入 tok 长度）
			const at = m.index!;
			let end = at + 1 + tok.length;
			if (ln[end] === " ") end += 1; // 后随单空格一并收敛
			if (low === "team" || (plus && baseLow === "team")) {
				hasTeam = true;
			} else if (list.memberUid.has(low) || (plus && list.memberUid.has(baseLow))) {
				firstMemberUid =
					firstMemberUid ?? list.memberUid.get(low) ?? list.memberUid.get(baseLow) ?? null;
			} else if (list.selfTokens.has(low) || (plus && list.selfTokens.has(baseLow))) {
				selfTok = selfTok ?? tok; // 提示行点名（不剥不发）
				continue;
			} else if (agentByLow.has(low)) {
				agent = agent ?? agentByLow.get(low)!;
			} else if (plus && builtinByLow.has(baseLow)) {
				// + 形态撞内置别名：内置优先（与 classifyMentions 同口径）
				agent = agent ?? builtinByLow.get(baseLow)!;
			} else if (plus) {
				// 新建项目形态（2026-11-04 collector_f0874721）：@<name>+ / @+——
				// 通道关/病态名返回 null = 不消费（原样保留，classify 判 unknown）
				const t = plusTokenTarget(tok);
				if (!t) continue;
				agent = agent ?? t;
			} else if (low === "agent") {
				// 泛指 @agent（2026-11-02 定时触发，同 classify 泛指口径）：无镜像
				// target 也消费（agentIntent 标记）——定时分流可用，即时派活被拦
				agentIntent = true;
			} else continue; // unknown：无效 @，原样保留
			consumed.push(tok);
			cuts.push({ at, end });
		}
		if (!cuts.length) {
			outLines.push(ln);
			continue;
		}
		let res = "";
		let idx = 0;
		for (const c of cuts) {
			res += ln.slice(idx, c.at); // 不含 @（at 即 @ 下标）
			idx = c.end;
		}
		res += ln.slice(idx);
		outLines.push(res);
	}
	return {
		stripped: outLines.join("\n"),
		shareToUid: hasTeam ? "__team__" : firstMemberUid,
		agent,
		agentIntent,
		selfTok,
		consumed,
	};
}

/** 正文存在有效 @（成员/team/agent 任一——self/unknown 不算）：保存按钮
 *  文案变「发送」的判定（用户定案「高亮了保存就应该改成发送」——高亮集
 *  与本判定同源于 mentionList().valid，零漂移）。 */
export function hasMentionIntent(text: string, skip?: Set<string>): boolean {
	return classifyMentions(text, skip).some(
		(h) => h.cls === "team" || (h.cls === "member" && !!h.uid) || h.cls === "agent"
	);
}

/** @ 意图里是否有**人类收件人**（成员 uid / team 群发）——agent 派活不算。
 *  时间/定时识别的让位单点（2026-11-12 collector_402c201a）：@ 成员的消息是
 *  纯发送物，提醒与**定时登记**都让位（保存侧 schedule 化同款短路，见
 *  QuickEntry/Editor 的 sched 分支）；@agent 派活的时间表达会真实转定时
 *  任务（schedule-intent），高亮预告成立——quick-when 装饰与 WhenHintBar
 *  都用它区分场景。 */
export function hasHumanMention(text: string, skip?: Set<string>): boolean {
	return classifyMentions(text, skip).some(
		(h) => h.cls === "team" || (h.cls === "member" && !!h.uid)
	);
}

/** @ 意图里是否有 **agent 派活**（泛指 @agent / 具名 Agent / 项目 Agent）——
 *  WhenHintBar「将登记定时任务」提示的门（2026-11-14 collector_f5dfae31：
 *  提示行此前用 hasMentionIntent，@ 成员发送时也预告登记定时任务，而且
 *  装饰层（scanWhenToken 的 hasHumanMention 短路）没上色，提示行没有可点
 *  取消的目标 = 「出现了还取消不了」。保存侧定时分流只走 dispatchAgent
 *  （mention.agent/agentIntent），故提示与保存同门 = 只看 agent 意图）。 */
export function hasAgentIntent(text: string, skip?: Set<string>): boolean {
	return classifyMentions(text, skip).some((h) => h.cls === "agent");
}

/** 保存消费是否成立 =「成功 @」（2026-10-29 collector_6556ca0d 用户需求
 *  「如果成功 @ 了用户，那就不要识别时间了，没必要」）：收件人（成员/team）
 *  或 agent 派活任一落定——这条是**发送物**（消息/派活任务书），不是个人
 *  待办，dueAt 识别与「提醒」自动归类对其无意义。保存路径跳过 resolveDueMeta
 *  的单点口径（quick-capture/quick-sheet/Editor/QuickEntry 四处同源；Editor
 *  的 unchanged 判定 consumed 同款语义）。与 hasMentionIntent（装饰域，扫
 *  原文）等价，但消费的是 resolveMentions 的结果（保存域，token 已剥）。 */
export function mentionSent(m: MentionResolution): boolean {
	return m.shareToUid != null || m.agent != null;
}

