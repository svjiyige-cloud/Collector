import { reserveDispatch } from "@/lib/reserve-dispatch";
import { runOverlayDispatchJob, type OverlayDispatchJob } from "@/lib/overlay-dispatch";
import { canDirect, directBase, projectName } from "@/lib/direct-project";
import { upsertIntoSnapshot } from "@/lib/snapshot";
/**
 * @发送 / 发给我的（2026-10-25 多用户）——条目共享的产品层。
 *
 * 语义（用户 2026-10-25 定案）：共享原件——update `shareToUid` = 成员 uid
 * （单发）或 `__team__`（群发全员可见）；对方「发给我的」视图看到（行级权限
 * 服务端已隔离，这里纯客户端过滤）；收件人只读（写侧权限仅 ownerUid 本人），
 * 要处理走「发给 Agent」（2026-11-07 collector_89b1565d 转存退役）。未读水位
 * 2026-10-28 起上云（settings
 * 行 shareSeenAt，成员端 = 自己的命名空间行——收件横幅/跨端同步见
 * features/main/shared-banner.tsx）。
 */
import { dispatchBrief, existingProject } from "@/lib/dispatch-brief";
import { trackOnlineJob } from "@/lib/online-jobs";
import { openDispatchExecution } from "./dispatch-execution";
import { DEFAULT_EXECUTION, PROJECT_EXECUTION, executionOf, groupByExecution, type AgentExecution } from "@/lib/agent-execution";
import { toast } from "sonner";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { db, type Item } from "@/lib/realtime";
import { dropPersonalOnShare } from "@/lib/task-list";
import { REMIND_CAT, SCHEDULE_CAT } from "@/lib/cats";
import { myUid, getValidToken, gwToken, isAdmin, loadAuth } from "@/lib/platform-auth";
import { relayUrl, GW_URL, ticketEndpoint } from "@/lib/relay";
import { currentAppId } from "@/lib/app-scope";
import { fetchPvConfigCached, fetchPvCredentials, agentDirectPost, PvCommandMissing } from "@/lib/pv-agent";
import { readLocalCache, writeLocalCache } from "@/lib/local-cache";
import { recalledOf } from "./sent";
import { showItemMenuAt } from "./actions";
import { readLocalProjectNames, refreshLocalProjects } from "@/lib/local-projects";
import { translate, resolveLocale, LANG_LS_KEY } from "@/i18n";
import { detectLangOf, langMatchesContent, translationLangMismatch } from "./share-lang";
import {
	PV_AGENT_CWD,
	memberDisplayNameOf,
	type AgentTarget,
} from "./mention-targets";
import { aliasFirstDisplayName, rebuildMemberMentionRows } from "./member-aliases";
export { readMemberAliases, rebuildMemberMentionRows } from "./member-aliases";

/** @team 群发哨兵（与 realtime-app.json permissions 的 selfRowUidSharedValue 对齐）。 */
export const TEAM = "__team__";

/** 模块级翻译（非组件上下文的 toast/菜单文案）：语言解析链与 I18nProvider
 *  同源（账号 lang > 本机总线 > 系统语言），每次调用现取（切语言即生效）。 */
/** 当前用户语言（账号 lang > 本机总线 > 系统语言）——I18nProvider 同源解析
 *  链；收件侧自动翻译的目标语言也用它（2026-10-28 collector_530cb8ce
 *  「适配对方的语言」＝翻成**我**的语言）。 */
export function currentLang(): string {
	return resolveLocale(loadAuth()?.lang ?? null, localStorage.getItem(LANG_LS_KEY));
}

function tr(key: string, params?: Record<string, unknown>): string {
	return translate(currentLang(), key, params);
}

/**
 * 这条是不是「别人的」（收件只读 / 发给我的过滤共用口径）：user 视角
 * ownerUid=null（主人存量/MCP 代写）也算别人的；admin（主人自己）看
 * null = 自己的存量归属——只有明确他人 uid 的才算别人的。
 * ⚠️ 行引用 WeakMap 缓存（2026-11-24 logo 菜单切换视图耗时实测）：视图切换
 * 是全池 filter 链 + 全卡片 mount，每行每次判定都跑 loadAuth（impersonation
 * 探测 + localStorage 读）——200 卡切换 trace 里 isOthersItem+loadAuth 自耗
 * ~28ms。与 sent.ts isSentItem 同款配方（D5/collector_fe804c0c）：世代键 =
 * uid + role + readonly（换号/代理窗/角色翻转整代作废），缓存后每次判定
 * 只剩 Map 查找。SDK stabilizeItems 保证未变行引用稳定、内容变了必换引用。
 */
const othersFlagCache: { gen: string; cur: WeakMap<object, boolean> } = {
	gen: "",
	cur: new WeakMap(),
};

/** 上次判定用的 auth 对象（loadAuth 同串恒回同一引用）——引用没换就不重拼世代键。 */
let othersAuthRef: ReturnType<typeof loadAuth> | undefined;

function othersGenerationOf(a: ReturnType<typeof loadAuth>): string {
	return a
		? `${a.uid}|${a.role}|${a.readonly === true ? 1 : 0}|${a.ownerUid ?? ""}`
		: "";
}

export function isOthersItem(item: { ownerUid?: string | null }): boolean {
	const a = loadAuth();
	// 快路径（2026-12-22 collector_482c726b 真机 profile：全池逐行判定里世代键
	// 拼接 + 世代比对自耗 130ms/拍）：auth 引用没换且本行判过 → 直接回缓存
	const cache = othersFlagCache.cur;
	if (a === othersAuthRef && cache.has(item)) return cache.get(item)!;
	const gen = othersGenerationOf(a);
	othersAuthRef = a;
	if (gen !== othersFlagCache.gen) {
		// WeakMap 无 clear——换新实例，旧表自然 GC
		othersFlagCache.gen = gen;
		othersFlagCache.cur = new WeakMap();
	} else {
		const cache = othersFlagCache.cur;
		if (cache.has(item)) return cache.get(item)!;
	}
	let v = false;
	if (a) {
		// 只读分享身份（2026-11-20）：合成 uid 让普通判定把**库主的行**都当成
		// 别人的（点了会进收件预览而不是编辑器）——只读视角按库主算「我的」：
		// 库主本人 / 无归属存量 / 本机新建草稿
		if (a.readonly) {
			const owner = item.ownerUid ?? null;
			v = owner != null && owner !== a.ownerUid && owner !== a.uid;
		} else {
			const me = a.uid;
			if (me) {
				v = isAdmin()
					? item.ownerUid != null && item.ownerUid !== me
					: item.ownerUid !== me;
			}
		}
	}
	othersFlagCache.cur.set(item, v);
	return v;
}

// ── 发件侧（2026-10-28 collector_1b50cca5）：我发出去的条目的判定/档案/
//    译文读取在 items/sent.ts（单点）；share.ts 留发送动作（sendTo）与
//    翻译写入（translateForRecipient）。

export interface MemberRow {
	account_id: string;
	email: string;
	granted_by: string | null;
	name: string | null;
	role: string;
	/** 个人资料（2026-10-25 用户资料体系）：username 进 @提及名单。 */
	username: string | null;
	avatar_url?: string | null;
	lang?: string | null;
	/** 外部隐藏（2026-11-02 collector_fa28bb43「内部调试用户」）：1 = 对非
	 *  管理层不可见——服务端 GET /members 对 collaborator 整行剔除，本端
	 *  （admin+）拿到全量含此标记（成员管理显示徽标与切换）。 */
	hidden?: number;
}

// ── 云端 Agent 别名（2026-10-25 collector_f8dae2a2：@hong-gz 直接派活）──
// 别名表 = 云端设置 agentTargets（admin 管），默认含 hong-gz（鸿腾讯·广州）；
// 实现（镜像读写/默认值）挪 mention-targets.ts（纯 localStorage 轻模块，
// quick-mention 读侧共用），此处 re-export 保持调用方 import 不动。
export type { AgentTarget } from "./mention-targets";
import { pvAgentTarget, TEAM_AGENT_ALIAS, COLLECTOR_AGENT_ALIAS, MAC_AGENT_ALIAS, MAC_AGENT_CWD } from "./mention-targets";
import { DEFAULT_AGENT_CWD as MAIN_AGENT_CWD } from "./mention-targets";
import { postAgentDispatch } from "@/lib/agent-dispatch";
export { DEFAULT_AGENT_TARGETS } from "./mention-targets";
import { scheduleIntentOf, type AgentScheduleIntent } from "@/lib/schedule-intent";
import { formatWhen, recurringLabel } from "@/lib/when-parse";

/** @agent 的 shareToUid 形态（与成员 uid / __team__ 哨兵区分）。 */
export const agentShareValue = (alias: string): string => `agent:${alias}`;

/** shareToUid 是否是 agent 派活（收「发给我的」过滤/派发提示用）。 */
export const isAgentShare = (shareToUid: string | null | undefined): boolean =>
	typeof shareToUid === "string" && shareToUid.startsWith("agent:");

// ── @agent 真派活（2026-10-25 collector_c77a2ef7「直接 @agent 就能真正派活，
//    干完接收总结、点开条目即看」；2026-11-01 三轮用户定案 @ 只认自己的私有
//    Agent——全局通道在 @ 场景退役）──
// 链路：保存路径 resolveMentions 扫到 agent @ → dispatchAgent → gw
// /api/pv-agent/dispatch（按当前用户配置转发到自己的服务器，出站走国内 ECS
// relay——CF 直连有裸 IP 1003/端口白名单两层限制）。完成回写 = 任务书自带
// 指令：Agent 干完用 collector mcp 静默 resolve（2026-10-30 collector_c8814412
// 用户定案「没事儿不要写 AI 备注，只有真的有必要让我知道才写」——改了什么
// 留 git commit）。零轮询零回调通道。

/** 派活任务书：原文 + 回写指令（默认静默 resolve，按需写备注）。
 *  ⚠️ 收到本任务书 = 即时派活路径（定时任务走 scheduler 侧任务书，不经本
 *  模板）——周期语义兜底段据此生效（2026-11-03 用户定案「有一些可能你还是
 *  识别不到啊，agent 那边要兜底啊」：正则永远有漏网，识别不到的由执行 Agent
 *  自行判断周期意图并转登记定时任务，而不是干一次就完）。 */
