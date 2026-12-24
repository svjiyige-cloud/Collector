"use client";

import { useEffect, useRef, useState } from "react";
import { renderBannerMessage } from "./banner-message";

/** 走马灯恒速（px/s）：时长按单份内容实测宽算，文案长短不同节奏一致 */
const MARQUEE_PX_PER_S = 45;

/**
 * 横幅消息单行走马灯（多站共享：user-dash / docs / SiteBannerBar 各横幅）。
 * 放得下静态居中；放不下双份内容无缝滚动（translateX 0→-50% 循环），hover
 * 暂停（group/banner——本组件容器自带该 group，外层横幅再有同名 group 也兼容，
 * 鼠标在整条横幅或消息区上都会暂停）。溢出判定与速度按实测宽度（ResizeObserver
 * 跟随视口/文案/locale 切换），不依赖固定断点。keyframes 组件内幂等注入，
 * 站点 globals.css 无需预置。
 */
export function BannerMarquee({
	message,
	className,
}: {
	/** 横幅文案（支持 [文本](url) 链接语法，经 renderBannerMessage） */
	message: string;
	/** 追加到外层容器的样式（如 text-sm） */
	className?: string;
}) {
	const wrapRef = useRef<HTMLDivElement>(null);
	const innerRef = useRef<HTMLSpanElement>(null);
	const [marquee, setMarquee] = useState(false);
	const [duration, setDuration] = useState(12);

	useEffect(() => {
		const wrap = wrapRef.current;
		const inner = innerRef.current;
		if (!(wrap && inner)) return;
		const check = () => {
			// 滚动态 inner 含两份内容（+间隔 padding），单份宽 ≈ scrollWidth/2
			const single = marquee ? inner.scrollWidth / 2 : inner.scrollWidth;
			const over = single > wrap.clientWidth + 1;
			setMarquee(over);
			if (over) setDuration(Math.max(8, single / MARQUEE_PX_PER_S));
		};
		check();
		const ro = new ResizeObserver(check);
		ro.observe(wrap);
		ro.observe(inner);
		return () => ro.disconnect();
	}, [marquee]);

	return (
		<div
			className={`group/banner min-w-0 overflow-hidden ${className ?? ""}`}
			ref={wrapRef}
			/* 滚动态左右边缘渐隐（2026-11-06 用户需求「滚动边缘加模糊的那种阴影效果」）：
			   mask 端到端透明→不透明渐变，文字滚到边缘像被雾化淡出而非硬切；
			   静态截断态不加（文案放得下，加会把两端贴边文字切虚）。渐变 24px 与
			   CTA/详情链接的间距尺度一致，窄容器（副文本行）同样适用 */
			style={
				marquee
					? {
							WebkitMaskImage:
								"linear-gradient(to right, transparent, black 24px, black calc(100% - 24px), transparent)",
							maskImage:
								"linear-gradient(to right, transparent, black 24px, black calc(100% - 24px), transparent)",
						}
					: undefined
			}
		>
			<style>
				{
					"@keyframes banner-marquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}"
				}
			</style>
			<span
				className={
					marquee
						? "inline-block whitespace-nowrap group-hover/banner:[animation-play-state:paused]"
						: "block truncate text-center"
				}
				ref={innerRef}
				/* 动画拆长属性而非 animation 简写：简写会把 play-state 一并重置为
				   running，内联优先级压过 class，hover 暂停（group-hover paused）失效 */
				style={
					marquee
						? {
								animationDuration: `${duration}s`,
								animationIterationCount: "infinite",
								animationName: "banner-marquee",
								animationTimingFunction: "linear",
							}
						: undefined
				}
			>
				{renderBannerMessage(message)}
				{marquee && (
					<span aria-hidden className="pl-10">
						{renderBannerMessage(message)}
					</span>
				)}
			</span>
		</div>
	);
}
