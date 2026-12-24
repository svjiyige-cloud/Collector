/**
 * 成员头像（2026-10-27 collector_69e5737b「@ 人用头像，没人像图标」）：
 * 有平台头像（avatarUrl）显圆头像（TopBar/account-switch 同款样式）；无头像
 * 回落**首字母块**（名字哈希色，同 SiteLogo 字母块/标签色环 assignHues——
 * 黑白体系里头像是身份信号，允许一档彩色），不用 UserRound 人像图标。
 * 两个形态共用一份样式口径：React 组件（mention-suggest 建议条）与 DOM
 * 构造器（share 菜单是命令式 DOM 菜单，塞不进 React）。
 */
import { useState } from "react";
import { assignHues } from "@/lib/tags";

/** 名字 → 首字母（大小写归一；空名兜底 "?"）。 */
const initialOf = (name: string): string =>
	name.trim().charAt(0).toUpperCase() || "?";

/** React 形态：头像或首字母块。className 控尺寸（如 "size-4"）。 */
export function MemberAvatar({
	name,
	avatarUrl,
	shape = "round",
	className,
}: {
	name: string;
	avatarUrl?: string | null;
	shape?: "round" | "app";
	className?: string;
}) {
	const [loaded, setLoaded] = useState<string>();
	const [failed, setFailed] = useState<string>();
	if (avatarUrl && failed !== avatarUrl) {
		const pending = loaded !== avatarUrl;
		const shapeClass = shape === "app" ? "rounded-[24%]" : "rounded-full ring-1 ring-border";
		return (
			<span className={`inline-flex shrink-0 ${shapeClass} ${className ?? "size-4"} ${pending ? "img-shimmer" : ""}`}>
				<img
					key={avatarUrl}
					src={avatarUrl}
					alt=""
					referrerPolicy="no-referrer"
					className={`size-full rounded-[inherit] object-cover ${pending ? "opacity-0" : ""}`}
					onLoad={() => setLoaded(avatarUrl)}
					onError={() => setFailed(avatarUrl)}
				/>
			</span>
		);
	}
	const hue = assignHues([name || "?"])[0] ?? 220;
	return (
		<span
			className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className ?? "size-4"} text-[55%]`}
			style={{ backgroundColor: `hsl(${hue} 42% 40%)` }}
		>
			{initialOf(name)}
		</span>
	);
}

/** DOM 形态（命令式菜单用）：同款样式的 HTMLElement。 */
export function memberAvatarDom(
	name: string,
	avatarUrl: string | null | undefined,
	sizePx: number
): HTMLElement {
	if (avatarUrl) {
		const img = document.createElement("img");
		img.src = avatarUrl;
		img.alt = "";
		img.referrerPolicy = "no-referrer";
		img.style.cssText = `width:${sizePx}px;height:${sizePx}px;flex-shrink:0;border-radius:9999px;object-fit:cover;box-shadow:0 0 0 1px var(--border);`;
		return img;
	}
	const hue = assignHues([name || "?"])[0] ?? 220;
	const el = document.createElement("span");
	el.textContent = initialOf(name);
	el.style.cssText = `width:${sizePx}px;height:${sizePx}px;flex-shrink:0;display:flex;align-items:center;justify-content:center;border-radius:9999px;font-size:${Math.round(
		sizePx * 0.55
	)}px;font-weight:600;color:#fff;background-color:hsl(${hue} 42% 40%);`;
	return el;
}