export function agentBrief(item: Pick<Item, "id" | "title" | "body">): string {
	return dispatchBrief([item], "@agent", `明确要求周期执行时，按全局 CLAUDE.md 用 POST /api/schedule 登记 recurring，未指定时间则下周期首日 09:00 首跑。成功后用 ai_note 告知周期和首跑时间。缺文档或凭据时用 add_items 新建「【需转定时】」任务，写明周期和建议首跑时间。周期意图不明确则执行一次。
若交付物是报告，用 add_items 发送一次，title 概括主题，body 放 Markdown 全文，notice:{level:"info",kind:"agent-report"}，注明 source，再完成原条目。`);
}

/** 派活（fire-and-forget 语义：调用方不 await 阻塞保存；HTTP 响应内部等——
 *  失败 toast 服务端文案，条目不动）。成功记档 metadata.agentDispatch（卡片
 *  徽标/跟进查 key 用）。
 *
 *  通道路由（2026-11-01 三轮用户定案「没有配置的用户，就不允许 @agent 了
 *  嘛」）：@ 一律走自己的私有 Agent——gw /api/pv-agent/dispatch 按当前用户
 *  配置转发（国内 ECS relay 直连）。未配置 → 前端拦截 toast 指引（不发请求，
 *  不再静默发空）；全局 /api/agent-dispatch 通道在 @ 场景退役（其内部用途
 *  route-assign/auto-run/待阅继续不动——那些路径直接 fetch，不经本函数）。 */
/** @agent 定时登记（2026-11-02 quick 窗定时触发）：条目**原地转** schedule
 *  形态（source=agent:http-schedule——调度器（owner 侧 router / 成员侧私有
 *  服务器 scheduler）按此认领；Bot 徽标 = 系统接管），不即时派活、不写
 *  shareToUid（@ token 只是触发指令不是发送对象）。
 *  归属与校验：owner（数据面 admin）直接登记（拓扑归 router，无需私有
 *  Agent）；成员须已配私有 Agent 且绑了 Collector API key（collectorPat——
 *  调度器凭它认领），未配则 toast 引导、条目保持原状不落 schedule。 */
async function registerAgentSchedule(
	item: Pick<Item, "id" | "title" | "body" | "source" | "metadata">,
	intent: AgentScheduleIntent
): Promise<void> {
	const isOwner = isAdmin();
	if (!isOwner) {
		const cfg = await fetchPvConfigCached().catch(() => null);
		if (!cfg?.configured || !cfg.collectorPat) {
			toast.error(tr("ed.share.schedPvMissing"));
			return;
		}
	}
	db.transact(
		db.tx.items[item.id].update({
			source: "agent:http-schedule",
			// 系统分类收纳（2026-11-02 用户定案「编辑框记录的和外部 api 记录的
			// 都放这边」）——顺带覆盖保存路径已识别的「提醒」归类（带 @agent+
			// 定时语义时提醒归类不成立：到点执行的不是提醒）
			category: SCHEDULE_CAT,
			shareToUid: null,
			metadata: {
				...dropPersonalOnShare(item.metadata, null),
				schedule: {
					status: "scheduled",
					dueAt: intent.dueAt,
					// 嵌套权威形状（与 scheduleFieldsFor 同构）：router / scheduler 滚动读
					// schedule.recurring——此前这里把 kind/label 展平在 schedule 顶层，
					// 两端都读不到循环，@agent 登记的循环任务跑一轮就收档成一次性
					//（2026-12-22 排查定时任务错峰时顺手修正；顶层 kind 是类别标记位）
					...(intent.recurring ? { recurring: intent.recurring } : {}),
					agent: "quick",
					at: Date.now(),
				},
			},
		})
	);
	toast.success(
		tr("ed.share.schedRegistered", {
			label: intent.recurring ? recurringLabel(intent.recurring.kind, intent.recurring.anchor, currentLang()) : "",
			when: formatWhen(intent.dueAt),
		})
	);
}

// ── @collector 问答派发（2026-11-04 collector_87ecdde3「@collector，然后和
//    collector agent 交互，这个 agent 能调用工具，获取 collector 里边的任意
//    数据，然后回答，或触发动作」）──
// 与 @agent 派活同一通道家族，但语义是**问答/轻动作**：任务书要求 agent 用
// collector MCP 工具查数据或执行动作，答案写回条目 metadata.agentChat
// （status:"answered" + reply；历史行可能带 status:"paused"），前端右上角浮窗消费
// （features/main/agent-chat-pop.tsx），随后静默 resolve（待阅不收问答——
// 答案在 agentChat.reply，不写 ai_note）。
// 落点：owner → gw 公共通道（本地优先：Mac 在线投 Mac、离线 hong1，cwd=
// collector 项目）；成员 → 自己的私有 Agent（未配 toast 拦截，同 @agent
// 语义）。失败条目保持普通条目（不标记），用户内容无损。

/** 问答任务书：原文 + 角色 + 回写协议（答案进 metadata.agentChat，不是
 *  ai_note——待阅不收问答，浮窗/条目详情直读 agentChat.reply）。 */
function collectorBrief(item: Pick<Item, "id" | "title" | "body">): string {
	return `${item.title ? item.title + "\n" : ""}${item.body}

---
【任务来源】Collector @collector。先用 search_items ids:["${item.id}"] 读取最新需求，按需查询或操作收集库。
周期请求按全局 CLAUDE.md 用 POST /api/schedule 登记 recurring 并在答复中说明。缺文档或凭据时执行一次。
用 update_items items:[{id:"${item.id}",metadata:{agentChat:{status:"answered",reply:"<答案>",at:<当前毫秒>}}}] 回答。Markdown 限 2000 字，过长则用 add_items 存全文（source:"agent:collector"），答复给结论和出处。
写回后 resolve_items ids:["${item.id}"]，不写 ai_note。缺必要输入时改用 add_items notice:true 提问，保留领取。`;
}

// ── @mac 直派 Mac 新项目（2026-11-04 collector_162a93ca「支持 @mac 直接
//    派发给本地的 mac 执行。这个场景固定是在本地的 ~/.p/projects/ 目录下
//    新开 cc 会话，然后把后边的输入作为初始 prompt 触发，然后 Agent 自己
//    新建子目录（项目）并着手实现」）──
// 与 @agent 派活同通道（gw /api/agent-dispatch），但**定向 device:"mac"**
// （Mac 离线直接报错回落 toast，不降到 hong1——用户指定的就是本机 Mac），
// cwd = projects 根（cchive 反映射到 Mac ~/.p/projects/）。仅 owner 可用
// （isAdmin 口径；名单层已 fail-closed，这里双保险拦手打/异常路径）。

/** @mac 任务书：原文 + 固定执行场景（projects 根下自建新项目子目录）+
 *  回写指令。不吃周期兜底（@mac 语义就是「立即开新项目」，周期诉求走
 *  @agent 的定时分流）。 */
function macBrief(item: Pick<Item, "id" | "title" | "body">): string {
	return dispatchBrief([item], "@mac", "在 Mac 的 ~/.p/projects/ 下按主题新建英文 kebab-case 子目录。同主题目录可复用，不覆盖已有内容。按需 git init、搭建项目、实现并自测。");
}

/** 派活成功 = 条目立即「进行中」（2026-11-09 collector_5abb24f6 用户定案
 *  「召回派发条目立即进进行中视图」）：派发同事务落顶层 claimed 聚合（项目名
 *  已知的 @<项目名> 派活再加 claimedBy 归属键）——条目当场离开收集箱瀑布流、
 *  进 Agent 看板「进行中」列，不用等目标会话 claim_items 那一拍（离线排队/
 *  会话未起时会一直躺在收集箱里，正是用户实锤的问题）。与 continueFromReview
 *  的重开归属同形；resolve 是终态、自动清全部归属键。 */

/** @mac 直派派发（dispatchAgent 的 mac 分支落地处）。Mac 离线 = 上游报
 *  「目标设备 mac（Mac）离线」，条目保持普通条目不标记（用户内容无损）。 */
async function dispatchMacAgent(
	item: Pick<Item, "id" | "title" | "body" | "source" | "metadata">
): Promise<void> {
	const execution = executionOf(item.metadata) ?? PROJECT_EXECUTION;
	// owner 双保险（名单层已 fail-closed；防旧镜像/异常路径漏进）
	if (!isAdmin()) {
		toast.error(tr("ed.share.macDenied"));
		return;
	}
	try {
		const r = await postAgentDispatch({
			execution,
			cwd: MAC_AGENT_CWD,
			text: macBrief(item),
			device: "mac",
		});
		db.transact(
			db.tx.items[item.id].update({
				// 任务流量口径（agent: 前缀；不进「已发送」——同 @agent 派活族）
				shareToUid: agentShareValue(MAC_AGENT_ALIAS),
				// 派发即进行中（项目名未知——新项目由会话自起，归「通用」组）
				claimed: true,
				metadata: dropPersonalOnShare(
					{
						...(item.metadata ?? {}),
						agentDispatch: { execution, alias: MAC_AGENT_ALIAS, key: r.key, where: r.where, at: Date.now(), mac: true as const },
					},
					agentShareValue(MAC_AGENT_ALIAS)
				),
			})
		);
		toast.success(tr("ed.share.macDispatched"));
	} catch (e) {
		toast.error(
			tr("ed.share.macFailed", {
				msg: e instanceof Error ? e.message : tr("ed.share.channelDown"),
			})
		);
	}
}

// ── @<项目名> 本地派活（2026-11-04 collector_f0874721「@ 本地的项目名，在
//    对应的项目下派活（本地执行）；默认 ~/.p/projects/ 找，没有就 @<name>+
//    新建」）──
// 与 @mac 同通道同落点（device:"mac" 定向本机，离线 toast 不降级），cwd 从
// projects 根细化到具体项目目录；尾 + 新建形态（@<name>+ / @+）cwd = 根、
// 任务书要求先自建子目录（@+ 与 @mac 完全同义，走 dispatchMacAgent 现成
// 链路）。仅桌面端 + owner（名单层 localProjectMentionsEnabled 已
// fail-closed，这里 isAdmin 双保险拦手打/异常路径）。

