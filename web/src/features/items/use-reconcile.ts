// ─── reconcile 自愈（use-items 拆分，2026-11-23 行数守卫；逻辑零变化）───
// 每会话一次（live 首包后 diff 快照补差集）。**只认权威帧**（fromCache=false，
// 2026-10-14 桥接路径起快照种子/rt-cache 缓存帧也可能先进 data——对着缓存帧
// heal 会把 healedRef 白白烧掉，真正的 init 到达后反而不自愈）。
// 范围守卫（2026-10-14 订阅分工后）：快照里对应状态的条目不在 live = 真丢，
// 补推；**已解决条目只在 #3 激活且窗口完整（返回行数 < limit）时才判**——
// 未激活/截断窗口里「查不到」≠「服务端没有」（⚠️ 未激活时 full 必须 false：
// 快照已解决条目不在 #1/#2 属正常态，误判会每次冷启动白推几百条幂等写）；
// live 为空（服务端真全丢）时补推快照全部。
// ⚠️ 2026-10-14 洗写事故后两道根治：①**healedRef 必须真的烧**（首版漏了
// `= true` 赋值，effect 每帧重跑——每轮重连 diff 帧都重新判一遍差集）；
// ②**订阅帧 ≠ 服务端全集**（重连后续帧是 diff 帧，只含变化行）——「不在
// 帧里」≠「服务端没有」，missing 候选一律先 queryOnce 显式确认（where id
// $in），真缺才补推——否则快照旧值整行覆盖服务端新值（当天 aiNote 反复
// 被洗实锤：恢复一轮被旧快照盖回一轮，n:1 整行 update + admin:anon 是其
// 审计特征）。确认失败宁可不推（自愈下轮会话还有机会）。
// ── 幽灵收件行清扫（2026-11-24 collector_82091c37「每次重启都能看到已删的
//    收件数据」根治）──：收件行（别人的、@ 发给我的）在服务端被删/撤回后，
//    删除痕迹到不了收件端——发送者侧墓碑写他自己的命名空间行（收件端读
//    不到），裸删更是一无所有。快照里的残留行靠「陈旧基底」渲染池与写回环
//    永生（服务端删了 → 不在 live → 快照基底还在 → `all` 还在 → 写回快照），
//    用户每次重启都能看到已删的收件消息。修法 = 收件行反向对账：首帧权威
//    后对「快照里有、任何 live 行集没有」的收件行 queryOnce 确认，真不在
//    服务端 → 记墓碑（本地 + 云端 deletions——所有端全消费面滤除、补推永
//    不复活）+ 快照就地移除；已墓碑的收件行直接清存储残留（免对账）。对账
//    失败宁可不记（下轮会话再来，与补推同口径）。
import { useEffect, useRef } from "react";
import { db, type Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import { tombstones } from "@/lib/tombstones";
import { inAccountScope, isForeignSharedRow, isOwnRow } from "@/lib/item-scope";
import { isReadonlyAuth } from "@/lib/readonly-core";
import { hydrateSnapshot, recordDeletions, removeFromSnapshot } from "@/lib/snapshot";

export interface ReconcileDeps {
  /** #1 活跃订阅权威帧已到（ready = data 非 null 且非缓存）。 */
  ready: boolean;
  fromCache: boolean;
  live1s?: Item[];
  live2s?: Item[];
  live3s?: Item[];
  /** #3 已解决订阅是否激活 + 缓存帧标记。 */
  resolvedOn: boolean;
  r3FromCache: boolean;
  /** #2 归档订阅是否激活 + 缓存帧标记。 */
  archivedOn: boolean;
  r2FromCache: boolean;
  /** 当前分页窗口（满窗守卫判定用）。 */
  limit: number;
  /** 搜索态 #1 为全量窗（无满窗截断，missing 可判）。 */
  searching?: boolean;
  snapshot: Item[];
}

/** queryOnce 超时护栏：桥接面自带 8s 超时（QONCE_TIMEOUT_MS reject），web
 *  直连 SDK 的 queryOnce **无超时**——连接僵尸态（状态 open 但无帧到达）下
 *  promise 永挂，清扫/补推的确认链路跟着挂死（下一会话才能再试）。超时按
 *  reject 进既有 catch——宁可不判不推，下轮会话再来。 */
function queryOnceWithTimeout(q: Parameters<typeof db.queryOnce>[0], ms = 12_000) {
  return Promise.race([
    db.queryOnce(q),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("queryOnce-timeout")), ms)),
  ]);
}

