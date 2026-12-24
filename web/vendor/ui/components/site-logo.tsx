"use client";

import {
	faviconFilterClass,
	flipFilterInvert,
} from "@unified-service/ui/lib/favicon";
import { cn } from "@unified-service/ui/lib/utils";
import type React from "react";
import { useEffect, useRef, useState } from "react";

/**
 * 黑色 favicon 站点——透明底纯黑 logo，暗色模式下不可见。
 * 处理方式：img 加 `dark:invert` 反色补偿（暗色反白可见、浅色保持原黑），
 * 不再加白色容器衬托（白底块在暗色下偏扎眼，2026-09-24 整体退役）。
 */
const BLACK_SITE_IDS = new Set(["blocks"]); // shadcnblocks
const BLACK_DOMAINS = ["shadcnblocks.com"];

/** black favicon 站判定（SiteCard 等自渲染 img 的消费方也用它拼 dark:invert）。 */
export function isBlackFavicon(siteId?: string, domain?: string) {
	if (siteId && BLACK_SITE_IDS.has(siteId)) return true;
	if (domain && BLACK_DOMAINS.some((d) => domain.includes(d))) return true;
	return false;
}

export function SiteLogo({
	src,
	siteId,
	domain,
	alt,
	title,
	className,
	imgClassName,
	fallback,
	onInvertedSurface,
}: {
	src?: string;
	siteId?: string;
	domain?: string;
	alt: string;
	title?: string;
	className?: string;
	imgClassName?: string;
	fallback?: React.ReactNode;
	/** 放在「反相表面」上（如选中态 `bg-primary` 的 chip：暗色页里近白底、浅色页里近黑底）：
	 *  主题滤镜整体取反，避免反色后的 logo 与底同色被吞掉（见 flipFilterInvert） */
	onInvertedSurface?: boolean;
}) {
	const [err, setErr] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const imgRef = useRef<HTMLImageElement | null>(null);
	// img 缓存命中时 onLoad 可能被 React 错过；mount 后检查 complete 补设（只增不减，无竞态）
	useEffect(() => {
		const el = imgRef.current;
		if (el?.complete && el.naturalWidth > 0) setLoaded(true);
	}, []);
	const isBlackSite = isBlackFavicon(siteId, domain);
	// 主题滤镜（覆盖表 + black 站兜底）合成一份再决定是否按反相表面翻转——
	// 翻的是两档 invert 极性，[color-scheme:light] 等其余 token 原样保留
	const themeFilter = cn(
		faviconFilterClass(src, domain),
		isBlackSite && "dark:invert"
	);

	if (!src || err) {
		return (
			<span
				className={cn(
					"flex items-center justify-center rounded-full bg-muted font-medium text-[10px] text-muted-foreground",
					className
				)}
				title={title}
			>
				{fallback ?? alt.charAt(0).toUpperCase()}
			</span>
		);
	}

	return (
		<span
			className={cn(
				"relative inline-flex items-center justify-center overflow-hidden rounded-[4px]",
				className
			)}
			title={title}
		>
			{!loaded && (
				<span className="absolute inset-0 animate-pulse rounded-[inherit] bg-muted" />
			)}
			<img
				alt={alt}
				className={cn(
					// 默认填满容器（与 SiteCard 等主流消费点的 h-full w-full 一致）；
					// 需要小图案的消费方用 imgClassName 覆盖（tailwind-merge 生效）
					"h-full w-full shrink-0 object-contain transition-opacity duration-300",
					loaded ? "opacity-100" : "opacity-0",
					onInvertedSurface ? flipFilterInvert(themeFilter) : themeFilter,
					imgClassName
				)}
				height={16}
				onError={() => setErr(true)}
				onLoad={() => setLoaded(true)}
				ref={imgRef}
				src={src}
				width={16}
			/>
		</span>
	);
}
