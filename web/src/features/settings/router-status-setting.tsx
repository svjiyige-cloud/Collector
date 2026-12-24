// ─── 设置面板：路由 Agent 心跳（collector_1dd254ce）───// 云端常驻路由 Agent（hong1 systemd collector-router）每轮巡检结束写云端
// settings 行 routerStatus（暂停期也推进 at）；这里显示「上次巡检 X 前」，
// 超过 2.5 个巡检周期标红「疑似停摆」（判定单点 lib/router-status 的
// routerStalled——首页停滞横幅 router-stall-banner 同口径，2026-10-29
// collector_d27046e0）。巡检连续异常 ≥3 轮 / 进程死亡由 router 侧写告警
// 条目（source=agent:collector-router，收件箱可见）。
import { useEffect, useReducer } from "react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { Label } from "@unified-service/ui/components/label";
import { cn } from "@unified-service/ui/lib/utils";
import { useSyncStatus } from "@/features/items/use-items";
import { fmtAge, routerStalled, type RouterHeartbeat } from "@/lib/router-status";
import { SettingCheck } from "./SettingCheck";

export function RouterStatusSetting() {
  const [st] = useSetting<RouterHeartbeat | null>("routerStatus", null);
  const { t } = useT();
  // 年龄随时间流逝自刷新（30s 一拍——展示与停摆阈值都以分钟计）
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const timer = setInterval(bump, 30_000);
    return () => clearInterval(timer);
  }, []);

  const age = st ? Date.now() - st.at : 0;
  // 停摆判定单点 lib/router-status（首页停滞横幅同口径）：超过 2.5 个巡检
  // 周期没心跳（600s 周期 → 25 分钟）。连接活性门同横幅（2026-10-31 移动端
  // 锁屏旧帧假阳性根治）：WS 非 open 时 useSetting 给的是断连前旧帧/镜像，
  // 拿当前时刻减旧 at 必然误报——离线/重连宽限窗内不判停摆。
  const { offline } = useSyncStatus();
  const stale = !offline && routerStalled(st);
  const fails = st?.consecutiveFails ?? 0;

  const status = !st
    ? { text: t("settings.data.router.none"), cls: "text-muted-foreground" }
    : st.paused
      ? { text: t("settings.data.router.paused"), cls: "text-amber-600 dark:text-amber-400" }
      : stale
        ? { text: t("settings.data.router.stale", { ago: fmtAge(age, t) }), cls: "text-destructive" }
        : fails > 0
          ? {
              text: t("settings.data.router.fails", { n: fails, ago: fmtAge(age, t) }),
              cls: "text-destructive",
            }
          : { text: t("settings.data.router.last", { ago: fmtAge(age, t) }), cls: "text-muted-foreground" };

  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.data.router.label")}</Label>
      <p className="text-sm text-muted-foreground">{t("settings.data.router.desc")}</p>
      <p
        className={cn("text-sm", status.cls)}
        title={st?.error || undefined}
        data-testid="router-status"
      >
        {status.text}
      </p>
      {st && !st.paused && (
        <p className="text-xs text-muted-foreground/80">
          {t("settings.data.router.stats", {
            f: st.fetched ?? 0,
            r: st.routed ?? 0,
            u: st.unrouted ?? 0,
          })}
        </p>
      )}
    </div>
  );
}

// ─── 设置面板：路由自动分拣开关（2026-11-15 collector_e6893e48 落地；2026-11-17
//     collector_2540a4e9 用户定案「路由自动分拣的开关放到设置里，不要放到
//     quick 窗」——自 quick 面迁入设置，quick 两端的 RouterAutoSortRow 退役）───
// 云端 settings 行 routerAutoSort（布尔，默认/缺行 = 开）。关 = 云端路由器
// 休眠（进程活着、心跳推进 paused:true/pausedBy:"app"，巡检/判定/派发/探索/
// 定时/发版全停），收集箱条目不再被自动分拣、留在收集箱等人工处置；开 =
// 恢复自动分拣（router 侧 SSE 订阅本行秒级唤醒，SSE 不可用时兜底 60s 心跳
// 节拍内生效）。仅 owner/admin 有效（裸行成员不可写，路由器也只分拣 owner
// 的收集箱）。
export function RouterAutoSortSetting() {
  const { t } = useT();
  const [on, setOn] = useSetting<boolean>("routerAutoSort", true);
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.data.router.autoLabel")}</Label>
      <p className="text-sm text-muted-foreground">{t("settings.data.router.autoDesc")}</p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.data.router.autoOn")}
      </SettingCheck>
    </div>
  );
}
