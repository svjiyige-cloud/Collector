// ─── 快照待阅态对齐（2026-11-15 collector_f4d36232「老条目重启后又冒回待阅」）───
// 纯函数（零运行时依赖——type-only import，node 直测可用）：已解决 + 带 AI
// 备注的行（待阅语义行）在本地快照与权威投影帧之间的 reviewedAt 态对齐。
//
// 缺口背景：markReviewed（用户「标记已完成」）的对象是已解决条目——不在
// #1（resolved:false 订阅），resolvedAt 老的行也在 #3 分页窗口外（resolvedAt
// 倒序 limit 200 / 扩窗 1000；实测服务端 1680 条 resolved 行比 2026-10-09
// 的目标行新）→ 服务端增量不推给它、写操作的乐观 patch 也无处落（keyStore
// 只有订阅行集）→ 本地快照永不吸收 reviewedAt，行形态永远停在标记前。每次
// 重启的垫场期（#3 权威帧到达前）陈旧行又冒回待阅区。实锤量化：快照 8 条
// 疑似待阅行中 5 条服务端已 reviewed（其中 4 条是 2026-10-29 一次清理待阅
// 时标记的老行——用户清理的恰恰都是滑出窗口的老行，缺口必中）。
//
// 对齐语义（保守，防吞真待阅）：
// - 只动「resolved 且未归档且 aiNote 非空」的行（有待阅语义才有对齐资格）；
// - 投影行存在时 reviewedAt 态以投影行为准：服务端有 → 补进快照行（重启
//   不再冒待阅）；服务端无（agent 补写新备注清 reviewedAt 重新待阅）→ 删
//   快照行的陈旧 reviewedAt（待阅正确回流）；
//   ⚠️ drop 方向有守门（2026-11-25 collector_0b08897c「待阅已读状态重启后
//   回退」实锤根因）：服务端没有 reviewedAt ≠ 用户没读——markReviewed 的写
//   走 Rust WAL 先落盘再补发（queue.rs WAL-first），连接 churn / 升级重启杀
//   进程期间写滞留队列数分钟，期间的权威帧带着「无 reviewedAt」的服务器行
//   到达时若照常清本地 reviewedAt = 用户刚标的已阅被洗回待阅（写随后落库才
//   又冒走，或被 drain 毒条隔离后永久回不来——实测 5 条当晚标记 20 分钟后
//   服务端仍无 reviewedAt、updated_at 未动）。dropBlocked（本地写队列在途）
//   = 宁可暂缓跨端回流，不洗在途的用户意图；队列清空（写落库/被拒/隔离）
//   后的下一个权威帧自然补上 drop 语义。
// - 投影缺行（reopen/删除）不动——信息不足，宁缺勿洗（快照写不薄同哲学）；
// - 其他键一概不碰——只对齐 reviewedAt 单键，绝不整列覆盖（metadata 是
//   read-modify-write 语义整列，半行投影行（无 body/title）覆盖快照全行
//   会洗掉数据）。
//
// ── 形态对齐（2026-11-28 collector_8f13d40d「条目既在收集箱又在待阅、
//    待阅+进行中双份」）──：alignResolvedShape 把快照 resolved:false 旧形态
//    行对齐到权威投影（where resolved:true 全量 id 集）。缺口链路：跨端
//    （MCP agent / 别端 App）resolve 时本端 #1（where resolved:false）只收
//    removed——不触发本端 resolve 哨兵（其判据「#1 行集里出现 resolved:true
//    形态」是本端独有信号，见 use-items.ts）；快照 state 里的旧形态行永不
//    被清理，all 垫场的陈旧基底持续供给同 id 双份行——旧副本（带不带
//    claimedBy 取决于离线时机）进收集箱瀑布流或进行中列（claimedOf 不查
//    resolved），#3 权威行进待阅——直到重启（落盘快照已被 live3s 覆盖）
//    才消失，呈间歇性。对齐语义（保守）：
//    - 只动「!resolved 且投影 id 命中」的行（投影命中 = 服务端已落 resolve
//      事实；本端乐观 resolve 尚未落库时投影无此行，不抢跑）；
//    - 小字段用投影真值（metadata 整列——resolve 清 claimedBy/heldBy、写
//      doneBy/aiNote 的服务端形态；category/tags/archived 同理），body/
//      title/source/日期等大字段保留快照（投影无这些列，不能写薄）；
//    - opts.blocked（本地写队列在途）时整行不动：metadata 整列覆盖可能洗
//      掉 WAL 在途的本地键（同 drop 守门哲学——宁可暂缓，队列清空后的
//      下一个权威帧自然补上）；
//    - 投影缺行不动（reopen 方向由 use-items 的哨兵反向清理兜住——#1 put
//      供给新形态后摘快照 resolved:true 残留）。
import type { Item } from "@/lib/realtime";

export interface ReviewAlignFix {
  id: string;
  /** add = 补服务端 reviewedAt（陈旧行冒回待阅的根治）；drop = 删本地陈旧 reviewedAt（跨端重新待阅的回流）。 */
  dir: "add" | "drop";
}

/** 对齐快照行的待阅态（reviewedAt）到权威投影帧。
 *  projMeta：id → 投影行 metadata（权威；由调用方从全量投影订阅帧构建，
 *  已排除归档行）。opts.dropBlocked = 本地写队列在途（WAL pending / JS
 *  hold）——此时「服务端无 reviewedAt」可能只是写还没送到，不清本地已阅
 *  （add 方向不受影响：服务端有 = 落库事实，永远可信）。返回 next（无修改
 *  时原引用返回——setSnapshot 引用稳定防自激循环）与修复清单。 */