/** @<项目名> 任务书：原文 + 执行场景（既有项目 = 先读 CLAUDE.md 按项目纪律
 *  干活；新建 = 根下自建子目录）+ 回写指令（尾段与 macBrief 同款）。不吃
 *  周期兜底（本地派活语义就是立即执行，同 @mac）。 */
function projectBrief(
	item: Pick<Item, "id" | "title" | "body">,
	opts: { name: string; create: boolean }
): string {
	const scene = opts.create
		? `在 Mac 的 ~/.p/projects/ 下创建 ${opts.name}，中文或空格转英文 kebab-case。同名目录复用，不覆盖已有内容。按需 git init、搭建项目、实现并自测。`
		: existingProject(opts.name);
	return dispatchBrief([item], `@${opts.name}${opts.create ? "+" : ""}`, scene);
}

/** 直派占位兜底补派（features/items/dispatch-backstop，2026-12-23）用的任务书
 *  与落点目录：与发起侧同一份构造，补发的会话拿到的指令和原派发一致。 */
export function directBriefFor(
	item: Pick<Item, "id" | "title" | "body">,
	a: { alias: string; mac?: boolean; newProject?: boolean }
): string {
	return a.mac ? macBrief(item) : projectBrief(item, { name: a.alias, create: a.newProject === true });
}
export function directCwdFor(a: { alias: string; mac?: boolean; newProject?: boolean }): string {
	return a.mac || a.newProject === true ? MAC_AGENT_CWD : `${MAC_AGENT_CWD}${a.alias}`;
}

/** @<项目名> 派发（dispatchAgent 的 proj 分支落地处；2026-11-14
 *  collector_7f4a1819 乐观更新化——与批量 dispatchProjectBatch 同款：选定
 *  瞬间乐观落档 UI 立即变化，HTTP 失败回滚快照 + toast，用户内容无损）。 */
async function dispatchProjectAgent(
	// shareToUid/claimed 可选（QuickEntry 等新建条目窄对象不带——回滚恢复
	// null/false 恰是新条目初值；完整 Item 调用方回滚到真实原值）
	item: Pick<Item, "id" | "title" | "body" | "source" | "metadata"> &
		Partial<Pick<Item, "shareToUid" | "claimed">>,
	target: AgentTarget
): Promise<void> {
	const execution = executionOf(item.metadata) ?? PROJECT_EXECUTION;
	// owner 双保险（名单层已 fail-closed；防旧镜像/异常路径漏进）
	if (!isAdmin()) {
		toast.error(tr("ed.share.projDenied"));
		return;
	}
	const create = target.newProject === true;
	const name = target.alias;
	const share = agentShareValue(name);
	const at = Date.now();
	// 派发前快照 + 乐观档（key/where 占位——成功补键，失败回滚）
	const baseMd = (item.metadata ?? {}) as Record<string, unknown>;
	const optimisticMeta = (): Record<string, unknown> =>
		dropPersonalOnShare(
			{
				...baseMd,
				claimedBy: {
					...((baseMd.claimedBy as Record<string, unknown> | undefined) ?? {}),
					[name]: true,
				},
				agentDispatch: {
					execution,
					alias: name,
					key: "",
					where: "",
					at,
					proj: true as const,
					...(create ? { newProject: true as const } : {}),
				},
			},
			share
		);
	// ① 乐观写入：条目当场离开收集箱进看板「进行中」（不等 HTTP）
	db.transact(
		db.tx.items[item.id].update({
			// 任务流量口径（agent: 前缀；不进「已发送」——同 @agent 派活族）
			shareToUid: share,
			// 派发即进行中（项目名已知 → 归到该项目分组；不用等目标会话
			// claim_items 那一拍，条目当场离开收集箱进看板「进行中」列）
			claimed: true,
			metadata: optimisticMeta(),
		})
	);
	try {
		const r = await postAgentDispatch({
			// 新建形态 cwd = projects 根（目标子目录尚不存在，让会话落在根、
			// 任务书自建；既有形态 cwd = 项目目录本身，cchive 反映射直达）
			execution,
			cwd: create ? MAC_AGENT_CWD : target.cwd?.trim() || `${MAC_AGENT_CWD}${name}`,
			text: projectBrief(item, { name, create }),
			device: "mac",
		});
		// ② 成功：补写会话键（基于乐观档，不洗窗口期他端写）
		db.transact(
			db.tx.items[item.id].update({
				metadata: {
					...optimisticMeta(),
					agentDispatch: {
						execution,
						alias: name,
						key: r.key,
						where: r.where,
						at,
						proj: true as const,
						...(create ? { newProject: true as const } : {}),
					},
				},
			})
		);
		bumpProjDispatchCount(name, 1);
		toast.success(
			create
				? tr("ed.share.projDispatchedNew", { name })
				: tr("ed.share.projDispatched", { name })
		);
	} catch (e) {
		// ③ 失败回滚：恢复派发前快照（条目回收集箱，最终状态同「未动过」）
		db.transact(
			db.tx.items[item.id].update({
				shareToUid: item.shareToUid ?? null,
				claimed: item.claimed ?? false,
				metadata: (item.metadata as Record<string, unknown> | null) ?? null,
			})
		);
		toast.error(
			tr("ed.share.projFailed", {
				msg: e instanceof Error ? e.message : tr("ed.share.channelDown"),
			})
		);
	}
}

// ── 多选批量「发项目」（2026-11-14 用户需求「要支持多选条目，然后一并发给
//    某个项目处理」+「本地 agent」「立即处理」）──
// SelectToolbar「发项目」→ 本地项目名单菜单 → N 条合成一份任务书**一次派发**
// （device:"mac" 定向本机，同 @<项目名> 立即执行语义——不吃定时分流）。仅
// 桌面端 + owner（Main 侧 localProjectMentionsEnabled 门 + dispatchProjectBatch
// 的 isAdmin 双保险，同 @<项目名> 的 fail-closed 口径）。

function projectBatchBrief(
	items: Pick<Item, "id" | "title" | "body">[],
	opts: { name: string }
): string {
	return dispatchBrief(items, `批量派发（${items.length} 条）`,
		`${existingProject(opts.name)} 合并处理相关需求，逐条验证。说明哪些条目不属于本项目，保留未完成项。`);
}

const sendingProjects = new Set<string>();

/** Save and reserve the project in the very first write. A new item must
 * never appear as an unowned, routable record between save and dispatch. */
export async function saveDirectProject(opts: {
	id: string; title: string; body: string; tags: string[]; source: string;
	project: string; execution?: AgentExecution; editing: boolean;
	/** 浮层直派：不联网、不等回执——把「占位写 → 派发 → 终态/回滚」整条序列
	 *  打包成任务书交给原生后台线程（lib/overlay-dispatch.ts）。 */
	overlayJob?: (job: OverlayDispatchJob) => boolean;
	/** 编辑态：调用方手里的本地行（编辑弹窗的行 / 召回快照行）。给了就不再
	 *  联网重读——2026-12-22 collector_482c726b「保存并派发点了半天不动」：桥接
	 *  后端的 queryOnce 是一次性订阅等首帧（上限 8s，链路被大帧占住 / 重连期
	 *  必超时），弹窗开着零反馈地干等，期间重复点击被保存闸静默吞掉，超时还
	 *  误报「记录已变动」。本地行就是 live 订阅的现值（滞后 ≤ 一帧）；路由接管
	 *  （routeNow）的并发安全本就由下方 reserveDispatch 的在线锁 + 新鲜读兜住。 */
	row?: Item | null;
	category?: string | null; meta?: Record<string, unknown>;
}) {
	const { id, title, body, tags, source, project, execution, editing, category, meta } = opts;
	if (!isAdmin() || !projectName(project)) {
		toast.error(tr("ed.share.projDenied"));
		return false;
	}
	let row: Item | undefined;
	if (editing) {
		row = opts.row ?? undefined;
		if (!row) {
			const result = await db.queryOnce({ items: { $: { where: { id } } } }).catch(() => null);
			row = result?.data?.items?.[0] as Item | undefined;
		}
		if (!row || !canDirect(row) || isOthersItem(row)) {
			toast.error(tr("run.itemsChanged"));
			return false;
		}
	}
	const data = {
		title, body, tags,
		...(!editing && { source, createdAt: Date.now(), archived: false, resolved: false, ...(myUid() && { ownerUid: myUid()! }) }),
		...(category && { category: category === REMIND_CAT ? null : category }),
	};
	const item = { ...row, id, ...data, metadata: { ...row?.metadata, ...meta, ...(execution && { agentExecution: execution }) } };
	if (sendingProjects.has(id)) return false;
	// 即时返回、联网序列后台跑（2026-12-22 collector_482c726b）：旧实现在「路由
	// 接管」（routeNow）分支 await 整条在线序列——加锁 + 重读 + 占位写 + 派发
	// 回执，真机 8 秒起、超时可到分钟级，整段时间弹窗开着零反馈。现在与普通
	// 直派同轨：调用方当场收起，成败由 toast 回报、失败回滚。
	// 接管要先联网加锁重读，占位写得等它——这段窗口里用户改的内容先落本地
	// 队列（只送内容字段，不碰路由键），接管失败时编辑成果不跟着丢（旧实现
	// 内容只在占位 op 里，接管失败 = 内容无声丢失）。
	if (row?.metadata?.routeNow && !opts.overlayJob && contentChanged(row, data))
		void db.transact(db.tx.items[id].update(contentOf(data)));
	if (opts.overlayJob) return dispatchProjectBatch([item], project, execution, data, opts.overlayJob);
	void dispatchProjectBatch([item], project, execution, data);
	return true;
}

/** saveDirectProject 的编辑态内容是否真变了（没变不落内容字段——与编辑保存
 *  「内容未变不写」同纪律，避免序列化往返把库内原文洗成 +\n / autoSpacing 形态）。 */
function contentChanged(row: Item, data: { title: string; body: string; tags: string[]; category?: string | null }) {
	const tagsOf = (t: string[] | null | undefined) => (t ?? []).join("\u0000");
	return row.title !== data.title || row.body !== data.body || tagsOf(row.tags) !== tagsOf(data.tags) ||
		(data.category !== undefined && (row.category ?? null) !== data.category);
}

