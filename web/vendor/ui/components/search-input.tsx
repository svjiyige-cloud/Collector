import { useT } from "@unified-service/i18n/react";
// ─── 搜索输入框（跨项目通用：搜索框完整标配一体）───
// 左侧放大镜 + IME 建议全关 + 有值即显的清除叉号（onClear 同步清宿主的
// 防抖源，不等防抖窗）+ 平台自适应快捷键键帽（Mac ⌘K / 其他 Ctrl K，
// 聚焦时让位）+ 内置 ⌘K/Ctrl+K 全局聚焦（shortcut 可关）+ IME 组合事件
// 透传（宿主组合期暂停防抖落定——拼音中间态不进过滤）。

import { Input } from "@unified-service/ui/components/input";
import { Kbd } from "@unified-service/ui/components/kbd";
import { cn } from "@unified-service/ui/lib/utils";
import { Search, X } from "lucide-react";
import { type ComponentProps, useEffect, useRef } from "react";

const isMac =
	typeof navigator !== "undefined" &&
	/Mac|iPhone|iPad/.test(navigator.platform);

// 触屏端（无 hover / 粗指针）：清除按钮不 refocus 输入框——Android WebView
// 里 tap 手势链内 focus 文本框会拉起 IME（真机实锤「点叉号弹软键盘」）
const isCoarse =
	typeof window !== "undefined" &&
	!!window.matchMedia?.("(hover: none), (pointer: coarse)").matches;

function SearchInput({
	className,
	value,
	onChange,
	onClear,
	placeholder,
	shortcut = true,
	...props
}: Omit<ComponentProps<"input">, "onChange" | "value"> & {
	value: string;
	onChange: (v: string) => void;
	/** 清除按钮：调 onChange("") + onClear?.()——宿主在 onClear 里同步清
	 *  防抖源（如 query state），不等 250ms 防抖窗。 */
	onClear?: () => void;
	/** 内置 ⌘K/Ctrl+K 全局聚焦（默认开；宿主自管快捷键时传 false）。 */
	shortcut?: boolean;
}) {
	const { t } = useT();
	const inputRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (!shortcut) return;
		const h = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				inputRef.current?.focus();
				inputRef.current?.select();
			}
		};
		window.addEventListener("keydown", h);
		return () => window.removeEventListener("keydown", h);
	}, [shortcut]);
	return (
		<div className={cn("group relative min-w-0", className)}>
			<Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
			<Input
				autoCapitalize="off"
				autoComplete="off"
				autoCorrect="off"
				className={cn(
					"pr-8 pl-9",
					// type=search 的原生清除叉（WebKit）与自带放大镜：让位给组件自绘
					"[&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
				)}
				onChange={(e) => onChange(e.target.value)}
				placeholder={placeholder ?? t("topbar.search")}
				ref={inputRef}
				spellCheck={false}
				type="search"
				value={value}
				{...props}
			/>
			{value ? (
				<button
					aria-label={t("ui.clearSearch")}
					className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
					onClick={() => {
						onChange("");
						onClear?.();
						// 触屏不 refocus（见 isCoarse 注释）；桌面清空后聚焦继续输入
						if (!isCoarse) inputRef.current?.focus();
					}}
					type="button"
				>
					<X className="h-3.5 w-3.5" />
				</button>
			) : (
				shortcut && (
					<Kbd
						className={cn(
							"absolute top-1/2 right-2.5 -translate-y-1/2 text-[10px] transition-opacity duration-150",
							"opacity-60 group-focus-within:opacity-0"
						)}
					>
						{isMac ? "⌘K" : "Ctrl K"}
					</Kbd>
				)
			)}
		</div>
	);
}

export { SearchInput };
