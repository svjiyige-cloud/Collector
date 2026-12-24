"use client";

import {
	localizeIsoTimes,
	normalizeAgentMd,
} from "@unified-service/ui/lib/md-normalize";
import { chartDataOf, tableMatrix } from "@unified-service/ui/lib/md-table-data";
import { cn } from "@unified-service/ui/lib/utils";
import { isValidElement, type ReactNode, useEffect, useMemo, useState } from "react";
import { MdTableChart } from "@unified-service/ui/components/md-chart";
import ReactMarkdown, {
	type Components,
	defaultUrlTransform,
} from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownProps {
	children: string;
	className?: string;
	/** 指定时刻排版时保留原始 ISO 串，由插件在解析后区分正文、代码和链接。 */
	remarkTimePlugin?: () => (tree: MdNode) => void;
	/** 追加放行的 URL scheme（2026-11-07 同族）：react-markdown 默认
	 *  urlTransform 只放行 http(s)/mailto 等白名单，其余协议（应用自定义
	 *  标记如 img-pending:）会被清成空串——消费方的 img/链接组件就收不到
	 *  原始值了。这里按前缀透传这些 scheme，其余照走默认清洗。 */
	extraUrlSchemes?: string[];
	/** 图片渲染件覆盖（2026-11-07 collector_ebf41c6a/RK05WzeG 派生）：消费方
	 *  注入应用侧 img 组件（URL 中转改写 / 待同步占位等——通用包不感知应用
	 *  域逻辑）。缺省 react-markdown 裸 <img>（原行为，通用查看面零改动）。 */
	img?: Components["img"];
	/** 链接渲染件覆盖（2026-11-14 collector_5d8e5f4d 派生，与 img 同模式）：
	 *  消费方注入应用侧 a 组件（附件/视频/待同步标记的点击分流）。缺省裸
	 *  <a>（原行为）。 */
	a?: Components["a"];
}

/** 默认清洗 + 追加 scheme 前缀透传（Markdown 的 urlTransform prop）。 */
function allowExtraSchemes(extra: string[]): (uri: string) => string {
	const pre = extra.map((s) => (s.endsWith(":") ? s : `${s}:`));
	return (uri: string) =>
		pre.some((p) => uri.startsWith(p)) ? uri : defaultUrlTransform(uri);
}

/**
 * 轻量 Markdown 渲染器（支持 GFM）。
 * 排版用 Tailwind utility 直写在组件上，不依赖 typography 插件。
 *
 * 间距口径（2026-10-29 collector_fd18ad6f「Agent 通知里边……宽松一些，不要
 * 全挤到一起了」）：段落 8px、列表/代码块/引用块上下各 8px、列表项之间 4px、
 * 标题上下留白——此前段落只有 6px 且列表项零间距，长报告读起来糊成一块。
 *
 * 内容归一（同日同条目「不要用圆圈序号，要用 md」）：渲染前过一遍
 * `normalizeAgentMd`（lib/md-normalize.ts）——存量/别项目 Agent 写的
 * ①②③ 枚举转 `- ` 列表、`**标签**:内容` 补空格。只改展示不动数据，
 * 幂等；所有走本组件的查看面（通知 / AI 备注 / 分享预览 / 发版说明）统一生效。
 *
 * 时刻本地化（2026-10-29 collector_cce30ae8 用户需求「Agent 给我的通知或
 * 备注里的时间，必须用本地时间，不要用 UTC 时间」）：归一后再过一遍
 * `localizeIsoTimes`——正文里带时区标记的 ISO-8601 时刻（Agent / 服务端
 * 写入侧的机器格式）换算成读者设备时区的 YYYY-MM-DD HH:mm:ss。挂在本
 * 组件单点 = 所有 md 查看面（AI 备注 / 探索成果 / 通知 / 分享预览）零配置
 * 生效；无时区标记的裸时间串语义不明，不动。
 *
 * 长链接断行（2026-11-01 collector_6509aba7「已发送消息弹窗链接过长，
 * 应该自动换到下一行」）：[&_a]:break-all——URL 无空格无自然断点，默认
 * overflow-wrap 不拆词会整条撑宽容器（弹窗被顶开/溢出被裁）。链接文本
 * 几乎都是 URL，任意字符断（与触屏 fence 代码块 break-all 同口径——
 * 无「词」语义的串任意断点无妨）；挂在组件单点 = 全部 md 查看面统一。
 *
 * 行内 code 断行（2026-11-22 collector_fc59cfd4「一些行内代码块溢出弹窗
 * 内部的灰块」）：inline code 默认 overflow-wrap:normal，`git clone
 * https://…` 这类无空格长串（多为命令/URL）在窄弹窗必撑出容器、灰底块
 * 连同文字溢出弹窗右缘。`[&_code]:break-words` 只在超过行宽时断词（普通
 * 短 code 排布不变）；fence 代码块显式 `[&_pre_code]:break-normal` 复原
 * 既有代码块纪律（2026-11-03 两次实锤：代码块一律 whitespace pre + 横向
 * 滚动、不折行），不受本条影响。
 *
 * fence 代码块高亮（2026-10-30 collector_dc4c71be「Agent 所写条目的预览
 * 弹窗那边，代码块部分没有高亮」）：react-markdown 默认裸 <pre><code>
 * 无配色——pre 接管（MdCodeBlock），动态 import lib/md-highlight
 * （prismjs 按需语言子集），HTML 回来替换纯文本。挂在本组件单点 = 所有
 * md 查看面与卡片 FenceBlock / ask-panel 同观感（token 配色由消费方全局
 * `pre code .token.*` CSS 提供）；不支持的语言/无标注 = 纯文本原样。
 *
 * 删除线只认双波浪（2026-11-10 collector_07791368「中间那么多被划掉的」）：
 * remark-gfm 默认 singleTilde=true，单个 `~` 也能开合删除线——时间区间
 * `10:41~10:43` 与 `（10:37~13:29）` 两个单波浪一开一合，中间整段被误划。
 * 关掉 singleTilde 对齐 GitHub 行为（~~双波浪~~ 仍删线，单波浪按字面渲染）。
 */
