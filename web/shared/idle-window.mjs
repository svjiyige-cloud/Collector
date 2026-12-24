// Worker、dev gateway、前端与 scripts/schedule-idle-window.mjs 共用。
//
// 定时 Agent 任务的空闲时段（2026-12-22 collector_06eca65b「优化一下定时任务，
// 尽可能放到凌晨 3 点到 8 点的空闲时段」）：用户没有指定时刻的循环任务落在这里
// 错峰执行，不再停在登记时的钟点。
//
// 时段是本地钟点。owner 调度链路的机器（Mac / hong1）都是 Asia/Shanghai；成员
// 服务器按它自己的本地时钟解释。

export const IDLE_START = "03:10";
export const IDLE_END = "07:40";
/** 自动分配槽位的网格步长（分钟）。 */
export const IDLE_STEP_MIN = 5;

export function parseTod(v) {
  if (typeof v !== "string") return null;
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? { h, min } : null;
}

/** "3:5" → "03:05"；不是钟点返回 null。存档一律是补零后的 "HH:MM"。 */
export function normTod(v) {
  const t = parseTod(v);
  return t ? `${String(t.h).padStart(2, "0")}:${String(t.min).padStart(2, "0")}` : null;
}

const minsOf = (tod) => {
  const t = parseTod(tod);
  return t ? t.h * 60 + t.min : null;
};
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** 空闲时段内的槽位网格（含首尾）。 */
export function idleSlots(stepMin = IDLE_STEP_MIN) {
  const out = [];
  for (let m = minsOf(IDLE_START); m <= minsOf(IDLE_END); m += stepMin) out.push(hhmm(m));
  return out;
}

export function inIdleWindow(tod) {
  const m = minsOf(tod);
  return m !== null && m >= minsOf(IDLE_START) && m <= minsOf(IDLE_END);
}

/** 一个任务的确定槽位：同一个 key 永远落在同一分钟，不同 key 摊到整个时段。 */
export function idleSlotOf(key) {
  const slots = idleSlots();
  let h = 0x811c9dc5;
  for (const ch of String(key ?? "")) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return slots[h % slots.length];
}

/** 有「每天几点」概念的周期。每小时 / 每 N 分钟全天轮转，没有时刻锚。 */
export function isCalendarKind(kind) {
  return kind === "daily" || kind === "weekly" || kind === "monthly" || kind === "yearly";
}

/** recurring.tod 归一："idle" 按 key 解析成具体槽位，"H:MM" 补零；不该有或给错返回 undefined。 */
export function todFor(kind, tod, key) {
  if (!isCalendarKind(kind)) return undefined;
  if (tod === "idle") return idleSlotOf(key);
  return normTod(tod) ?? undefined;
}
