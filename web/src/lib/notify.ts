import { tCurrent } from "@unified-service/i18n";
/**
 * 系统通知（2026-10-03 到期提醒）——平台分支：桌面/Android = tauri
 * notification 插件（WKWebView 无 Web Notification API，必须走原生；
 * macOS 首次发通知系统自动弹授权）；纯 web = 浏览器 Notification
 *（授权要用户手势——不在这里悄悄请求，设置面板「到期提醒」块有开启按钮）。
 * 插件 JS 包动态 import：非 tauri 环境 import 失败降级浏览器通道，主包
 * 不背静态依赖。
 *
 * opts（2026-10-29 用户需求「通知一到马上提醒我，铃声震动默认开、可调、
 * 尽量上锁屏」）：sound/vibrate 独立尽力而为——
 * - macOS：sound 传系统声 "Ping"（锁屏显示跟随系统通知设置，默认可见）
 * - Android：双 channel 按声音开关切换——collector-alerts（High：声+震动
 *   +heads-up+锁屏 Public）/ collector-quiet（Low：静默仍显示）；channel
 *   的震动/锁屏归系统设置管（用户可在系统里再关）；navigator.vibrate
 *   前台补触觉（vibrate 开时）
 * - web：sound 关 = silent 通知；vibrate 走 navigator.vibrate（移动浏览器）
 */
const CH_ALERTS = "collector-alerts";
const CH_QUIET = "collector-quiet";
let channelOnce: Promise<void> | null = null;

/** Android 系统灵动岛（2026-10-29 用户定案「不是应用内——像美团/高德那种
 *  系统灵动岛」）：ColorOS 全景提醒窗/MIUI 焦点通知等 ROM 灵动岛展示的
 *  就是 ongoing + High 通知——notice 未读期间常驻胶囊（不可滑掉，App
 *  管理撤销），未读数变化即重发刷新；全部已读或超时（12 分钟）撤。
 *  固定 id 定点 cancel；非 Android 环境静默 no-op。 */
const ISLAND_ID = 20251029;
let islandCancelTimer: number | null = null;

export async function showNoticeIsland(title: string, unread: number): Promise<void> {
  if (!("__TAURI_INTERNALS__" in globalThis)) return;
  try {
    const { isAndroidApp } = await import("@/lib/platform");
    if (!isAndroidApp) return;
    const mod = await import("@tauri-apps/plugin-notification");
    let ok = await mod.isPermissionGranted();
    if (!ok) ok = (await mod.requestPermission()) === "granted";
    if (!ok) return;
    channelOnce ??= ensureAndroidChannels().catch(() => {});
    await channelOnce;
    mod.sendNotification({
      id: ISLAND_ID,
      title,
      body: unread > 1 ? tCurrent("notify.unread", { n: unread }) : tCurrent("notify.view"),
      // The notice itself owns the sound. Updating the unread count must stay silent.
      channelId: CH_QUIET,
      ongoing: true,
      number: unread,
    });
    // 超时兜底撤：灵动岛不该无限占着，条目本体仍在通知中心
    if (islandCancelTimer) window.clearTimeout(islandCancelTimer);
    islandCancelTimer = window.setTimeout(() => void dismissNoticeIsland(), 12 * 60_000);
  } catch {
    /* 非 Android / 插件未授权——静默（系统通知已另行发出） */
  }
}

export async function dismissNoticeIsland(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in globalThis)) return;
  if (islandCancelTimer) {
    window.clearTimeout(islandCancelTimer);
    islandCancelTimer = null;
  }
  try {
    // 守卫与 showNoticeIsland 对称（头注释「非 Android 静默 no-op」此前只有
    // 发侧兑现）：灵动岛只在 Android 存在——桌面 cancel 命令未注册（插件
    // desktop 构建只注册 notify/request_permission/is_permission_granted），
    // invoke 必 reject 字符串 "Command cancel not found"；且 mod.cancel 未
    // await 时 rejection 逃逸 try-catch 成 unhandledrejection 红条
    //（2026-10-29 桌面实锤：通知水位全读跳变时弹底部红条）
    const { isAndroidApp } = await import("@/lib/platform");
    if (!isAndroidApp) return;
    const mod = await import("@tauri-apps/plugin-notification");
    await mod.cancel([ISLAND_ID]);
  } catch {
    /* 静默——撤岛失败不构成用户可见错误（岛本就 12 分钟超时自收） */
  }
}

/** Android 通知渠道（幂等，进程一次）：高优先有声 / 静默低优，锁屏均可见。 */
async function ensureAndroidChannels() {
  const m = await import("@tauri-apps/plugin-notification");
  await m.createChannel({
    id: CH_ALERTS,
    name: tCurrent("notify.channel"),
    importance: m.Importance.High,
    visibility: m.Visibility.Public,
    vibration: true,
    lights: true,
  });
  await m.createChannel({
    id: CH_QUIET,
    name: tCurrent("notify.quiet"),
    importance: m.Importance.Low,
    visibility: m.Visibility.Public,
  });
}

