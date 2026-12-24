/**
 * 桌面应用内更新（2026-09-25，用户产品设计）：
 * - 启动后延迟静默检查 + 设置面板手动检查
 * - 有新版：顶栏版本号旁亮 NEW 徽标（不打扰，不自动重启）
 * - 检测到新版即后台预下载（用户点「立即更新」时秒装）
 * - 用户确认后才 install（届时应用重启，属用户主动行为）
 */
import { isAndroidApp, isDesktop, isWindows } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { isNewerSemver, isPrerelease } from "@/lib/semver";
import { FRESHNESS_PEEK_TIMEOUT_MS, pickInstallVersion } from "@/lib/update-freshness";
import { tCurrent } from "@/i18n";
import { toast } from "sonner";

/** plugin v2 API：download()/install() 分开调（download 缓存后 install 秒装）。 */
interface LiteUpdate {
	version: string;
	/** ⚠️ 插件 Update 的字段名是 **body**（release notes；manifest 顶层 notes
	 *  由插件映射到这里）。2026-11-02 collector_e13d17a7「桌面端不带更新
	 *  日志」根因：此处此前自造 `notes?: string` 字段（插件对象上恒
	 *  undefined），UpdateDialog 读 info.notes 空白——桌面弹窗恒「暂无更新
	 *  说明」，而 Android 自制链路直读 manifest.notes 正常。updateInfo()
	 *  桌面分支做 body→notes 归一。 */
	body?: string;
	download: (onEvent?: (e: import("@tauri-apps/plugin-updater").DownloadEvent) => void) => Promise<void>;
	install: () => Promise<void>;
	close?: () => Promise<void>;
}

/** Android 应用内更新（自制）：官方 updater 插件不支持 android——fetch
 *  同一 manifest 比对 __APP_VERSION__，下载 APK 到 cacheDir 后用 opener
 * open_path 唤起系统安装器（用户确认一下即完成升级）。 */
interface AndroidUpdate {
	version: string;
	notes?: string;
	/** 英文 changelog（manifest 顶层 notes_en，2026-10-25 collector_4c928afe
	 *  ——locale=en 的弹窗优先取，未提供则回落中文 notes） */
	notesEn?: string;
	apkUrl: string;
}

/** 线上 manifest 的最小形状（检查 / 安装前对账 / 404 自救共用一处解析） */
interface Manifest {
	version: string;
	notes?: string;
	/** 英文 changelog（--notes-en 发版写入；旧 manifest 无此键） */
	notes_en?: string;
	/** Android 产物在顶层 `android` 键（2026-09-27 修：曾放
	 *  platforms.android 但条目无 signature——tauri updater 对
	 *  platforms 严格反序列化，一个平台缺字段全部桌面端检查即炸；
	 *  platforms 只留 tauri 平台键，serde 容忍未知顶层字段）。
	 *  version（2026-10-26 修，collector_fa12ba5f）：--android-only
	 *  发版时顶层 version 对齐桌面 darwin 产物版本（桌面 updater
	 *  静默无更新），Android 发版号在这里；全量发版/旧 manifest
	 *  两者一致。旧结构兜底读取过渡。 */
	android?: { url?: string; version?: string };
	platforms?: Record<string, { url?: string }>;
}

let androidUpdate: AndroidUpdate | null = null;
const MANIFEST_URL = "https://gw.instantdb.pro/api/latest";
/** manifest 超时（2026-10-25 真机实锤：裸 fetch 无 signal 时设备进后台/网络
 *  半死可挂 50 分钟才报错——真机诊断实锤；manifest 正常 300~900ms，15s 已足够宽）。 */
const MANIFEST_TIMEOUT_MS = 15_000;
// 国内中转（2026-09-29）：中转开时检查/下载都走中转（nginx 已按域分流，
// ticket 域→8443 / api 域 files→443）——不挂梯的更新链路完整可用
import { relayUrl } from "@/lib/relay";

// ─── 检查失败的通知收敛（2026-10-27 collector_deea43c1）───────────────
// 用户原话：「经常发生这种错误，到底什么原因？！…如果无法避免、影响不大，
// 那就不要闪红点了，只在必要提醒时才闪。」
// 根因结论（详见本期排查）：15s 是客户端 AbortSignal 超时；日志里的
// 19918ms 不是「超时设成了 20s」，而是 abort 到 promise 落地之间还有一段
// 事件循环延迟（Android WebView 退后台挂起定时器 / 主线程繁忙——历史上
// 出现过 36002ms 的同类样本）。请求本身走中转（47.103.138.66:8443，正常
// 300~900ms），偶发毛刺来自移动网络切换 / 中转上游。
// 影响 = 零：更新检查是旁路功能，失败不烧 5 分钟限流（burn），下一次触发
// （WS open / 回前台 / 聚焦 / 网络恢复）自动重查。故：单次失败只留 info
// 级日志（诊断面板可见、不闪红点）；**连续 3 次**失败才升级 error 亮红点
// ——那才是网络长时间不通 / 中转挂了的「必要提醒」。成功即清零。
const FAIL_ALERT_STREAK = 3;
let failStreak = 0;
function logCheckFail(detail: string) {
	failStreak++;
	logDiag("updater", detail, failStreak >= FAIL_ALERT_STREAK ? "error" : "info");
}
function noteCheckOk() {
	failStreak = 0;
}

/** manifest fetch（失败静默重试一次）：移动网络切换 / 中转毛刺下单次超时
 *  是常态，先悄悄重试一次再报——多数瞬时失败就此消化掉。首次失败只记
 *  info 留痕（不闪红点）；重试仍失败才由调用方记最终失败。
 *  opts（安装前对账用）：timeoutMs 缩短超时、retry:false 不重试——对账
 *  失败就按手里这个装，不值得为它等两次超时。 */