function MdCodeBlock({ children }: { children?: ReactNode }) {
	const codeEl = isValidElement<{ className?: string; children?: ReactNode }>(
		children
	)
		? children
		: null;
	const lang =
		/language-([\w-]+)/.exec(codeEl?.props.className ?? "")?.[1] ?? "";
	const text = extractText(codeEl?.props.children);
	const [html, setHtml] = useState<string | null>(null);
	useEffect(() => {
		let alive = true;
		setHtml(null); // text/lang 变了先回纯文本，高亮回来再换
		if (!text) return;
		const run = async () => {
			try {
				const { highlight } = await import(
					"@unified-service/ui/lib/md-highlight"
				);
				const h = highlight(text, lang);
				if (alive && h) setHtml(h);
			} catch {
				// 高亮失败保持纯文本
			}
		};
		run();
		return () => {
			alive = false;
		};
	}, [text, lang]);
	// 结构保持 <pre><code>，调用方的 [&_pre]/[&_pre_code] 样式链不变
	return (
		<pre>
			{html == null ? (
				<code>{text}</code>
			) : (
				<code dangerouslySetInnerHTML={{ __html: html }} />
			)}
		</pre>
	);
}

/** md 表格渲染（2026-11-23 collector_66ae7616 用户需求「表格块渲染出来，
 *  能横向滚动，否则会挤压」）：GFM 表格此前无任何样式——裸 <table> 无边
 *  框无 padding（看着像没渲染成表格），部分查看面又被 table-fixed+w-full
 *  压成均分窄列（数据表折成竖条）。单点接管：滚动容器包住表格，表格
 *  w-max min-w-full——内容窄时铺满容器、内容宽时按内容宽在容器内横向
 *  滚动（列不挤压不折行）。滚动条隐藏与 fence 块同口径；单元格网格边框
 *  + 表头底色走子选择器；th nowrap（连字符表头不断行），td max-w-60 护栏
 *  （长文本单元格折行，表格不被撑到无限宽）；remark-gfm 的列对齐（:-/:-:）
 *  落在 th/td 内联 style 上，优先级高于类，自然生效。挂本组件单点 = 全部
 *  md 查看面（通知 / AI 备注 / 分享预览 / Agent 回答等）统一生效。
 *
 *  表格→图表入口（2026-11-23 collector_b5696e17 用户需求「表格自动识别
 *  数据，可视化，下边放个按钮打开交互式图表」）：children 抽矩阵 +
 *  chartDataOf 判定数值形态（lib/md-table-data 纯函数），可画图才在表下
 *  渲染 MdTableChart（components/md-chart：就地展开的交互图——线/柱、
 *  悬停 tooltip、图例显隐）。挂本单点 = 所有 md 查看面的数据表统一可画。 */
function MdTable({ children }: { children?: ReactNode }) {
	const chart = useMemo(() => {
		const m = tableMatrix(children);
		return m ? chartDataOf(m) : null;
	}, [children]);
	return (
		<div className="my-2">
			<div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
				<table className="w-max min-w-full border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_td]:max-w-60 [&_th]:border [&_th]:border-border [&_th]:bg-muted/60 [&_th]:px-2 [&_th]:py-1 [&_th]:font-medium [&_th]:whitespace-nowrap">
					{children}
				</table>
			</div>
			{chart && <MdTableChart data={chart} />}
		</div>
	);
}

const extractText = (n: ReactNode): string =>
	typeof n === "string"
		? n
		: Array.isArray(n)
			? n.map(extractText).join("")
			: typeof n === "number"
				? String(n)
				: "";

