/**
 * 国内中转（2026-09-29）—— 阿里云上海 ECS 以 IP 直连反代 Cloudflare。
 *
 * 为什么是 IP 直连而不是子域名：阿里云对未备案域名按 TLS SNI 动态拉黑
 * （握手即 RST，不分端口），cn-api.instantdb.pro 这类子域会被拦；而客户端
 * 按 IP 访问不发 SNI（RFC 6066 禁止 IP 形式 SNI），空 SNI 放行。证书是
 * Let's Encrypt 的 IP 证书（shortlived 6 天，服务器 cron 每 3 天自动续）。
 *
 * 端口分流（nginx 双 upstream 池——api/ticket 必须分池：共池 keepalive
 * 连接的 SNI 交叉复用会被 Cloudflare 421 Misdirected Request 拒绝）：
 * - 443  → api.instantdb.pro（HTTP /v1/* + WS /ws + /files 文件上传下载）
 * - 8443 → gw.instantdb.pro（网关：换票 + collector API；旧域 ticket.* 保留）
 *
 * 开关 = 云端 settings 偏好 cnRelay，**默认开**（可用性优先：默认直连会把
 * 不挂代理的用户拦在密码门外）。启动同步读 localStorage 镜像；运行期切换
 * 走 db.setUrl 热切换（SDK 2026-09-29 起）——同 origin 别窗（quick/多标签）
 * 经 storage 事件跟随。端点热切换逻辑在 lib/realtime.ts 的 applyRelay
 *（需 db 实例，放那边防循环依赖；本文件保持纯函数）。
 *
 * 端点策略（2026-10-02 用户定调「设置即端点」终版）：设置为中转就走中转、
 * 设置直连就只连直连——**无任何静默自动切换**（换票自动降级 / WS 层自动
 * 回切 / 冷启动延迟择路均已撤除；历史轨迹：09-29 引入自动降级 → 10-01 中转
 * 宕机时降级烙坏镜像致离线死锁 → 10-02 上午修镜像 + 下午上 WS 自动回切 →
 * 同日用户终版定调撤除全部自动切换）。连不上时 WS 失败风暴给显式 toast
 * 提示（见 realtime.ts），切换/检修由用户决策。密码门验证保留一次性端点
 * 容错（只换那次请求的 URL、不动全局端点——进门是刚需，gate 无设置入口）。
 *
 * Android 浮层（#/overlay）是独立 origin 读不到主窗镜像，且浮层场景 =
 * 移动免梯（中转在任何网络下都通，恒优），强制走中转。
 */
import { useSetting } from "@/lib/settings";

export const RELAY_API = "https://47.103.138.66";
export const RELAY_TICKET = "https://47.103.138.66:8443";

/** gw worker 基址（2026-10-25 从 realtime.ts 挪入——换票已退役，这里只剩
 *  旁路 API：classify/ask/cos-sign/voice-fix/update-files/logo。构建注入；
 *  dev = undefined → 调用方空串走 vite proxy（gw-server.mjs）。 */
export const GW_URL: string | undefined = import.meta.env.DEV
	? undefined
	: (import.meta.env.VITE_TICKET_URL as string | undefined);

const MIRROR_KEY = "collector:setting:cnRelay";

const OVERLAY_ENTRY =
	typeof location !== "undefined" && location.hash.startsWith("#/overlay");

/** 中转是否启用（启动时同步判定；运行期切换由 applyRelay 维护镜像）。 */
export function relayEnabled(): boolean {
	if (OVERLAY_ENTRY) return true;
	try {
		const raw = localStorage.getItem(MIRROR_KEY);
		return raw === null ? true : JSON.parse(raw) === true;
	} catch {
		// localStorage 异常环境（隐私模式等）= 多半离线，中转可用性优先
		return true;
	}
}

/** 换票端点（按当前开关）——（2026-10-25 起仅剩 gw 旁路 API 消费）。
 *  fallback = 生产换票 Worker（VITE_TICKET_URL）。 */
export function ticketEndpoint(fallback: string): string {
	return relayEnabled() ? RELAY_TICKET : fallback;
}

/** CF 域名 URL → 中转 URL 改写（中转关或非 CF 域原样返回）——图片展示
 *  （卡片首图/编辑器/查看器）、更新检查、APK 下载、导入转存等**直连 CF 的
 *  消费点**统一过这里：不挂梯时这些请求也必须通。复制/分享出口**不改写**
 *  （原始链接对外通用，不依赖中转服务器存活）。 */
export function relayUrl(url: string): string {
	if (!relayEnabled()) return url;
	if (url.startsWith("https://api.instantdb.pro/"))
		return url.replace("https://api.instantdb.pro/", `${RELAY_API}/`);
	// 平台栈（2026-10-25 多用户切换）：同 443 反代，nginx 按 Host 分流到
	// realtimedb zone 的 CF upstream（CF anycast IP 跨账户通用，Host 对即路由）
	if (url.startsWith("https://api.realtimedb.pro/"))
		return url.replace("https://api.realtimedb.pro/", `${RELAY_API}/rtdb/`);
	// 网关新旧双域（gw = 2026-10-07 主域；ticket 旧域存量包仍在用）
	if (url.startsWith("https://gw.instantdb.pro/"))
		return url.replace("https://gw.instantdb.pro/", `${RELAY_TICKET}/`);
	if (url.startsWith("https://ticket.instantdb.pro/"))
		return url.replace("https://ticket.instantdb.pro/", `${RELAY_TICKET}/`);
	return url;
}

/** 直接写镜像（applyRelay 的组成部分；单独暴露给 AuthGate 阶段不再消费（登录走平台端点））。 */
export function setRelayMirror(on: boolean): void {
	localStorage.setItem(MIRROR_KEY, JSON.stringify(on));
}

/** 设置面板用：[当前值, 写]（云端同步；热切换由 onCnRelayChange 组合完成）。 */
export function useCnRelay(): [boolean, (v: boolean) => void] {
	return useSetting<boolean>("cnRelay", true);
}
