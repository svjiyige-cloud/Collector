"use client";

import { Input } from "@unified-service/ui/components/input";
import { cn } from "@unified-service/ui/lib/utils";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

/**
 * 密码输入框：右侧眼睛图标切换明文/密文。
 * 其余 props 透传 Input（type 由内部接管，恒为 text/password 二选一）；
 * toggleLabels 供各 app 注入本地化 aria-label（共享包不带 i18n）。
 * 眼睛按钮 tabIndex=-1：不截断 Tab 流，密码框按 Tab 直达下一字段（仅鼠标点击切换）。
 */
function PasswordInput({
	className,
	toggleLabels = { hide: "Hide password", show: "Show password" },
	...props
}: React.ComponentProps<"input"> & {
	toggleLabels?: { hide: string; show: string };
}) {
	const [show, setShow] = useState(false);
	return (
		<div className="relative w-full">
			<Input
				{...props}
				className={cn("pr-10", className)}
				type={show ? "text" : "password"}
			/>
			<button
				aria-label={show ? toggleLabels.hide : toggleLabels.show}
				aria-pressed={show}
				className="absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
				onClick={() => setShow((v) => !v)}
				tabIndex={-1}
				type="button"
			>
				{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
			</button>
		</div>
	);
}

export { PasswordInput };
