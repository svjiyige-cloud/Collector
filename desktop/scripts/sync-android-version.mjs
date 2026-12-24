/**
 * Android 构建前置：线上版本对拍警告（2026-12-15 collector_b96fb35b 改造）。
 *
 * ⚠️ versionCode 管理已交还 tauri 原生链（本脚本不再写任何文件）：
 * tauri.conf.json `bundle.android.autoIncrementVersionCode: true` ——
 * generator 每次构建读 `gen/android/app/tauri.properties` 的上次 code +1
 * 写回，gradle（build.gradle.kts 的 `file("tauri.properties")` 相对 app
 * 模块目录）读的正是这个文件。
 *
 * 史故（2026-09-25 落地、2026-12-15 实锤翻案）：本脚本曾把「单调递增
 * 计数」写进 `gen/android/tauri.properties`——**上一级目录**，gradle 与
 * tauri generator 都不读它，计数从未生效过；APK 的 versionCode 实际一直
 * 是 tauri 从 version 派生的公式值 `maj*1e6 + min*1e3 + patch`（prerelease
 * 忽略）。0.29.16-beta.146 直装包 code=29018 > 0.29.17 全系 APK 的 29017
 * → 应用内更新（semver 按 versionName 判新）恒提示有更新，系统安装器按
 * versionCode 恒拒「当前安装的版本高于即将安装的版本」（collector_
 * MNB2HLsn 用户实锤）。git 里那套 29438→29459 的「发版回写」全是空转
 * 仪式。修复：autoIncrement 原生接管 + `app/tauri.properties` 预置 29459
 * 接续计数，下次构建起 APK code 严格递增且 prerelease 感知（读上次值 +1，
 * 与 versionName 派生无关）。
 *
 * 保留的唯一职责——线上对拍警告（2026-12-14 collector_7dfe2aca「已装
 * 新版仍显示更新红点」根因防再犯）：主树 conf 版本落后于线上 manifest 时
 * （上次发版的版本回写未提交/未落地的窗口），本地构建会产出「代码新、
 * 版本号旧」的分裂包——adb 直装到真机后应用内更新立即提示「有新版」红点。
 * 不阻断（dev 构建合法，发版另有 release.mjs 防同号闸把关），只醒目警告。
 * 线上不可达静默跳过（网络故障 ≠ 事故）。
 */
import { readFileSync } from "node:fs";

const CONF_PATH = new URL("../src-tauri/tauri.conf.json", import.meta.url);
const ONLINE_MANIFEST = "https://gw.instantdb.pro/api/latest";

const conf = JSON.parse(readFileSync(CONF_PATH, "utf8"));
try {
	const ctrl = new AbortSignal.timeout(4_000);
	const online = await fetch(ONLINE_MANIFEST, { signal: ctrl, cache: "no-store" })
		.then((r) => (r.ok ? r.json() : null))
		.catch(() => null);
	const cmpVer = (a, b) => {
		const pa = a.split(/[-.]/).map(Number), pb = b.split(/[-.]/).map(Number);
		for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
		const na = a.includes("-beta.") ? Number(a.split("-beta.")[1]) : null;
		const nb = b.includes("-beta.") ? Number(b.split("-beta.")[1]) : null;
		if (na === nb) return 0;
		if (na === null) return 1;
		if (nb === null) return -1;
		return na < nb ? -1 : 1;
	};
	if (online?.version && cmpVer(conf.version, online.version) < 0) {
		console.warn(`
⚠️  [android-version] 主树版本 v${conf.version} 落后线上 v${online.version}！
    此构建产物版本号旧于线上——adb 直装到真机后，应用内更新会立即提示
    「有新版」红点（代码可能并不旧，版本号是旧的；2026-12-14
    collector_7dfe2aca「已装新版仍显示更新红点」事故根因）。
    测试请自知此风险；发版走 release.mjs（防同号闸会拦撞号）。`);
	}
} catch {
	/* 线上不可达：跳过对拍 */
}
