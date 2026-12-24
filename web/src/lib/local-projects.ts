// ─── 本地项目清单（2026-11-04 collector_f0874721「@ 本地的项目名，在对应的
//     项目下派活（本地执行）」）───
// @<项目名> 的名源：桌面 Tauri 命令 list_local_projects 一次 readdir 列
// ~/.p/projects/ 一层项目目录名（排除 Collector 工作树，不递归；
// 60s TTL 镜像 + 建议条唤起时后台刷新，同 fetchMembersData 模式——绝不每
// keystroke 打 invoke）。仅桌面端（用户定案「仅限桌面端，移动端就不用了」；
// Web 浏览器/移动端镜像恒空 = 候选不出现）；owner 门在消费层
// （mention-targets 的 localProjectMentionsEnabled——本模块只管搬名单）。
// localStorage 镜像跨窗共享（quick 小窗独立 WebView 同 agentTargets 模式）；
// 本模块零重依赖（platform + 动态 invoke），mention-targets 静态 import 不拖链。
import { isDesktop } from "@/lib/platform";

const MIRROR_KEY = "collector:localProjects:v2";
const TTL = 60_000;

/** @token 合法的项目名（ASCII 词/点/横线，≤64）：目录名带空格/中文进不了
 *  token 域（MENTION_SCAN 扫不出 = 死 token），worker safeAgentCwd 也不放行
 *  非 ASCII——源头过滤，候选里干脆不出现（要新建中文名项目用 @<名>+，任务书
 *  让 Agent 落成 kebab-case 目录）。 */
const NAME_RE = /^[\w.\-]{1,64}$/;

/** 与内置 @别名/哨兵撞名的项目目录不进名单（team/agent/mac/collector——
 *  撞名时内置语义优先，项目候选反而是假引导）。 */
const RESERVED = new Set(["team", "agent", "mac", "collector"]);

/** 读项目名镜像（同步、可 stale——候选容忍上一个 TTL 窗口的旧名单；脏数据
 *  /未刷新返回空表）。非法名/撞内置别名/大小写重复已在读取层滤掉。 */
export function readLocalProjectNames(): string[] {
	try {
		const raw = localStorage.getItem(MIRROR_KEY);
		if (!raw) return [];
		const v = JSON.parse(raw) as { names?: unknown } | null;
		if (!Array.isArray(v?.names)) return [];
		const seen = new Set<string>();
		const out: string[] = [];
		for (const n of v.names) {
			if (typeof n !== "string" || !NAME_RE.test(n)) continue;
			const low = n.toLowerCase();
			if (RESERVED.has(low) || seen.has(low)) continue;
			seen.add(low);
			out.push(n);
		}
		return out;
	} catch {
		return [];
	}
}

let refreshing = false;

/** 后台刷新镜像（fire-and-forget 用法；60s TTL 内零 invoke）。非桌面端直接
 *  返回（移动端/Web 无命令也无场景）；旧包装新前端时 invoke 报 unknown
 *  command——吞掉保持旧镜像（升级装包后自然可用）。 */
export async function refreshLocalProjects(force = false): Promise<void> {
	if (!isDesktop) return;
	try {
		const raw = localStorage.getItem(MIRROR_KEY);
		if (!force && raw) {
			const at = (JSON.parse(raw) as { at?: unknown } | null)?.at;
			if (typeof at === "number" && Date.now() - at < TTL) return;
		}
		if (refreshing) return; // 并发唤起去重（主窗+建议条同时触发）
		refreshing = true;
		try {
			const { invoke } = await import("@tauri-apps/api/core");
			const names = (await invoke("list_local_projects")) as unknown;
			if (Array.isArray(names))
				localStorage.setItem(MIRROR_KEY, JSON.stringify({ at: Date.now(), names }));
		} catch {
			/* 命令缺失（旧 Rust 壳）/WebView 竞态：保持旧镜像 */
		} finally {
			refreshing = false;
		}
	} catch {
		/* quota/隐私模式：静默 */
	}
}
