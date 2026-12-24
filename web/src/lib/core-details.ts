// ─── 通知「核心 + 详情」两段式程序化强制（生产 notify Worker 版）───
// 2026-12-03 用户定案「memory 叫硬约束？程序化约束才是硬约束！！！」
// ⚠️ 正源 = 仓库根 src/notice-shape.ts（MCP 写侧）——本文件是 worker 副本，
//    gw-server 另有 scripts/collector-router/lib/core-details.mjs 镜像，三处同步。

export const DETAIL_SEPARATOR = "<!-- 详情 -->";
const SHORT_BODY_CHARS = 180;
const CORE_SOFT_LIMIT = 600;
const SEP_RE = /<!--\s*详情\s*-->/;

export type CoreDetailsResult =
	| { body: string; inserted: boolean; hint?: string }
	| { error: string };

export function ensureCoreDetails(raw: string, label = "正文"): CoreDetailsResult {
	const body = raw ?? "";
	if (!body.trim()) return { body, inserted: false };
	if (SEP_RE.test(body)) return { body, inserted: false };
	if (body.replace(/\s+/g, "").length < SHORT_BODY_CHARS)
		return { body, inserted: false };
	const m = /\n[ \t]*\n/.exec(body);
	if (m) {
		const head = body.slice(0, m.index).trimEnd();
		const headLen = head.replace(/\s+/g, "").length;
		const rest = body.slice(m.index + m[0].length);
		if (rest.trim()) {
			const inserted = `${head}\n\n${DETAIL_SEPARATOR}\n\n${rest.trimStart()}`;
			return {
				body: inserted,
				inserted: true,
				...(headLen > CORE_SOFT_LIMIT
					? {
							hint: `${label}已自动插入详情分隔行，但首段 ${headLen} 字偏长——请把首段压缩成一句结论，有待决定事项时将问题放在最前`,
						}
					: {}),
			};
		}
	}
	return {
		error: `${label}是整篇一段的长文本，无法区分核心与详情——请按两段式重写：第一段只写一句结论，有待决定事项时将问题放在最前，空行后独占一行 \`${DETAIL_SEPARATOR}\`，过程明细一律放在其后`,
	};
}