function contentOf(data: { title: string; body: string; tags: string[]; category?: string | null }): Partial<Item> {
	return { title: data.title, body: data.body, tags: data.tags, ...(data.category !== undefined && { category: data.category }) };
}

/** 直派项目入口：同 dispatchAgent 登记进 online-jobs（占位 → 派发 → 终态 /
 *  回滚整条联网序列不能随多窗销毁一起没）。 */
function dispatchProjectBatch(items: Item[], name: string, override?: AgentExecution, save?: Partial<Item>,
	overlayJob?: (job: OverlayDispatchJob) => boolean): Promise<boolean> {
	return trackOnlineJob(dispatchProjectBatchInner(items, name, override, save, overlayJob));
}

async function dispatchProjectBatchInner(items: Item[], name: string, override?: AgentExecution, save?: Partial<Item>,
	overlayJob?: (job: OverlayDispatchJob) => boolean): Promise<boolean> {
	const execution = override ?? executionOf(items[0]?.metadata) ?? PROJECT_EXECUTION;
	if (!isAdmin() || !projectName(name)) {
		toast.error(tr("ed.share.projDenied"));
		return false;
	}
	if (items.some(it => sendingProjects.has(it.id) || !canDirect(it))) {
		toast.error(tr("run.itemsChanged"));
		return false;
	}
	for (const it of items) sendingProjects.add(it.id);
	const routing = items.filter(it => it.metadata?.routeNow === true);
	let reservation: Awaited<ReturnType<typeof reserveDispatch>> | undefined;
	try {
		if (routing.length) {
			reservation = await reserveDispatch(routing);
			items = items.map(it => {
				const row = reservation!.latest.get(it.id);
				if (!row) return it;
				return save ? { ...row, ...save, metadata: { ...it.metadata, ...row.metadata } } : row;
			});
		}
	} catch {
		for (const it of items) sendingProjects.delete(it.id);
		toast.error(tr("run.reserveFailed"));
		return false;
	}
	const share = agentShareValue(name);
	const at = Date.now();
	const rows = items.map(it => {
		const base = directBase(it);
		const metadata = dropPersonalOnShare({
			...base, ...(override && { agentExecution: override }),
			claimedBy: { [name]: true },
			agentDispatch: {
				alias: name, key: "", where: "", at, proj: true, ...(items.length > 1 && { batch: true }),
				execution,
			},
		}, share);
		return { it, metadata, base };
	});
	if (overlayJob) {
		// 浮层直派（2026-12-22 collector_da47a8b9「浮层 sheet 点击派发后怎么一直
		// 等着呀，不是说了要乐观更新嘛」）：整条联网序列交给原生后台线程——浮层
		// WebView 随面板收起即冻结，JS 在这里既不能等（sheet 卡「派发中」，真机
		// 8.8 秒）也发不完（终态写丢过）。回调没接住（无原生桥）= JS 孪生实现
		// 后台尽力而为。占位 / 终态 / 回滚三段写入的形态与下方在途路径同口径。
		const row0 = rows[0];
		const takeover = Boolean(save || row0.it.metadata?.routeNow === true) && !row0.it.metadata?.router;
		const job: OverlayDispatchJob = {
			id: row0.it.id, at, project: name,
			content: { ...(save ?? {}) },
			reserved: { shareToUid: share, claimed: true, metadata: row0.metadata },
			args: {
				execution, cwd: `${MAC_AGENT_CWD}${name}`,
				text: projectBrief(row0.it, { name, create: false }), device: "mac",
			},
			final: {
				router: { status: "dispatched", manual: true, at, project: name, v: 1 },
				agentDispatch: (row0.metadata.agentDispatch ?? {}) as Record<string, unknown>,
			},
			rollback: {
				shareToUid: row0.it.shareToUid ?? null,
				claimed: takeover ? false : row0.it.claimed ?? false,
				metadata: takeover
					? { ...row0.base, directFailed: true, router: { status: "unrouted", at, reason: tr("run.directFailed") } }
					: ((row0.it.metadata as Record<string, unknown> | null | undefined) ?? null),
			},
			reason: tr("run.directFailed"),
			okToast: tr("ed.share.projDispatched", { name }),
			failToast: tr("ed.share.projFailed", { msg: "{msg}" }),
		};
		let handed = false;
		try { handed = overlayJob(job) === true; } catch { handed = false; }
		if (save) upsertIntoSnapshot({ ...row0.it, ...save, shareToUid: share, claimed: true, metadata: row0.metadata });
		// 提前返回：在途占用与条目锁在此收尾（下方 try/finally 管不到这条路）
		for (const it of items) sendingProjects.delete(it.id);
		if (reservation) void reservation.release().catch(() => {});
		// 菜单排序计数在移交时刻记（乐观；只影响浮层自己菜单的置顶顺序）
		bumpProjDispatchCount(name, items.length);
		if (!handed) void runOverlayDispatchJob(job);
		return true;
	}
	async function write(patch: (row: typeof rows[number]) => Partial<Item>, online = false) {
		const ops = rows.map(row => ({
			op: "update" as const, entity: "items" as const, id: row.it.id, data: patch(row),
		}));
		if (online && reservation) await reservation.mutate(ops);
		else await db.transact(ops);
		if (save) upsertIntoSnapshot({ ...rows[0].it, ...ops[0].data });
	}
	let reserved = false;
	try {
		await write(({ metadata }) => ({ ...save, shareToUid: share, claimed: true, metadata }), true);
		reserved = true;
		const r = await postAgentDispatch({
			execution,
			cwd: `${MAC_AGENT_CWD}${name}`,
			text: items.length === 1 ? projectBrief(items[0], { name, create: false }) : projectBatchBrief(items, { name }),
			device: "mac",
		});
		void write(({ metadata }) => ({
			shareToUid: share, claimed: true,
			metadata: {
				...metadata,
				router: { status: "dispatched", manual: true, at, project: name, key: r.key, where: r.where, v: 1 },
				agentDispatch: { ...(metadata.agentDispatch as object), ...r },
			},
		}));
		bumpProjDispatchCount(name, items.length);
		toast.success(tr(items.length === 1 ? "ed.share.projDispatched" : "ed.share.batchProjDispatched", { name, n: items.length }));
		return true;
	} catch (e) {
		if (reserved) void write(({ it, base }) => {
			const takeover = (save || it.metadata?.routeNow === true) && !it.metadata?.router;
			return {
				shareToUid: it.shareToUid ?? null, claimed: takeover ? false : it.claimed ?? false,
				metadata: takeover ? { ...base, directFailed: true, router: { status: "unrouted", at, reason: tr("run.directFailed") } } : it.metadata ?? null,
			};
		});
		toast.error(tr("ed.share.projFailed", { msg: e instanceof Error ? e.message : tr("ed.share.channelDown") }));
		return false;
	} finally {
		if (reservation) void reservation.release().catch(() => {});
		for (const it of items) sendingProjects.delete(it.id);
	}
}

export function chooseDirectProject(id: string) {
	openDispatchExecution({
		ids: [id], chooseProject: true,
		submit: (items, override, project) => {
			if (project) void dispatchProjectBatch(items, project, override);
		},
	});
}

const PROJ_COUNT_KEY = "collector:projDispatchCounts";
function readProjDispatchCounts(): Record<string, number> {
	try {
		const v = JSON.parse(localStorage.getItem(PROJ_COUNT_KEY) ?? "{}") as Record<string, unknown>;
		const out: Record<string, number> = {};
		for (const [k, n] of Object.entries(v)) {
			if (typeof n === "number" && n > 0) out[k] = n;
		}
		return out;
	} catch {
		return {};
	}
}
function bumpProjDispatchCount(name: string, n: number): void {
	try {
		const cur = readProjDispatchCounts();
		cur[name] = (cur[name] ?? 0) + n;
		localStorage.setItem(PROJ_COUNT_KEY, JSON.stringify(cur));
	} catch {
		/* 计数只影响菜单排序，坏存储静默降级 */
	}
}

/** 置顶展示的项目数上限：计数>0 的超出此数也收进折叠区（长高频名单同样
 *  防溢出；折叠区可搜索可展开，不丢可达性）。 */
const PROJ_MENU_TOP = 8;

/** 多选「发项目」菜单（Main 的 SelectToolbar 入口）：本地项目名单镜像
 *  （同 openShareMenu 本地优先模式——有镜像零等待同步弹 + 后台刷 TTL；
 *  首用/空名单 force 拉一次再读），选定后确认执行设置。2026-11-14
 *  collector_7f4a1819 三件套：搜索框（项目太多）+ 计数徽标 + 计数降序
 *  置顶（零计数/超 TOP 的收「更多」折叠区）。onDispatched = 确认派发瞬间
 *  收尾（Main 侧摘焦点防 IME + 退出多选——乐观更新语义：条目离箱由
 *  dispatchProjectBatch 的乐观写驱动，不等 HTTP）。 */
export async function openProjectDispatchMenu(
	items: Item[],
	/** 菜单锚点：多选工具条按钮（HTMLElement）或右键菜单的坐标点（2026-11-14
	 *  用户插话「右键菜单新增发到项目」——无锚元素场景直接给视口坐标）。 */
	anchor: HTMLElement | { left: number; bottom: number },
	onDispatched?: () => void
) {
	if (items.length === 0) return;
	void refreshLocalProjects();
	let names = readLocalProjectNames();
	if (names.length === 0) {
		await refreshLocalProjects(true);
		names = readLocalProjectNames();
	}
	if (names.length === 0) {
		toast.error(tr("ed.share.batchProjEmpty"));
		return;
	}
	// 计数降序（稳定排序：同计数保持镜像原序），零计数/超 TOP 的折叠
	const counts = readProjDispatchCounts();
	const ranked = names
		.map((n) => ({ n, c: counts[n] ?? 0 }))
		.sort((a, b) => b.c - a.c);
	const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
	showItemMenuAt(
		rect.left,
		rect.bottom + 8,
		ranked.map(({ n, c }, i) => ({
			label: n,
			icon: "bot" as const,
			count: c > 0 ? c : undefined,
			folded: c === 0 || i >= PROJ_MENU_TOP,
			fn: () => openDispatchExecution({
				ids: items.map(it => it.id),
				project: n,
				submit: (current, override) => {
					if (current.some((it, i) => it.shareToUid !== items[i].shareToUid || it.resolved !== items[i].resolved))
						return toast.error(tr("run.itemsChanged"));
					onDispatched?.();
					const groups = groupByExecution(current, override);
					for (const group of groups) void dispatchProjectBatch(group, n, override);
				},
			}),
		})),
		{ search: { placeholder: tr("ed.share.projSearch") } }
	);
}

