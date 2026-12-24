"use client";

import type { ReactNode } from "react";

/**
 * 把 banner 链接的根域改写成「当前访问站点的根域」。
 *
 * admin 推送横幅时 message 里写的是 canonical 域（如 docs.collectui.vip/...），
 * 但横幅可能展示在 .vip 或 .pro 根域的不同站点（dashboard / shadcn-proxy）。
 * 若链接指向 docs.collectui.{vip|pro}，这里替换为 docs.{当前根域}，
 * 让用户始终落在同根域的 docs 站（cookie/登录态一致，不跨根域）。
 */
function rewriteBannerUrl(url: string): string {
	if (typeof window === "undefined") return url;
	try {
		const u = new URL(url);
		if (!/^docs\.collectui\.(vip|pro)$/.test(u.hostname)) return url;
		const host = window.location.hostname;
		const root = host.includes(".")
			? host.split(".").slice(-2).join(".")
			: "collectui.pro";
		u.hostname = `docs.${root}`;
		return u.toString();
	} catch {
		return url;
	}
}

/**
 * 渲染 banner message：`[文本](url)` → 可点击 <a>（链接根域跟随当前站点），其余当纯文本。
 * 让 admin 推送的横幅文案支持内嵌跳转链接，docs / dashboard / shadcn-proxy 三处共用同一实现。
 */
export function renderBannerMessage(text: string): ReactNode[] {
	const parts: ReactNode[] = [];
	const re = /\[([^\]]+)\]\(([^)\s]+)\)/g;
	let last = 0;
	let i = 0;
	for (const m of text.matchAll(re)) {
		const idx = m.index ?? 0;
		if (idx > last) parts.push(text.slice(last, idx));
		parts.push(
			<a
				className="font-semibold underline underline-offset-2"
				href={rewriteBannerUrl(m[2] ?? "")}
				key={`banner-link-${i}`}
				rel="noopener noreferrer"
				target="_blank"
			>
				{m[1]}
			</a>
		);
		last = idx + m[0].length;
		i += 1;
	}
	if (last < text.length) parts.push(text.slice(last));
	return parts;
}
