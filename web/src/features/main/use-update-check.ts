// ─── 应用内更新（三端：桌面自动安装式 + Android APK 安装器）───
// 启动 5s 静默检查 + badge 提示（弹窗/预下载见 UpdateDialog）；主窗回前台/
// 聚焦/网络恢复时复查（均受 updater 内部 5 分钟限流）。
// 2026-10-07 用户需求「订阅版本更新，立马弹窗提醒」：检测到新版本**所有端**
// 自动弹一次更新窗（按版本去重——点了「稍后」/关闭不追着弹，拒绝后转设置
// 图标闪烁红点 + 设置目录横幅常驻提醒，见 SettingsEntry）。
// 发版感知 = 订阅而非轮询（2026-10-21 用户点名「不喜欢轮询」，撤掉 10-07
// 的 30min 兜底轮询——settings release 行 live 推送已覆盖正开着的端，
// 离线端重连走 WS open force 检查、拿起手机走 visibility，轮询无不可替代场景）
import { useEffect, useRef, useState } from "react";
import { db } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";
import { loadAuth } from "@/lib/platform-auth";
import { checkUpdate, hasUpdate, reconcilePendingInstall, subscribeUpdate, updateInfo } from "@/lib/updater";
import { isNewerSemver } from "@/lib/semver";

/** 新用户更新弹窗延迟（2026-11-30 collector_5d9c83e4 用户需求「全局更新通知
 *  弹窗不要对刚注册的新人弹，延迟一下，12h 后再弹给他们。老用户照常」）：
 *  注册不满 12h 的账户不自动弹——beta 发版频繁，新人首启就撞「有新版本」
 *  弹窗打断 onboarding 体验。判据 = /me 的 account.created_at（账户注册时刻，
 *  refreshProfile 焐热进 auth.registeredAt）；badge/红点与预下载不受影响，
 *  设置面板手动检查随时可看。 */
const UPD_NEW_USER_DELAY = 12 * 60 * 60 * 1000;

/** 新用户闸门判定（纯函数，便于分支验证）：registeredAt undefined = 资料尚未
 *  焐热/服务端未返回/只读身份（refreshProfile 对 readonly 跳过——有意为之，
 *  辅助查看身份不被更新弹窗打扰，badge/手动检查照常）→ "wait-auth"（本轮
 *  不判不弹，等下一次触发再判）；注册不满 12h → 推迟毫秒数（>0）；老用户 →
 *  null（照常弹）。 */
export function updNewUserWait(
  registeredAt: number | null | undefined,
  now = Date.now()
): number | null | "wait-auth" {
  if (registeredAt == null) return "wait-auth";
  const wait = registeredAt + UPD_NEW_USER_DELAY - now;
  return wait > 0 ? wait : null;
}

