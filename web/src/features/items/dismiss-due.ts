// 取消日期时间识别（2026-10-21 从 actions.ts 拆出——行数守卫；语义零改动）。
import { toast } from "sonner";
import { tCurrent as t } from "@/i18n";
import { db, type Item } from "@/lib/realtime";
import { dueOf, expireOf, recurringOf } from "@/lib/when-parse";
import { REMIND_CAT } from "@/lib/cats";
import { blockedWrite } from "@/lib/write-guard";

/** 取消日期时间识别（badge 右侧叉，2026-10-03）：清 dueAt、留 dueText 作
 *  取消记忆（编辑保存不复活，见 resolveDueMeta）；循环条目（2026-10-21）
 *  连 recurring 三键一起清——到期滚动停在取消那刻；toast 撤销兜底误点。
 *  提醒分类联动移出（2026-10-21 需求 3W3x1swt，推翻旧「单向不移出」定案）：
 *  条目还在系统分类「提醒」（它进提醒正是 dueAt 自动归入的结果，dueAt 取消
 *  分类即失据）时，同一事务把 category 置 null 回收集箱；undo 对称恢复。 */
export function dismissDue(item: Item) {
  if (blockedWrite([item])) return;
  const due = dueOf(item.metadata);
  if (!due) return;
  const rec = recurringOf(item.metadata);
  const meta: Record<string, unknown> = { ...(item.metadata ?? {}), dueAt: null, dueText: due.dueText };
  let prevRec: Record<string, unknown> | undefined;
  if (rec) {
    prevRec = {
      recurring: rec.recurring,
      ...(rec.anchor ? { recurringAnchor: rec.anchor } : {}),
      ...(rec.text ? { recurringText: rec.text } : {}),
    };
    delete meta.recurring;
    delete meta.recurringAnchor;
    delete meta.recurringText;
  }
  // 提醒期限（expireAt，2026-11-24 collector_0b862e37）随取消一并清——期限
  // 绑循环语义，dueAt 都没了挂着只会让撤销恢复漏键；undo 对称恢复
  const prevExpire = expireOf(item.metadata);
  if (prevExpire !== null) delete meta.expireAt;
  const wasRemindCat = item.category === REMIND_CAT;
  const write = (m: Record<string, unknown>, cat?: string | null) =>
    db.transact(
      db.tx.items[item.id].update({
        metadata: m,
        ...(cat !== undefined ? { category: cat } : {}),
      })
    );
  write(meta, wasRemindCat ? null : undefined);
  toast.info(rec ? t("actions.recurDismissed") : t("actions.dueDismissed"), {
    description: due.dueText || undefined,
    action: {
      label: t("actions.undo"),
      // 撤销对称恢复：当时被清出「提醒」的分类一并还原；但 undo 前用户可能
      // 已手动归了类——queryOnce 显式确认当前真值（同 reconcile 口径，快照是
      // 低频副本不可靠），category 已非 null 就不覆盖。查询失败保守按原值恢复
      // （撤销语义优先，SDK 断网照常入队补发）；条目已不存在时不带 category
      // （半行 upsert 兜底少造一个错字段）。
      onClick: async () => {
        let cat: string | null | undefined;
        if (wasRemindCat) {
          try {
            const r = await db.queryOnce({ items: { $: { where: { id: item.id } } } });
            const cur = (r.data as Record<string, Item[]> | undefined)?.items?.[0];
            if (cur && cur.category == null) cat = REMIND_CAT;
          } catch {
            cat = REMIND_CAT;
          }
        }
        write(
          { ...meta, dueAt: due.dueAt, ...(prevRec ?? {}), ...(prevExpire !== null ? { expireAt: prevExpire } : {}) },
          cat
        );
      },
    },
    duration: 6000,
  });
}