/** @collector 问答派发（dispatchAgent 的 collector 分支落地处）。 */
async function dispatchCollectorAgent(
	item: Pick<Item, "id" | "title" | "body" | "source" | "metadata">
): Promise<void> {
	const execution = executionOf(item.metadata) ?? DEFAULT_EXECUTION;
	// owner 判定用**数据面权威口径** isAdmin()（app-ticket claims 的 role，
	// 平台 owner/admin → "admin"）：platformRole 字段在登录链只初始化空串、
	// 从未回填（loadAuth()?.platformRole === "owner" 恒 false——别用）
	const isOwner = isAdmin();
	let key = "";
	let where = "";
	try {
		if (isOwner) {
			// owner：gw 公共通道（本地优先）——与 @agent 泛指派活同款落点
			const r = await postAgentDispatch({ execution, cwd: MAIN_AGENT_CWD, text: collectorBrief(item) });
			key = r.key;
			where = r.where;
		} else {
			// 成员：自己的私有 Agent（未配拦截——自己的服务器是唯一合法落点）
			const cfg = await fetchPvConfigCached().catch(() => null);
			if (!cfg?.configured) {
				toast.error(tr("ed.share.pvNotConfigured"));
				return;
			}
			const base = GW_URL ? ticketEndpoint(GW_URL) : "";
			const args = {
				execution,
				// ~ 展开通用落点（2026-11-07 collector_dce3716c：成员服务器上
				// owner 视角绝对路径不存在 → 「Mac 离线」假报错）
				cwd: PV_AGENT_CWD,
				text: collectorBrief(item),
				device: cfg.name || "agent",
			};
			const res = await fetch(`${base}/api/pv-agent/dispatch`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${gwToken()}` },
				body: JSON.stringify({ op: "dispatch", args }),
				signal: AbortSignal.timeout(30_000),
			});
			const r = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				data?: { key?: string; where?: string };
				error?: string;
				message?: string;
			};
			if (!res.ok || !r.ok || !r.data?.key)
				throw new Error(r.error ?? r.message ?? `HTTP ${res.status}`);
			key = r.data.key;
			where = r.data.where ?? "";
		}
		db.transact(
			db.tx.items[item.id].update({
				// 问答条目 = 任务流量口径（agent: 前缀；不进「已发送」消息视图，
				// 与 @agent 派活同族——处理中留在工作面，agent 销账后退场）
				shareToUid: agentShareValue(COLLECTOR_AGENT_ALIAS),
				metadata: dropPersonalOnShare(
					{
						...(item.metadata ?? {}),
						agentChat: { status: "dispatched", at: Date.now(), key, where },
					},
					agentShareValue(COLLECTOR_AGENT_ALIAS)
				),
			})
		);
		toast.success(tr("ed.share.collectorDispatched"));
	} catch (e) {
		toast.error(
			tr("ed.share.collectorFailed", {
				msg: e instanceof Error ? e.message : tr("ed.share.channelDown"),
			})
		);
	}
}

/** 派活入口：登记进 online-jobs（lib/online-jobs）——⌘N 多窗保存后要等这类
 *  联网序列跑完才销毁，否则占位已落、派发与终态被拦腰斩断。 */
export function dispatchAgent(
	item: Pick<Item, "id" | "title" | "body" | "source" | "metadata">,
	target?: AgentTarget | null,
	cancelled?: Set<string>
): Promise<void> {
	return trackOnlineJob(dispatchAgentInner(item, target, cancelled));
}

async function dispatchAgentInner(
	item: Pick<Item, "id" | "title" | "body" | "source" | "metadata">,
	target?: AgentTarget | null,
	/** 装饰点击取消的触发词集（quick-when cancelledWhenOf——2026-11-12
	 *  collector_402c201a 定时触发词高亮的取消闭环：点掉高亮的 @agent 派活
	 *  不转定时，降级即时派活）。 */
	cancelled?: Set<string>
): Promise<void> {
	const execution = executionOf(item.metadata) ?? DEFAULT_EXECUTION;
	const codex = execution.agent === "codex";
	const remote = (target?.pv && target.alias !== "agent") || (target?.device && target.device !== "mac");
	if (codex && (remote || (!isAdmin() && !target?.team && !target?.mac && !target?.proj))) {
		toast.error(tr("ed.execution.macOnly"));
		return;
	}
	// ── @collector 问答分流（2026-11-04 collector_87ecdde3）：内置问答 Agent
	//    走独立任务书/回写协议（答案进 metadata.agentChat，右上角浮窗消费），
	//    不吃定时意图分流（周期诉求由任务书兜底段自判转定时）。
	if (target?.collector) return dispatchCollectorAgent(item);
	// ── @mac 直派分流（2026-11-04 collector_162a93ca）：定向投 Mac 本机、
	//    projects 根开新项目会话——不吃定时意图分流（@mac 语义就是立即开
	//    新项目，周期诉求走 @agent 的定时分流）。
	if (target?.mac) return dispatchMacAgent(item);
	// ── @<项目名> 本地派活分流（2026-11-04 collector_f0874721）：定向投 Mac
	//    本机、cwd = 对应项目目录（尾 + 形态 = 根 + 任务书自建子目录）——
	//    同 @mac 不吃定时意图分流（本地派活语义就是立即执行）。
	if (target?.proj) return dispatchProjectAgent(item, target);
	// ── 定时意图分流（2026-11-02 用户定案「quick 窗 @agent，输入定时/循环相关
	//    的任务，应该要能触发；其他的维持现状」）：正文含将来时间/循环表达 →
	//    登记**定时任务**（条目原地转 schedule 形态，到点由调度体系派发执行，
	//    owner 条目归 router / 成员条目归其私有服务器自调度），不即时派活。
	//    分流做在本函数入口 = 四条保存路径（quick×2/Editor/语音）零改动接入。──
	const intent = scheduleIntentOf(`${item.title ?? ""}\n${item.body ?? ""}`, { cancelled });
	if (intent) {
		if (codex && !isAdmin()) {
			toast.error(tr("ed.execution.macOnly"));
			return;
		}
		await registerAgentSchedule(item, intent);
		return;
	}
	const base = GW_URL ? ticketEndpoint(GW_URL) : "";
	// ── 团队共享 Agent（2026-11-03 collector_9ba8eb90「@team-agent 即触发」）──
	// target.team = @team-agent：不查自己的私有 Agent 配置（共享语义——成员
	// 未配也能用），直接走 gw 公共通道（owner 拓扑本地优先：Mac 在线投 Mac、
	// 离线落 hong1）。请求带 via:"team-agent" + appId，worker 按该团队
	// settings teamAgent 行放行——前端名单/开关只是可见性闸，鉴权在服务端
	// fail-closed（行不在/关着一律 403）。
	if (target?.team) {
		try {
			const r = await postAgentDispatch({
				execution,
				cwd: target.cwd?.trim() || MAIN_AGENT_CWD,
				text: agentBrief(item),
				via: "team-agent",
				appId: currentAppId(),
			});
			db.transact(
				db.tx.items[item.id].update({
					shareToUid: agentShareValue(TEAM_AGENT_ALIAS),
					// 派发即进行中（无项目归属键 → 看板「通用」组）
					claimed: true,
					metadata: dropPersonalOnShare(
						{
							...(item.metadata ?? {}),
							agentDispatch: {
								execution,
								alias: TEAM_AGENT_ALIAS,
								key: r.key,
								where: r.where,
								at: Date.now(),
								team: true as const,
								// 排队受理也落档：auto-run 的「@提及派过不重复派」按 key 或 queued 判
								...(r.queued ? { queued: true } : {}),
							},
						},
						agentShareValue(TEAM_AGENT_ALIAS)
					),
				})
			);
			toast.success(
				r.queued
					? tr("ed.share.dispatchQueued")
					: tr("ed.share.dispatchedName", { name: r.where === "mac" ? tr("ui.mac") : tr("ui.cloud") })
			);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : tr("ed.share.channelDown"));
		}
		return;
	}
	// 配置确认（60s TTL 缓存）：@<自己的 Agent 名>/泛指 @agent 都要真实配置
	// 在身——镜像新鲜度有限（5min 刷新），派活前以 gw 现值兜底
	const cfg = codex ? null : await fetchPvConfigCached().catch(() => null);
	if (!cfg?.configured) {
		// @agent 通用派活（2026-11-02 用户定案「通用的让 agent 执行，不指定
		// 具体的机器，可以是本地也可以是云端（优先本地）」）：owner 未配私有
		// Agent 不再拦——走 gw 公共通道（cchive 本地优先：Mac 在线投 Mac、
		// 离线落 hong1）；成员未配置仍拦（自己的服务器是唯一合法落点，防占
		// owner 资源——2026-11-01「没配置就不允许 @agent」对成员不变）。
		if (!isAdmin()) {
			toast.error(tr("ed.share.pvNotConfigured"));
			return;
		}
		try {
			const r = await postAgentDispatch({ execution, cwd: target?.cwd?.trim() || MAIN_AGENT_CWD, text: agentBrief(item) });
			db.transact(
				db.tx.items[item.id].update({
					shareToUid: agentShareValue("agent"),
					// 派发即进行中（无项目归属键 → 看板「通用」组）
					claimed: true,
					metadata: dropPersonalOnShare(
						{
							...(item.metadata ?? {}),
							agentDispatch: {
								execution,
								alias: "agent",
								key: r.key,
								where: r.where,
								at: Date.now(),
								pv: false as const,
								// 排队受理也落档 queued：auto-run 的「@提及派过不重复派」按 key 或 queued 判
								...(r.queued ? { queued: true } : {}),
							},
						},
						agentShareValue("agent")
					),
				})
			);
			toast.success(
				r.queued ? tr("ed.share.dispatchQueued") : tr("ed.share.dispatchedName", { name: r.where === "mac" ? tr("ui.mac") : tr("ui.cloud") })
			);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : tr("ed.share.channelDown"));
		}
		return;
	}
	const pvName = cfg.name || "agent";
	// cwd：泛指/私有 target 无 cwd → PV_AGENT_CWD（~ 展开通用落点，
	// 2026-11-07 collector_dce3716c example-member 实锤：owner 视角绝对路径在成员
	// 服务器上不存在，agent 的目录缺失兜底「请 Mac 推代码」在无 Mac 隧道的
	// 成员机上永远报「Mac 离线」——~ 落点 agent 侧 mkdir 直接跑）
	const cwd = target?.cwd?.trim() || PV_AGENT_CWD;
	// 派活 op（同 gw 端点口径）
	const args = {
		execution,
		cwd,
		text: agentBrief(item),
		// device 定向 = 配置名（install.sh 的 CCHIVE_AGENT_ALIASES 锚点，
		// 命中 SELF_ALIASES 即用户服务器本机跑；hong1 同款 seed 部署
		// 侧别名表已含配置名）
		device: pvName,
	};
	// 分端路由（2026-11-01 五轮用户定案「桌面和 Android 能直连就直连」）：
	// App 原生 http 直连自己的服务器（一跳不绕）；web（https 页面被混合
	// 内容拦死）走 gw /pv-agent/dispatch 转发（CF→ECS relay）
	const { isDesktop, isAndroidApp } = await import("@/lib/platform");
	type DispatchRes = { ok?: boolean; data?: { where?: string; key?: string }; error?: string };
	const viaGw = async (): Promise<DispatchRes> => {
		const res = await fetch(`${base}/api/pv-agent/dispatch`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${gwToken()}`,
			},
			body: JSON.stringify({ op: "dispatch", args }),
			signal: AbortSignal.timeout(30_000),
		});
		const r = (await res.json().catch(() => ({}))) as DispatchRes;
		if (!res.ok || !r.ok || !r.data?.key) throw new Error(r.error ?? `HTTP ${res.status}`);
		return r;
	};
	let j: DispatchRes | null = null;
	try {
		if (isDesktop || isAndroidApp) {
			try {
				const creds = await fetchPvCredentials();
				const r = await agentDirectPost(creds.host, creds.port, creds.agentToken, { op: "dispatch_configured", args });
				j = r.json;
				if (r.status !== 200 || !r.json?.ok || !(r.json?.data as { key?: string } | undefined)?.key)
					throw new Error(r.json?.error ? String(r.json.error) : `HTTP ${r.status}`);
			} catch (e) {
				// 旧 App 兼容（桌面加载远程前端、Rust 侧 command 未随 web 更新）：
				// command 缺失是同步报错、请求未发出——回落 gw 转发无双派风险；
				// 其余错误（网络/超时，可能已派出）如实上抛，重试会双会话
				if (!(e instanceof PvCommandMissing)) throw e;
				j = await viaGw();
			}
		} else {
			j = await viaGw();
		}
		const key = j?.data?.key;
		if (!key) throw new Error(tr("ed.share.channelDown"));
		db.transact(
			db.tx.items[item.id].update({
				// 派活即标记（shareToUid=agent:<别名>——「发给我的」过滤/卡片
				// 收件显示沿用；与 metadata 同一事务原子落）
				shareToUid: agentShareValue(pvName),
				// 派发即进行中（私有 Agent 无项目归属键 → 看板「通用」组）
				claimed: true,
				// 派出去 = 待办标记作废（2026-10-30 collector_1952cfdf）
				metadata: dropPersonalOnShare(
					{
						...(item.metadata ?? {}),
						agentDispatch: {
							execution,
							alias: pvName,
							key,
							where: j?.data?.where ?? "",
							at: Date.now(),
							pv: true as const,
						},
					},
					agentShareValue(pvName)
				),
			})
		);
		// name===alias（私有 Agent 2026-11-02 起 name=Agent 名）只显一份，不再「hong1（@hong1）」叠字
		toast.success(
			target?.name === pvName
				? tr("ed.share.dispatchedName", { name: target?.name ?? "" })
				: tr("ed.share.dispatched", { name: target?.name ?? "", alias: pvName })
		);
	} catch (e) {
		toast.error(tr("ed.share.dispatchFailed", { msg: e instanceof Error ? e.message : tr("ed.share.channelDown") }));
	}
}