async function fetchManifest(
	url: string,
	opts?: { timeoutMs?: number; retry?: boolean }
): Promise<Response> {
	const t0 = Date.now();
	const timeoutMs = opts?.timeoutMs ?? MANIFEST_TIMEOUT_MS;
	const once = () =>
		fetch(url, {
			cache: "no-store",
			signal: AbortSignal.timeout(timeoutMs),
		});
	if (opts?.retry === false) return once();
	try {
		return await once();
	} catch (e) {
		const err = e instanceof Error ? e : new Error(String(e));
		logDiag(
			"updater",
			`首次拉取失败（${Date.now() - t0}ms）[${err.name}] ${err.message}，静默重试`,
			"info"
		);
		await new Promise((r) => setTimeout(r, 1_200));
		return once();
	}
}

/** manifest → Android 更新描述（不判新旧；缺产物 → null） */
function androidOf(m: Manifest): AndroidUpdate | null {
	const apkUrl = m.android?.url ?? m.platforms?.android?.url;
	// Android 版本以 android 条目自带 version 为准（见 Manifest 注释）
	const av = m.android?.version ?? m.version;
	if (!apkUrl || !av) return null;
	return { version: av, notes: m.notes, notesEn: m.notes_en, apkUrl };
}

/** 换手里的更新（单点）：版本变了才作废在飞 / 已就绪的旧包下载；同版本
 *  重复检查（重连 force / 轮询）不动——文件级幂等由 download_to_cache
 *  保证，同版只刷新 meta（notes 可能补写）。 */
function setAndroidUpdate(next: AndroidUpdate | null): void {
	if (next?.version !== androidUpdate?.version) {
		androidUpdate = next;
		apkPromise = null;
		apkReady = false;
		apkGen++;
	} else androidUpdate = next;
}

/** 后台预下载（静默：失败只留痕不闪红点——点「立即更新」会重试并给出
 *  进度 / 错误反馈） */
function kickPreload(u: AndroidUpdate): void {
	void ensureApkOnce(u).catch((e) => {
		logDiag(
			"updater",
			`预下载暂缓：${e instanceof Error ? e.message : String(e)}`,
			"info"
		);
	});
}

/** 后台发现新版的预下载推迟到回前台——回前台**不直接下手里这个包**：先
 *  重查一次线上（不等 WS：回前台 WS 重连可能要几十秒，manifest 1KB 与它
 *  无关），后台期间出了新版就由这轮检查换成新包再下。手里这个包已经过期
 *  的话下完也不会装（安装前对账会改装最新版），只是白费一次流量
 *  （collector_639f7cd2：回前台半秒就把过期的 v0.29.71 拉了下来，而线
 *  上 v0.29.72 早已发布）。 */
async function resumePreload(found: AndroidUpdate): Promise<void> {
	await checkUpdate({ force: true }).catch(() => {});
	const cur = androidUpdate;
	// 还是同一版（线上没变 / 重查失败）→ 接着预下载；换了版的那轮检查已自行触发
	if (cur && cur.version === found.version) kickPreload(cur);
}

async function checkAndroid(): Promise<boolean> {
	const t0 = Date.now();
	try {
		// 更新检查走 ticket 域（部分网络对 collector 域不可达、ticket 可达——真机诊断实证）；
		// 时间戳 query 打散任何按 URL 键的缓存层（真机曾拿到 version 相同但
		// 缺 android 键的陈旧 manifest——2026-09-28）
		const checkUrl = relayUrl(`${MANIFEST_URL}?t=${Date.now()}`);
		// 日志打实际请求 URL（中转改写后的）——曾因只打常量误诊「检查没走中转」
		logDiag("updater", `检查 GET ${checkUrl}（当前 v${__APP_VERSION__}）`);
		// 15s 超时 + 一次静默重试（2026-10-27 collector_deea43c1）——超时见
		// MANIFEST_TIMEOUT_MS，重试与「首次失败只留痕不闪红点」见 fetchManifest
		const res = await fetchManifest(checkUrl);
		if (!res.ok) {
			logDiag("updater", `manifest HTTP ${res.status}（${Date.now() - t0}ms）`);
			throw new Error(`manifest HTTP ${res.status}`);
		}
		const m = (await res.json()) as Manifest;
		logDiag(
			"updater",
			`manifest v${m.version}${m.android?.version && m.android.version !== m.version ? `（android ${m.android.version}）` : ""}（${Date.now() - t0}ms，android 产物 ${m.android ? "有" : "无"}）`
		);
		const cand = androidOf(m);
		if (!cand) throw new Error(tCurrent("upd.noAndroid"));
		// semver 比较（prerelease 感知，2026-10-26 内测版通道：`0.29.4-beta.1`
		// 对 `0.29.3` 是新版、本机在 beta 系列时同号正式版也是新版——旧的
		// split(".") 数值比较遇 "-beta" 后缀会算出 NaN 把内测版判成无更新）
		const newer = !isPrerelease(cand.version) && isNewerSemver(__APP_VERSION__, cand.version);
		setAndroidUpdate(newer ? cand : null);
		logDiag("updater", newer ? `发现新版 v${m.version}（Android）` : "已是最新版本");
		// 预下载（后台静默；失败不阻塞——点更新时会再试）。后台发现的更新
		// 不偷跑流量（22MB APK，用户可能在蜂窝网络）——回前台再预下载；
		// 重复检查可能叠多个 visibilitychange 监听，ensureApkOnce 单飞
		// 幂等兜底（都触发也只下一次传输）。⚠️ 回前台不直接下手里这个包：
		// 先重查线上（resumePreload）——后台期间可能已出新版
		const found = androidUpdate;
		if (found) {
			if (typeof document !== "undefined" && document.visibilityState !== "visible") {
				const onVis = () => {
					if (document.visibilityState !== "visible") return;
					document.removeEventListener("visibilitychange", onVis);
					void resumePreload(found);
				};
				document.addEventListener("visibilitychange", onVis);
			} else kickPreload(found);
		}
		noteCheckOk(); // 本轮检查成功：清零失败连击（见 logCheckFail 段注释）
		return newer;
	} catch (e) {
		const err = e instanceof Error ? e : new Error(String(e));
		// 单次失败 = 瞬时（info 留痕不闪红点），连续 N 次才升级 error
		logCheckFail(`检查失败（${Date.now() - t0}ms）[${err.name}] ${err.message}`);
		throw err; // 上抛——「检查失败」≠「已是最新」（误导过用户）
	}
}

