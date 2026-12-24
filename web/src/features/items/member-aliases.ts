// ── @ 别名（2026-11-02 collector_9c61ada4「用户名叫 Edz，那我整一个 edan
//    的别名，下次 @edan 也能触发生效」）──
// 真源 = 云端 settings 行 memberAliases（Record<uid, alias>，useSetting 跨端
// 同步）；本模块零 HTTP 读它的 localStorage 镜像（collector:setting:<key>，
// readAgentTargets 同款）——别名进 MemberMentionRow.tokens 后，高亮/@ 建议/
// 保存消费/语音口述归一全链路自动生效（全走 token 域，零额外接线）。
// 刻意独立轻模块（不进 share.ts——那条链拖 actions/db 等重依赖，成员管理
// 保存别名处与组件级测试都要轻链可及）。
import {
	memberDisplayNameOf,
	memberMentionTokens,
	mentionPrimaryToken,
	resetMentionListCache,
	writeMemberMentionRows,
} from "./mention-targets";

const ALIASES_MIRROR_KEY = "collector:setting:memberAliases";

/** rebuild 的成员入参（MemberRow 的结构子集——不引 share 类型保零链）。 */
export interface AliasMemberRow {
	account_id: string;
	email: string;
	name: string | null;
	username?: string | null;
	avatar_url?: string | null;
}

/** 别名镜像（uid → alias；脏数据静默空表）。 */
export function readMemberAliases(): Record<string, string> {
	try {
		const v = JSON.parse(localStorage.getItem(ALIASES_MIRROR_KEY) ?? "{}") as unknown;
		if (!v || typeof v !== "object" || Array.isArray(v)) return {};
		const out: Record<string, string> = {};
		for (const [k, av] of Object.entries(v as Record<string, unknown>)) {
			if (typeof av === "string" && av.trim() && /^[\w.\-一-鿿]+$/.test(av.trim()))
				out[k] = av.trim();
		}
		return out;
	} catch {
		return {};
	}
}

/** 别名优先展示名（2026-11-02 collector_801358bb「我不是设置了别名嘛，为什么
 *  头像右侧显示的还是他自己的用户名？应该优先显示我设置的别名！」）：别名
 *  是用户给成员设置的称呼——比 name/username 更强的显示信号，@ 建议条 chip /
 *  @发送菜单 / 团队成员名单一律以它为第一显示；回退链不变（name → username →
 *  邮箱前缀）。aliasesOverride 显式传入优先（保存路径的乐观值——useSetting
 *  镜像要等云端 live 回推才落盘，读镜像会拿到旧值）。 */
export function aliasFirstDisplayName(
	m: { account_id?: string; email: string; name: string | null; username?: string | null },
	aliasesOverride?: Record<string, string>,
): string {
	const a = (aliasesOverride ?? readMemberAliases())[m.account_id ?? ""];
	return a || memberDisplayNameOf(m);
}

/** 成员表 → @提及镜像行（tokens 并入别名；fetchMembers 成功处与成员管理
 *  保存别名处共用——别名改了不重拉成员也能即时重写名单）。aliasesOverride
 *  显式传入优先（保存路径的乐观值——useSetting 镜像要等云端 live 回推才
 *  落盘，读镜像会拿到旧值）。写后失效名单缓存（保存消费/按钮判定 5s TTL
 *  缓存即时刷新；装饰层自然过期）。 */
export function rebuildMemberMentionRows(
	members: AliasMemberRow[],
	aliasesOverride?: Record<string, string>,
): void {
	const aliases = aliasesOverride ?? readMemberAliases();
	writeMemberMentionRows(
		members.map((m) => {
			const alias = aliases[m.account_id];
			return {
				tokens: [
					...memberMentionTokens([m]),
					...(alias ? [alias] : []),
				],
				// 展示名（2026-10-28 头像+展示名口径；2026-11-02 collector_801358bb
				// 起别名优先——用户设置的别名就是对这个人的称呼，chip 主文本
				// 首选它，无别名回退 name → username → 邮箱前缀）
				name: alias || memberDisplayNameOf(m),
				avatarUrl: m.avatar_url ?? null,
				uid: m.account_id,
				// 点选插入 token 与显示名保持同形（显示别名插 @别名——别名经
				// 域校验本就是合法 token，在 tokens 里高亮/发送照常）；无别名
				// 走原链：展示名合法即插展示名，否则 username → 邮箱前缀
				primary: alias || mentionPrimaryToken(m),
			};
		}),
	);
	resetMentionListCache();
}
