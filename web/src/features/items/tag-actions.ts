// ─── 标签操作（2026-10-18 从 actions.ts 拆出——hover 叉号两条需求落地后
//    actions.ts 超过 550 行守卫；标签域自成一块，独立成模块）───
import { toast } from "sonner";
import { db, type Item } from "@/lib/realtime";
import { tCurrent } from "@/i18n";
import { blockedWrite } from "@/lib/write-guard";

/** 从单条目摘标签（2026-10-18 用户需求：hover 卡片 tag 右侧叉号快速移除）：
 *  只送 tags；toast 撤销兜底。 */
export function removeTagFromItem(item: Item, tag: string) {
  if (blockedWrite([item])) return;
  const tags = (item.tags ?? []).filter((t) => t !== tag);
  if (tags.length === (item.tags ?? []).length) return;
  db.transact(db.tx.items[item.id].update({ tags }));
  toast.success(tCurrent("misc.tagRemoved", { tag }), {
    action: {
      label: tCurrent("actions.undo"),
      onClick: () => db.transact(db.tx.items[item.id].update({ tags: item.tags ?? [] })),
    },
  });
}

/** 全库移除标签（2026-10-18 用户需求：hover 顶部筛选 tag 右侧叉号一键移除）：
 *  所有含该 tag 的条目摘掉它，单事务批量只送 tags；toast 撤销兜底（恢复各条
 *  原 tags）。⚠️ 数据源必须用调用方传入的**订阅全集**（all+resolved+archived
 *  合并）——readSnapshot 的 localStorage 副本是低频写（visibilitychange/
 *  120s 兜底），新建条目不在里面会 hit=0 静默无反应（2026-10-18 实锤）。 */
export function removeTagEverywhere(tag: string, items: Item[]) {
  const seen = new Set<string>();
  const hit = items.filter((it) => {
    if (seen.has(it.id) || !(it.tags ?? []).includes(tag)) return false;
    seen.add(it.id);
    return true;
  });
  if (hit.length === 0) {
    toast(tCurrent("misc.tagNoHit", { tag }));
    return;
  }
  if (blockedWrite(hit)) return; // 含别人的行（共享收件/跨账号残留）整批不写
  db.transact(
    hit.map((it) => db.tx.items[it.id].update({ tags: (it.tags ?? []).filter((t) => t !== tag) }))
  );
  toast.success(tCurrent("misc.tagRemovedAll", { tag, n: hit.length }), {
    action: {
      label: tCurrent("actions.undo"),
      onClick: () =>
        db.transact(hit.map((it) => db.tx.items[it.id].update({ tags: it.tags ?? [] }))),
    },
  });
}