// maybeDispatchAgent（保存路径扫别名派活的旧入口）已随 2026-10-28 @ 即发送
// 退役：三编辑器/语音统一经 mention-targets 的 resolveMentions 消费（token
// 剥离 + target 直传），不再扫保存后的原文。

// ── 成员数据（2026-10-26 collector_b9b13be1 本地优先化）──
// 成员表在平台账户域、不在 realtime 数据面（settings entity 装不下），走
// HTTP + 本地快照：视图首帧读缓存秒开、后台刷新覆盖、离线回落上次快照。
// members-view 与 @选择器此前各自拉同一端点（两份缓存互不知晓）——统一
// 收口到这里一份。缓存 key 按数据域分域（换号/切团队都不串上一域的成员表）。
/** 成员/邀请 API 基址——**按当前团队**取（2026-10-28 多租户：每个 app 一份
 *  成员表）。调用时求值（勿在模块顶层固化 appId）。 */
export function platformAppBase(): string {
	return `https://api.realtimedb.pro/v1/platform/apps/${currentAppId()}`;
}

/** 邀请行（members-view 三级视图消费；平台 GET /members 附带 pending 邀请）。 */
export interface InviteRow {
	id: string;
	email: string;
	role: string;
	status: string;
	created_at: number;
	/** 邀请时指定的预设用户名（2026-10-26）：接受后写入成员账户（可改）。 */
	preset_username?: string | null;
}

export interface MembersData {
	members: MemberRow[];
	invites: InviteRow[];
}

const membersCacheKey = () =>
	myUid() ? `collector:members-data:${currentAppId()}/${myUid()}` : "";

/** 同步读成员缓存（视图首帧秒开；未登录/无缓存返回 null）。 */
export function readMembersCache(): MembersData | null {
	const key = membersCacheKey();
	return key ? (readLocalCache<MembersData>(key)?.data ?? null) : null;
}

// 内存 TTL（@选择器高频路径免网络；视图挂载刷新 force 直通）
let memberDataCache: { at: number; data: MembersData } | null = null;

// ── @ 别名（2026-11-02 collector_9c61ada4）：别名镜像读取与 @ 名单重建在
// member-aliases.ts（轻模块）；文件头 re-export 保持调用方 import 不动 ──


/** 拉成员+邀请（本地优先）：TTL 内走内存；失败（离线/中转不可达）回落
 *  内存 → 本地快照，都没有才抛错（首用从未成功过）。成功即持久化 +
 *  刷 @提及名单镜像。 */
