/** 通知动作 schedule-cycle 的周期辅助（2026-12-13 自 lib/notice.ts 拆出——
 *  纯函数组与通知判定核心零耦合，notice.ts 行数守卫 550 超限治理）。
 *  引用方仍可从 "@/lib/notice" import（那边 re-export 保持兼容）。 */

/** 循环周期输入的单位（schedule-cycle 动作用）：hour→hourly h:N、day→daily
 *  （1=每天无锚，2..31=d:N）、week→weekly（存储无「每 N 周」形态，锁定 1）。 */
export type CycleUnit = "min" | "hour" | "day" | "week";

/** 循环 recurring 的存储形状（与 gw worker /api/schedule 的 normalizeRecurring
 *  输出、router lib/schedule-due.mjs 的读取形状一致：{kind, anchor?, label}）。 */
export interface CycleRecurring {
  kind: "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "interval";
  anchor?: string;
  label: string;
}

/** 周期输入 → recurring 存储形状（纯函数，label 文案与 worker
 *  normalizeRecurring 同款中文存档）。改周期**不碰 dueAt**——router 下轮
 *  到期派发后按新周期滚动；滚动语义天然保留（hourly 纯毫秒加法保留分钟
 *  偏移、daily 无锚滚动用 dueAt 自身时分 =「保留原 anchor 时分」）。
 *  无效输入（小时 1..24 / 天 1..31 / 周恒 1 之外）返回 null。 */
export function buildCycleRecurring(n: number, unit: CycleUnit): CycleRecurring | null {
  if (!Number.isInteger(n)) return null;
  if (unit === "min") {
    // 分钟域（2026-11-14 collector_8ed05682 /loop 指令）：kind interval +
    // anchor min:N，label 与 lib/loop-command intervalLabelZh / worker 归一同款
    if (n < 1 || n > 1440) return null;
    return { kind: "interval", anchor: `min:${n}`, label: n % 60 === 0 ? `每 ${n / 60} 小时` : `每 ${n} 分钟` };
  }
  if (unit === "hour") {
    if (n < 1 || n > 24) return null;
    return { kind: "hourly", anchor: `h:${n}`, label: n === 1 ? "每小时" : `每 ${n} 小时` };
  }
  if (unit === "day") {
    if (n < 1 || n > 31) return null;
    return n === 1
      ? { kind: "daily", label: "每天" }
      : { kind: "daily", anchor: `d:${n}`, label: `每 ${n} 天` };
  }
  // week：存储无「每 N 周」形态（weekly 只有 wd 锚/无锚），锁定每周
  return n === 1 ? { kind: "weekly", label: "每周" } : null;
}

/** 标题里的周期括注同步（2026-11-07 collector_25889347「改 24 小时了，咋
 *  标题那边还显示 12 小时」）：定时任务标题常带「（每 12 小时）」「（每天）」
 *  这类频率括注，schedule-cycle 只改了 metadata.schedule.recurring，标题是
 *  独立文本不会跟着变。这里把命中频率形态的括注替换成新周期 label；标题没有
 *  这类括注就原样返回（不凭空造、不改其它文字）。 */
export function syncScheduleTitle(
  title: string | null | undefined,
  label: string,
): string | null | undefined {
  if (!title) return title;
  const re = /[（(]\s*每\s*(?:\d+\s*)?(?:小时|分钟|天|日|周|月|年|晚|早)?\s*[）)]/;
  return re.test(title) ? title.replace(re, `（${label}）`) : title;
}

/** 目标条目当前周期 → 输入预填（schedule-cycle 展开时的初值；读不出循环
 *  配置给「每天」缺省）。 */
export function cyclePrefillOf(target: {
  metadata?: Record<string, unknown> | null;
}): { n: number; unit: CycleUnit } {
  const rec = target.metadata?.schedule;
  if (rec && typeof rec === "object" && !Array.isArray(rec)) {
    const r = (rec as Record<string, unknown>).recurring;
    if (r && typeof r === "object" && !Array.isArray(r)) {
      const o = r as Record<string, unknown>;
      const kind = typeof o.kind === "string" ? o.kind : "";
      const anchor = typeof o.anchor === "string" ? o.anchor : "";
      if (kind === "interval")
        return { n: anchor.startsWith("min:") ? Number(anchor.slice(4)) || 5 : 5, unit: "min" };
      if (kind === "hourly") return { n: anchor.startsWith("h:") ? Number(anchor.slice(2)) || 1 : 1, unit: "hour" };
      if (kind === "daily") return { n: anchor.startsWith("d:") ? Number(anchor.slice(2)) || 1 : 1, unit: "day" };
      if (kind === "weekly" || kind === "monthly" || kind === "yearly") return { n: 1, unit: "week" };
    }
  }
  return { n: 1, unit: "day" };
}
