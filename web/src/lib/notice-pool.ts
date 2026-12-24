// ─── 未读通知瘦订阅(2026-12-11 凌晨事故驱动)───
// 背景:通知数据混在首页全量 items 订阅里,重连后全量 init 挤 3Mbps 中转要
// 11 分钟(实测 107MB 反复重拉),期间通知中心/到达提醒全瞎。未读通知本身
// 是个极小集合(水位后的几十条),配一条独立瘦订阅:
//
//   items where createdAt > noticeReadBefore(已读时间水位)
//
// 水位后的新条目 ⊇ 全部可能未读的通知(未读定义 = createdAt > 水位 && 不在
// seen)——瘦订阅秒级完成,通知不再等全量。水位推进(点了「全部知道了」)
// → 查询 key 变 → 重订(集合更小,可接受);水位回退同理(对账场景,池变大
// 也是正确行为)。服务端 instaql 支持 $gt(packages/realtime/src/instaql.ts)。
//
// 消费姿势:**并入**而非替换——mergeNoticeThin(thin, full) 把瘦池里全量
// 还没同步到的行并进全量池(按 id 去重,瘦池优先——它的行永远更新鲜:
// 瘦订阅独立于全量,重连期先到)。已读回看(readNotices)只认全量池——
// 水位前的已读通知本来就不在瘦池,维持原路径零改动。
import { useMemo } from "react";
import { db } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";
import { usePendingNoticeSeen } from "@/lib/notice-seen";
import type { Item } from "@/lib/realtime";

/** 瘦订阅:水位后的新条目池(含非通知——服务端没法按 metadata 过滤,
 * 前端 noticeOf 过滤;水位后每天新增几十条,集合恒小)。水位未加载(0)
 * 时不订阅(useQuery(null) 零订阅开销)——此时全量池照常兜底;纯新账户
 * 水位恒 0,全量本来就小,同样走兜底。 */
export function useNoticeThinPool(): Item[] {
  const [readBefore] = useSetting<number>("noticeReadBefore", 0);
  const pending = usePendingNoticeSeen();
  const eff = Math.max(readBefore ?? 0, pending.readBefore ?? 0);
  const query = useMemo(
    () => (eff > 0 ? { items: { $: { where: { createdAt: { $gt: eff } } } } } : null),
    [eff]
  );
  const res = db.useQuery(query);
  return (res.data as Record<string, Item[]> | null)?.items ?? [];
}

/** 瘦池并进全量池(通知消费方专用):按 id 去重,瘦池行优先(更鲜活)。
 * full = 首页全量池(慢但全,已读回看依赖它);thin = 瘦订阅(快,重连期
 * 先到)。两者都是「可能含通知的条目」,并集给 openNotices 过滤——未读
 * 判定不丢不漏。 */
export function mergeNoticeThin(thin: readonly Item[], full: readonly Item[]): Item[] {
  if (!thin.length) return full as Item[];
  const thinIds = new Set(thin.map((it) => it.id));
  const kept = full.filter((it) => !thinIds.has(it.id));
  return [...thin, ...kept];
}