/** APK 下载进度回调（loaded/total 字节；total 未知时 0）。 */
type ApkProgress = (loaded: number, total: number) => void;

/** 弹窗可见的下载进度订阅（2026-09-27 真机反馈「点了没反应」：预下载在
 *  后台跑 11 秒，用户点击前弹窗对下载毫无感知——进度只在按钮 busy 态里，
 *  时序对不上）。订阅即回放最近值；下载完成/未开始回放 null。 */
export interface ApkProgressState {
	loaded: number;
	total: number;
}
let lastProgress: ApkProgressState | null = null;
const progressListeners = new Set<(p: ApkProgressState | null) => void>();
export function onApkProgress(cb: (p: ApkProgressState | null) => void): () => void {
	progressListeners.add(cb);
	cb(lastProgress); // 立即回放当前态
	return () => progressListeners.delete(cb);
}
function publishProgress(p: ApkProgressState | null) {
	lastProgress = p;
	for (const cb of [...progressListeners]) cb(p);
}

/** APK 落地 cacheDir（文件名带版本）：已下载直接复用——检测到新版即
 *  预下载，用户点「立即更新」时秒开安装器（不用现场等 18MB）。
 *  流式下载带进度（2026-09-27：真机反馈「一直安装中也没有进度」——
 *  arrayBuffer 一把收期间 UI 无任何反馈）。下载 promise 单飞：预下载
 *  与用户点击共享同一次传输，进度回调只认最新订阅者。
 *  权限：app 私有 cache（零系统权限）+ 已有 INTERNET。 */
let apkProgress: ApkProgress | null = null;
let apkPromise: Promise<string> | null = null;
/** 当前 androidUpdate 的包是否已落地（弹窗「已就绪」感知——预下载完成点
 *  更新即秒开安装器；换版本/失败清零）。 */
let apkReady = false;
/** 当前单飞下载的代际（2026-12-24 collector_639f7cd2）：手里的更新被更新的
 *  版本替下时推进（见 setAndroidUpdate）——被替下的那一趟下载还在 Rust 侧
 *  跑到结束（download_to_cache 没有取消口），它的进度事件、完成、失败都
 *  不许再碰当前状态：旧包进度倒灌进新包的进度条、「已就绪」被旧包提前
 *  点亮、旧包失败把新包的引用清掉。 */
let apkGen = 0;
function ensureApkOnce(u: AndroidUpdate, onProgress?: ApkProgress): Promise<string> {
	if (onProgress) apkProgress = onProgress;
	if (!apkPromise) {
		apkReady = false;
		const gen = ++apkGen;
		apkPromise = downloadApk(u, gen)
			.then((apk) => {
				if (gen === apkGen) apkReady = true;
				return apk;
			})
			.catch((e) => {
				if (gen === apkGen) {
					apkPromise = null; // 失败清引用允许重试
					apkReady = false;
					publishProgress(null); // 失败也清进度（防卡在半程数值）
				}
				throw e;
			});
	}
	return apkPromise;
}

/** 包 URL 过期自救（2026-12-13 collector_cb64f190：「下载 HTTP 404 Not
 *  Found」真机实锤的根因修复）：beta 通道发版密集（20~40 分钟一版），服务端
 *  只保留最近 2 版产物——客户端若持有旧 manifest（后台预下载推迟到回前台、
 *  离线/休眠回来、检查与点击间隔较长），手里的 apkUrl 可能已被清理，Rust
 *  reqwest 直接报 404。此时重拉 manifest 换线上当前 APK 重下一次：正在服务
 *  的版本包必然在（服务端清理对 manifest 引用版本有保护，见 release.mjs 4.6）。 */
async function refreshAndroidMeta(): Promise<AndroidUpdate | null> {
	try {
		const res = await fetchManifest(relayUrl(`${MANIFEST_URL}?t=${Date.now()}`));
		if (!res.ok) return null;
		return androidOf((await res.json()) as Manifest);
	} catch (e) {
		logDiag(
			"updater",
			`404 自救刷新 manifest 失败：${e instanceof Error ? e.message : String(e)}`,
			"warn"
		);
		return null;
	}
}

/** gen = 这一趟下载的代际（见 apkGen）；404 自救换包续下沿用同一代际——
 *  它仍是当前单飞的那一趟。 */
async function downloadApk(u: AndroidUpdate, gen: number, retried = false): Promise<string> {
	// Rust 侧流式下载直写盘（download_to_cache，2026-10-03 Rust 化）：17MB
	// APK 不再经 WebView——旧路径 fetch 流式读进 JS 内存 + chunks 拼接双份
	// 中转再 fs 写盘，renderer 内存吃紧；现 reqwest chunk 流 + Channel 进度
	//（节流 ≥128KB/次），已存在直接复用（幂等），失败 Rust 侧清 .part。
	const { invoke, Channel } = await import("@tauri-apps/api/core");
	const onProgress = new Channel<{ loaded: number; total: number }>();
	onProgress.onmessage = (p) => {
		if (gen !== apkGen) return; // 已被换版替下：进度不进当前状态
		publishProgress(p);
		apkProgress?.(p.loaded, p.total);
	};
	logDiag("updater", `下载 APK ${u.apkUrl.slice(0, 70)}…`);
	let apk: string;
	try {
		apk = await invoke<string>("download_to_cache", {
			url: relayUrl(u.apkUrl),
			filename: `collector-update-${u.version}.apk`,
			onProgress,
		});
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		// 403/404 = 包已被线上清理（旧 manifest 持有者的典型场景）。重拉
		// manifest 换当前线上版本重下一次——只重试一次，防恒 404 死循环。
		if (!retried && /下载 HTTP 40[34]/.test(msg)) {
			logDiag(
				"updater",
				`APK v${u.version} 下载失败（${msg.slice(0, 40)}，包已被线上清理）→ 刷新 manifest 重试`,
				"warn"
			);
			const fresh = await refreshAndroidMeta();
			if (
				fresh && !isPrerelease(fresh.version) &&
				(fresh.apkUrl !== u.apkUrl || fresh.version !== u.version) &&
				isNewerSemver(__APP_VERSION__, fresh.version)
			) {
				// 模块态同步：弹窗/后续安装看到新版本。⚠️ 直接赋值不走
				// setAndroidUpdate——换包续下仍是当前这一趟单飞，代际不推进
				androidUpdate = fresh;
				publishProgress(null); // 清掉旧包的半程进度
				return downloadApk(fresh, gen, true);
			}
		}
		throw e;
	}
	if (gen === apkGen) publishProgress(null); // 完成（失败也走 finally 语义清态——catch 在外层单飞处理）
	logDiag("updater", `APK 已预下载（${u.version}）`);
	return apk;
}

