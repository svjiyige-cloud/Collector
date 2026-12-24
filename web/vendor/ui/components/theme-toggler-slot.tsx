"use client";

import { AnimatedThemeToggler } from "./animated-theme-toggler";

interface ThemeTogglerSlotProps {
	className?: string;
	rounded?: "sm" | "md" | "lg" | "xl" | "2xl" | "full";
}

export function ThemeTogglerSlot({
	rounded,
	className,
}: ThemeTogglerSlotProps) {
	return (
		<div className="fixed top-3 right-4 z-50">
			<AnimatedThemeToggler
				aria-label="切换亮色/暗色主题"
				className={className}
				rounded={rounded}
			/>
		</div>
	);
}