export async function sendNotify(
  title: string,
  body: string,
  opts?: {
    sound?: boolean;
    vibrate?: boolean;
    /** web 通道点击直达：点击派指定事件（detail 透传），如系统通知的
     *  collector-notice-focus / 收件的 collector-shared-focus；不传维持
     *  remind-focus 默认（到期提醒闪环）。桌面/Android 走 tauri 插件无
     *  点击回调（Android 各通知类型改 Kotlin 侧发，PendingIntent extra
     *  直达——见 MainActivity 的 post*Notify 家族）。 */
    click?: { event: string; detail?: unknown };
    /** 稳定通知 id（2026-11-19 collector_44164211 到期通知 3 连根因的纵深
     *  防御，mobile 有效——32 位整数）：不传时 tauri 插件每发一条都是全新
     *  通知；传了则同 id 后发覆盖先发（通知栏不叠条）。到期提醒按
     *  "id:dueAt" key 哈希取稳定 id（remind.ts 的 notifyIdOf）。 */
    notifyId?: number;
  }
): Promise<boolean> {
  if ("__TAURI_INTERNALS__" in globalThis) {
    try {
      const { isAndroidApp } = await import("@/lib/platform");
      const mod = await import("@tauri-apps/plugin-notification");
      let ok = await mod.isPermissionGranted();
      if (!ok) ok = (await mod.requestPermission()) === "granted";
      if (!ok) return false;
      const android = isAndroidApp;
      if (android) {
        // channel 建立失败不拦通知（回落默认渠道）
        channelOnce ??= ensureAndroidChannels().catch(() => {});
        await channelOnce;
      }
      const sound = opts?.sound !== false;
      mod.sendNotification({
        title,
        body,
        ...(opts?.notifyId != null ? { id: opts.notifyId } : {}),
        ...(android ? { channelId: sound ? CH_ALERTS : CH_QUIET } : sound ? { sound: "Ping" } : {}),
      });
      // 桌面补声（2026-11-07 collector_c29dfba2「Mac 收到通知没声音」）：
      // 插件的 sound 字段仅 mobile 生效（Rust desktop 端忽略），macOS 系统
      // 通知默认无声——app 在场时 JS 播三连「叮叮」补上；Android 有 channel
      // 声不补（双声叠响）
      if (!android && sound) {
        import("@/lib/voice-feedback")
          .then(({ playNotifyDing }) => playNotifyDing())
          .catch(() => {});
      }
      if (opts?.vibrate !== false) {
        try {
          navigator.vibrate?.([100, 60, 100]);
        } catch {
          /* 无震动硬件/权限——系统通知本身就是提醒 */
        }
      }
      return true;
    } catch {
      return false; // 插件未装/未授权——静默（调度层已记账不重试）
    }
  }
  if (typeof Notification === "undefined") return false;
  if (Notification.permission !== "granted") return false;
  try {
    const n = new Notification(title, { body, ...(opts?.sound === false ? { silent: true } : {}) });
    if (opts?.vibrate !== false) {
      try {
        navigator.vibrate?.([100, 60, 100]);
      } catch {
        /* web 桌面无震动——通知声跟随系统 */
      }
    }
    // 点开通知 = 用户来看这条提醒了（2026-10-29 collector_419d9f92「通知
    // 提醒后允许当场顺延」）：拉前窗 + 广播给到期横幅闪一下环，「顺延」
    // 按钮就在那里；click 参数可换直达事件（待决策 → AI 备注弹窗，
    // 2026-10-29 collector_dc6ef891）。桌面/Android 走原生通知，点开即回
    // 应用，横幅同样在首页顶部，无需事件（macOS 原生通知不给点击回调）。
    n.onclick = () => {
      window.focus();
      try {
        window.dispatchEvent(
          new CustomEvent(opts?.click?.event ?? "collector:remind-focus", {
            detail: opts?.click?.detail,
          })
        );
      } catch {
        /* 老 WebView 无 CustomEvent 构造——只是少一下高亮 */
      }
    };
    return true;
  } catch {
    return false;
  }
}

/** web 版通知权限状态（同步快速判定；tauri 环境恒 granted 是**旧假设**——
 *  Android 13+ 运行时权限可能未授，真查用 queryNotifyPermission）。 */
export function notifyPermission(): "granted" | "denied" | "default" | "unsupported" {
  if ("__TAURI_INTERNALS__" in globalThis) return "granted";
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

/** 真实权限查询（async，2026-10-29 用户 Android 真机实锤：系统通知/铃声/
 *  震动/锁屏全没有 = Android 13+ POST_NOTIFICATIONS 运行时授权从未被请求
 *  ——App 后台时请求不弹框，且 tauri 环境恒 granted 的旧假设让设置里的
 *  「开启系统通知」按钮在 Android 上永远不显示）。设置面板与启动请求用。 */
export async function queryNotifyPermission(): Promise<
  "granted" | "denied" | "default" | "unsupported"
> {
  if ("__TAURI_INTERNALS__" in globalThis) {
    try {
      const m = await import("@tauri-apps/plugin-notification");
      return (await m.isPermissionGranted()) ? "granted" : "default";
    } catch {
      return "default";
    }
  }
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

/** 请求通知权限（web 需用户手势内调用；tauri 走插件——Android 13+ 弹
 *  系统授权框，需 App 前台）。 */
export async function requestNotifyPermission(): Promise<boolean> {
  if ("__TAURI_INTERNALS__" in globalThis) {
    try {
      const m = await import("@tauri-apps/plugin-notification");
      let ok = await m.isPermissionGranted();
      if (!ok) ok = (await m.requestPermission()) === "granted";
      return ok;
    } catch {
      return false;
    }
  }
  if (typeof Notification === "undefined") return false;
  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}
