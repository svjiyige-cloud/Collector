/**
 * 相对时间标签（2026-12-11 collector_0e36fe48 用户实锤「这个条目我都保存
 * 几分钟了，怎么一直显示 just now？」）：卡片 memo（ItemCardSelectable）下
 * 相对时间只在渲染那一刻算一次，行不变、props 不变就永远停在「just now」，
 * 直到该行因别的原因重渲才跳到正确值——用户视角就是「时间不刷新」。
 *
 * 解法：把时间文案抽成**自更新**的小组件。所有实例共用模块级单定时器
 * （15s 步长），跨「just now → 1m ago」等展示边界最多滞后 15s；订阅者用
 * useSyncExternalStore 只在**文案字符串真的变了**时重渲（「3d ago」这类
 * 长时间不变的标签零重渲），卡片 memo 不被破坏（重渲只发生在 span 内部）。
 */
import { useSyncExternalStore } from "react";
import { formatDate } from "@/lib/cards";
import type { Locale } from "@/i18n";

const STEP_MS = 15_000;

/** 共享时钟：只在定时器节拍上推进（不用 Date.now() 现算，保证同一次通知内
 *  所有订阅者拿到一致文案，也满足 useSyncExternalStore 的快照稳定性要求）。 */
let tickAt = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function ensureTimer() {
  if (timer != null) return;
  tickAt = Date.now();
  timer = setInterval(() => {
    tickAt = Date.now();
    for (const l of listeners) l();
  }, STEP_MS);
}

function releaseTimer() {
  if (timer != null && listeners.size === 0) {
    clearInterval(timer);
    timer = null;
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  ensureTimer();
  return () => {
    listeners.delete(cb);
    releaseTimer();
  };
}

const getServerSnapshot = () => "";

/** Only update the status strip at a deadline or elapsed-hour boundary. */
export function useElapsedHours(since: number) {
  return useSyncExternalStore(
    subscribe,
    () => since ? Math.max(0, Math.floor((tickAt - since) / 3_600_000)) : 0,
    () => 0,
  );
}

export function RelativeTime({ ms, locale }: { ms?: number; locale: Locale }) {
  // 快照 = 最终文案字符串：tickAt 推进后重新求值，文案没变（同一展示
  // bucket）React 直接跳过重渲。
  const text = useSyncExternalStore(
    subscribe,
    () => formatDate(ms, locale, tickAt),
    getServerSnapshot
  );
  return <>{text}</>;
}
