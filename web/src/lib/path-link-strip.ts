/**
 * 标题清洗的路径/链接 token 剥除层（纯函数）——本地路径与链接有卡片专门
 * 的展示位（路径行/链接行），不进标题/摘要。从 quick-parse 拆出（2026-11-06
 * 行数守卫，继 text-mask / cat-triggers 之后第三次拆分）；quick-parse
 * re-export 保持既有调用方 import 路径不变（cards.ts 的 firstPath 复用
 * 同一份定义）。
 */

/** 本地路径 token（至少两级）：POSIX 白名单前缀（macOS /Users/... 为主，
 *  兼容 /tmp /var /opt /etc /home/<name>）+ **Windows 盘符路径**
 *  （2026-10-26 Windows 端：`C:\Users\me\file.txt` / `D:/work/proj`——
 *  盘符单字母 + 反斜杠/正斜杠开头，段内排除 Windows 文件名非法字符，
 *  中文标点/空白同样截断）。`(?<![A-Za-z])` 防从多字母 token 中间起匹配
 *  （`http:/x` 这类单斜杠 URL 不会被当成盘符路径）。
 *  quick-parse 是纯函数底层，cards.ts 的 firstPath 复用同一份定义。 */
export const PATH_TOKEN_RE =
	/(?:\/(?:Users\/[^/\s]+|tmp|var|opt|etc|home\/[^/\s]+))(?:\/[\w.\-]+)+|(?<![A-Za-z])[A-Za-z]:[\\/][^\s\\/:*?"<>|]+(?:[\\/][^\s\\/:*?"<>|]+)+/;

/** 剥本地路径 token（2026-10-21 用户实锤「路径不应当作为标题」）：与
 *  stripInlineLinks 同口径——路径有卡片专门的路径行展示位，不进标题/摘要。
 *  反引号包裹的**纯路径**连壳整体剥（否则标题里留一对空反引号）；
 *  「路径 + 说明」同行只剥路径、说明留下。 */
export const stripPathTokens = (line: string): string =>
	line
		.replace(/(\\`|`)([^`\n]+)\1/g, (full, _q: string, c: string) => {
			const t = c.trim();
			if (!PATH_TOKEN_RE.test(t)) return full;
			// 去掉路径后还剩别的字 = 路径是行内引用的一部分，保留原 span
			const rest = t.replace(new RegExp(PATH_TOKEN_RE.source, "g"), "").trim();
			return rest ? full : " ";
		})
		.replace(new RegExp(PATH_TOKEN_RE.source, "g"), " ")
		.replace(/\s+/g, " ")
		.trim();

/** 标题里被剥链接的占位标记（2026-11-07 collector_dce3716c 用户定案「可以
 *  提取行内代码块的链接，但把它替换成占位，特殊显示。然后标题下方再渲染
 *  那个链接，前边附上占位的那个符号」）：`` `[链接]` `` 形态——反引号壳让
 *  标题渲染（TitleText → titleSegments）切成 kbd 键帽段，占位天然获得
 *  「特殊显示」；卡片链接行前缀同款 `[链接]` 文本（不带壳——链接行不是
 *  code span 语境），两头符号呼应，标题占位 ↔ 链接行可对应。 */
export const LINK_PLACEHOLDER = "[链接]";
const LINK_SPAN = `\`${LINK_PLACEHOLDER}\``;

/** 占位独占行（2026-11-09 collector_4dccc42a 用户定案「像这种不会出现在文中
 *  链接就不要用占位了呀，从标题中砍掉，然后放到标题下渲染成链接就好了」）：
 *  剥完只剩占位 span（其间/首尾至多空白与连接性标点）的行 = 链接独占行
 *  ——链接不嵌在句中，占位没有「标记句中位置」的语义，独占成行是纯噪音
 *  （实锤 collector_5aeb2a42：首行尖括号 autolink 独占，标题显示成 [链接]
 *  键帽、真正的说明行被挤到摘要）。这样的行返回空串——firstMeaningfulLine
 *  的 filter / excerptSource 的 isSrc 同步视为无字行，标题让位给下一个有
 *  文字的行，链接走标题下的链接行（firstUrl 展示位）。占位继续服务
 *  「链接嵌在句中」的形态（2026-11-07 引入语义不变）。 */
const LINK_SPAN_ONLY = /^(?:\s*(?:\\`|`)\[链接\](?:\\`|`)[\s,，.。;；、]*)+$/;

/** 剥行内链接形态（2026-09-29 用户实锤「flue 支持的模型列表：<https://…>」
 *  进了标题）：尖括号 autolink 与裸 URL 换成占位（此前整体剥空——链接
 *  「凭空消失」，2026-11-07 collector_dce3716c example-member 实锤 `` `https://…` ``
 *  在标题里被吞）；markdown 链接 [文字](url) 留文字部分——标题只承载语义
 *  文字，链接走卡片专门的链接行。
 *  code span 内 URL（2026-11-07）：span 保壳换内容——纯 URL span 内容
 *  整体换成占位（`` `https://x` `` → `` `[链接]` ``）；「说明 + URL」混合
 *  span 只换 URL 段（`` `见 https://x` `` → `` `见 [链接]` ``）。span 处理
 *  必须先于裸 URL 剥除——裸 URL 正则不认反引号边界，后跑会把闭壳反引号
 *  一起吃掉留孤对（example-member 实锤的原始形态）。
 *  链接独占行整体让位（见 LINK_SPAN_ONLY）——占位只保留在句中。 */
export const stripInlineLinks = (line: string): string => {
	const out = line
		// code span 先行（见上）；非 URL span 原样保留。span 首尾空白随替换
		// 收掉（`` `https://x ` `` 的尾空格；CommonMark 的 span 渲染本就 strip
		// 首尾空白，显示语义不变）
		.replace(/(\\`|`)([^`\n]+)\1/g, (full, q: string, c: string) =>
			/https?:\/\//.test(c)
				? q + c.replace(/https?:\/\/\S+/g, LINK_PLACEHOLDER).trim() + q
				: full
		)
		.replace(/<https?:\/\/[^>]+>/g, LINK_SPAN)
		// 链接文字本身是 URL（含 `**url**` 加粗包裹——别处复制来的加粗链接，
		// 2026-10-29 collector_92f3e044 实锤「标题里冒孤立 **」）：整段换占位
		// ——保留文字再走裸 URL 剥除会留下孤立的强调标记，把标题里后续的
		// `**粗体**` 配对打断（displayLine 只剥成对标记）
		.replace(
			/\[([^\]]*)\]\(https?:\/\/[^)]*\)/g,
			(_full, text: string) =>
				/^\*{1,3}\s*https?:\/\/\S+\s*\*{1,3}$/.test(text.trim()) ? LINK_SPAN : text
		)
		.replace(/https?:\/\/\S+/g, LINK_SPAN)
		.replace(/\s+/g, " ")
		.trim();
	return LINK_SPAN_ONLY.test(out) ? "" : out;
};
