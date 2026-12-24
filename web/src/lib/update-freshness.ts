/**
 * 更新「手里版本 ↔ 线上版本」的裁决（2026-12-24 collector_639f7cd2 用户实锤
 * 「我刚安装完一个新版，就又来一个新版，你不会一开始就让我安装新版？！」）。
 *
 * 事故链（Android 设备日志回放）：16:39 查到 v0.29.71 → 用户 17:01 才点
 * 「立即更新」，其间 v0.29.72 已发布；点更新装的是**检查那一刻**记下的旧版
 * （安装路径不对线上），装完重启一查又有新版，连装两次。发版密集时
 * （当天凌晨到傍晚 25 版）「检查到点击」的间隔随便就跨过一版。
 *
 * 口径：**凡是要用更新（装 / 回前台预下载）之前，先拿线上 manifest 对一遍
 * ——线上有更新的版本就改装它，永远只装最新版。** 本文件只管纯裁决，
 * 拉取与状态在 updater.ts。
 */
import { isNewerSemver, isPrerelease } from "@/lib/semver";

/** 安装前对账的超时：manifest 正常 300~900ms；对账是「装更新前多确认一步」，
 *  网络差时不能把已经预下载好的包拖住——超时 / 失败都按手里这个装。 */
export const FRESHNESS_PEEK_TIMEOUT_MS = 4_000;

/** 对账后应当安装的版本号：
 * - 线上版本比手里这个新，且不是内测号 → 线上版本（改装最新）；
 * - 其余一律用手里的：同版、线上更旧或已撤回（不跟着往回装）、对账失败
 *   （fresh 为 null）、线上是内测号（正式版用户不被引到内测通道）。 */
export function pickInstallVersion(
	held: string,
	fresh: { version: string } | null | undefined
): string {
	if (fresh && !isPrerelease(fresh.version) && isNewerSemver(held, fresh.version))
		return fresh.version;
	return held;
}