async function installAndroid(onProgress?: ApkProgress): Promise<void> {
	if (!androidUpdate) throw new Error(tCurrent("upd.noUpdate"));
	// 权限前置（2026-12-14 collector_7dfe2aca「已装新版仍显示更新红点」根因
	// 修复）：「安装未知应用」未授权时直接写 install-apk.flag，Kotlin 兜底门
	// 只会跳设置页 + 一条易错过的系统 Toast——安装静默不发生，红点原样挂着，
	// 用户看到的就是「装了更高版本还提示更新」。改为装 flag 前先查 Kotlin
	// ipcPoll 上行的授权状态（install-perm.flag），未授权 → 写 open-settings
	// flag="install" 跳授权页 + 抛带指引的错误（UpdateDialog err 区展示），
	// 授权回来重点更新即走正常安装链路。
	if (!(await installPermOk())) {
		logDiag("updater", "未授权「安装未知应用」→ 跳授权页（允许后回来重点更新）");
		const { invoke } = await import("@tauri-apps/api/core");
		await invoke("write_cache_flag", { name: "open-settings.flag", content: "install" });
		throw new Error(tCurrent("upd.needInstallPerm"));
	}
	await syncLatestBeforeInstall();
	const u = androidUpdate;
	if (!u) throw new Error(tCurrent("upd.noUpdate"));
	const apk = await ensureApkOnce(u, onProgress);
	// 唤安装器走文件 IPC（install-apk.flag → MainActivity FileProvider +
	// ACTION_VIEW）——opener 插件 mobile 的 open_path 有 payload 序列化 bug
	//（2.5.5：path 字符串直发 Kotlin，Jackson 构造 OpenArgs 必炸
	// "no String-argument constructor"，模拟器实测复现），勿改回 open_path。
	// resolve 语义 = 「已请求安装器」：Android 不自动重启，安装确认在系统层
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("write_cache_flag", { name: "install-apk.flag", content: apk });
	// 落装对账标记（见 reconcilePendingInstall）：localStorage 跨覆盖安装
	// 存活（app 数据保留），进程被杀/重启后新进程据此对账安装结果
	try {
		localStorage.setItem(
			INSTALL_PENDING_KEY,
			JSON.stringify({ version: u.version, at: Date.now() })
		);
	} catch {
		/* 存不进（隐私模式等）：对账退化（无标记），不阻塞安装本体 */
	}
	logDiag("updater", "已请求唤起系统安装器");
}

// ─── Android 安装落装对账（2026-12-14 collector_7dfe2aca）──────────────
// 事故链回放：12-13 测试直装包（主树 conf 未回写时构建——代码新、版本号
// 旧）→ 应用内更新合法提示 beta.18 → 用户点「立即更新」→ 安装器被
// 「安装未知应用」权限门拦（adb 直装从不触发该授权，应用内更新首用必撞）
// → 安装静默不发生 → 红点原样挂着 → 用户实锤「我都已经安装了更高的版本
// 了，还是显示这个红点」。前端此前对「安装请求之后发生了什么」零感知：
// resolve = 已请求安装器，装没装上、被没被取消，永远无人对账。修法：
// 请求落地即记 localStorage（跨安装存活），回前台/启动时对账——版本达标
// = 装好了（清标记 + force 重查立即对齐红点，同号即灭）；未达标 = 没装上
// （清标记 + toast 明确告知，红点保留语义正确，但用户不再需要猜「这有
// 问题」）。
const INSTALL_PENDING_KEY = "collector:upd-install-pending";
/** 请求安装后多久内的回前台不判「未完成」：用户可能已确认、安装器正在
 *  跑（全屏安装器弹出/确认期间 app 恒 hidden，但用户可能切回 app 窥视进
 *  度）——窗口内窥视不误报，保留标记等下次对账。 */
const INSTALL_SETTLE_GRACE_MS = 90_000;

/** 判定安装请求是否已生效：本机版本 ≥ 请求安装的版本即达标。 */
const installSettled = (v: string) => !isNewerSemver(__APP_VERSION__, v);

/** Android「安装未知应用」授权状态（Kotlin ipcPoll 上行 install-perm.flag，
 * 值变化才写盘 + onResume 即时补查）。读不到（旧 Kotlin / 非 Android /
 * invoke 失败）当已授权——install-apk.flag 落地后 Kotlin 原有兜底门仍在。 */
async function installPermOk(): Promise<boolean> {
	try {
		const { invoke } = await import("@tauri-apps/api/core");
		return (await invoke<string>("read_flag", { name: "install-perm.flag" })) === "ok";
	} catch {
		return true;
	}
}

/** Android 安装落装对账：启动与回前台（visibilitychange → visible）时调
 *  用。安装器会话结束（用户回到 app）即结果已定——装好了就对齐红点，没
 *  装上就明说，终结「红点挂着没人解释」的状态。 */
