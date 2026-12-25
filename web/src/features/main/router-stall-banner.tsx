// ─── 调度 Agent 停滞横幅（2026-10-29 collector_d27046e0「远程调度 Agent
// 长时间不处理新的条目，要在应用内看到指示」）───
// router 进程死亡/停摆时它自己发不出告警（addRouterAlert 只覆盖「活着但
// 连续异常」，那条路走通知横幅）——唯一可见信号是 settings 行 routerStatus
// 心跳停更。本横幅挂收集箱顶部（inbox-banners 的 banner 片段，通知横幅后），
// 从心跳年龄推断停摆（lib/router-status 的 routerStalled 单点，与设置面板
// 「疑似停摆」同口径）；恢复即自动退场（live 心跳一跳 age 变新鲜）。纯
// 指示条无跳转动作；hover title 显示最近巡检错误（st.error）。
import { useEffect, useReducer, useRef, useState } from "react";
import { Bot, BotOff } from "lucide-react";
import { useAuthState } from "@/lib/platform-auth";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { db } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";
import { useExitKeep } from "@/lib/enter-exit";
import { useSyncStatus } from "@/features/items/use-items";
import { fmtAge, routerStalled, type RouterHeartbeat } from "@/lib/router-status";

export function RouterStallBanner() {
  const [st] = useSetting<RouterHeartbeat | null>("routerStatus", null);
  const { t } = useT();
  // 年龄随时间流逝自刷新（30s 一拍，同设置面板——停摆判定与文案都以分钟计）
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const timer = setInterval(bump, 30_000);
    return () => clearInterval(timer);
  }, []);

  // 连接活性门（2026-10-31 用户实锤「移动端锁屏回来看到十几分钟没调度的
  // 横幅」）：useSetting 离线 fallback 链给的是断连前的旧帧/镜像旧值，拿当前
  // 时刻减旧 at 必然假阳性（云机心跳实际全程 5 分钟一笔未断）——停摆告警的
  // 前提是「正看着云的最新数据」。WS 非 open（锁屏冻结断流/断网/中转切换）
  // 不判定；重连后留 10s 首帧宽限（open 已到而 settings 增量未推、st 仍旧
  // 值的闪现窗口）。真停摆（在线 + 心跳停更）不受影响照常亮。
  const { offline } = useSyncStatus();
  const [openedAt, setOpenedAt] = useState(0);
  useEffect(() => {
    const un = db.onStatus((s) => {
      if (s === "open") setOpenedAt(Date.now());
    });
    return un;
  }, []);

  const stalled = !offline && Date.now() - openedAt > 10_000 && routerStalled(st);
  const age = st ? Date.now() - st.at : 0;
  // 进出场动画（UI 一律动画化）：恢复瞬间 age 变小，退场期间冻结退出前的
  // 年龄文案（同 AskBanner 的 lastNews 模式，防「已 32 分钟」闪回「30 秒」）
  const { visible, leaving } = useExitKeep(stalled);
  const lastAge = useRef(0);
  if (stalled) lastAge.current = age;
  const shownAge = stalled ? age : lastAge.current;
  if (!visible) return null;
  return (
    <div
      role="status"
      title={st?.error || undefined}
      className={cn(
        "mx-auto mb-6 flex w-fit max-w-full items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-left text-sm",
        leaving ? "banner-leave" : "banner-enter"
      )}
    >
      <BotOff className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      {/* 副文案（灰色 hint）独占一行（2026-11-07 collector_fb819e9b「灰色的
          字放下一行」）：原同一行 ml-1.5 拼接在窄屏挤成一长串，两行分层级
          更清晰——主文案 font-medium 一行、muted 副文案一行 */}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{t("router.stalled", { ago: fmtAge(shownAge, t) })}</span>
        <span className="text-muted-foreground">{t("router.stalledHint")}</span>
      </span>
    </div>
  );
}

// ─── 收集箱处理（路由自动分拣）关闭提示横幅（2026-11-19 collector_b262c56f
//     「把开启或关闭收集箱处理放到首页来，方便快捷操作」）───
// 云端 settings 行 routerAutoSort（owner 裸行，与设置面板「路由自动分拣」
// 同一行；关 = 路由器休眠，条目留在收集箱等人工处置）。开关的「关」向在
// 顶栏快捷菜单（TopBar 快捷入口位开关行）；本横幅承担「开」向 + 状态可见
// 性——关闭期间首页常驻 amber 提示，点击一键恢复（这是最需要快捷的方向：
// 关着忘记开 = 条目堆积无人分拣）。挂 inbox-banners 的 noticeBanner 系统健康
// 区（全局显示不受视图 gate，2026-11-13「横幅通知是全局性的」同口径），
// 排停滞横幅后。仅 admin：行是 owner 裸行，成员读不到（useSetting 回落
// 默认开）也写不了——成员端整条不渲染。离线态给断连前旧帧（指示行而非
// 年龄推断，无 stall 横幅的旧帧误报问题）。
export function RouterAutoSortOffBanner() {
  const [on, setOn] = useSetting<boolean>("routerAutoSort", true);
  const auth = useAuthState();
  const { t } = useT();
  // 进出场动画（UI 一律动画化）：拨回开 → useExitKeep 播完收拢淡出再摘 DOM。
  // admin gate（行是 owner 裸行，成员读写皆不可达；显式 gate 防边缘态误亮）
  const { visible, leaving } = useExitKeep(!on && auth?.role === "admin");
  if (!visible) return null;
  return (
    <button
      type="button"
      role="status"
      onClick={() => setOn(true)}
      className={cn(
        "mx-auto mb-6 flex w-fit max-w-full items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-left text-sm transition-colors hover:bg-amber-500/[0.14]",
        leaving ? "banner-leave" : "banner-enter"
      )}
    >
      <BotOff className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      {/* 副文案独占一行（同停滞横幅 2026-11-07「灰色的字放下一行」口径） */}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{t("router.autoSortOff")}</span>
        <span className="text-muted-foreground">{t("router.autoSortOffHint")}</span>
      </span>
      {/* 恢复动作 chip（一眼可点，不止「点击横幅」的隐式交互） */}
      <span className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/30 bg-background/60 px-2 py-1 text-xs font-medium text-amber-700 dark:text-amber-300">
        <Bot className="size-3" />
        {t("router.autoSortResume")}
      </span>
    </button>
  );
}
