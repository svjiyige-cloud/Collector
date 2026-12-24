"use client";

import { generatePalette, renderGradient } from "@outpacelabs/avatars";
import { cn } from "@unified-service/ui/lib/utils";
import { useEffect, useRef, useState } from "react";

/** 渐变头像画布渲染边长（与库 GradientAvatar 的 RENDER_SIZE 一致，展示时缩到 size） */
const GRADIENT_RENDER_SIZE = 256;

/**
 * 由 seed 直接算出的 CSS 兜底渐变，铺在容器背景上。
 * 目的：canvas 渲染因任何 WebKit 合成问题失败时，看到的仍是同色系渐变而不是
 * 容器底色（纯灰）。canvas 正常时它被完全不透明的画布盖住，不参与视觉。
 */
function fallbackStyle(seed: string): {
	backgroundColor: string;
	backgroundImage: string;
} {
	const { colors } = generatePalette(seed);
	const first = colors[0] ?? "#8B8B8B";
	const second = colors[1] ?? first;
	const third = colors[2] ?? first;
	return {
		backgroundColor: first,
		backgroundImage: `linear-gradient(135deg, ${first} 0%, ${second} 50%, ${third} 100%)`,
	};
}

/**
 * 以 seed 绘制渐变头像的 canvas（@outpacelabs/avatars 绘制内核）。
 * 不直接用库的 GradientAvatar：它把模糊挂在 canvas 元素的 **CSS filter** 上，而 WebKit
 * 不把 canvas 位图合成进 CSS blur——Safari 里整个头像渲染成纯灰底（2026-10-18 用户
 * 实报，Chrome 正常）。改调库的 renderGradient。
 * 这里进一步传 blur: 0 —— 让绘制走最简路径（直接画进可见 canvas，不建 scratch /
 * OffscreenCanvas、不挂 ctx.filter）：网格本身就是多层径向渐变，肉眼看不出与模糊版的
 * 差别，却把 WebKit 上唯一还可能失手的「滤镜合成」环节整个去掉（2026-11-22 用户再次
 * 实报 Safari 纯灰，兜底渐变见 fallbackStyle）。
 */
function GradientCanvas({ seed }: { seed: string }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		renderGradient(canvas, seed, { blur: 0 });
	}, [seed]);
	return (
		<canvas
			className="block h-full w-full"
			height={GRADIENT_RENDER_SIZE}
			ref={canvasRef}
			width={GRADIENT_RENDER_SIZE}
		/>
	);
}

/**
 * 用户头像：已自定义（avatarUrl）则显示自定义图（加载中显示 shimmer），
 * 否则以 username 为 seed 生成渐变头像（默认头像不 shimmer）。
 * 自定义图加载失败（URL 过期 / Safari 解不出的格式等）同样回落到渐变头像，
 * 不会停在纯灰的 shimmer 上。
 */
export function UserAvatar({
	username,
	avatarUrl,
	size = 32,
	radius = "9999px",
	className,
	alt = "",
}: {
	username: string;
	avatarUrl?: string | null;
	size?: number;
	radius?: number | string;
	className?: string;
	alt?: string;
}) {
	const [loaded, setLoaded] = useState(false);
	const [failed, setFailed] = useState(false);
	// 换头像（上传 / WS 推送新 url）后重新走加载态与失败判定
	useEffect(() => {
		setLoaded(false);
		setFailed(false);
	}, [avatarUrl]);

	if (avatarUrl && !failed) {
		return (
			<div
				className={cn("relative shrink-0 overflow-hidden", className)}
				style={{ borderRadius: radius, height: size, width: size }}
			>
				{!loaded && (
					<div
						className="absolute inset-0 animate-pulse bg-muted"
						style={{ borderRadius: radius }}
					/>
				)}
				<img
					alt={alt}
					className={cn(
						"block h-full w-full object-cover transition-opacity duration-300",
						loaded ? "opacity-100" : "opacity-0"
					)}
					height={size}
					onError={() => setFailed(true)}
					onLoad={() => setLoaded(true)}
					src={avatarUrl}
					width={size}
				/>
			</div>
		);
	}
	return (
		<span
			className={cn("inline-flex shrink-0 overflow-hidden", className)}
			style={{
				borderRadius: radius,
				height: size,
				width: size,
				...fallbackStyle(username),
			}}
		>
			<GradientCanvas seed={username} />
		</span>
	);
}