export function useReconcileMissing(d: ReconcileDeps) {
  const healedRef = useRef(false);
  const { ready, fromCache, live1s, live2s, live3s, resolvedOn, r3FromCache, archivedOn, r2FromCache, limit, searching, snapshot } = d;
  useEffect(() => {
    if (isReadonlyAuth()) return; // 只读：自愈补推是云端写（2026-11-20）
    if (!ready || fromCache || healedRef.current) return;
    const liveIds = new Set(live1s?.map((i) => i.id) ?? []);
    for (const i of live2s ?? []) liveIds.add(i.id);
    const full =
      liveIds.size > 0 && resolvedOn && !r3FromCache && (live3s?.length ?? 0) < limit;
    if (full) for (const i of live3s ?? []) liveIds.add(i.id);
    const dead = tombstones();
    // 迁移感知（2026-10-25 第三轮复活实锤）：本 app 已全量短 id 化（2026-10-20），
    // 快照里 uuid 形态且 createdAt 早于迁移刀口的行 = 离线端旧缓存的僵尸——
    // 服务端「真缺」正是迁移删出来的，queryOnce 守卫拦不住（它防覆盖断链，
    // 防不了已删行），补推即复活拉锯（收集箱冒出「归档过的」uuid 旧条目，
    // 且补推不带 archived 落 NULL = 未归档态）。刀口与 scripts/migrate-short-ids.mjs
    // 的新建行保护同刻：迁移后旧端新建的 uuid 行（createdAt ≥ 刀口）仍正常自愈
    const MIGRATION_CUTOFF = 1792467480000;
    const isZombie = (i: Item) =>
      !i.id.startsWith("collector_") &&
      typeof i.createdAt === "number" &&
      i.createdAt < MIGRATION_CUTOFF;
    const missing = snapshot.filter((i) => {
      // 跨账户行绝不补推（2026-10-27 collector_92a8c438）：admin 的快照可能
      // 存过成员条目——自愈补推会以主人身份把别人的行重写/复活
      if (!inAccountScope(i)) return false;
      // 收件行不补推（2026-11-24 collector_82091c37）：别人的 @ 发送件不是
      // 我的「最后防线」资产——服务端没有 = 发送者删了/撤回了，补推等于以
      // 我的写身份复活别人的删除。快照残留由下方幽灵清扫对账清掉
      if (!isOwnRow(i)) return false;
      if (liveIds.has(i.id) || dead.has(i.id)) return false;
      if (liveIds.size === 0) return true; // 服务端真全丢：完整自愈（僵尸也推，先保数据）
      if (isZombie(i)) return false;
      // 已解决条目未激活/窗口不完整时不可判（查不到≠丢了）
      if (i.resolved && !full) return false;
      // #1 窗口化满窗守卫（2026-11-23）：非搜索态 #1 带 limit，窗口外的未解决
      // 行不在 live 属正常态——满窗（返回行数 ≥ limit）时不可判，否则每次冷启动
      // 把全部窗口外行白跑一遍 queryOnce；searching 全量窗不受此限
      const live1Full = searching || (live1s?.length ?? 0) < (searching ? Infinity : limit);
      if (!i.resolved && !live1Full) return false;
      // 归档行只在 #2 激活且权威帧在场时可判（2026-11-23 #1 收窄 archived:
      // false 后归档行不在 #1 属正常态——未激活时判 missing 会每次冷启动把
      // 全部归档行白跑一遍 queryOnce 确认）
      if (i.archived && !(archivedOn && !r2FromCache)) return false;
      return true;
    });
    healedRef.current = true; // 本会话只确认这一轮（不论结果如何不再跑）

    // ── 幽灵收件行清扫（同一次会话窗口跑；见文件头注释。放在补推差集的
    //    早退**之前**——missing 为空（常态）时清扫照常执行）──
    void (async () => {
      try {
        // 服务端一行活跃都没有（真全丢/空账号初始化态）：行级对账不可信——
        // 全空响应会把全部收件行误判死（发送者端稍后自会把它们救回，墓碑
        // 却是永久的）。宁不清扫，下轮会话再看（与补推的「live 空即全推」
        // 保守方向相反——清扫是删除性动作，方向上更保守）
        if (liveIds.size === 0) return;
        // 快照现读：state 的 snapshot 是同步初值（LS/文件层），IDB 主存可能
        // 更全（LS 瘦身后）且 hydration 与首帧存在赛跑——对账前重拉一次
        const fresh = await hydrateSnapshot();
        const base = fresh && fresh.length >= snapshot.length ? fresh : snapshot;
        const dead0 = tombstones();
        const sweepable = (i: Item) => isForeignSharedRow(i) && !liveIds.has(i.id);
        // ①已墓碑：直接清存储残留（行早判死，无需再对账——防快照字节永驻）
        const purge = base.filter((i) => sweepable(i) && dead0.has(i.id)).map((i) => i.id);
        // ②未墓碑、不在任何 live 行集：向服务端对账（batch 90——同补推口径）
        const cand = base.filter((i) => sweepable(i) && !dead0.has(i.id));
        const gone: string[] = [];
        for (let off = 0; off < cand.length; off += 90) {
          const batch = cand.slice(off, off + 90);
          const r = await queryOnceWithTimeout({
            items: { $: { where: { id: { $in: batch.map((i) => i.id) } } } },
          });
          const present = new Set(
            ((r.data as Record<string, Item[]> | undefined)?.items ?? []).map((x) => x.id)
          );
          for (const i of batch) if (!present.has(i.id)) gone.push(i.id);
        }
        if (gone.length > 0) {
          // 真删了：记墓碑（本地 + 云端 deletions——所有端全消费面滤除、
          // 补推永不复活）+ 快照就地移除（下次冷启动不再垫场回魂）
          recordDeletions(gone);
          logDiag(
            "shared-ghost-sweep",
            `幽灵收件行清扫：${gone.length} 条服务端已删的收件行记墓碑（${gone
              .slice(0, 3)
              .join("、")}${gone.length > 3 ? " 等" : ""}）`,
          );
        }
        if (purge.length + gone.length > 0) removeFromSnapshot([...purge, ...gone]);
      } catch {
        // 对账失败宁可不记（下轮会话再来）——与补推同口径
      }
    })();

    if (missing.length === 0) return;
    // async IIFE + try-catch：调用点同步异常（如旧包 SDK 缺 queryOnce 的
    // 版本错位）也进 rejection 被吞——promise 链上的 .catch 救不了同步抛
    void (async () => {
      try {
        // ⚠️ $in 必须分批（2026-10-24 服务端三杀实锤）：快照陈旧大（如 id 迁移
        // 后旧端）时 missing 可达数百——单发 $in 600 的 queryOnce 在服务端
        // splitPutByWhere 必炸 "too many SQL variables"，其订阅被隔离前曾把
        // 整个 app 的 items 增量广播拖死（一个胖订阅连累所有订阅）。90/批
        // （服务端绑定上限 100，where 90 + id 批 10 内安全）
        const allIds = missing.map((i) => i.id);
        const serverIds = new Set<string>();
        for (let off = 0; off < allIds.length; off += 90) {
          const batch = allIds.slice(off, off + 90);
          const r = await queryOnceWithTimeout({
            items: { $: { where: { id: { $in: batch } } } },
          });
          for (const it of (r.data as Record<string, Item[]> | undefined)?.items ?? [])
            serverIds.add(it.id);
        }
        const truly = missing.filter((i) => !serverIds.has(i.id));
        if (truly.length === 0) return;
        console.info(`[reconcile] 服务端确缺 ${truly.length} 条，补推恢复`);
        for (const it of truly) {
          db.transact(
            db.tx.items[it.id].update({
              title: it.title,
              body: it.body,
              tags: it.tags,
              source: it.source,
              metadata: it.metadata,
              createdAt: it.createdAt,
              archived: it.archived ?? false, // 必带（同 create 全布尔初值纪律）：漏带落 NULL——服务端 where 假阴性 + 首页 !undefined=true 照常显示
              resolved: it.resolved ?? false,
              resolvedAt: it.resolvedAt ?? null,
              category: it.category ?? null,
              inProgress: it.inProgress ?? false,
            })
          );
        }
      } catch {
        // 确认失败不推（宁缺勿洗）——含 API 缺失（版本错位）等一切异常
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, live1s, live2s, live3s, r3FromCache, fromCache, snapshot]);
}