export function reconcilePendingInstall(): void {
	if (!isAndroidApp) return;
	let pi: { version: string; at: number } | null = null;
	try {
		pi = JSON.parse(localStorage.getItem(INSTALL_PENDING_KEY) ?? "null");
	} catch {
		/* 坏标记当无 */
	}
	if (!pi || typeof pi.version !== "string" || !pi.version) return;
	if (installSettled(pi.version)) {
		localStorage.removeItem(INSTALL_PENDING_KEY);
		logDiag("updater", `更新 v${pi.version} 已安装生效（落装对账确认）`);
		// 立即 force 重查对齐红点：同号即灭、线上有更新即亮，不等启动 5s
		// 检查与限流——「装完重开 app 红点还亮到下一次检查」一并根治
		void checkUpdate({ force: true }).catch(() => {});
		return;
	}
	if (Date.now() - (pi.at ?? 0) < INSTALL_SETTLE_GRACE_MS) return; // 宽限：安装可能正在进行
	localStorage.removeItem(INSTALL_PENDING_KEY); // 判定即销：重复提示无意义
	const ago = Math.round((Date.now() - (pi.at ?? 0)) / 1000);
	logDiag(
		"updater",
		`更新 v${pi.version} 未完成（${ago}s 前请求安装器但版本未变）——安装被取消/失败或权限未授权`,
		"warn"
	);
	toast.info(tCurrent("upd.installUnfinished"), { duration: 6000 });
}

let current: LiteUpdate | null = null;
/** 桌面英文 changelog（2026-10-25 collector_4c928afe）：tauri updater 插件只
 *  透传 manifest 的标准 notes 字段（中文），notes_en 由 checkUpdate 顺路补拉
 *  同一 manifest 读取（<1KB，5 分钟限流内至多一次）。失败静默——en 用户回落
 *  插件 notes。版本换新时作废，重新补拉。 */
