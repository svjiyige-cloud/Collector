/**
 * Android 常驻通知监听的凭据桥（2026-10-29 用户主诉「锁屏后连接断了，
 * 打开 App 才收到」）：把登录凭据 + 通知开关写给 Kotlin NoticeWatchService
 * （tauri fs → cacheDir/collector-notice-creds.json，Kotlin 双目录找——
 * WebView 冻结后服务原生续票链 refresh → app-ticket → 轮询，不依赖 WebView）。
 *
 * 写出时机：Android 时——挂载/开关变化/登录态变化（storage 事件）重写。
 * refreshToken 30 天长期，服务自行续；凭据撤销/换号时下次打开 App 会重写
 * 覆盖。仅写 refresh 级凭据到应用私有 cacheDir（沙箱内，不外泄）。
 *
 * enabled 门（2026-10-29 耗电整改 collector_79b5369b）：值 = noticeNotify
 * 云端开关。未登录/关通知 → 写墓碑 {enabled:false}，服务读到即 stopSelf
 * （前台服务不再常驻，主进程回退可冻结）；MainActivity 10s 兜底按本文件
 * 复活——开回通知/重新登录无需重启 App。
 */
import { useEffect } from "react";
import { loadAuth } from "@/lib/platform-auth";
import { currentAppId } from "@/lib/app-scope";
import { useSetting } from "@/lib/settings";
import { relayEnabled } from "@/lib/relay";
import { relayApiUrl } from "@/lib/realtime";

const CREDS_NAME = "collector-notice-creds.json";

async function writeCredsOnce(notifyOn: boolean, sound: boolean): Promise<void> {
  if (!("__TAURI_INTERNALS__" in globalThis)) return;
  const { isAndroidApp } = await import("@/lib/platform");
  if (!isAndroidApp) return;
  const auth = loadAuth();
  try {
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    const { cacheDir, join } = await import("@tauri-apps/api/path");
    const path = await join(await cacheDir(), CREDS_NAME);
    const payload =
      auth?.refreshToken && auth.uid
        ? {
            refreshToken: auth.refreshToken,
            uid: auth.uid,
            appId: currentAppId(),
            enabled: notifyOn,
            sound,
            // 数据端点跟前端同源（中转 /rtdb 或直连新栈）——服务原生 HTTP
            // 直连 CF 会被 RST（国内网络），必须与 SDK 走同一条路
            base: relayApiUrl(relayEnabled()),
          }
        : { enabled: false }; // 登出/未登录墓碑：服务自灭
    await writeTextFile(path, JSON.stringify(payload));
  } catch {
    /* fs 未授权/盘满——服务读不到凭据会静默空转，前台通知不受影响 */
  }
}

