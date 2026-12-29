// ─── 已解决索引（计数专用轻量订阅，2026-10-28 collector_9bede677）───
// 用户原话：「待阅和已完成分组的那个计数不对，一开始就要是全量的计数。计数
// 应该是轻量的呀，要和实际的数据分离。」
//
// 此前的口径错在**用分页窗口数条目**：#3 已解决订阅按 PAGE=200 起步、按需
// 扩到 RESOLVED_FULL=1000，窗口没扩时「待阅 N+」「已完成 200」都只是下限
// （2026-10-28 collector_2d9fe9c8「不要一次性全部获取」之后尤甚）。
//
// 这里单开一条**投影订阅**当计数源：`where resolved:true` 只取
// id/resolved/metadata/category/tags/archived/ownerUid/shareToUid——**不取
// body/title**（卡片数据的大头），计数（待阅 = aiNote 未阅、已完成 = 其余，
// 均排除归档、按账户数据域裁剪）与实际卡片数据解耦：
//   - 全量：不受 #3 分页窗口影响，一开始就是真实总数；
//   - 轻量：实测千条级 ≈ 370KB（对比满列 775KB），且只有 id + 小字段；
//   - live：任何端 resolve / 标记完成 / 改分类后服务端增量推送，计数即时跟随；
//   - 离线：SWR 切片（rt-cache，web）/ 桥接订阅缓存（桌面·Android）垫场上一次
//     的值，接通后权威帧接管。
// 字段裁剪走服务端 `$ fields` 投影下推（instaql 的 selectSql），客户端拿到的
// 就是裁剪后的行——四个消费面（web SDK / Rust 桥接 / DO 快照 / 广播）都认。
//
// ⚠️ 这是**独立订阅**，不参与 use-items 的三条订阅与快照写入/自愈
//（那些路径只认 live1/live2/live3），投影行不会污染条目缓存。
import { useEffect, useMemo } from "react";
import type { QueryShape } from "@unified-service/realtime/protocol";
import { db } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
// 账户数据域裁剪（2026-10-27 collector_92a8c438）：admin 的数据面订阅拿全库
// 行（权限引擎对 admin 行级豁免），计数也必须先裁掉跨账户行——否则主人界面
// 的数会把成员建的条目算进去，与列表所见不一致。
import { scopeItems } from "@/lib/item-scope";

/** 计数所需的最小行（投影字段见 INDEX_FIELDS，body/title 刻意缺席）。 */
export interface ResolvedIndexRow {
  id: string;
  resolved?: boolean | null;
  resolvedAt?: number | null;
  metadata?: Record<string, unknown> | null;
  category?: string | null;
  tags?: string[] | null;
  archived?: boolean | null;
  ownerUid?: string | null;
  shareToUid?: string | null;
}

const INDEX_FIELDS = [
  "id",
  "resolved",
  "resolvedAt",
  "metadata",
  "category",
  "tags",
  "archived",
  "ownerUid",
  "shareToUid",
];

/** 查询形状固定（引用级常量）：订阅键稳定，重挂载走缓存命中不重开订阅。
 *  导出（2026-11-15 collector_f4d36232）：use-items 的快照待阅态对齐挂同
 *  一查询——同键复用同一条服务端订阅（桥/SDK 都按查询键引用计数），零新增。 */
export const INDEX_QUERY = {
  items: { $: { where: { resolved: true }, fields: INDEX_FIELDS } },
} as unknown as QueryShape;

export interface ResolvedIndex {
  /** 已解决条目（排除归档、已按账户域裁剪），顺序为服务端默认序。 */
  rows: ResolvedIndexRow[];
  /** 是否已有帧（含 SWR/桥接缓存帧）：无帧时下游回落到窗口内的近似值，
   *  避免冷启动瞬间把计数显示成 0。 */
  framed: boolean;
}

export function useResolvedIndex(): ResolvedIndex {
  const r = db.useQuery(INDEX_QUERY);
  // 订阅失败（最可能是行数涨过快照护栏 1.5MB——本订阅实测 ≈460B/行，约
  // 3200 行触顶）只记诊断，不炸界面：framed=false → 下游计数回落到窗口口径
  //（回到 2026-10-28 之前的行为），日志留痕供后续换服务端聚合。
  useEffect(() => {
    if (r.error)
      logDiag("resolved-index", `计数索引订阅失败：${String(r.error).slice(0, 160)}`, "warn");
  }, [r.error]);
  const live = (r.data as { items?: ResolvedIndexRow[] } | null | undefined)?.items;
  // 归档已解决不进计数（resolved 集在 use-items 里同样排除归档——待阅/已完成
  // 都是「未归档的已解决」，归档是「暂时不想看」，与解决正交互斥）
  const rows = useMemo(() => scopeItems((live ?? []).filter((i) => i?.resolved === true && !i.archived)), [live]);
  return { rows, framed: r.data != null };
}
