"use client";

import { Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { cn } from "../lib/utils";

interface AnimatedThemeTogglerProps
	extends React.ComponentPropsWithoutRef<"button"> {
	/** 无障碍标签（宿主应用可传本地化文案；缺省中文——跨包不引 i18n，2026-10-25 collector 国际化） */
	ariaLabel?: string;
	duration?: number;
	rounded?: "sm" | "md" | "lg" | "xl" | "2xl" | "full";
}

const roundedClass = {
	sm: "rounded-sm",
	md: "rounded-md",
	lg: "rounded-lg",
	xl: "rounded-xl",
	"2xl": "rounded-2xl",
	full: "rounded-full",
} as const;

export function AnimatedThemeToggler({
	className,
	ariaLabel,
	duration = 400,
	rounded = "lg",
	...props
}: AnimatedThemeTogglerProps) {
	const [isDark, setIsDark] = useState(false);
	const buttonRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		const updateTheme = () => {
			setIsDark(document.documentElement.classList.contains("dark"));
		};

		updateTheme();

		const observer = new MutationObserver(updateTheme);
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class"],
		});

		return () => observer.disconnect();
	}, []);

	const toggleTheme = useCallback(() => {
		if (!buttonRef.current) return;

		const isDarkNow = document.documentElement.classList.contains("dark");

		if (typeof document.startViewTransition === "function") {
			const { top, left, width, height } =
				buttonRef.current.getBoundingClientRect();
			const x = left + width / 2;
			const y = top + height / 2;
			const maxRadius = Math.hypot(
				Math.max(left, window.innerWidth - left),
				Math.max(top, window.innerHeight - top)
			);

			const html = document.documentElement;
			html.style.setProperty("--circle-x", `${x}px`);
			html.style.setProperty("--circle-y", `${y}px`);
			html.style.setProperty("--circle-r", `${maxRadius}px`);
			html.style.setProperty("--circle-duration", `${duration}ms`);

			const transition = document.startViewTransition(() => {
				// 冻结 CSS transition：避免 dark 切换时大量元素同时颜色过渡，
				// 与 clip-path 扩散动画抢主线程导致掉帧（见 view-transition.css）。
				// html 变量已在上方定义为 document.documentElement。
				html.classList.add("vt-freeze");
				html.classList.toggle("dark");
				sessionStorage.setItem("theme", isDarkNow ? "light" : "dark");
			});
			// 动画结束（含被 skip）后解除冻结，finally 兼顾 resolve / reject
			transition.finished.finally(() => {
				html.classList.remove("vt-freeze");
			});
		} else {
			document.documentElement.classList.toggle("dark");
			localStorage.setItem("theme", isDarkNow ? "light" : "dark");
		}
	}, [duration]);

	return (
		<button
			aria-label={ariaLabel ?? "切换主题"}
			className={cn(
				"relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center border border-border bg-card/80 p-0 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-muted hover:text-foreground dark:bg-card/60 dark:hover:bg-muted/50",
				roundedClass[rounded],
				className
			)}
			onClick={toggleTheme}
			ref={buttonRef}
			type="button"
			{...props}
		>
			<span className="flex size-4 items-center justify-center">
				{isDark ? <Sun size={16} /> : <Moon size={16} />}
			</span>
		</button>
	);
}