export function alignReviewPending(
  rows: Item[],
  projMeta: Map<string, Record<string, unknown>>,
  opts?: { dropBlocked?: boolean },
): { next: Item[]; fixed: ReviewAlignFix[] } {
  const fixed: ReviewAlignFix[] = [];
  let out: Item[] | null = null;
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k];
    if (!row.resolved || row.archived) continue;
    const meta = (row.metadata as Record<string, unknown> | null) ?? {};
    if (!(typeof meta.aiNote === "string" && meta.aiNote.trim() !== "")) continue;
    const proj = projMeta.get(row.id);
    if (!proj) continue; // 服务端投影无此行（reopen/删除）：不动
    const localHas = meta.reviewedAt !== undefined;
    const serverHas = proj.reviewedAt !== undefined;
    if (localHas === serverHas) continue;
    // drop 守门：本地已阅 + 服务端没有 + 写队列在途 → 不清（见文件头注释）
    if (localHas && opts?.dropBlocked) continue;
    const meta2 = { ...meta };
    if (serverHas) meta2.reviewedAt = proj.reviewedAt;
    else delete meta2.reviewedAt;
    if (out === null) out = [...rows];
    out[k] = { ...row, metadata: meta2 };
    fixed.push({ id: row.id, dir: serverHas ? "add" : "drop" });
  }
  return { next: out ?? rows, fixed };
}

/** 形态对齐的投影行最小结构（id + 小字段；body/title 刻意缺席——见文件头
 *  注释，大字段保留快照行原值）。 */
export interface ResolvedProjRow {
  resolved?: boolean | null;
  resolvedAt?: number | null;
  id: string;
  metadata?: Record<string, unknown> | null;
  category?: string | null;
  tags?: string[] | null;
  archived?: boolean | null;
}

/** 快照行 resolved 形态对齐（跨端 resolve 收敛，collector_8f13d40d——缺口
 *  链路与对齐语义见文件头注释）。proj：id → 投影行（调用方从权威投影帧
 *  构建，含归档行）。opts.blocked = 本地写队列在途，整段暂缓。返回 next
 *  （无修改原引用——setSnapshot 引用稳定防自激）与修复行 id 清单。 */
export function alignResolvedShape(
  rows: Item[],
  proj: Map<string, ResolvedProjRow>,
  opts?: { blocked?: boolean },
): { next: Item[]; fixed: string[] } {
  const fixed: string[] = [];
  if (proj.size === 0 || opts?.blocked) return { next: rows, fixed };
  let out: Item[] | null = null;
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k];
    if (row.resolved) continue;
    const p = proj.get(row.id);
    if (!p || p.resolved === false) continue; // 服务端投影无此行（未落库/reopen）：不动
    if (out === null) out = [...rows];
    out[k] = {
      ...row,
      resolved: true,
      resolvedAt: p.resolvedAt ?? row.resolvedAt,
      claimed: false,
      inProgress: false,
      metadata: p.metadata ?? {},
      category: p.category ?? null,
      tags: p.tags ?? null,
      archived: p.archived ?? false,
    };
    fixed.push(row.id);
  }
  return { next: out ?? rows, fixed };
}

/** 同一 id 只能有一个状态。先从已完成分页、投影和本地完成记录取证，
 * 再合并快照、活跃、归档。回前台时这些订阅会分批恢复，不能靠遍历顺序
 * 或「活跃列表里有正文」判断用户重开了条目。 */
export function mergeItemWindows(
  snapshot: Item[],
  active: Item[] | undefined,
  archived: Item[] | undefined,
  page: Item[] | undefined,
  index: ResolvedProjRow[] | undefined,
) {
  const done = new Map<string, number>();
  for (const row of index ?? []) {
    if (row?.resolved === true) done.set(row.id, row.resolvedAt ?? 0);
  }
  // 同一服务端行优先比较 updated_at，避免两端时钟偏差。分页未到时
  // 用投影的完成时间。未确认的快照只能淘汰比它旧的行。
  for (const row of snapshot) {
    if (row.resolved && !done.has(row.id) && (row.updated_at || row.resolvedAt))
      done.set(row.id, Math.max(row.updated_at ?? 0, row.resolvedAt ?? 0));
  }
  for (const row of page ?? []) {
    if (row.resolved) done.set(row.id, row.updated_at ?? row.resolvedAt ?? done.get(row.id) ?? 0);
  }

  const byId = new Map<string, Item>();
  const accept = (row: Item, live: boolean) => {
    if (typeof row.body !== "string") return;
    const completed = done.get(row.id);
    // 刚重开时，乐观行与完成行同版本；服务端重开后则有更高版本。
    // 无版本的旧快照不能覆盖权威完成记录。
    if (!row.resolved && completed !== undefined &&
        !(live && (row.updated_at ?? 0) >= completed)) return;
    byId.set(row.id, row);
  };
  for (const row of snapshot) if (!row.resolved) accept(row, false);
  for (const row of active ?? []) accept(row, true);
  // 归档订阅里的非归档副本没有资格覆盖活跃行或补回已移出的条目。
  for (const row of archived ?? []) if (row.archived) accept(row, true);
  return [...byId.values()];
}
