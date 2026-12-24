"use client";

import { X } from "lucide-react";
import { useEffect } from "react";

interface ImageLightboxProps {
	onClose: () => void;
	/** 图片地址；为 null 时不渲染 */
	src: string | null;
}

/**
 * 全屏图片大图查看器：半透明黑底覆盖层 + 右上角关闭按钮 + 图片保持原比例居中。
 * 点击背景或按 Esc 关闭；点击图片本身不关闭（便于长图滚动等场景）。
 */
export function ImageLightbox({ src, onClose }: ImageLightboxProps) {
	useEffect(() => {
		if (!src) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [src, onClose]);

	if (!src) return null;

	return (
		<div
			className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/90 p-6 backdrop-blur-sm"
			onClick={onClose}
			role="presentation"
		>
			<button
				aria-label="关闭"
				className="absolute top-4 right-4 flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
				onClick={(e) => {
					e.stopPropagation();
					onClose();
				}}
				type="button"
			>
				<X className="size-5" />
			</button>
			{/* biome-ignore lint/correctness/useImageSize: lightbox 大图按原比例缩放，用 max-h/max-w 约束显示尺寸 */}
			<img
				alt="图片预览"
				className="max-h-full max-w-full rounded-lg object-contain"
				onClick={(e) => e.stopPropagation()}
				src={src}
			/>
		</div>
	);
}
