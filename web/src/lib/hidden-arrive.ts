// ─── 隐藏期到达静默（单点，2026-10-31 collector_a52230c1 根治「点击系统通知
//     进入应用后，过一会儿应用内又弹了一模一样的系统通知」；2026-11-08
//     collector_5cfe5fab 从 notice-notify.ts 提取共享——「发给我的」收件/更新
//     通知 watcher 同款缝：锁屏/后台期间到达的由 :notice 常驻服务发过原生
//     系统通知，WebView 冻结时前端 hook 根本没跑（记账没记、基线没推进），
//     回前台/冷启动后 live init 帧把它 diff 成「新到达」又发一遍 = 重复
//     打扰）───
// 口径：**到达时刻（服务端钟的 createdAt/contentUpdatedAt）落在本端不可见
// 期**的通知/消息 = 服务已替本端响过，前端只记账不发声（应用内横幅照常
// 出现——那是未读驱动的持续指示，不是打扰提醒）。不可见期 =
// [hiddenSince - skew, visibleAt + skew]：
// - hiddenSince：最近一次切到不可见（visibilitychange hidden，持久化到
//   localStorage——冷启动读上次切后台时刻，冻结/杀进程都不丢）；
// - visibleAt：本页面会话最近一次变为可见（模块加载时刻起算）；
// - skew：本地钟 vs 服务端钟偏差容忍（实锤快 49s）+ 到达→推送延迟余量。
// 仅 Android 消费（isAndroidApp 由调用方前置）：web 后台 tab 时 JS 还在跑、
// 到达即时处理；桌面无 :notice 服务兜底，冻结期到达回前台后前端发的那条
// 就是第一条，静默反而漏发。
const HIDDEN_SINCE_KEY = "collector:noticeHiddenSince";
const CLOCK_SKEW_MS = 90_000;

function readHiddenSince(): number {
  try {
    const v = Number(localStorage.getItem(HIDDEN_SINCE_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}
let hiddenSince = readHiddenSince();
let visibleAt = Date.now();
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") visibleAt = Date.now();
    else {
      hiddenSince = Date.now();
      try {
        localStorage.setItem(HIDDEN_SINCE_KEY, String(hiddenSince));
      } catch {
        /* 隐私模式写失败——会话内变量仍有效，冷启动退化无窗（照旧行为） */
      }
    }
  });
}

/** 服务端钟时刻是否落在本端不可见期（纯时间窗判断，平台前置由调用方做）。
 *  与「当前隐藏」的 covered 判定互补：covered 管「effect 跑的那一刻不可
 *  见」，这里管「到达那一刻不可见（effect 迟到）」。 */
export function hiddenArrived(at: number): boolean {
  return at >= hiddenSince - CLOCK_SKEW_MS && at <= visibleAt + CLOCK_SKEW_MS;
}

/**
 * 「隐藏期到达 → 静默」的最终判定（2026-12-22 collector_482c726b「来 Collector
 * 通知了，怎么没有声音」根治）：时钟窗只当**候选**，可见态下以服务投递账
 * 定夺。
 *
 * 旧口径 = 时钟窗命中即静默。窗的右端 `visibleAt + 90s` 是为容忍本地钟落后
 * 服务端，代价是**回到前台后的头 90 秒成了静默空洞**：这期间到达的通知，
 * 前端按「隐藏期到达」不发声，:notice 服务又因「前台让位前端」挂起不发
 * ——两边都以为对方响过。通知只静默出现在横幅里，没 heads-up 没铃声。
 *
 * 现口径三分支：
 * - 不在窗内：正常响；
 * - 在窗内且**当前隐藏**：让位服务（职责区不变——前端抢发会与服务门铃轮询
 *   赛跑出双横幅）；
 * - 在窗内且**当前可见**：服务投递账有它 = 服务真替本端响过，静默（用户刚
 *   从系统通知点进来的重复打扰照旧防住）；没有 = 没人响过，前端自己响。
 *   账读不到（svc 为 null）按旧语义静默——读失败不该把隐藏期存量全轰炸一遍。
 *
 * @param at 条目服务端 createdAt（收件更新通知用 contentUpdatedAt）
 * @param svc `serviceDelivered(ids)` 的结果（lib/notice-watch）
 */
export function arrivedSilent(
  at: number,
  ctx: { id: string; covered: boolean; svc: Set<string> | null },
): boolean {
  if (!hiddenArrived(at)) return false;
  if (ctx.covered) return true;
  return ctx.svc == null || ctx.svc.has(ctx.id);
}
