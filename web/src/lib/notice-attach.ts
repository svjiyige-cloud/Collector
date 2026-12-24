// ─── 反馈墙附件引用（2026-12-24 collector_7dbeeac2「附件我都预览不了！点击后
//     还报错了！」）───
// unified-service 反馈流水线的决策/处理通知把用户的补充原文整段抄进 Collector
// 通知，附件是反馈墙的**结构引用** `[附件](wall-file-<uuid>)`：文件名
// `reply-<token>-*` 落在该反馈的附件目录下，只有反馈墙页面认得；直链是登录态
// 签名地址（会过期，对方的安全口径也不让它落状态）。在 Collector 里它只是
// 一个相对路径 href——此前被当外链交给系统打开，opener 拒收 → 报错。
// Collector 拿不到反馈墙的登录态，图片无法在应用内加载；能兑现的去向是
// **反馈页本身**（图片在原反馈对话里看，系统浏览器带着用户的登录态）。
//
// 去向解析（feedbackTargetOf）：
// 1. 正文里已有的反馈页链接（`dash.collectui.pro/feedback?id=<反馈 id>`）
//    ——流水线通知带上后直达；存量通知已按内部反馈 id 回填；
// 2. 标题里的公开编号 `feedback_xxxxxxxx` → 同形态深链（反馈墙目前只认内部
//    id，公开编号需 dash 侧认领才直达；未命中时落在反馈墙列表，不报错）；
// 3. 都没有 → 不带去向：附件标记点击给可读提示，不再当外链报错。
//
// 纯函数、无 React：通知正文渲染（NoticeReport）与 md 链接渲染件共用。

/** 反馈墙页（dash）。id 参数 = 反馈 id。 */
export const FEEDBACK_WALL_URL = "https://dash.collectui.pro/feedback";

/** 反馈墙结构引用的链接形态（流水线写入侧逐字产出，标签恒为「附件」）。 */
const WALL_FILE_LINK =
	/\[([^\]]*)\]\(\s*wall-file-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\s*\)/g;

/** 渲染层载体 scheme：`wall-attach:<encodeURIComponent(去向)>`（空 = 无去向）。
 *  markdown 链接是 md 渲染件与正文之间唯一的传参通道（img-pending: 同款做法）；
 *  带上去向，链接渲染件才知道点一下去哪。 */
export const WALL_ATTACH_SCHEME = "wall-attach:";

const FEEDBACK_LINK = /https:\/\/dash\.collectui\.pro\/feedback\?id=([^\s)"'<>\]]+)/;
const PUBLIC_ID = /\bfeedback_[0-9a-f]{8}\b/;

export function hasWallFileRef(text: string | null | undefined): boolean {
	return !!text && text.includes("wall-file-");
}

/** 裸引用 href（未经 NoticeReport 改写的 md 面：AI 备注、待阅等）：取 token。 */
export function wallFileTokenOf(href: string): string | null {
	const m = /^wall-file-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.exec(href.trim());
	return m ? m[1]! : null;
}

const feedbackUrlOf = (id: string) =>
	`${FEEDBACK_WALL_URL}?id=${encodeURIComponent(id.trim())}`;

/** 这条内容的反馈附件该落到哪个反馈页；解析不到返回 null。 */
export function feedbackTargetOf(
	text: string | null | undefined,
	title?: string | null
): string | null {
	const link = FEEDBACK_LINK.exec(text ?? "");
	if (link) {
		const raw = link[1]!;
		let id = raw;
		try {
			id = decodeURIComponent(raw);
		} catch {
			/* 保留原串 */
		}
		return feedbackUrlOf(id);
	}
	const pub = PUBLIC_ID.exec(title ?? "");
	return pub ? feedbackUrlOf(pub[0]) : null;
}

/** 把正文里的反馈墙结构引用改写成带去向的载体链接（只动渲染输入，不写库）。 */
export function rewriteWallFiles(
	text: string,
	target: string | null
): string {
	if (!hasWallFileRef(text)) return text;
	const payload = encodeURIComponent(target ?? "");
	return text.replace(WALL_FILE_LINK, (_m, label: string) => `[${label}](${WALL_ATTACH_SCHEME}${payload})`);
}

/** 载体链接解出去向；不是载体返回 null。target 为 null = 这条内容没带反馈入口。 */
export function wallAttachTargetOf(href: string): { target: string | null } | null {
	if (!href.startsWith(WALL_ATTACH_SCHEME)) return null;
	const raw = decodeURIComponent(href.slice(WALL_ATTACH_SCHEME.length));
	return { target: /^https:\/\/dash\.collectui\.pro\/feedback\?id=\S+$/.test(raw) ? raw : null };
}

/** 有明确处理路径的链接形态：绝对 http(s) / tel / mailto（后两者在调用方各有
 *  专门语义：系统分发拨号、复制地址）。其余（相对路径、应用内 hash 路由、
 *  未知协议）交给 opener 只会报错——按「坏链接给可读提示」处理。 */
export function isOpenableHref(href: string): boolean {
	return /^(?:https?:|tel:|mailto:)/i.test(href.trim());
}
