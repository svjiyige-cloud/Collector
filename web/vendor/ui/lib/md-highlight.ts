/**
 * 轻量语法高亮（prismjs 按需语言子集）——查看面 Markdown 组件
 * （components/markdown.tsx）的 fence 代码块用：动态 import 本模块，
 * 无代码内容的查看面零加载成本，prism 不进主 chunk。collector 侧卡片
 * FenceBlock / ask-panel 同链路（web/src/lib/fence-highlight.ts 是本模块
 * 的 re-export——语言集/别名单点维护，改这里别改那边）。
 * token 配色由消费方全局 CSS 提供（collector：index.css 的
 * `pre code .token.*` 亮暗两套，~10 行 class，不引 prism 主题 css）。
 */
import Prism from "prismjs";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-ini";
import "prismjs/components/prism-json";
import "prismjs/components/prism-python";
import "prismjs/components/prism-toml";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-yaml";

/** 语言别名 → prism 注册名（shell 生态统一 bash——curl 同理；无语言标注
 * 按纯文本）。typescript 2026-10-30 补（collector_dc4c71be）：TS 项目的
 * Agent 报告常贴 ts 代码块，此前子集缺该 grammar 恒纯文本。
 * env/dotenv 2026-11-03 补（dash AI Tools 弹窗实锄件）：.env.local 的
 * KEY=VALUE 块此前恒纯文本，走 ini grammar（key/value 双色）。 */
const ALIAS: Record<string, string> = {
	sh: "bash",
	shell: "bash",
	zsh: "bash",
	console: "bash",
	curl: "bash",
	env: "ini",
	dotenv: "ini",
	ts: "typescript",
	jsx: "javascript",
	tsx: "typescript",
	py: "python",
	yml: "yaml",
};

/** HTML 转义（序列化时逐段应用） */
const escapeHtml = (s: string) =>
	s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 与 Tailwind 工具类撞名的 token 类型/别名（🚨 2026-11-03 dash AI Tools
 *  弹窗实锄件：prism-toml 的表头 token 类型是 "table"，拼出
 *  class="token table class-name" 撞上 Tailwind 的 display 工具类
 *  .table{display:table}——span 变块级独占一行，[mcp_servers.arc] 的
 *  括号被劈到上下两行。命中集内一律加 prism- 前缀规避（消费方配色按
 *  .token.<原名> 写的都不受影响——这些名本就不在配色表里）。 */
const TAILWIND_COLLIDING = new Set([
	"table",
	"flex",
	"grid",
	"block",
	"hidden",
	"inline",
	"inline-block",
	"inline-flex",
	"inline-grid",
	"flow-root",
	"contents",
	"list-item",
]);

/** token 树 → HTML（等价 prism stringify，但文本段过 escapeHtml——
 *  Prism.highlight 原样嵌内容：代码里的 <、>、& 直接进 innerHTML，如
 *  <YOUR_KEY> 占位符会被浏览器当未知标签吞掉（2026-11-03 dash AI Tools
 *  弹窗实锄件）。入口预转义也不行：&lt; 的 & 会被 grammar 再分词双重转义，
 *  故 tokenize 后序列化时转义。alias 补充 class（bash 的 "parameter" 等），
 *  撞 Tailwind 工具类的段加 prism- 前缀（见 TAILWIND_COLLIDING）。 */
function renderToken(t: Prism.Token | string): string {
	if (typeof t === "string") return escapeHtml(t);
	const cls = [t.type, ...(t.alias ? [t.alias].flat() : [])]
		.map((c) => (TAILWIND_COLLIDING.has(c) ? `prism-${c}` : c))
		.join(" ");
	const inner = Array.isArray(t.content)
		? t.content.map(renderToken).join("")
		: renderToken(t.content);
	return `<span class="token ${cls}">${inner}</span>`;
}

/** 高亮（返回 HTML；语言不支持返回 null 走纯文本）。 */
export function highlight(code: string, langRaw: string): string | null {
	const lang = ALIAS[langRaw] ?? langRaw;
	const grammar = Prism.languages[lang];
	if (!grammar) return null;
	try {
		return Prism.tokenize(code, grammar).map(renderToken).join("");
	} catch {
		return null;
	}
}