export async function fetchMembersData(force = false): Promise<MembersData> {
	if (!force && memberDataCache && Date.now() - memberDataCache.at < 5 * 60_000)
		return memberDataCache.data;
	try {
		const token = await getValidToken();
		const res = await fetch(relayUrl(`${platformAppBase()}/members`), {
			headers: { Authorization: `Bearer ${token}` },
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) throw new Error(`members ${res.status}`);
		const j = (await res.json()) as { members?: MemberRow[]; invites?: InviteRow[] };
		const data: MembersData = { members: j.members ?? [], invites: j.invites ?? [] };
		memberDataCache = { at: Date.now(), data };
		const key = membersCacheKey();
		if (key) writeLocalCache(key, data);
		// @提及校验名单镜像（2026-10-25 collector_84c68653）：quick 窗独立
		// WebView 读镜像判定 @token 是否已知成员/Agent——这里唯一写点；
		// 2026-10-27 起存行结构（tokens+name+avatarUrl——@ 建议条要带头像）；
		// 2026-10-28 起 uid 必带（@ 即发送的收件人 + @自己判定依据）；
		// 2026-11-02 起 tokens 并入 @别名（rebuildMemberMentionRows 单点）
		rebuildMemberMentionRows(data.members);
		return data;
	} catch (e) {
		if (memberDataCache) return memberDataCache.data;
		const cached = readMembersCache();
		if (cached) return cached;
		throw e;
	}
}

/** 成员名单（@发送选择器等只要 members 的场景）。 */
export async function fetchMembers(force = false): Promise<MemberRow[]> {
	return (await fetchMembersData(force)).members;
}

/** 成员显示名（2026-10-28 用户定案「成员名统一 username（英文）」：平台
 *  资料体系 /me 的 username 是正式形态，@选择列表/成员管理/收件提示统一
 *  只显它；回退顺序定死 username → name → 邮箱前缀——前两者都缺的成员
 *  仍要可辨认，邮箱前缀是最后兜底（不显示完整 email）。 */
export const memberName = (m: MemberRow): string =>
	m.username?.trim() || m.name?.trim() || m.email.split("@")[0]!;

/** 成员展示名（2026-10-28 collector_352e5a51「@ 提示改成头像 + 展示名」）：
 *  name（显示名，如「乘风」）优先——@ 人/挑收件人认「人」不认账号形态，
 *  @ 建议条与 @发送菜单用它；成员管理列表仍用 memberName（username 优先，
 *  管理语境认账号）。回退链其余同 memberName。权威实现在 mention-targets
 *  的 memberDisplayNameOf（2026-11-02 挪轻链，别名镜像重建要用）。 */
export const memberDisplayName = memberDisplayNameOf;

/** 发送（update shareToUid——发送者须拥有该条目或 admin；乐观更新由 SDK）。
 *  sharedAt 留档（2026-10-28 collector_1b50cca5）：「已发送」视图的时间轴
 *  ——创建后再发送的场景 createdAt ≠ 发送时刻；read-modify-write 保留
 *  metadata 其他键（translations/agentDispatch 等）。 */
export function sendTo(item: Item, to: string) {
	db.transact([
		{
			op: "update" as const,
			entity: "items" as const,
			id: item.id,
			data: {
				shareToUid: to,
				// 发出去 = 待办/提醒等个人标志作废（2026-10-30 collector_1952cfdf
				// 「脱掉待办标志」+ collector_9b609c7e「发给对方的条目就不要进提醒
				// 了呀！」——先记后发场景条目带着识别的 dueAt，发出后不该再被到期
				// 横幅/系统通知弹醒）
				metadata: dropPersonalOnShare(
					{
						...((item.metadata as Record<string, unknown> | null) ?? {}),
						sharedAt: Date.now(),
					},
					to
				),
				// 还挂在「提醒」分类（先记时识别时间自动归入、随后发送）→ 一并
				// 脱离：提醒分类是「我的提醒」视图，发出去了就不是（撤回发送后
				// 条目回收集箱，重新编辑可再识别）
				...(item.category === REMIND_CAT && { category: null }),
			},
		},
	]);
	toast.success(
		to === TEAM
			? tr("ed.share.teamSent")
			: isAgentShare(to)
				? tr("ed.share.agentSent", { alias: to.slice("agent:".length) })
				: tr("ed.share.sent")
	);
}

// ── @发送自动翻译（2026-10-25 collector_fe1550ab：团队成员多语言；
//    2026-10-28 collector_530cb8ce「适配对方的语言」目标语言化）──
// 发给某成员时，若其常用语言（MemberRow.lang）非中文，后台把 title+body
// 译成**收件人的语言**（此前硬编码英文——印尼/多语成员只能拿到英文）挂
// 条目 metadata.translations[<收件人 uid>]——收件人点开条目即见双语
// （Editor 收件只读态渲染，见 Editor.tsx）。内容语言交给模型判断：已是
// 目标语言则回 NO_TRANSLATE 不落译文。翻译复用 /api/ask 非流式
// （OpenRouter 代理，模型走 ask 默认）；失败静默（原文照达，无译文——
// 收件端还有本地兜底翻译，见 share-translate.ts）。

/** 语言代码 → 语言名（翻译 prompt 用；AI 对「Bahasa Indonesia」这类自名
 *  识别远好于裸代码）。Intl.DisplayNames 兜底覆盖长尾语言。 */
export function langNameOf(code: string): string {
	const fixed: Record<string, string> = {
		zh: "中文",
		en: "English",
		id: "Bahasa Indonesia",
		ja: "日本語",
		ko: "한국어",
		es: "Español",
		fr: "Français",
		de: "Deutsch",
		ru: "Русский",
		pt: "Português",
	};
	if (fixed[code]) return fixed[code];
	try {
		return new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
	} catch {
		return code;
	}
}

/** AI 回执哨兵（发送/收件两侧共用：内容已是目标语言时不落译文）。 */
export const NO_TRANSLATE = "NO_TRANSLATE";

/** 翻译调用识别标记（worker /api/ask 靠它切换纯翻译 system——2026-11-02
 *  collector_ce7c0b59「收到了」翻车：翻译复用答疑通道，system 的答疑角色 +
 *  末尾界面语言强指令让模型对短内容自作主张回了段解释当译文。worker 侧
 *  同款常量做 startsWith 匹配，改这里必须同步 web/worker/ask.ts）。 */
export const TRANSLATE_MARK = "[机器翻译任务]";

/** 译文结构代次（2026-11-07 collector_a81ab210「不要全部挤在同一行，放到
 *  同一段里边」）：v2 = 段落结构保留版 prompt 的产物；v3 = 术语表版（2026-11-21
 *  collector_5e47373d：应用名 Collector 保留原文、inbox 译「收集箱」非「收件箱」）。
 *  读侧（myTranslationOf / sentTranslationOf / 收件端缓存）只认当前代次——
 *  存量旧译文（挤行/截断/术语错译时代产物）被判缺失，发送侧 watcher 与收件端
 *  兜底自动重翻一遍。**改 prompt 质量口径时 bump 这个值**即可触发全量重翻；
 *  worker share-tr-write 只透传不校验，数字约定两侧同步（同 TRANSLATE_MARK 模式）。 */
export const TR_STRUCT_V = 3;

/** 翻译 prompt（发送/收件两侧共用一份口径）。⚠️ 严格执行翻译（2026-11-02
 *  collector_ce7c0b59 用户定案「不要看我回什么内容，要严格执行翻译」）：
 *  无论内容是什么（哪怕是「收到了」这种确认语）都必须原样翻译——模型不
 *  判断「这值不值得翻」，唯一豁免 = 内容已是目标语言（哨兵/源头预判）。
 *  段落结构一一对应（2026-11-07 collector_a81ab210）：译文渲染走 markdown
 *  （单换行不分段），模型合并段落 = 挤成一大段不可读——明确逐段对应 +
 *  段间空行（worker translateSystem 同口径）。 */
export function translatePrompt(content: string, targetLang: string): string {
	const name = langNameOf(targetLang);
	return (
		`${TRANSLATE_MARK}把分隔线后的全部内容原样翻译成${name}。` +
		"这是一次机器翻译任务，不是对话：无论内容是什么（单词、短语、感叹、确认语、对话片段），" +
		"都必须严格执行翻译——禁止解释、禁止回答内容、禁止要求补充信息；" +
		"保留 markdown 结构与代码块，并严格保留原文的段落与换行结构：原文分成几段/" +
		"几个列表项/几行，译文就保持几段——逐段对应翻译，段落之间用一个空行分隔，" +
		"禁止把多段合并挤成一行或一段。只输出译文，不要任何前后缀。" +
		// 术语表（2026-11-21 collector_5e47373d「Collector 不要翻译，这是应用
		// 的名称」「翻译成收集箱，而不是收件箱」）：应用名是专名保留原文；
		// inbox 概念中文名定死「收集箱」。与 worker ask.ts translateSystem 同口径
		"术语表（必须遵守）：应用与产品名是专有名词，保留原文不翻译——Collector 一律" +
		"保留为 Collector，禁止意译成采集器/收集器/收藏家之类；Collector 应用里的 inbox" +
		"功能中文名是「收集箱」——译成中文时必须用「收集箱」，禁止用「收件箱」。" +
		`如果内容本身已经是${name}，只输出：${NO_TRANSLATE}\n\n---\n\n${content.slice(0, 6000)}`
	);
}

/** 翻译并写回（fire-and-forget；发送链调用，不 await）。 */
export async function translateForRecipient(
	item: Pick<Item, "id" | "title" | "body" | "metadata">,
	recipient: { account_id: string; lang?: string | null }
): Promise<void> {
	const target = recipient.lang;
	if (!target) return;
	// 是否需要翻译看**内容语言**（下方 langMatchesContent 预判），不看收件人
	// lang 是不是 zh——2026-11-02 collector_20e95cf2「回复发给我怎么是英文」：
	// 旧版 `target === "zh"` 早退假设「zh 收件人 = 内容必是中文」，回复方向
	//（外文成员 → 中文用户，正文是外文）整族漏翻。中文内容 + zh 收件人由
	// 预判拦（不跑 AI，行为等价）；外文内容 + zh 收件人现在正确预译。
	const content = `${item.title ? item.title + "\n\n" : ""}${item.body ?? ""}`.trim();
	if (!content) return;
	// 源头预判（2026-10-28 collector_02a6f664）：内容已是收件人语言 → 不发起
	// AI 调用（此前同语言内容也走模型，轻度改写漏网成假译文 →「查看原文」
	// 误显；展示层 translationDiffers 是第二道防线，这里断源）
	if (langMatchesContent(target, content)) return;
	try {
		const { askAI } = await import("@/lib/ask");
		const { answer } = await askAI(translatePrompt(content, target));
		// 译文==原文（模型对已是目标语言的内容会复述而非回哨兵）→ 不落假译文
		if (!answer.trim() || answer.trim() === NO_TRANSLATE || answer.trim() === content) return;
		// 译文书写系别与目标不符（2026-11-02 collector_ce7c0b59：模型没执行翻译、
		// 回了一段解释/对话——「目标 en 却回了中文说明」）→ 丢弃不落假译文
		if (translationLangMismatch(target, answer.trim())) return;
		// 写回走 gw 旁路 /api/share-tr-write（2026-11-05 collector_9c693061）：
		// 服务端 read-merge-write 原子合并 translations——AI 翻译 1-2 分钟窗口
		// 内收件人回执（readReceipt）等他人写入键不再被旧快照整列 SET 洗掉
		//（旧本地 transact 用发送时刻 metadata 快照，readReceipt 被洗 = 已读
		// 状态跨端不一致的根因）；失败静默——watcher 下轮重试（幂等判据是
		// translations[uid].text 存在，未落上就还会再跑）
		await writeShareTranslation(item.id, recipient.account_id, answer, target, TR_STRUCT_V);
	} catch {
		/* 翻译失败静默——原文已送达 */
	}
}

/** 译文原子写回（gw 旁路 share-tr-write：见 translateForRecipient 注释——
 *  服务端最新基线 merge，他人写入键不洗；share-team-tr 群发链同用）。
 *  fire-and-forget 容错：非 2xx 静默（watcher 重试兜底），网络层异常上抛由
 *  调用方 catch。 */
export async function writeShareTranslation(
	id: string,
	toUid: string,
	text: string,
	lang: string,
	v?: number
): Promise<void> {
	const { GW_URL, ticketEndpoint } = await import("@/lib/relay");
	const { gwToken } = await import("@/lib/platform-auth");
	const { currentAppId } = await import("@/lib/app-scope");
	const base = GW_URL ? ticketEndpoint(GW_URL) : "";
	const url = base ? `${base}/api/share-tr-write` : "/api/share-tr-write";
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: `Bearer ${gwToken()}` },
		body: JSON.stringify({ id, appId: currentAppId(), toUid, text, lang, ...(v !== undefined ? { v } : {}) }),
		signal: AbortSignal.timeout(15_000),
	});
	if (!res.ok) return; // 静默——幂等重试在 watcher
}

/** 收发译文读键族单点（2026-11-24 collector_9f0d85f1 搬列）：新 translations
 *  列优先，旧 metadata.translations 兜底——兜底覆盖旧客户端（未升级端仍写
 *  旧键）与回填前存量。全前端读译文一律经此（myTranslationOf/sent/
 *  sent-translate/share-team-tr），别再各处手拆 metadata。 */
export interface TrSlot {
	lang?: string;
	text?: string;
	v?: number;
	at?: number;
}
export type TrMap = Record<string, TrSlot>;

