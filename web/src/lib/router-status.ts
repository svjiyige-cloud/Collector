// ─── 路由 Agent 心跳（settings 行 routerStatus）共用判定单点 ───
// 写入侧 = scripts/collector-router/lib/heartbeat.mjs 的 reportTick（每轮
// 巡检成败都整行替换；暂停期也推进 at）。消费侧两处同口径——设置面板
// 「路由 Agent 心跳」（features/settings/router-status-setting.tsx）与首页
// 停滞横幅（features/main/router-stall-banner.tsx，2026-10-29 collector_d27046e0
// 「远程调度 Agent 长时间不处理新的条目，要在应用内看到指示」）。进程
// 死亡/停摆时 router 自己发不出告警（addRouterAlert 只覆盖「活着但连续
// 异常」的路，那条走通知横幅），唯一可见信号就是心跳停更——前端从年龄推断。
import type { TranslateFn } from "@unified-service/i18n";

/** router.mjs reportTick 写的心跳形状（字段缺省容忍——旧版/异常轮缺字段不炸）。 */
export type RouterHeartbeat = {
  at: number;
  intervalSeconds?: number;
  paused?: boolean;
  /** 暂停来源（2026-11-15 collector_e6893e48 快捷入口分拣开关）：
   *  "app" = 用户在快捷入口关了路由自动分拣（路由器休眠待命）；
   *  "ops" = 运维暂停（collector-routerctl pause / enabled=false）。 */
  pausedBy?: string;
  fetched?: number;
  routed?: number;
  unrouted?: number;
  consecutiveFails?: number;
  error?: string;
};

/** 疑似停摆阈值：超过 2.5 个巡检周期没心跳（600s 周期 → 25 分钟）。 */
const STALE_CYCLES = 2.5;

/** 心跳是否停更（进程死亡/卡死）。正常暂停不命中（暂停期 at 也推进）；
 *  暂停状态下进程死掉（at 停更）同样命中——暂停不是免死金牌。从未部署
 *  router（无心跳行）不误报。 */
export function routerStalled(st: RouterHeartbeat | null, now = Date.now()): boolean {
  if (!st) return false;
  return now - st.at > (st.intervalSeconds ?? 600) * 1000 * STALE_CYCLES;
}

/** 心跳年龄自然语言（<1min 刚刚，其余分钟/小时）。t 传入则走 i18n（横幅
 *  与设置面板共用），缺省内置中文兜底（lib 级调用点没 t 时不至于裸数字）。 */
export function fmtAge(ms: number, t?: TranslateFn): string {
  if (ms < 60_000) {
    const n = Math.max(1, Math.round(ms / 1000));
    return t ? t("router.ageSec", { n }) : `${n} 秒`;
  }
  if (ms < 3_600_000) {
    const n = Math.round(ms / 60_000);
    return t ? t("router.ageMin", { n }) : `${n} 分钟`;
  }
  const h = Math.floor(ms / 3_600_000);
  const m = Math.round((ms % 3_600_000) / 60_000);
  if (t) return m ? t("router.ageHourM", { h, m }) : t("router.ageHour", { h });
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}
