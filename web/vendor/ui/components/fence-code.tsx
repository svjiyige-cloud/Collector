"use client";

import { useEffect, useState } from "react";

/**
 * 单块 fence 代码高亮展示（2026-11-21 collector_09f0005f「代码块该高亮高亮」）：
 * 与查看面 Markdown 组件（components/markdown.tsx 的 MdCodeBlock）同一条
 * prismjs 链路（lib/md-highlight，动态 import 零主 chunk 成本），供「不在
 * markdown 流里的独立代码块」用——PAT Sheet 的 curl 示例此前裸 <pre> 纯灰。
 * 结构保持 <pre><code>，token 配色仍由消费方全局 `pre code .token.*` CSS
 * 提供（与 Markdown 组件同观感）；不支持的语言/失败 = 纯文本原样。
 */
export function FenceCode({ code, lang }: { code: string; lang: string }) {
	const [html, setHtml] = useState<string | null>(null);
	useEffect(() => {
		let alive = true;
		setHtml(null);
		if (!code) return;
		const run = async () => {
			try {
				const { highlight } = await import(
					"@unified-service/ui/lib/md-highlight"
				);
				const h = highlight(code, lang);
				if (alive && h) setHtml(h);
			} catch {
				// 高亮失败保持纯文本
			}
		};
		run();
		return () => {
			alive = false;
		};
	}, [code, lang]);
	return (
		<pre>
			{html == null ? (
				<code>{code}</code>
			) : (
				<code dangerouslySetInnerHTML={{ __html: html }} />
			)}
		</pre>
	);
}
