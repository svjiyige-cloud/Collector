// ─── 已发送消息·更新提示（2026-11-02 collector_a656f14d「系统要支持提示
//     更新（横幅通知，点击直达），卡片上也要能看到有更新的指示」）───
// 收件方视角：已读过的消息被发送者改版（contentUpdatedAt > readReceipt，
// 判定单点 items/share-update.ts 的 sharedUpdatedOf）→ ①收集箱顶部横幅
//（sky 区别于新到达的 emerald——「改过」与「新到」两种事件）；点击直达
// 目标条目预览并自动展开 diff（点横幅就是冲着变更来的）。②系统通知
//（useSharedUpdateNotify，幂等键 id:contentUpdatedAt——改一版最多响一次）。
// 消退 = 点开预览回执刷新（markSharedRead 按 contentUpdatedAt 重报），
// 与新到达横幅的 shareSeenAt 烧水位机制分属两套（更新没有「批量看过」
// 语义，逐条点开逐条消）。
//（2026-11-10 发版行数守卫从 shared-banner.tsx 拆出——更新提示的横幅+
// 通知自成一体，与收件到达面（SharedBanner/useSharedNotify）分文件；
// 点击直达复用 shared-banner 的 SHARED_FOCUS_EVENT 单点。）
import { useEffect, useMemo, useRef } from "react";
import { ChevronRight, History } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useExitKeep } from "@/lib/enter-exit";
import { sendNotify } from "@/lib/notify";
import { isAndroidApp } from "@/lib/platform";
import { hiddenArrived, arrivedSilent } from "@/lib/hidden-arrive";
import { markNotifyDelivered, serviceDelivered } from "@/lib/notice-watch";
import { useT } from "@/i18n";
import { useSharedVisibleItems } from "@/features/items/shared-in";
import { sharedUpdatedOf } from "@/features/items/share-update";
import { currentScopeTag } from "@/lib/account-scope";
import { SHARED_FOCUS_EVENT } from "./shared-banner";
import type { Item } from "@/lib/realtime";

export function SharedUpdatedBanner({ items }: { items: Item[] }) {
  const { t } = useT();
  const visible = useSharedVisibleItems(items);
  const updated = useMemo(
    () => visible.filter((it) => sharedUpdatedOf(it) != null),
    [visible]
  );
  // 进出场动画（UI 一律动画化）：逐条点开回执推进 → 集合渐空，退场用冻结
  // 目标播完收拢（useExitKeep 同 SharedBanner）
  const { visible: kept, leaving } = useExitKeep(updated.length > 0);
  const last = useRef<Item | null>(null);
  if (updated.length > 0) last.current = updated[updated.length - 1] ?? null;
  const target = updated.length > 0 ? updated[updated.length - 1] : last.current;
  if (!kept || !target) return null;
  // 点击直达：复用收件通知的 SHARED_FOCUS_EVENT 通道（Main 开目标预览，不切
  // 视图——2026-11-20 collector_701ab632 用户定案「不要切换页面」）+
  // diff:true 让预览自动展开变更（点横幅就是冲着变更来的）
  return (
    <button
      type="button"
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent(SHARED_FOCUS_EVENT, { detail: { id: target.id, diff: true } })
        )
      }
      className={cn(
        "mx-auto mb-6 flex w-fit max-w-full items-center gap-2 rounded-xl border border-sky-500/25 bg-sky-500/[0.06] px-3 py-2 text-left text-sm transition-colors hover:bg-sky-500/10",
        leaving ? "banner-leave" : "banner-enter"
      )}
    >
      <History className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{t("main.sharedUpdBanner.n", { n: updated.length || 1 })}</span>
        <span className="ml-1.5 text-muted-foreground">{t("main.sharedUpdBanner.tap")}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

// ─── 更新系统通知（useSharedNotify 同款三层幂等；键 = id:contentUpdatedAt，
//     改一版最多响一次；开关复用 shareNotify——同属「发给我的」通知偏好）───
const UPD_NOTIFY_KEY = "collector:sharedUpdNotified";
const UPD_CAP = 500;

