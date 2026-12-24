// ─── 订阅行引用稳定化（2026-11-23 collector_ebbc2836「已完成区块展开时
//    保存卡爆」根治层）───
// 根因：服务端对带 where/order/limit 的订阅（#1 活跃 / #3 已解决 / 归档）
// 无法走 update-d 增量，任何 items 表写入（含保存、router 巡检、别端操作）
// 都整块下发全量 update 帧——JSON 重建后**所有行换新对象**，行内容没变也
// 把全部已挂载卡片的 memo 打穿（实测 dev 页真数据：已完成展开 983 卡，
// 空转 20s 内 986 次卡片重渲、6×1.3s 级 React long task——Mac Chrome 都
// 秒级，Android WebView 即「卡爆」本体）。
//
// 修法：帧到达后按 id 与上一帧比对——内容全等的行**沿用旧对象引用**；
// 整集未变（长度同 + 逐位置引用同）时**连数组引用一起保持**，下游
//（useItems 的 all/resolved memo、ItemCardSelectable memo、Masonry
// sameContent、快照 writeThroughCache 行签名）全链恢复引用相等语义，
// 无关帧零重渲。真实变化的行照常换引用，只重渲该变的。
//
// ⚠️ 比对口径：updated_at 先行（不同 = 真变了，一次数字比较短路）；相同
// 再全键兜底——本端乐观写在途时（SDK overlay 叠出的行内容已变而服务端
// updated_at 未翻）内容可能与旧引用不同，全键比对防把乐观补丁稳定掉。
import type { Item } from "@/lib/realtime";

/** 行内容相等（浅键 + tags 逐元素 + metadata JSON 兜底——metadata 每帧
 * JSON 重建，引用恒不等，只能按值比；行级 ~1-3KB，一帧 2k 行全键比对
 * 桌面 <5ms / 真机 ~20ms，替代的是秒级全量重渲）。 */
function rowEqual(a: Item, b: Item): boolean {
  if (a === b) return true;
  if (
    a.title !== b.title ||
    a.body !== b.body ||
    a.source !== b.source ||
    a.createdAt !== b.createdAt ||
    a.updated_at !== b.updated_at ||
    a.archived !== b.archived ||
    a.resolved !== b.resolved ||
    a.resolvedAt !== b.resolvedAt ||
    a.category !== b.category ||
    a.inProgress !== b.inProgress ||
    a.claimed !== b.claimed ||
    a.ownerUid !== b.ownerUid ||
    a.shareToUid !== b.shareToUid
  )
    return false;
  const at = a.tags;
  const bt = b.tags;
  if (at !== bt) {
    if (!Array.isArray(at) || !Array.isArray(bt) || at.length !== bt.length) return false;
    for (let i = 0; i < at.length; i++) if (at[i] !== bt[i]) return false;
  }
  const am = a.metadata;
  const bm = b.metadata;
  if (am !== bm) {
    if (am == null || bm == null) return false;
    if (JSON.stringify(am) !== JSON.stringify(bm)) return false;
  }
  return true;
}

type Cache = { byId: Map<string, Item>; list: Item[] };
const caches = new Map<string, Cache>();

/** 稳定化入口：key = 订阅维度（查询键 / 桥订阅键）。rows 引用稳定时原样
 *  返回（调用方可据此短路整帧处理）。 */
export function stabilizeItems(key: string, rows: Item[]): Item[] {
  const prev = caches.get(key);
  if (!prev) {
    caches.set(key, { byId: new Map(rows.map((r) => [r.id, r])), list: rows });
    return rows;
  }
  // 长度同 + 逐位置引用同 = 整集未变，连数组一起保持
  if (rows.length === prev.list.length && rows.every((r, i) => r === prev.list[i])) {
    return prev.list;
  }
  const next = rows.map((r) => {
    const old = prev.byId.get(r.id);
    return old && rowEqual(old, r) ? old : r;
  });
  // 稳定化后与上一帧逐位同 = 内容零变化，保持上一帧数组引用
  const unchanged =
    next.length === prev.list.length && next.every((r, i) => r === prev.list[i]);
  const list = unchanged ? prev.list : next;
  caches.set(key, { byId: new Map(list.map((r) => [r.id, r])), list });
  return list;
}

/** 账号数据域切换时清缓存（切号后行集整体换血，旧引用无意义且防串域）。 */
export function resetStabilize() {
  caches.clear();
}
