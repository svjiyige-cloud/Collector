// ─── 回收站（2026-10-06 误删事故后的系统恢复方案）───
// 所有 UI 删除路径先把**完整条目**存本地回收站（30 天 / 上限 200 条 FIFO），
// 设置 → 数据 → 最近删除 可查看与一键恢复（原 id/字段 upsert，同 reconcile
// 语义）。与墓碑（collector:deletions，只存 id）分工：墓碑管「别把已删的
// 救回来」，回收站管「想救的时候有得救」——恢复时同步摘墓碑。
// ⚠️ 本端回收站只覆盖本端的删除操作（删除发生在哪台设备，哪台能恢复）；
// MCP 的 delete_items 是 agent 显式操作，不入站。
import { localRows } from "./local-rows";
import { db, type Item } from "@/lib/realtime";
import { removeFromSnapshot } from "@/lib/snapshot";

import { prepareDeletion, rejectDeletions, unrecordDeletion } from "@/lib/tombstone-store";

const TRASH_KEY = "collector:trash";
const TTL_MS = 30 * 24 * 3600_000;
const CAP = 200;

export interface TrashEntry {
  item: Item;
  /** 删除时间（ms）。 */
  at: number;
}

const entries = localRows<TrashEntry>(TRASH_KEY, r => r.item?.id);
function trim() {
  const now = Date.now();
  const all = entries.all();
  for (const [id,e] of all) if (now - e.at >= TTL_MS) entries.remove(id);
  if (all.size > CAP) {
    for (const e of [...all.values()].sort((a,b) => a.at-b.at).slice(0,all.size-CAP))
      entries.remove(e.item.id);
  }
}
export function recordTrash(items: Item[]) {
  try {
    trim();
    const at = Date.now();
    for (const item of items) if (item && typeof item.body === "string") entries.put({item, at});
    trim();
  } catch { /* 本地空间不足不能阻断已排队的删除。 */ }
}
export function listTrash(): TrashEntry[] {
  try {
    trim();
    return [...entries.all().values()].reverse().sort((a,b) => b.at-a.at);
  } catch { return []; }
}
export function restoreTrashItem(id: string): Item | null {
  const item = entries.all().get(id)?.item;
  if (!item) return null;
  entries.remove(id);
  const restored = unrecordDeletion(id);
  db.transact([
    db.tx.items[id].update({
      title: item.title ?? "",
      body: item.body,
      tags: item.tags ?? [],
      source: item.source ?? null,
      metadata: item.metadata ?? {},
      createdAt: item.createdAt ?? Date.now(),
      resolved: Boolean(item.resolved),
      resolvedAt: item.resolvedAt ?? null,
      archived: Boolean(item.archived),
      category: item.category ?? null,
    }), restored
  ]);
  return item;
}

/** 彻底遗忘（不恢复，仅清记录）。 */
export function dropTrashItem(id: string) {
  entries.all();
  entries.remove(id);
}

export function clearTrash() {
  for (const id of entries.all().keys()) entries.remove(id);
}

/** 便捷组合（删除路径一步到位）：墓碑 + 入回收站 + 同步移出快照。
 *  ⚠️ 顺序（2026-11-28 collector_04b5f4aa「删除通知后回魂、得删两遍」根治）：
 *  墓碑先行——它只有 ~15KB 却是数据层全部防线（pushData 滤除 / reconcile
 *  排除的唯一依据）；回收站写的是完整条目（通知类 body 是 markdown 报告，
 *  一批可几百 KB），先落盘会把 LS 配额（Android WebView 全 origin 共享，
 *  快照常贴上限）挤爆，紧随其后的墓碑 setItem 抛 QuotaExceededError 被静默
 *  吞掉 = 墓碑丢失 = WAL 在途窗口内订阅重建的种子/全量帧把已删行整块带回
 *  keyStore = UI 回魂（重连即回，Android ws 抖动期高频）。关键小写在大值
 *  尽力写（回收站失败可接受——30 天兜底福利）之前。 */
export function deleteToTrash(items: Item[]) {
  if (!items.length) return;
  const ids = items.map((i) => i.id);
  const tomb = prepareDeletion(ids);
  recordTrash(items);
  removeFromSnapshot(ids);
  const ops = ids.map((id) => db.tx.items[id].delete());
  ops.push(...tomb);
  void db.transact(ops);
}

export function rollbackDelete(ids: string[]) {
  rejectDeletions(ids);
  for (const id of ids) dropTrashItem(id);
}