/** 挂 Main（Android 生效）：启动写一次 + 通知开关/登录态/中转开关变化重写。 */
export function useNoticeWatchCreds() {
  const [sound] = useSetting<boolean>("noticeSound", true);
  const [notifyOn] = useSetting<boolean>("noticeNotify", true);
  useEffect(() => {
    void writeCredsOnce(notifyOn, sound);
    const onStorage = (e: StorageEvent) => {
      // collector:setting:cnRelay = relay.ts 的镜像键（跨窗广播）——端点切换
      // 后凭据里的 base 也要跟着换
      if (e.key === "collector:platform-auth" || e.key === "collector:setting:cnRelay")
        void writeCredsOnce(notifyOn, sound);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [notifyOn, sound]);
}

// ── 跨通道「已送达」账本桥（2026-11-09 collector_9f1af3fb「通知的横幅收到
//    两次」）：前端 live 链路与 :notice 服务原生轮询是两条独立投递通道，
//    互不知道对方发没发过——服务挂起集在切后台后会把前端已发的同一条再发
//    一遍（notify id 不同，通知栏实实在在两条）。记账通道两条：
//    - 走 Kotlin 投递的（notice-notify.flag / shared-notify.flag）由
//      MainActivity 投递成功后原生记入 notify-delivered.json，前端只需在
//      flag 里带全本批 ids；
//    - 前端直发/回落通道（sendNotify）与到期提醒（remind.ts）走
//      markNotifyDelivered → delivered-mark.flag → ipcPoll 并入主账本。
//    isNotifyDelivered 读两份账本并集（含服务侧 notify-delivered-service.json，
//    服务自发也记账）——remind.ts 发送前查：锁屏期间服务发过的，解锁回来
//    前端不再重发。非 Android 环境 no-op / 恒 false。──

/** 前端直发通道投递后记账（best-effort：失败只是回到双发旧行为）。 */
export async function markNotifyDelivered(keys: string[]): Promise<void> {
  if (keys.length === 0 || !("__TAURI_INTERNALS__" in globalThis)) return;
  try {
    const { isAndroidApp } = await import("@/lib/platform");
    if (!isAndroidApp) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("write_cache_flag", {
      name: "delivered-mark.flag",
      content: JSON.stringify({ keys }),
    });
  } catch {
    /* 记不上就记不上——不构成用户可见错误 */
  }
}

const deliveredCache = { at: 0, keys: null as Set<string> | null };
const DELIVERED_CACHE_TTL = 20_000;

/** 查跨通道投递账（两文件并集，20s 缓存）：key = 条目 id（notice/share）或
 *  "id:dueAt"（到期提醒）。读不到/非 Android = false（不过滤）。 */
export async function isNotifyDelivered(key: string): Promise<boolean> {
  if (!("__TAURI_INTERNALS__" in globalThis)) return false;
  try {
    const { isAndroidApp } = await import("@/lib/platform");
    if (!isAndroidApp) return false;
    if (deliveredCache.keys && Date.now() - deliveredCache.at < DELIVERED_CACHE_TTL)
      return deliveredCache.keys.has(key);
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    const { cacheDir, join } = await import("@tauri-apps/api/path");
    const keys = new Set<string>();
    const cutoff = Date.now() - 24 * 3600_000;
    for (const name of ["notify-delivered.json", "notify-delivered-service.json"]) {
      try {
        const raw = await readTextFile(await join(await cacheDir(), name));
        const o = JSON.parse(raw) as Record<string, unknown>;
        for (const [k, v] of Object.entries(o)) if (typeof v === "number" && v > cutoff) keys.add(k);
      } catch {
        /* 文件不存在/坏 JSON——按空处理 */
      }
    }
    deliveredCache.at = Date.now();
    deliveredCache.keys = keys;
    return keys.has(key);
  } catch {
    return false;
  }
}

/** :notice 服务「真发过」的投递账（2026-12-22 collector_482c726b「来通知了
 *  怎么没有声音」）：只读服务侧文件（`notify-delivered-service.json`，不含
 *  主进程通道自己的投递）、每次现读不走 20s 缓存——它是「隐藏期到达静默」
 *  的仲裁依据（hidden-arrive.ts 的 arrivedSilent：服务是否真替本端响过只能
 *  看这本账，时钟窗只能说「可能」）。
 *
 *  返回 null = 读不到/非 Android（无法判定，调用方按旧语义静默）；文件不存在
 *  返回空集（服务从没发过 = 确证没发，调用方该自己响）。 */
export async function serviceDelivered(keys: string[]): Promise<Set<string> | null> {
  if (keys.length === 0 || !("__TAURI_INTERNALS__" in globalThis)) return null;
  try {
    const { isAndroidApp } = await import("@/lib/platform");
    if (!isAndroidApp) return null;
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    const { cacheDir, join } = await import("@tauri-apps/api/path");
    const raw = await readTextFile(await join(await cacheDir(), "notify-delivered-service.json"));
    const o = JSON.parse(raw) as Record<string, unknown>;
    const cutoff = Date.now() - 24 * 3600_000;
    const out = new Set<string>();
    for (const k of keys) if (typeof o[k] === "number" && (o[k] as number) > cutoff) out.add(k);
    return out;
  } catch (e) {
    // 服务从没发过（文件尚未创建）：空账是确证，不是读失败
    if (/not found|ENOENT/i.test(String(e))) return new Set();
    return null;
  }
}