function updNotifyKeyOf(scope: string | null): string {
  return `${UPD_NOTIFY_KEY}:${scope ?? "anon"}`;
}

export function useSharedUpdateNotify(items: Item[], enabled: boolean) {
  const tRef = useRef(useT().t);
  const prevRef = useRef<Map<string, number> | null>(null);
  const scopeRef = useRef<string | null>(null);
  const shared = useSharedVisibleItems(items);
  useEffect(() => {
    if (!enabled) {
      prevRef.current = null;
      return;
    }
    const scope = currentScopeTag();
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      prevRef.current = null; // 切号/切团队：基线重置，不回溯（useSharedNotify 同款）
    }
    const cur = new Map<string, number>();
    for (const it of shared) {
      const upd = sharedUpdatedOf(it);
      if (upd) cur.set(it.id, upd.at);
    }
    const prev = prevRef.current;
    prevRef.current = cur;
    if (prev === null) return; // 首帧只记账（冷启动存量更新不轰炸）
    const fresh = [...cur.entries()].filter(([id, at]) => (prev.get(id) ?? 0) < at);
    if (fresh.length === 0) return;
    let seen: Set<string>;
    try {
      seen = new Set(JSON.parse(localStorage.getItem(updNotifyKeyOf(scope)) ?? "[]"));
    } catch {
      seen = new Set();
    }
    const todo = fresh.filter(([id, at]) => {
      const k = `${id}:${at}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (todo.length === 0) return;
    const arr = [...seen];
    try {
      localStorage.setItem(
        updNotifyKeyOf(scope),
        JSON.stringify(arr.slice(Math.max(0, arr.length - UPD_CAP)))
      );
    } catch {
      /* 隐私模式：会话内 ref 仍去重 */
    }
    // 隐藏期到达静默（collector_5cfe5fab，useSharedNotify 同款）：到达时刻
    // = contentUpdatedAt（服务端钟）。判定与仲裁单点 lib/hidden-arrive.ts 的
    // arrivedSilent（2026-12-22 collector_482c726b：可见态以服务投递账定夺，
    // 回前台头 90 秒不再静默漏响）。
    const winHidden = ([, at]: [string, number]) => isAndroidApp && hiddenArrived(at);
    const covered = isAndroidApp && document.visibilityState !== "visible";
    const finish = (svc: Set<string> | null) => {
    const loud = todo.filter(([id, at]) => !arrivedSilent(at, { id, covered, svc }));
    if (loud.length === 0) return;
    const t = tRef.current;
    const [tid] = loud[loud.length - 1]!;
    const title = t("share.updNotifyTitle");
    const body =
      loud.length === 1
        ? t("share.updNotifyBody")
        : t("share.notifyBodyN", { n: loud.length });
    // 点击直达同收件通知通道（SHARED_FOCUS_EVENT → Main 开预览不切视图；预览
    // 里 diff 按收件方已读基准算，autoDiff 经 focus 事件 detail 带上）
    if (isAndroidApp) {
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("write_cache_flag", {
            name: "shared-notify.flag",
            // ids = 本批全量（collector_9f1af3fb 跨通道投递账，同收件通知）
            content: JSON.stringify({ id: tid, ids: loud.map(([id]) => id), title, body }),
          });
          if (navigator.vibrate) navigator.vibrate([100, 60, 100]);
        } catch {
          void sendNotify(title, body);
          void markNotifyDelivered(loud.map(([id]) => id));
        }
      })();
    } else {
      void sendNotify(title, body, {
        // diff:true：点更新通知就是冲着「这次改了什么」来的——预览打开即
        // 展开变更（与更新横幅一致的直达语义；新到达通知不带）
        click: { event: SHARED_FOCUS_EVENT, detail: { id: tid, diff: true } },
      });
    }
    };
    if (!covered && todo.some(winHidden))
      void serviceDelivered(todo.filter(winHidden).map(([id]) => id)).then(finish, () => finish(null));
    else finish(null);
  }, [shared, enabled]);
}