let notesEnState: { version: string; text: string } | null = null;
async function fetchNotesEn(): Promise<void> {
	try {
		const res = await fetch(relayUrl(`${MANIFEST_URL}?t=${Date.now()}`), {
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) return;
		const m = (await res.json()) as { version?: string; notes_en?: string };
		if (m.version && m.notes_en) {
			notesEnState = { version: m.version, text: m.notes_en };
			notify(); // 弹窗若开着（locale=en）切到英文呈现
		}
	} catch {
		/* 静默——回落插件 notes */
	}
}
/** 下载 promise 单飞（并发点击/预下载共享同一次 download——Update 实例
 *  重复 download 或未 download 就 install 都会抛错，真机踩过）。 */
let downloadPromise: Promise<void> | null = null;
/** 桌面包是否已下载就绪（弹窗「已就绪」感知；换版本/失败清零）。 */
let desktopReady = false;
/** 当前实例是否下载失败过（2026-10-12 修「Update.install called before
 *  Update.download」：失败过的实例 Rust 侧下载状态已坏——同版本 check 沿用
 *  它再点安装，install 读不到 downloadedBytes 直接抛错。失败标记让同版本
 *  检查也换新实例重下）。 */
let instanceFailed = false;
const listeners = new Set<() => void>();

function notify() {
	for (const cb of [...listeners]) cb();
}
export function subscribeUpdate(cb: () => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}
export const updateInfo = () =>
	isAndroidApp
		? androidUpdate
		: current
			? // body→notes 归一（2026-11-02 collector_e13d17a7）：插件字段名是
				// body，UpdateDialog 等消费面统一读 notes（与 Android 链路同口径）
				({ ...current, notes: current.body })
			: null;
/** 英文 changelog（locale=en 的更新弹窗优先取；未提供/版本不匹配/未拉到 →
 *  null，调用方回落 notes）。Android 从 manifest 直读，桌面为补拉缓存。 */
export const updateNotesEn = () =>
	isAndroidApp
		? (androidUpdate?.notesEn ?? null)
		: notesEnState && current && notesEnState.version === current.version
			? notesEnState.text
			: null;
export const hasUpdate = () => (isAndroidApp ? androidUpdate !== null : current !== null);

/** 检查限流：前台唤起/网络恢复等触发面频繁，最多 5 分钟一次（用户定）；
 *  force = 设置面板手动检查，不受限。**失败不烧限流**（2026-10-04）：离线
 *  窗口里的检查注定失败（onceConnected 45s 超时后 fetch 挂）——若失败也占用
 *  5 分钟窗口，网络恢复后的第一批触发（online/open，见 use-update-check）
 *  会被挡到超时，实锤「离线 badge 消失后检测到更新但不弹窗」。 */
let lastCheck = 0;
const CHECK_THROTTLE = 5 * 60 * 1000;

// 进行中的检查（并发触发合并，2026-10-20 Android 诊断实锤「检查日志双份」：
// 冷启动窗口 5s 启动定时器与 WS-open force 同毫秒到点——ticket 3.5s + WS
// 握手恰好 ≈5s，两路同时发起各拉一次 manifest。进行中复用同一 promise 省
// 一次拉取；force/非 force 撞车语义等价——都是刚发起的最新检查）
let inflight: Promise<void> | null = null;
/** 在飞的那次检查是否还卡在「等 WS 连通」的门里（见 runCheck）。跳过这道门
 *  的调用（force / skipWsGate）不许被它并掉——否则「不等 WS」白说：回前台
 *  复查并进一个卡在 WS 重连上的旧检查，照样等到 WS 连上才动
 *  （2026-12-24 collector_639f7cd2：回前台整整一分钟 WS 都没连上）。 */
let inflightAtWsGate = false;
type CheckOpts = { force?: boolean; skipWsGate?: boolean };
/** 这次检查是否不等 WS 连通（force / skipWsGate） */
const skipsWsGate = (o?: CheckOpts) => !!(o?.force || o?.skipWsGate);

export async function checkUpdate(opts?: {
	force?: boolean;
	/** 后台（不可见）也直接查，不推迟到回前台——仅限「触发本身证明 JS 活着」的两路：release 行推送 / WS open（见上方推迟门注释） */
	allowBg?: boolean;
	/** 不等 WS 连通就查（保留 5 分钟限流）——已知有更新时的回前台复查用
	 *  （2026-12-24 collector_639f7cd2）：回前台 WS 重连可能要几十秒甚至更久，
	 *  manifest 1KB 与它无关；卡在 onceConnected 后面 = 回到 app 的一分钟里
	 *  弹窗还停在过期的那一版、红点也是旧的。 */
	skipWsGate?: boolean;
}): Promise<void> {
	if (!isDesktop && !isAndroidApp) return;
	// 后台触发的检查推迟到回前台再跑（2026-10-26，collector_8d3998c9）：
	// Android 后台 WebView 挂起 JS 定时器——后台窗口发起的 manifest fetch
	// 碰上网络半死时，15s AbortSignal 到点的 abort 落不了地，错误延迟到
	// 回前台才报出（真机日志「检查失败（36002ms）」实锤：signal 只有 15s，
	// 多出的 ~21s 全是后台挂起）。推迟而非丢弃（丢会漏更新通知）；挂起
	// promise 由下方 inflight 天然合并，回前台只查一次。仅 Android——桌面
	// WKWebView 后台 JS 照跑、超时即时报，无此病灶，维持原行为。
	// ⚠️ allowBg 逃生口（2026-10-30 collector_eff99e5c 真机实锤）：release
	// 行推送 / WS open 这两路触发**本身证明 JS 事件循环在跑**（刚处理完 WS
	// 消息），后台查 manifest（1KB）不会挂死——若也被推迟门拦下，用户只用
	// 浮球（:ball 独立进程）不开主界面时检查永远不跑，beta.86/87/88 三版
	// 推送全部卡死在等待 visibilitychange（设备日志 02:33 后零检查、心跳
	// 照活，用户催办「移动端怎么还不构建发版」）。挂后台的失败也只是延迟
	// 报一条 info（挂起 promise 不占 inflight），风险远小于漏更新。
	if (
		isAndroidApp &&
		!opts?.allowBg &&
		typeof document !== "undefined" &&
		document.visibilityState !== "visible"
	) {
		await new Promise<void>((resolve) => {
			const onVis = () => {
				if (document.visibilityState !== "visible") return;
				document.removeEventListener("visibilitychange", onVis);
				resolve();
			};
			document.addEventListener("visibilitychange", onVis);
		});
	}
	if (!opts?.force && Date.now() - lastCheck < CHECK_THROTTLE) return;
	// 卡在 WS 门里的在飞检查不并（见 inflightAtWsGate）：跳过这道门的调用
	// 自己起一轮，不等它
	if (inflight && !(inflightAtWsGate && skipsWsGate(opts))) return inflight;
	const run = runCheck(opts).finally(() => {
		// 只清自己：并行的两轮里先结束的那轮不许把后起的这轮的引用清掉
		if (inflight === run) inflight = null;
	});
	inflight = run;
	return run;
}

async function runCheck(opts?: CheckOpts): Promise<void> {
	const burn = () => {
		lastCheck = 0; // 失败回滚——重试不被限流挡
	};
	// 自动检查给数据连接让路（2026-09-29 用户定调「updater 检查不要放到
	// ws 连通之前」）：移动端冷启动窗口换票/WS 与更新检查同发中转请求会
	// 抢冷无线网跑道（真机实测 ticket 4.3s、manifest 1.6s 并发）——先等
	// WS 首次 open（超时 45s 兜底，连不上也不再无限推迟检查）。force 手动
	// 检查不经此门（设置面板点击要立即反馈）；skipWsGate 同样绕开（已知
	// 有更新的回前台复查，见 checkUpdate 选项注释）
	if (!skipsWsGate(opts)) {
		inflightAtWsGate = true;
		try {
			const { onceConnected } = await import("@/lib/realtime");
			await onceConnected();
		} finally {
			inflightAtWsGate = false;
		}
		// 等 WS 期间别的触发已经查过（回前台复查 / 发版推送）→ 这一轮不重复拉
		if (Date.now() - lastCheck < CHECK_THROTTLE) return;
	}
	// 真正去拉了才记限流：卡在 WS 门里的检查不占 5 分钟窗口——否则它一开始
	// 就把窗口占住，回前台的不等 WS 复查被限流挡掉，过期版本继续挂着
	lastCheck = Date.now();
	if (isAndroidApp) {
		try {
			await checkAndroid();
		} catch (e) {
			burn();
			throw e; // 上抛（调用方 catch 成诊断）——语义保持「检查失败≠已是最新」
		}
		notify();
		return;
	}
	try {
		const { check } = await import("@tauri-apps/plugin-updater");
		let u = await check();
		if (u && isPrerelease(u.version)) {
			void u.close().catch(() => {});
			u = null;
		}
		noteCheckOk(); // 桌面同理：成功清零失败连击
		// 同版本沿用旧实例（2026-10-07 修「预下载被检查重置」）：插件的下载
		// 字节绑定 Update 实例（install 要求实例自身 downloadedBytes），而
		// WS 重连 force / 30min 轮询会反复 check——若每次都换新实例并重置
		// 单飞 promise，慢网络下预下载永远在「作废重来」中打转，点「立即
		// 更新」又从头下载（用户实锤「不是说发现新版本后默认自动下载吗?要
		// 做啊!」）。版本变化才换实例重置下载；被替换的实例释放（best-effort）。
		// 例外（2026-10-12）：旧实例下载失败过（instanceFailed）也换新——坏
		// 实例重试 download 后 install 仍报「Update.install called before
		// Update.download」（用户实锤）。健康沿用仅限未失败实例。
		if (!current || !u || u.version !== current.version || instanceFailed) {
			void current?.close?.().catch(() => {});
			current = u;
			downloadPromise = null;
			desktopReady = false;
			instanceFailed = false;
			notesEnState = null; // 换版本作废，下方重新补拉
		} else void u.close?.().catch(() => {}); // 同版本：丢弃新实例，旧实例持有下载缓存
		void fetchNotesEn(); // 英文 changelog 补拉（zh 用户不消费，失败静默）
		notify();
		logDiag("updater", u ? `发现新版 v${u.version}（后台预下载中）` : "已是最新版本");
		if (current) void ensureDownloaded().catch(() => {}); // 预下载，不打扰（失败留给用户点击时显式报）
	} catch (e) {
		burn();
		// 同 Android 口径：单次瞬时失败只留 info 日志，连续 N 次才闪红点
		logCheckFail(`检查失败：${e instanceof Error ? e.message : String(e)}`);
	}
}

function ensureDownloaded(): Promise<void> {
	if (!current) return Promise.reject(new Error(tCurrent("upd.noUpdate")));
	if (!downloadPromise) {
		desktopReady = false;
		// 桌面下载进度也进 onApkProgress 管线（2026-10-07）：弹窗进度条跨端
		// 可见——插件事件 Started 带 contentLength（总量）、Progress 增量累加
		let loaded = 0;
		let total = 0;
		// 进度看门狗（2026-10-16 修「一直准备中」）：插件 download 无内置
		// 超时，网络 stall 时 promise 永不 settle——点击安装后按钮永远卡
		// 「准备中…」（用户实锤）。60s 无任何进度事件判失败：挂起变显式
		// 错误，用户可重试，installUpdate 的自愈链路也能接手
		let lastTick = Date.now();
		let fail: ((e: Error) => void) | null = null;
		const watchdog = setInterval(() => {
			if (Date.now() - lastTick > 60_000 && fail)
				fail(new Error(tCurrent("upd.downloadTimeout")));
		}, 5_000);
		downloadPromise = new Promise<void>((resolve, reject) => {
			fail = reject;
			current!.download((ev) => {
				lastTick = Date.now();
				if (ev.event === "Started" && ev.data.contentLength) total = ev.data.contentLength;
				else if (ev.event === "Progress") loaded += ev.data.chunkLength;
				publishProgress({ loaded, total });
			}).then(resolve, reject);
		})
			.then(() => {
				desktopReady = true;
				publishProgress(null); // 完成（下载中弹窗进度条退场）
				logDiag("updater", "新版本已下载完毕（待用户确认安装）");
			})
			.finally(() => clearInterval(watchdog));
		// 失败清引用允许重试（错误上抛给调用方展示，不再吞掉后硬 install）
		downloadPromise.catch(() => {
			downloadPromise = null;
			desktopReady = false;
			instanceFailed = true; // 坏实例标记：同版本 check 也换新实例重下
			publishProgress(null);
		});
	}
	return downloadPromise;
}

/** 安装动作是否会直接退出进程（Windows：updater install() 内 exit(0)）。
 *  调用方据此在 install 之前就切到「正在重启」态，且不再调 restartApp。 */
export const installExitsApp = isWindows;

// ─── 已装未重启（2026-11-02 collector_f5452206 用户实锤「我还没点立即重启、
//     更新呢，怎么就自动重启了？！」——装完直接 restartApp 的一气呵成被否）───
// macOS install() 只把新 bundle 原地换盘不重启进程，重启时机**交给用户**：
// 弹窗装完停住显示「立即重启」按钮，用户点了才 restartApp；点「稍后」关掉
// 也合法（更新躺在盘上，下次启动自然生效）。本标记让弹窗重开时仍知道
// 「已装过、别再装一遍」，直接显示「立即重启」。进程级状态即可——用户
// 若装完彻底退出应用再打开，check 重查重装一次（幂等换盘）无害。
let installedVersion: string | null = null;
/** 当前更新是否已就地装好（等用户重启）。 */
export const updateApplied = () =>
  !!current && installedVersion === current.version;

/** 更新包是否已就绪（预下载完成，点更新即装/秒开安装器）——弹窗按钮
 *  「已就绪」文案的数据源，让「发现新版默认自动下载」可感知。 */
export const updateReady = () => (isAndroidApp ? apkReady : desktopReady);

// ─── 安装前对账（2026-12-24 collector_639f7cd2 用户实锤「我刚安装完一个新版，
//     就又来一个新版，你不会一开始就让我安装新版？！」）──────────────────
// 手里的更新是**上一次检查那一刻**的结论；用户从看到弹窗到点「立即更新」
// 之间（几十秒到几小时）线上可能已经又发了新版。照手里的装 = 装完重启
// 一查又弹新版，连装两次（真机日志：16:39 查到 v0.29.71，17:01 点更新时
// v0.29.72 早已发布，装完 20 秒后又弹 v0.29.72）。口径：点更新先对一遍
// 线上 manifest，有更新的版本就换它再装——**点一次更新，装的永远是当时
// 线上最新的一版**。对账短超时、失败不阻塞（拿不到线上版本按手里这个装，
// 原行为）；裁决见 update-freshness.ts。
let verifying = false;
/** 安装前对账进行中（弹窗状态行提示「正在确认是最新版本」；变化经 subscribeUpdate 通知）。 */
export const updateVerifying = () => verifying;
async function syncLatestBeforeInstall(): Promise<void> {
	verifying = true;
	notify();
	try {
		if (isAndroidApp) await syncAndroidLatest();
		else await syncDesktopLatest();
	} finally {
		verifying = false;
		notify();
	}
}

/** 线上 Android 最新版（不判新旧；短超时单次，拿不到 → null） */
async function peekAndroidLatest(): Promise<AndroidUpdate | null> {
	try {
		const res = await fetchManifest(relayUrl(`${MANIFEST_URL}?t=${Date.now()}`), {
			timeoutMs: FRESHNESS_PEEK_TIMEOUT_MS,
			retry: false,
		});
		if (!res.ok) return null;
		return androidOf((await res.json()) as Manifest);
	} catch {
		return null;
	}
}

async function syncAndroidLatest(): Promise<void> {
	const held = androidUpdate;
	if (!held) return;
	const t0 = Date.now();
	const fresh = await peekAndroidLatest();
	// 对账期间已有别的检查动过手里的更新（发版推送 / 重连重查）→ 以它为准
	if (androidUpdate !== held) return;
	if (!fresh || pickInstallVersion(held.version, fresh) === held.version) {
		logDiag(
			"updater",
			`安装前对账：${fresh ? `线上仍是 v${held.version}` : "未拿到线上版本"}，按 v${held.version} 安装（${Date.now() - t0}ms）`
		);
		return;
	}
	logDiag(
		"updater",
		`安装前对账：手里 v${held.version}，线上已到 v${fresh.version} → 改装最新版（${Date.now() - t0}ms）`
	);
	setAndroidUpdate(fresh); // 旧包在飞 / 已就绪一并作废
	toast.info(tCurrent("upd.switchedLatest", { version: fresh.version }));
}

async function syncDesktopLatest(): Promise<void> {
	const held = current;
	if (!held) return;
	const t0 = Date.now();
	let fresh: { version: string } | null = null;
	try {
		const res = await fetchManifest(relayUrl(`${MANIFEST_URL}?t=${Date.now()}`), {
			timeoutMs: FRESHNESS_PEEK_TIMEOUT_MS,
			retry: false,
		});
		if (res.ok) {
			const mv = ((await res.json()) as { version?: string }).version;
			if (mv) fresh = { version: mv };
		}
	} catch {
		/* 对账未果：按手里这个装 */
	}
	if (current !== held) return; // 对账期间已有别的检查动过手里的更新 → 以它为准
	if (!fresh || pickInstallVersion(held.version, fresh) === held.version) {
		logDiag(
			"updater",
			`安装前对账：${fresh ? `线上仍是 v${held.version}` : "未拿到线上版本"}，按 v${held.version} 安装（${Date.now() - t0}ms）`
		);
		return;
	}
	logDiag(
		"updater",
		`安装前对账：手里 v${held.version}，线上已到 v${fresh.version} → 换最新版再装（${Date.now() - t0}ms）`
	);
	// 插件的下载字节绑定 Update 实例——换版本只能再走一次插件 check 换实例
	// （失败时 runCheck 内部已兜住，current 保持旧实例：退回按手里这个装）
	await checkUpdate({ force: true });
	if (current && current.version === fresh.version)
		toast.info(tCurrent("upd.switchedLatest", { version: fresh.version }));
}

/** 用户点「立即更新」：桌面装预下载包（重启）；Android 下载 APK 唤起安装器
 *  （onProgress 仅 Android 生效——下载进度回调）。
 *  桌面坏实例自愈（2026-10-16 用户实锤「一直准备中 → 再点报 Update.install
 *  called before Update.download」）：下载挂起/失败过的实例 Rust 侧状态不可
 *  信——同实例二次 download 会「假成功」（resolve 但无 downloadedBytes），
 *  install 必炸。失败即丢弃实例 → force check 换新 → 重新下载 → 重装，
 *  只自愈一轮，再失败才上抛。单飞互斥：双击/连点共享同一次流程，防并发
 *  install 互相踩。 */
let installInFlight: Promise<void> | null = null;
export function installUpdate(
	onProgress?: (loaded: number, total: number) => void,
	/** 对账结束、确实要装了才调（Windows 弹窗据此从「准备中」进「重启中」——
	 *  对账换包重下期间界面还在下载，不能提前画成重启） */
	onAboutToInstall?: () => void
): Promise<void> {
	if (installInFlight) return installInFlight;
	installInFlight = doInstall(onProgress, onAboutToInstall).finally(() => {
		installInFlight = null;
	});
	return installInFlight;
}
async function doInstall(
	onProgress?: (loaded: number, total: number) => void,
	onAboutToInstall?: () => void
): Promise<void> {
	if (isAndroidApp) return installAndroid(onProgress);
	try {
		if (!current) throw new Error(tCurrent("upd.noUpdate"));
		await syncLatestBeforeInstall();
		if (!current) throw new Error(tCurrent("upd.noUpdate"));
		onAboutToInstall?.();
		await ensureDownloaded();
		// Windows（2026-10-26 Windows 端支持）：插件的 Windows install_inner
		// 会 shell-execute NSIS/MSI 安装器后 `std::process::exit(0)`——进程
		// 直接退出（NSIS 带 /R 自动重启新版本），install() 的 promise 永不
		// settle，后面的 restartApp 也走不到（macOS 才是「换完盘不重启、
		// 需要前端自己 restart」）。调用方 installExitsApp 分支负责先把
		// 「正在重启」画出来。
		if (isWindows) {
			logDiag("updater", "Windows：启动安装器（进程将退出并由安装器重启）");
			await current.install();
			return;
		}
		await current.install();
		// ⚠️ macOS 的 install() 只把新 bundle 原地换到安装路径就返回（插件
		// macos install_inner，不像 Windows 那样 exit 进程）——它**不会重启
		// 应用**。所以这里的 resolve ≠ 更新完成：调用方必须接着 restartApp()，
		// 否则旧进程一直跑旧版本、界面永远停在「准备中…」（2026-10-26
		// collector_5cbd71cb 实锤：bundle mtime 已换新，UI 还挂着）。
		// 2026-11-02 collector_f5452206 起重启时机交给用户：装好即返回并记
		// 已装标记（updateApplied），弹窗停住显示「立即重启」由用户决定。
		installedVersion = current.version;
		logDiag("updater", "更新包已就地替换（bundle 已换新），等待用户点「立即重启」");
		return;
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		logDiag("updater", `安装失败（${msg}），丢弃坏实例自愈重试`);
		void current?.close?.().catch(() => {});
		current = null;
		downloadPromise = null;
		desktopReady = false;
		instanceFailed = false;
		await checkUpdate({ force: true }); // 换新实例（check 内部失败不上抛）
		const fresh = current as LiteUpdate | null; // as 断言切断 null 窄化传播（checkUpdate 已重赋新实例，TS 看不到）
		if (!fresh) throw e instanceof Error ? e : new Error(msg);
		await ensureDownloaded();
		await fresh.install();
		installedVersion = fresh.version; // 自愈路径同样落已装标记（collector_f5452206）
		logDiag("updater", "自愈重试安装成功（bundle 已换新），等待用户点「立即重启」");
	}
}

/** 更新落盘后重启进程（桌面）。macOS 的 updater install() 不重启（见
 *  doInstall 注释），前端装完必须自己调这条 Rust 命令（open 新 bundle 再
 *  exit）——不然新版本躺在磁盘上、跑着的还是旧进程，界面卡在「准备中」。
 *  invoke 永不 settle（进程被替换掉），调用方 await 前要先把「正在重启」
 *  状态画出来；命令缺失/失败时抛错，由调用方降级成「请手动重开」。 */
export async function restartApp(): Promise<void> {
	if (isAndroidApp || !isDesktop) return;
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("restart_app");
}
