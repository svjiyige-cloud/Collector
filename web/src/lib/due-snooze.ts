// ─── 到期顺延（2026-10-29 collector_419d9f92 用户需求「到期横幅和通知提醒
//     后，允许我当场点击顺延（3 天、7 天、10 天或自定义）」）───
// 语义：顺延 N 天 = **从现在起**再给 N 天，钟点沿用原到期时刻的时分（原条目
// 没有时刻就用 09:00）——到期横幅只在已过期后出现，「原到期时刻 + N 天」在
// 拖了几天才点的情况下只多给一天，不是用户意思。
// 只改 metadata.dueAt（+ 顺延痕迹 dueSnoozedAt）：dueText 保持原样——它是
// 「识别自原文」的留档，也是编辑保存的同文保留/取消记忆键（resolveDueMeta），
// 改写它会破坏那两套语义；卡片 badge 展示的是 dueAt（formatWhen），title 里
// 的「识别自『原文』」照样成立。
// dueAt 换新键 → remind.ts 的系统通知记账（id:dueAt）与横幅的 remindSeen 键
// 自然失效，到点重新提醒，无需额外清理。
import { toast } from "sonner";
import { tCurrent as t } from "@/i18n";
import { db, type Item } from "@/lib/realtime";
import { dueOf, expireOf, formatWhen } from "@/lib/when-parse";
import { blockedWrite } from "@/lib/write-guard";

/** 顺延 N 天后的时刻（纯函数，测试/展示共用）。 */
export function snoozeTarget(dueAt: number, days: number, now = new Date()): number {
  const prev = new Date(dueAt);
  const d = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + days,
    Number.isNaN(prev.getTime()) ? 9 : prev.getHours(),
    Number.isNaN(prev.getTime()) ? 0 : prev.getMinutes(),
    0,
    0
  );
  return d.getTime();
}

/** 顺延到指定时刻（自定义路径）。 */
export function snoozeDueTo(item: Pick<Item, "id" | "metadata"> & { ownerUid?: string | null }, targetMs: number) {
  const due = dueOf(item.metadata);
  if (!due || !Number.isFinite(targetMs)) return;
  apply(item, targetMs);
}

/** 顺延 N 天。 */
export function snoozeDue(item: Pick<Item, "id" | "metadata"> & { ownerUid?: string | null }, days: number) {
  const due = dueOf(item.metadata);
  if (!due) return;
  apply(item, snoozeTarget(due.dueAt, days));
}

/** 写回 + toast（撤销 = 整份 metadata 还原；与其他 metadata 读改写路径同
 *  口径，并发窗口极小可接受）。顺延出界推期限（2026-11-24 collector_0b862e37
 * 「7 天后过期」）：带 expireAt 的提醒顺延到期限外（target >= expireAt）时，
 * 把期限同步推到 target 那轮的窗口关闭刻（target + 1h，与 remind.ts
 * LATE_LIMIT_MS 同刻）——顺延是用户显式动作「N 天后再提醒我」，期限跟着
 * 那轮走，否则判定面会把顺延目标全灭（顺延无效用户困惑）；那轮发完即整体
 * 结束，语义自然。 */
function apply(item: Pick<Item, "id" | "metadata"> & { ownerUid?: string | null }, target: number) {
  if (blockedWrite([item])) return;
  const prevMeta = item.metadata ?? {};
  const next: Record<string, unknown> = { ...prevMeta, dueAt: target, dueSnoozedAt: Date.now() };
  const exp = expireOf(prevMeta);
  if (exp !== null && target >= exp) next.expireAt = target + 3_600_000;
  const write = (m: Record<string, unknown>) =>
    db.transact(db.tx.items[item.id].update({ metadata: m }));
  write(next);
  toast.success(t("actions.snoozed", { when: formatWhen(target) }), {
    action: {
      label: t("actions.undo"),
      onClick: () => write({ ...prevMeta }),
    },
    duration: 6000,
  });
}
