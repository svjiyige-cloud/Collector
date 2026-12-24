"use client";

// 截断检测文本组件（2026-10-18 自 dash procurement-text-utils.tsx 提升共享）：
// 真被截断才挂 title（hover 看全文），完整显示不弹原生 tooltip——用户规矩
// （2026-10-18 收窄）：「完整显示就不需要 title 提示」，短文本弹同文 tooltip
// 属打扰。ResizeObserver 覆盖容器宽度变化（dock 响应式 / flex-wrap 换行）复测。
import type { ElementType } from "react";
import { useEffect, useRef, useState } from "react";

/**
 * 纵向截断文本（line-clamp-* 多行）：仅在内容被真正截断时渲染 title。
 * 渲染后比较 scrollHeight > clientHeight 判定，text 变化与容器 resize 复测。
 * as 可换宿主标签（默认 div；语义处传 "p" 等）。
 */
export function OverflowText({
	as,
	className,
	text,
}: {
	as?: ElementType;
	className?: string;
	text: string;
}) {
	const Tag = (as ?? "div") as ElementType;
	const ref = useRef<HTMLElement>(null);
	const [truncated, setTruncated] = useState(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies: text 变化时 DOM 文本已更新，但 line-clamp 容器 clientHeight 固定（ResizeObserver 不触发），必须以此依赖重新测量是否溢出
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const check = () => setTruncated(el.scrollHeight > el.clientHeight);
		check();
		const ro = new ResizeObserver(check);
		ro.observe(el);
		return () => ro.disconnect();
	}, [text]);

	return (
		<Tag className={className} ref={ref} title={truncated ? text : undefined}>
			{text}
		</Tag>
	);
}

/**
 * 横向截断文本（单行 truncate）：仅在内容被 ellipsis 真正截断时渲染 title；
 * 完整显示时无 title（不弹）。比较 scrollWidth > clientWidth 判定。
 * as 可换宿主标签（默认 span；语义处传 "h3" 等）。
 */
export function TruncatingSpan({
	as,
	className,
	fallbackTitle,
	text,
}: {
	as?: ElementType;
	className?: string;
	/** 未截断时的替代 title（如固定说明文案），不需要就不传 */
	fallbackTitle?: string;
	text: string;
}) {
	const Tag = (as ?? "span") as ElementType;
	const ref = useRef<HTMLElement>(null);
	const [truncated, setTruncated] = useState(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies: text 变化时 DOM 文本已更新，容器 clientWidth 不变（ResizeObserver 不触发），必须以此依赖重新测量
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const check = () => setTruncated(el.scrollWidth > el.clientWidth);
		check();
		const ro = new ResizeObserver(check);
		ro.observe(el);
		return () => ro.disconnect();
	}, [text]);

	return (
		<Tag
			className={className}
			ref={ref}
			title={truncated ? text : fallbackTitle}
		>
			{text}
		</Tag>
	);
}