export function translationsOf(item: Pick<Item, "translations" | "metadata">): TrMap {
	const legacy = (item.metadata as Record<string, unknown> | null)?.translations as
		| TrMap
		| undefined;
	const col = item.translations as TrMap | null | undefined;
	return { ...(legacy ?? {}), ...(col ?? {}) };
}

/** 收件人自己的译文读取（translateForRecipient 写入的
 *  translations[myUid]——新列，metadata.translations 兜底）；无译文返回
 *  null。收件侧展示共用口径（Editor 的 TranslationBlock / SharedPreview
 *  全屏预览）。 */
export function myTranslationOf(
	item: Pick<Item, "translations" | "metadata">
): { lang: string; text: string } | null {
	const uid = myUid();
	const translations = translationsOf(item);
	const mine = uid ? translations[uid] : undefined;
	// 只认当前结构代次（TR_STRUCT_V，2026-11-07 collector_a81ab210）：旧代
	// 译文（段落挤行/截断漏译时代产物）当无译文——收件端判 none 走本地
	// 兜底重翻（ensureSharedTranslation），展示位即刻恢复
	return typeof mine?.text === "string" && mine.text && mine.v === TR_STRUCT_V
		? { lang: mine.lang ?? "", text: mine.text }
		: null;
}

/** 译文与原文是否真的不同（2026-10-28 collector_02a6f664「语言一致的
 *  就不要显示查看原文按钮了」）：发送侧落译文前只做**精确**比较
 *  （answer === content），模型对同语内容复述时常带空白/标点微差漏网成
 *  「假译文」（语言一致、内容几乎相同）——这里宽归一（压全部空白）再比，
 *  一致 = 没有第二语言内容可切换，「查看原文」入口（SharedCard 卡片按钮
 *  /SharedPreview 折叠区/Editor 译文块）一律不显示。
 *  第三道防线（2026-10-30 collector_f04c7763）：原文语言与译文语言一致
 *  （都判出确定性 CJK 系语言）→ 原文已是目标语言，无第二语言内容可
 *  切换，直接 false——前两道（源头预判/宽归一比对）都漏过的形态：图片
 *  条目 alt 噪音曾把 detectLangOf 稀释误判（已修），AI 对同语内容的轻度
 *  改写（翻译 alt/调标点）宽归一后不等，曾在收件侧落成「真译文」。 */
export function translationDiffers(
	item: Pick<Item, "title" | "body">,
	tr: { lang?: string; text: string } | null
): boolean {
	if (!tr) return false;
	const src = `${item.title ? item.title + "\n\n" : ""}${item.body ?? ""}`.trim();
	if (tr.lang) {
		const srcLang = detectLangOf(src);
		if (srcLang && srcLang !== "latin" && srcLang === tr.lang) return false;
	}
	const norm = (s: string) => s.replace(/\s+/g, "");
	return norm(tr.text) !== norm(src);
}

/** 撤回发送（仅 owner 本人——收件人只读动不了）。撤回即是「已发送」侧的
 *  移除动作（2026-10-30 collector_20476c75 用户定案「只需要撤回，不需要
 *  删除」——删除按钮/多选删除退役，撤回一家承担，内容不丢），**需确认**
 *  （同条定案「撤回时需要确认」——confirmDialog，与删除确认同款体验；
 *  取消返回 false 不动）。单条/批量共用（批量 = 单事务一次收回，确认
 *  文案带条数）。右键菜单撤回项走这里自动带确认。
 *  2026-11-02 collector_f606093c 撤回落位改版（「要放到已撤回折叠分组，
 *  不要放到收集箱！」）：撤回时写 metadata.recalledAt + recalledTo 留档
 *  （原收件人），成员/团队消息不再回收集箱——收进「已发送」视图底部
 *  「已撤回」折叠分组（isRecalledSentItem 口径，sent.ts），可一键重新
 *  发送（restoreShare）。agent 派活条目的撤回（AgentPreview 那路）留档
 *  里 to 是 agent: 前缀，isRecalledSentItem 不认——保持原落位回收集箱
 *  （收回任务语义不变）。 */
export function recallShare(item: Item) {
	return recallShares([item]);
}

export async function recallShares(items: Item[]): Promise<boolean> {
	if (items.length === 0) return false;
	const ok = await confirmDialog({
		title:
			items.length === 1
				? tr("ed.share.recallConfirmTitle")
				: tr("ed.share.recallNConfirmTitle", { n: items.length }),
		description: tr("ed.share.recallConfirmDesc"),
		confirmText: tr("ed.share.recall"),
	});
	if (!ok) return false;
	const at = Date.now();
	db.transact(
		items.map((it) => ({
			op: "update" as const,
			entity: "items" as const,
			id: it.id,
			data: {
				shareToUid: null,
				// 撤回留档（read-modify-write 基线 = live 推送的最新行）：
				// metadata 整列替换，未提及键 spread 保留
				metadata: {
					...((it.metadata as Record<string, unknown> | null) ?? {}),
					recalledAt: at,
					recalledTo: it.shareToUid,
				},
			},
		}))
	);
	toast.success(tr("ed.share.recalled"));
	return true;
}

/** 重新发送（「已撤回」分组的恢复动作，2026-11-02 collector_f606093c 撤回
 *  落位改版）：shareToUid 恢复为撤回前的收件人（recalledTo 留档）+ 清
 *  撤回两键——条目回「已发送」主列表原收件人分组，对方的「发给我的」
 *  重新可见。低危不加确认（再撤回有既有确认兜底）。 */
export function restoreShare(item: Item): void {
	const rec = recalledOf(item);
	if (!rec || isAgentShare(rec.to)) return;
	db.transact({
		op: "update",
		entity: "items",
		id: item.id,
		data: {
			shareToUid: rec.to,
			metadata: (() => {
				const meta = { ...((item.metadata as Record<string, unknown> | null) ?? {}) };
				delete meta.recalledAt;
				delete meta.recalledTo;
				return meta;
			})(),
		},
	});
	toast.success(tr("main.sentResendToast"));
}

/**
 * 弹收件人菜单（DOM 菜单同 showItemMenuAt 外观）：全团队 + 成员（排除
 * 自己）+ 当前收件人标记 + 撤回项。
 *
 * 成员名单本地优先（2026-10-28 用户四连修①「发送点击后不再有独立 HTTP
 * 往返」）：有本地快照（readMembersCache，fetchMembers 成功处持久化）即
 * 同步弹菜单零网络等待，后台 `void fetchMembers()` 刷新（5min 内存 TTL 门
 * ——TTL 内连后台请求都不发）；只有从未成功拉过的首用才等 HTTP。发送写入
 * 本身（sendTo）恒走 db.transact（WS 通道断网入队，离线优先）。
 *
 * onSent（2026-10-28 四连修③「发送后关编辑弹窗」）：成员/团队发送入队后
 * 回调——Editor 传 closeEditor（「归入即收起」同款交互），卡片右键菜单不传。
 */
export async function openShareMenu(item: Item, x: number, y: number, onSent?: () => void) {
	const me = myUid();
	const entries: {
		label: string;
		fn: () => void;
		icon?: "bot";
		avatar?: { name: string; url: string | null };
	}[] = [];
	const cached = readMembersCache()?.members ?? null;
	let members: MemberRow[] = [];
	if (cached) {
		members = cached;
		void fetchMembers().catch(() => {}); // 后台刷新（TTL 门内静默）
	} else {
		try {
			members = await fetchMembers();
		} catch {
			toast.error(tr("ed.share.membersFailed"));
			return;
		}
	}
	const cur = item.shareToUid ?? null;
	const mark = (to: string) => (cur === to ? " ✓" : "");
	entries.push({
		label: `${tr("ed.share.team")}${mark(TEAM)}`,
		fn: () => {
			sendTo(item, TEAM);
			onSent?.();
		},
	});
	// 自己的私有 Agent（2026-11-01 三轮定案：@ 场景全局通道退役，@ 只认自己
	// 的私有 Agent——镜像有配置才列；全局 agentTargets 循环已撤，其内部消费
	// 面 route-assign/auto-run/待阅继续不经这里）
	const pv = pvAgentTarget();
	if (pv) {
		entries.push({
			// name===alias（私有 Agent 2026-11-02 起 name=Agent 名）只显一份
			label: `${
				pv.name === pv.alias
					? pv.name
					: tr("ed.share.agentLabel", { name: pv.name, alias: pv.alias })
			}${mark(agentShareValue(pv.alias))}`,
			icon: "bot",
			// 真派活：dispatchAgent 内部一并写 shareToUid 标记 +
			// metadata.agentDispatch 记档 + 经 gw 转发自己的服务器（异步等 gw
			// 结果成功才标记——不接 onSent，弹窗留着等派活 toast）
			fn: () => void dispatchAgent(item, pv),
		});
	}
	for (const m of members) {
		if (m.account_id === me) continue;
		// 展示名（2026-10-28 collector_352e5a51：与 @ 建议条同口径——头像 +
		// 展示名，username 是账号形态不进挑选菜单；2026-11-02 collector_801358bb
		// 起别名优先：设置了 @别名 就先显示它——建议条/发送菜单/成员镜像
		// 三处同口径（aliasFirstDisplayName））
		const dn = aliasFirstDisplayName(m);
		entries.push({
			label: `${dn}${mark(m.account_id)}`,
			// 成员行前置头像（2026-10-27 collector_69e5737b）：有头像显头像、
			// 无头像首字母块——与 @ 建议条 MemberAvatar 同口径
			avatar: { name: dn, url: m.avatar_url ?? null },
			fn: () => {
				sendTo(item, m.account_id);
				onSent?.();
				// @发送自动翻译（2026-10-25）：收件人常用语言非中文且内容含
				// 中文 → 后台译文挂条目（收件人点开见双语）；LLM 调用保留
				// HTTP（/api/ask 代理），译文写回照旧 transact
				void translateForRecipient(item, m);
			},
		});
	}
	// 撤回发送（2026-11-08 collector_80f3b47d 纠正误退役：撤回恢复——
	// 「我说的是删除功能撤回，没说撤回功能本身不要」）
	if (cur) entries.push({ label: tr("ed.share.recall"), fn: () => recallShare(item) });
	showItemMenuAt(x, y, entries);
}
