// ─── `》/`>` + 公共项目名 = 推送到公共项目（2026-11-14 collector_12346555
//     多收集箱——用户定案的推送入口，与 @ 分离）───
// 纯函数域（lib/loop-command 的项目 token 扫描同族但独立语境）：
//   》site-audit 检查首页性能    → 新建条目直接落「site-audit」公共项目收集箱
//   》probe-测试桶bab2 xxx       → CJK 名同认（roster 精确匹配，最长前缀优先）
// 消歧与边界（与 /loop 的项目 token 规约对齐，别默默改掉既有能力）：
//   · 触发符族 = `》`/`>`。边界 = **负向 lookbehind**（2026-12-16
//     collector_119781e2 同族统一）：`》`/`>` 前是任意非词字符即触发——
//     行首/空白/标点/括号/图片 markdown 尾 `)` 后全认（quick 小窗截图插入
//     后光标紧贴图片，`![](...)》thesaui` 粘连形态是自然输入流，原版
//     「空白/行首」正向边界把它静默挡掉 = 本次事故根因）；词字符/汉字/
//     `.`-`=` 粘连后不触发，`a>b` 防误伤定案保持。与 @ 的 MENTION_SCAN
//     （2026-10-25 同坑同修的负向字符类）对齐——**以后新触发符一律照此
//     模式，别再用「空白/行首」正向边界**（中文语境 token 跟在标点后的
//     场景 @ 已踩过一次，这里第二次，遇到一个修一个是被用户点名过的）。
//     `》` 2026-11-20 起为推送**专职**触发符（collector_96d69c12 用户定案
//     「`》` 只触发公共项目归属」）——分类/待办/loop·稍后·草稿指令的
//     触发符族已同批退役 `》`（CAT_TOKEN/ANY_CAT_TOKEN/todoTokenRe/
//     CAT_LIVE/DEFER_TOKEN/STASH_TOKEN/CMD_RE），`》头+词` 不再触发任何
//     归类/指令语义；
//   · `/loop` 命中语境的 `》`归 loop-command 消费（parseInput 里 loop 先剥，
//     本模块在其后跑——保存面另有 `!loop` 门双保险）；loop 未命中时 `》`才归
//     本模块；
//   · `>` 后跟时间形态（稍后/later/Nm/H:MM）**仍是延后语义**——roster 精确
//     匹配天然不命中这些词，无需特判（schedule-intent 的延后域不受扰）；
//   · 引号/行内 code 掩蔽（等长换空格，偏移对位）、fence 行跳过；
//   · 未命中任何项目名 = 普通文本（不剥不推，同 loop 的 `>` 消歧口径）；
//   · 多个命中按文档序首个生效（仅剥除生效那个，其余留正文可见）。
// ⚠️ quick 桌面小窗是独立 JS 上下文（roster 订阅不在那跑——readProjectsCache
//    恒空）；2026-11-20 collector_96d69c12 续做起小窗经 localStorage push
//    镜像（features/items/projects 的 readPushMirror）拿名单——装饰/联想/
//    保存全链支持（lib/push-deco + PushSuggestBar），不再降级为右键菜单。
/** 触发符扫描：非词字符后的 》/> + 可选空白（名字起点在 match 末尾；
 * 负向 lookbehind，行首自动成立——见头注释边界域）。export 供 push-deco
 * （装饰/联想层）同源复用——两层零漂移。 */
export const TRIG_RE = /(?<![\w.\-=一-鿿])(?:[》>])[ \t　]*/gu;

/** 引号/行内 code 掩蔽（等长换空格——与 loop-command 的 maskProjLine 同协议；
 * export 同上，装饰层同源）。 */
export function maskLine(ln: string): string {
	return ln
		.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (f) => " ".repeat(f.length))
		.replace(/“[^”]*”/g, (f) => " ".repeat(f.length))
		.replace(/「[^」]*」/g, (f) => " ".repeat(f.length))
		.replace(/"[^"\n]*"/g, (f) => " ".repeat(f.length));
}

/**
 * 解析 `》<公共项目名>` 推送 token：命中返回 { text（剥除 token 后的正文）,
 * projectPush（项目名——原大小写）}；未命中返回原文与 null。
 * 名单 = 活跃公共项目名（调用方从 readProjectsCache 取；空名单零成本直通）。
 * 匹配 = 触发符后**最长前缀**精确命中（"site audit" 优先于 "site"），名字后
 * 须是空白/行尾（`》site-audit2` 不命中 site-audit）。
 */
export function stripProjectPush(
	text: string,
	projectNames: string[],
	skip?: Set<string>
): { text: string; projectPush: string | null } {
	const src = String(text || "");
	if (!src || projectNames.length === 0) return { text: src, projectPush: null };
	// 去重 + 长名优先（前缀贪心）；全空白名不参与
	const names = [...new Set(projectNames.map((n) => n.trim()).filter(Boolean))].sort(
		(a, b) => b.length - a.length
	);
	if (names.length === 0) return { text: src, projectPush: null };
	const lines = src.split("\n");
	let fence = false;
	for (let i = 0; i < lines.length; i++) {
		const ln = lines[i]!;
		if (/^\s*(?:```|~~~)/.test(ln)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		const masked = maskLine(ln);
		for (const m of masked.matchAll(TRIG_RE)) {
			const trigAt = m.index!;
			const nameAt = trigAt + m[0].length; // 名字起点（掩蔽等长，与原文对位）
			const rest = ln.slice(nameAt);
			const lower = rest.toLowerCase();
			const hit = names.find(
				(n) =>
					lower.startsWith(n.toLowerCase()) &&
					// 名字边界：其后是空白/行尾（粘连更长串不算命中）
					(nameAt + n.length >= ln.length || /[\s]/.test(ln[nameAt + n.length] ?? ""))
			);
			if (!hit) continue;
			if (skip?.has(hit)) continue; // 取消语义（装饰层取消 = 不剥不推）
			// 剥除：触发符 + 名字 + 尾随一个空白（@token 剥除同口径）
			lines[i] = ln.slice(0, trigAt) + ln.slice(nameAt + hit.length).replace(/^[ \t]/, "");
			return { text: lines.join("\n"), projectPush: hit };
		}
	}
	return { text: src, projectPush: null };
}

/** 解析入口（只要结果不要剥除文本——提示/装饰层用）。 */
export function parseProjectPush(
	text: string,
	projectNames: string[],
	skip?: Set<string>
): string | null {
	return stripProjectPush(text, projectNames, skip).projectPush;
}
