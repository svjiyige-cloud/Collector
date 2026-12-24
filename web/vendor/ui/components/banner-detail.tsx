"use client";

import {
	Dialog,
	DialogContent,
	DialogScrollArea,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Markdown } from "@unified-service/ui/components/markdown";
import { useState } from "react";

/**
 * 横幅「查看详情」链接（多站共享：user-dash / docs / SiteBannerBar / admin 预览）。
 *
 * banners.detail（2026-10-30）有值时横幅主文案旁渲染本链接，点击弹窗展示
 * 图文详情——Markdown 渲染（支持 ![](url) 图片 / 列表 / 代码块），适合放
 * 「一句话横幅 + 点开看完整说明（截图 + 排查过程）」的运营形态。
 *
 * - 链接文本：banner.detailLinkText（运营可自定义），缺省按 locale
 *   「查看详情 / View details」——默认文案收在本组件单点，各站零 i18n 配置
 * - 弹窗标题缺省用横幅主文案（title 传入），有上下文；长文内层滚动
 *   （DialogScrollArea），图片 max-w-full 适配窄屏
 */
export function BannerDetailLink({
	content,
	label,
	locale = "zh",
	title,
}: {
	/** 图文详情 markdown（banner.detail，调用方已按 locale 选好语言版本） */
	content: string;
	/** 链接文本（banner.detailLinkText 对应语言版本）；空/缺失 = 按 locale 默认 */
	label?: string | null;
	locale?: string;
	/** 弹窗标题（建议传横幅主文案）；空/缺失 = 用链接文本 */
	title?: string | null;
}) {
	const [open, setOpen] = useState(false);
	const text = label?.trim() || (locale === "en" ? "View details" : "查看详情");
	const heading = title?.trim() || text;

	return (
		<>
			<button
				className="shrink-0 cursor-pointer text-sm text-white/85 underline underline-offset-4 transition-colors hover:text-white"
				onClick={(e) => {
					// 防止触发外层横幅/卡片可能挂的点击
					e.stopPropagation();
					setOpen(true);
				}}
				type="button"
			>
				{text}
			</button>
			<Dialog onOpenChange={setOpen} open={open}>
				<DialogContent className="flex max-h-[85vh] max-w-2xl flex-col overflow-hidden">
					<DialogTitle className="pr-8">{heading}</DialogTitle>
					<DialogScrollArea className="pt-2">
						<Markdown className="[&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border">
							{content}
						</Markdown>
					</DialogScrollArea>
				</DialogContent>
			</Dialog>
		</>
	);
}