// ─── 自动链接吞进的 CJK 尾巴劈回正文（2026-11-05 collector_ebdc1818 用户实锤
//     「AI 备注的链接下划线把后边括号的内容也给划了，后边那些不是链接」）───
// remark-gfm 的 extended autolink 吞 URL 后**所有非空白字符**、只裁 ASCII
// 尾部标点——中文/全角括号紧跟 URL 时整段被划进下划线（href 里中文被百分号
// 编码，实测「https://x.com（说明）——文案」一路划到第一个空格才停）。真实
// URL 不含非 ASCII（域名 punycode、路径百分号编码），在 AST 层把 link 节点
// 从第一个非 ASCII 字符处截断、尾巴劈回正文文本节点。自动链接只认「文本与
// url 全等（或仅差 scheme 前缀，www 自动链接形态）」形态；2026-11-07
// collector_f1f3cd75 起另认**编辑器 linkify 吞尾出的显式链接**（label 以 URL
// 裸形态开头、紧跟非 ASCII 尾巴，如 `[html.to.design，还有…](http://
// html.to.design)`——占位处继续输入中文继承了 link mark），同样按 URL 截断、
// 尾巴劈回正文；其它显式 [label](url) 的 label 是作者写的展示文本，不动。
// 纯展示层，不动存储；挂本组件单点 = 全部 md 查看面（通知 / AI 备注 /
// 分享预览）统一生效。
interface MdNode {
	children?: MdNode[];
	type?: string;
	url?: unknown;
	value?: unknown;
}

const NON_ASCII = /[^\p{ASCII}]/u;

function remarkTrimAutolinkCjk() {
	const trim = (parent: MdNode): void => {
		const kids = parent.children;
		if (!kids) return;
		for (let i = 0; i < kids.length; i++) {
			const node = kids[i];
			if (!node) continue;
			trim(node);
			if (node.type !== "link" || typeof node.url !== "string") continue;
			const url = node.url;
			if (node.children?.length !== 1) continue;
			const text = node.children[0];
			if (!text || text.type !== "text" || typeof text.value !== "string")
				continue;
			if (NON_ASCII.test(url)) {
				// 自动链接形态：显示文本就是 url 本身（www 形态差个 scheme 前缀）
				if (
					text.value !== url &&
					text.value !== url.replace(/^https?:\/\//, "")
				)
					continue;
				const cut = url.search(NON_ASCII);
				if (cut <= 0) continue;
				const head = url.slice(0, cut);
				const tail = url.slice(cut);
				// scheme 后面什么都剩不下 = 不是合法 URL，整个退链成纯文本
				if (!/^https?:\/\/\S/.test(head)) {
					kids[i] = { type: "text", value: text.value };
					continue;
				}
				node.url = head;
				node.children = [
					{
						type: "text",
						value: text.value.slice(0, text.value.length - tail.length),
					},
				];
				kids.splice(i + 1, 0, { type: "text", value: tail });
				continue;
			}
			// 显式链接的「linkify 吞尾」形态：label 以 URL 裸形态开头、紧跟
			// 非 ASCII 尾巴（编辑器 linkify 占位后继续输入中文，继承 link
			// mark 存成整句都在 label 里）。URL 部分留作链接，尾巴劈回正文；
			// URL 后接空格的是作者显式写的 label，不动。只认纯 ASCII href。
			const bare = (u: string) =>
				u.replace(/^https?:\/\//, "").replace(/\/+$/, "");
			const form = text.value.startsWith(url)
				? url
				: bare(url) && text.value.startsWith(bare(url))
					? bare(url)
					: "";
			if (!form) continue;
			const labelTail = text.value.slice(form.length);
			if (!(labelTail && NON_ASCII.test(labelTail[0] ?? ""))) continue;
			node.children = [{ type: "text", value: form }];
			kids.splice(i + 1, 0, { type: "text", value: labelTail });
		}
	};
	return (tree: MdNode) => trim(tree);
}

export function Markdown({
	children,
	className,
	img,
	a,
	extraUrlSchemes,
	remarkTimePlugin,
}: MarkdownProps) {
	return (
		<div
			className={cn(
				"text-sm leading-relaxed [&_a]:break-all [&_a]:text-primary [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:border-border [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:break-words [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:font-semibold [&_h1]:text-base [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:font-semibold [&_h2]:text-sm [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-medium [&_h3]:text-sm [&_hr]:my-4 [&_li]:my-1 [&_li]:ml-4 [&_li]:list-disc [&_li_p]:my-0 [&_ol]:my-2 [&_ol]:ml-4 [&_ol]:list-decimal [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_p]:my-2 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:break-normal [&_pre_code]:p-0 [&_strong]:font-semibold [&_ul]:my-2 [&_ul]:ml-4 [&_ul]:list-disc",
				className
			)}
		>
			<ReactMarkdown
				components={{
					pre: MdCodeBlock,
					table: MdTable,
					...(img && { img }),
					...(a && { a }),
				}}
				remarkPlugins={[
					[remarkGfm, { singleTilde: false }],
					remarkTrimAutolinkCjk,
					...(remarkTimePlugin ? [remarkTimePlugin] : []),
				]}
				urlTransform={
					extraUrlSchemes?.length
						? allowExtraSchemes(extraUrlSchemes)
						: undefined
				}
			>
				{remarkTimePlugin ? normalizeAgentMd(children) : localizeIsoTimes(normalizeAgentMd(children))}
			</ReactMarkdown>
		</div>
	);
}