export function useUpdateCheck(): {
  upd: boolean;
  updOpen: boolean;
  setUpdOpen: (v: boolean) => void;
} {
  const [upd, setUpd] = useState(() => hasUpdate());
  const [updOpen, setUpdOpen] = useState(false);
  // 发版实时推送（2026-10-16 修「有更新没有立即弹」）：release.mjs 推完
  // manifest 顺手往 settings 写 release 行——正开着的端（无 focus/visible
  // 变化、30min 轮询没到点）经 live query 瞬间感知，立即 force 检查弹窗。
  // 值级比较（JSON sig）：live query 重推的引用变化不误触发。挂载时若
  // release 已是更新版本也会查一次——settings 首包到达 = WS 已连通，不
  // 违反「给数据连接让路」，还顺带让启动发现更快
  const [release] = useSetting<{ version: string; at?: number } | null>("release", null);
  const releaseSigRef = useRef<string | null>(null);
  useEffect(() => {
    const sig = release ? JSON.stringify(release) : null;
    const prev = releaseSigRef.current;
    releaseSigRef.current = sig;
    if (sig === null || sig === prev) return;
    // semver 比较（prerelease 感知，与 updater.ts 的 checkAndroid 同源
    // 2026-10-26 collector_783faf5b）：旧的 split(".") 数值比较遇 "-beta.N"
    // 得 NaN（0.29.5-beta.1 → [0,29,NaN,1]），beta 发版的 release 行推送
    // 静默不触发即时弹窗——同病修一半，这里漏了
    if (isNewerSemver(__APP_VERSION__, String(release!.version)))
      // allowBg：推送刚到 = JS 在跑，后台直接查不推迟（2026-10-30
      // collector_eff99e5c 真机实锤：用户只用浮球不开主界面，beta.86-88
      // 三版推送全卡死在推迟门，一次检查都没跑成——详见 updater.ts 注释）
      void checkUpdate({ force: true, allowBg: true }).catch(() => {});
  }, [release]);
  useEffect(() => {
    // 自动弹窗（按版本去重——「稍后」/关闭即拒绝自动弹，此后红点 + 设置
    // 横幅接管提醒；手动检查随时再看）。新用户闸门：registeredAt undefined
    // = 资料尚未焐热/服务端未返回——本轮不弹也不记已弹标记，等下一次触发
    // 再判（焐热秒级完成，老用户至多晚一轮触发面，不会永久不弹；也堵住
    // 「新用户首启时焐热未完成被误判成老用户当场弹」的竞态）。推迟面 =
    // 定时到注册满 12h 补弹（挂着的端准点弹；期间 release 推送/重连等触发
    // 重算 wait 重设定时）；推迟期不写已弹标记——12h 后的弹窗不被去重挡住。
    let gateTimer: ReturnType<typeof setTimeout> | null = null;
    const maybeOpen = () => {
      const info = updateInfo();
      if (!info || localStorage.getItem(`collector:upd-notified:${info.version}`) === "1")
        return;
      const wait = updNewUserWait(loadAuth()?.registeredAt);
      if (wait === "wait-auth") return;
      if (wait != null) {
        if (gateTimer) clearTimeout(gateTimer);
        gateTimer = setTimeout(maybeOpen, wait);
        return;
      }
      localStorage.setItem(`collector:upd-notified:${info.version}`, "1");
      setUpdOpen(true);
    };
    const un = subscribeUpdate(() => {
      setUpd(hasUpdate());
      maybeOpen();
    });
    const t = setTimeout(() => void checkUpdate().catch(() => {}), 5000); // 后台检查失败不上抛成红条（诊断里已有详情）
    // Android 安装落装对账（2026-12-14 collector_7dfe2aca）：启动 + 回前台
    // 时核对「上次请求的安装器装上没有」——装好即对齐红点，没装上 toast 明
    // 说（此前安装被权限门拦/用户取消时静默无反馈，红点挂着无人解释）
    reconcilePendingInstall();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        reconcilePendingInstall();
        // 已知有更新时不等 WS（skipWsGate）：回前台 WS 重连可能要几十秒甚至
        // 更久，manifest 1KB 与它无关——卡在 onceConnected 后面 = 回到 app
        // 的一分钟里弹窗和红点还停在过期的那一版（2026-12-24
        // collector_639f7cd2 真机日志实锤）。仍受 5 分钟限流，来回切换
        // 应用不会变成每次一拉
        void checkUpdate(hasUpdate() ? { skipWsGate: true } : {}).catch(() => {});
      }
    };
    const onFocus = () => void checkUpdate().catch(() => {});
    const onOnline = () => void checkUpdate().catch(() => {});
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    // badge 消失（WS open）即查（2026-10-04 用户实锤「离线 badge 消失后
    // 检测到更新不弹窗」）：启动窗口离线的检查注定失败（onceConnected 45s
    // 超时兜底后 fetch 挂，updater 失败已回滚限流）；网络真正恢复的可靠
    // 信号就是 WS open——离线期间 onLine 可能一直为 true（中转/服务端不可
    // 达而非链路断）、app 恒前台则 focus/visible 也不来，open 是唯一时机。
    // ⚠️ 必须 force 绕过 5min 限流（同日二轮实锤）：前一次检查可能刚成功
    // 记账（结果还是旧值——发版正在路上），badge 再次消失时被限流闷死，
    // 用户看到的正是「badge 消失了却没弹窗」。open = 断连重连频率（分钟
    // 级），manifest 1KB，force 无负担；force 不等 onceConnected（此刻已
    // open，与「给数据连接让路」不冲突）
    const unStatus = db.onStatus((s) => {
      // allowBg 同上：WS 刚 open = JS 活着 + 网络刚恢复，后台直接查
      if (s === "open") void checkUpdate({ force: true, allowBg: true }).catch(() => {});
    });
    return () => {
      un();
      unStatus();
      clearTimeout(t);
      if (gateTimer) clearTimeout(gateTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, []);
  return { upd, updOpen, setUpdOpen };
}
