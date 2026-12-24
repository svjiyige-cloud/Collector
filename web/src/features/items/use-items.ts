// ─── live query：任何端（MCP / 别的浏览器 / 桌面 / ⌘Space 快捷输入）写入自动更新 ───
// 读路径本地优先：live query 首包到达前用 localStorage 快照垫场（离线打开
// 列表不空白），连上后 live 数据自然覆盖；stale = 正在垫场（顶栏亮提示）
// 数据自愈：live 首包到达后，快照里有而服务端没有的条目自动补推回去——
// 服务端 app 曾整只丢失（2026-09 门卫上线未注册，数据全没了），快照是客户端
// 侧的最后防线。墓碑排除已删条目（防复活）。
import { useEffect, useMemo, useRef, useState } from "react";
import { db, type Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import { alignResolvedShape, alignReviewPending, liveActiveIdSet, staleResolvedRow } from "@/lib/review-align";
import { INDEX_QUERY } from "@/features/items/use-resolved-index";
import {
  debounceWriteSnapshot,
  hydrateSnapshot,
  readSnapshot,
  setCloudTombstones,
  tombstones,
  upsertIntoSnapshot,
} from "@/lib/snapshot";
import { useFlags } from "@/lib/state-records";
// 账户数据域裁剪（2026-10-27 collector_92a8c438）：admin 的数据面订阅是全库
// 行级豁免的——主账户会看到成员建的条目（「新账户修改串到主账户」）。视图层
// 统一按「我拥有的 ∪ 发给我的」裁剪，三处订阅 + 快照垫场 + 自愈全覆盖。
import { inAccountScope, scopeItems } from "@/lib/item-scope";
// 垫场行集合并本地在途写（2026-10-30 collector_b78740e3 待阅删备注驻留根治）：
// 条件订阅（#3 已解决）权威帧未达时 resolved/all 垫场走 snapshot state（不经
// keyStore），写操作的乐观补丁无落点（opt-miss）——垫场不动 = UI 无即时反馈。
// overlay 把在途写 merge 进垫场行集（web 路径桥未建、恒空集，原样返回）。
import { localWritesPending, overlayLocalWrites, pinBackgroundQuery } from "@/lib/rt-bridge";
// items 行 tags 脏形态归一（2026-11-08 collector_95e9833c）：web 直连 SDK
// 路径没有桥的 pushData 单点，主数据面（all/resolved/archived 全部出口）
// 在此归一；桌面/Android 走桥已提前归一，这里干净集原引用直过零开销
import { normItemRows } from "@/lib/norm-item";
import { stabilizeItems } from "@/lib/stabilize-rows";
// 只读分享（2026-11-20）：草稿叠在 item-scope 出口，版本号在此驱动重算
import { useReadonlyDraftVersion } from "@/lib/readonly-core";
import { useReconcileMissing } from "./use-reconcile";

// ─── 订阅分工（2026-10-14 用户定案，替换同日首版的单订阅 limit 200 分页）───
// 首版把全库一个订阅 limit 200 起步扩窗——分类视图/已处理分组只显示前 200 条
// 窗口内的子集，用户实锤「分类变少了、已处理也少了」（413 条只见到 200）。
// 定案的正确姿势：**分类（活跃）数据不大，全量加载；已处理才是大头，打开
// （首次展开已处理分组 / 搜索全局化命中）时再获取，且分页拉**：
//   订阅 #1 常驻：where resolved:false 全量（待处理+进行中+未解决归档之外
//                的活跃集——交互核心，条数小）
//   订阅 #2 常驻：where archived:true 全量（归档视图全集，个位数条目）
//   订阅 #3 条件：where resolved:true 首次需要时才激活（useQuery(null) 暂停），
//                limit 分页扩窗（resolvedAt 倒序）——「加载更多」在已处理
//                分组内部；激活后保持（折叠再展开不重订）
// 已处理数据的其他消费面：分类菜单计数折叠期用快照垫场值（近似，展开/搜索
// 即真值）；后台任务（图片回填/COS 迁移/排版）事件触发时 queryOnce 拉全量
// 补齐（见 use-data-backfills / image-outbox），不吃常驻订阅。
const PAGE = 200;
/** 待阅全量窗口（2026-10-27 待阅体系，collector_7cc53735）：Agent 视图
 *  待阅区是用户工作面（resolve 带 AI 备注的条目要「一一查阅」）——不能被
 *  分页窗口截断（存量待阅数百条 > PAGE 200，resolvedAt 倒序下窗口外的
 *  待阅会被漏掉）。zoneActive 激活（Agent 视图常驻）时扩窗到本值；分页
 *  footer（「加载更早的已完成」）继续服务已完成分组的历史浏览。 */
const RESOLVED_FULL = 1000;

/** 按 id 去重（后者覆盖前者）——2026-10-14 订阅分工首版把「归档已解决」
 * 条目在快照写入里合了双份（all ∪ keepResolved 交集），快照逐轮膨胀、
 * 已处理分组重复渲染卡片；读入也过一遍清洗已写脏的存量。 */
const dedupeById = (rows: Item[]): Item[] => {
  const byId = new Map<string, Item>();
  for (const i of rows) byId.set(i.id, i);
  return [...byId.values()];
};

/** 快照数组按 id 单行 upsert（哨兵用）：已有同 id 覆盖、未回头插；无变化
 *  返回原引用（setSnapshot 引用稳定，防哨兵 effect 自激循环）。 */
const upsertRow = (rows: Item[], row: Item): Item[] => {
  const idx = rows.findIndex((i) => i.id === row.id);
  if (idx < 0) return [row, ...rows];
  if (rows[idx] === row) return rows;
  const next = [...rows];
  next[idx] = row;
  return next;
};

export function useItems(opts?: {
  /** 已处理订阅的激活信号（首次展开已处理分组 / 搜索激活时传 true）。 */
  resolvedActive?: boolean;
  /** 归档订阅的激活信号（归档视图打开 / 搜索激活时传 true）——用户原则
   *  「订阅只在必要的时候才进行，没打开没显示就不订阅」（2026-10-14）。 */
  archivedActive?: boolean;
  /** 待阅全量窗口（2026-10-27）：Agent 视图激活（待阅区常驻显示）时传
   *  true——limit 扩到 RESOLVED_FULL，待阅池不被分页窗口截断。 */
  resolvedFull?: boolean;
  /** 搜索激活（2026-11-23 订阅窗口化）：#1 活跃订阅扩到全量窗（搜索语义
   *  = 全库匹配）；非搜索态保持 limit 窗口（只取可见 + 滚动加载）。 */
  searching?: boolean;
  /** 后台空闲预取（2026-12-13 collector_b32af797「空闲时把数据拉过来，搜索
   *  快一点」）：#1 扩到全量窗（与搜索态同形）——首次搜索不再等全量重订阅
   *  的 init 帧。单向：预取后保持全量窗（来回切窗口形状只会制造重订阅
   *  churn）。#2/#3 的预激活由 Main 侧 resolvedActive/archivedActive 接线
   *  带出（同 searching 的接法）。 */
  prefetch?: boolean;
}): {
  items: Item[];
  resolved: Item[];
  archived: Item[];
  stale: boolean;
  /** 首屏加载态：本地无快照且首个数据帧未到（渲染骨架而不是空态）。 */
  firstLoading: boolean;
  /** 已处理分页还有更早的（仅激活后有意义）。 */
  hasMore: boolean;
  /** 已处理分页扩一页窗口（离线不扩——新窗口要等 init）。 */
  loadMore: () => void;
  /** 已处理订阅是否已激活（未激活时 resolved 是快照垫场近似值）。 */
  resolvedReady: boolean;
  /** 订阅级错误（该查询被服务端拒绝；连接本身仍 open）。 */
  error: Error | null;
} {
  // 同步初值 = localStorage 副本（零等待垫场）；挂载后异步取 IDB 主存值
  // 刷新（2026-10-15 快照双层存储：IDB 主写零主线程阻塞，副本低频同步——
  // MCP/同步初值仍读副本）。首帧后几十 ms 的刷新一轮，垫场无缝升级。
  const [snapshot, setSnapshot] = useState(() => dedupeById(readSnapshot()));
  // 墓碑版本信号（2026-11-24 collector_aabb05d4「删除弹了 toast 但卡片一直在，
  // 下次新增才消失」）：墓碑集合只在下方 all/resolved 的 useMemo 里消费，写入
  // 本身（含跨窗 storage 事件——quick 窗删除、本窗 keyStore 无落点的删除）不
  // 改任何 state/订阅 = memo 不重算 = 已删行在垫场里滞留到删除落库的权威帧
  // （WAL 积压时数分钟）。tombstones.ts 的 bustTombCache 统一 dispatch 事件，
  // 这里订阅 bump 版本进 deps，删除的本地乐观在渲染面立即生效。
  const [tombV, setTombV] = useState(0);
  useEffect(() => {
    const bump = () => setTombV((v) => v + 1);
    window.addEventListener("collector:tombstones", bump);
    return () => window.removeEventListener("collector:tombstones", bump);
  }, []);
  const draftV = useReadonlyDraftVersion();
  useEffect(() => {
    void hydrateSnapshot().then((s) => {
      if (!s || s.length === 0) return;
      setSnapshot((prev) => {
        // 同值跳过（副本已是最新——省一轮种子/快照 effect）
        if (prev.length === s.length && prev[0]?.id === s[0]?.id) return prev;
        return dedupeById(s);
      });
    });
  }, []);
  // 快照行写穿透 → 视图 state 同步（2026-12-09 collector_f586df4f「待阅标
  // 已完成又进收集箱」第五次复发）：upsertIntoSnapshot 系（markReviewed 转
  // resolved 形态 / undo 回写 metadata / quick 保存）只写持久层，本 state
  // 是挂载时读入的另一份——不就地吸收的旧副本会按 resolved:false 穿过收集箱
  // 出口（对齐 effect 被写队列暂缓或投影无帧时无人兜）。按 id upsert；同内容
  // 原引用返回防自激。kind 名见 snapshot.ts 广播点。
  useEffect(() => {
    const onUpsert = (e: Event) => {
      const row = (e as CustomEvent<Item>).detail;
      if (!row || typeof row.id !== "string" || typeof row.body !== "string") return;
      setSnapshot((prev) => {
        const idx = prev.findIndex((i) => i.id === row.id);
        if (idx < 0) return [row, ...prev];
        const cur = prev[idx];
        if (
          cur.resolved === row.resolved &&
          cur.resolvedAt === row.resolvedAt &&
          cur.metadata === row.metadata &&
          cur.body === row.body
        )
          return prev;
        const next = [...prev];
        next[idx] = row;
        return next;
      });
    };
    window.addEventListener("collector:snapshot-upsert", onUpsert);
    return () => window.removeEventListener("collector:snapshot-upsert", onUpsert);
  }, []);
  // 激活单向门：首次 true 后保持（折叠再展开/清搜索不回退重订）
  const [resolvedOn, setResolvedOn] = useState(false);
  useEffect(() => {
    if (opts?.resolvedActive) setResolvedOn(true);
  }, [opts?.resolvedActive]);
  const [archivedOn, setArchivedOn] = useState(false);
  useEffect(() => {
    if (opts?.archivedActive) setArchivedOn(true);
  }, [opts?.archivedActive]);
  const [limit, setLimit] = useState(PAGE);
  // 待阅全量窗口（2026-10-27）：resolvedOn 建立后由 resolvedFull 信号扩窗
  //（max 语义：已完成分组 loadMore 已扩更大的窗口不缩回）
  useEffect(() => {
    if (opts?.resolvedFull && resolvedOn) setLimit((n) => Math.max(n, RESOLVED_FULL));
  }, [opts?.resolvedFull, resolvedOn]);

  // ⚠️ boolean where 曾静默 0 行（服务端写入转 1/0、查询直绑 true 不命中）——
  // unified-service instaql whereSql 的 sqlVal 修复 2026-10-14 已上线验证生效
  //（resolved:true → 311 行），前端回归语义正确的布尔形式
  // ⚠️ #1 收窄 + 窗口化（2026-11-23 collector_b1e57fcf 事故 + 用户定案「只获取
  // 可见部分，需要的时候再获取其他的」）：此前 resolved:false 全量（含归档未
  // 解决行）无 limit——items 涨到 ~2.9MB 撞服务端快照护栏 → Rust 数据层订阅
  // 被拒重置死循环 → ws-stuck、WAL 积压无法 drain。两层瘦身：①archived:false
  // （归档未解决行改由快照垫场供给，#2 激活后权威接管——归档语义本就低实时
  // 性）；②limit 窗口（PAGE 起步，loadMore 扩窗——与 #3 共用窗口 state；搜索
  // 态无 limit 全量窗，搜索语义 = 全库匹配）。窗口外老行由快照基底垫场（all
  // 池并入 snapRows），首页可见性由 hasMore 的 #1 满窗分量 + 加载更早按钮保。
  const activeQuery = useMemo(
    () =>
      ({
        items: {
          $: {
            where: { resolved: false, archived: false },
            order: { field: "createdAt", dir: "desc" },
            ...(opts?.searching || opts?.prefetch ? {} : { limit }),
          },
        },
      }) as const,
    [limit, opts?.searching, opts?.prefetch]
  );
  // 归档订阅条件化（2026-10-14 用户原则「没打开没显示就不订阅」）：归档
  // 视图打开/搜索激活才建立；未激活时归档集垫快照（#1 收窄后归档未解决行
  // 也在垫场供给，激活后权威帧接管）。
  const archiveQuery = useMemo(
    () =>
      archivedOn
        ? ({
            // limit 1000 有界窗（2026-11-23 订阅纪律）：归档集无界增长同样会
            // 撞快照护栏；归档视图低频，1000 窗覆盖绝大多数场景，窗口外老
            // 归档行走快照垫场
            items: {
              $: { where: { archived: true }, order: { field: "createdAt", dir: "desc" }, limit: 1000 },
            },
          }) as const
        : null,
    [archivedOn]
  );
  const resolvedQuery = useMemo(
    () =>
      resolvedOn
        ? ({
            items: {
              $: { where: { resolved: true }, order: { field: "resolvedAt", dir: "desc" }, limit },
            },
          }) as const
        : null,
    [resolvedOn, limit]
  );
  // macOS 下行闸门（rt-bridge.pinBackgroundQuery）：主窗收进托盘/最小化期间只有
  // 钉住的订阅照常收帧——到期提醒、「发给我的」到达通知挂在主窗、读这份收件箱
  // 行集，所以它必须钉；其余订阅等主窗重新可见再补拉
  useEffect(() => {
    pinBackgroundQuery("inbox", activeQuery);
  }, [activeQuery]);
  const r1 = db.useQuery(activeQuery);
  const r2 = db.useQuery(archiveQuery);
  const r3 = db.useQuery(resolvedQuery);
  const {ids: cloudDeletions, records: markers, fresh: markersReady} = useFlags("deletions");
  useEffect(() => {
    setCloudTombstones([...cloudDeletions], markers);
  }, [cloudDeletions, markers]);
  const error = r1.error ?? r2.error ?? r3.error;
  const fromCache = r1.fromCache || r2.fromCache || r3.fromCache;
  // 种子基线（多窗口协议 2026-09-27）：离线冷启动（init 未到、rt-cache 未暖）
  // 时把应用快照种进订阅——quick/主窗的未同步写乐观 merge 有基线可落，列表
  // 立即可见（SDK storage 事件跨窗广播 + applyPatch 回调驱动这里的 data 更新）
  useEffect(() => {
    db.seedQuery(activeQuery, { items: scopeItems(snapshot.filter((i) => !i.resolved)) });
    if (archiveQuery)
      db.seedQuery(archiveQuery, { items: scopeItems(snapshot.filter((i) => i.archived)) });
  }, [activeQuery, archiveQuery, snapshot]);
  if (error) console.warn("[realtime]", error);
  const live1 = (r1.data as Record<string, Item[]>)?.items;
  const live2 = (r2.data as Record<string, Item[]>)?.items;
  const live3 = (r3.data as Record<string, Item[]>)?.items;
  // ── 行引用稳定化（2026-11-23 collector_ebbc2836「已完成区块展开时保存卡
  //    爆」根治，web 直连 SDK 路径——桥路径在 rt-bridge pushData 单点已接）：
  //    服务端对带 where/order/limit 的订阅无法 update-d 增量，任何 items 表
  //    写入（保存/router 巡检/别端操作）都整块下发全量 update 帧——JSON 重建
  //    后**所有行换新对象**，内容没变也把全部已挂载卡片的 memo 打穿（实测
  //    真数据 dev 页：已完成展开 983 卡，空转 20s 内 986 次卡片重渲、6×1.3s
  //    级 React long task——保存时刻叠上就是「卡爆」）。按 id 与上一帧比对，
  //    内容等值的行沿用旧引用、整集未变连数组引用保持——下游 all/resolved
  //    memo、卡片 memo、Masonry sameContent 全链恢复引用相等语义。 ──
  const live1s = live1 ? stabilizeItems("q:active", live1) : undefined;
  const live2s = live2 ? stabilizeItems("q:archived", live2) : undefined;
  const live3s = live3 ? stabilizeItems("q:resolved", live3) : undefined;
  // ready 只看 #1（#2 未激活是正常态——归档垫快照；不能挡首页就绪）。
  // ⚠️ 权威帧语义（2026-10-27 collector_06ff371e 本地优先自检实锤）：两套后端
  // 首帧前返回 data:null（InstantDB 形状的 undefined=加载中语义在 SDK 自研化
  // 时丢了，旧写法 !== undefined 恒真）；且本地种子/SWR 缓存帧 fromCache=true
  // 但 data 非空——只看 data 会把种子当就绪。ready = 权威帧（data 非空且非
  // 缓存）：断网冷启动持续 stale（离线快照徽标按设计工作），init 到达置真。
  const ready = r1.data != null && !r1.fromCache;

  // 渲染前本地再排 createdAt desc：跨窗乐观注入的条目（浮层保存经
  // __collectorCrossSave transact）只 merge 进缓存、不参与服务端 query 的
  // order 重排（服务端 diff 回来前 append 在尾部——真机「浮层保存的排到
  // 最下边」），本地排序让最新条目立即归位
  const sorted = (arr: Item[]) =>
    // 账户数据域裁剪（2026-10-27 collector_92a8c438）：admin 订阅拿全库行
    //（权限引擎行级收窄对 admin 豁免），先裁跨账户行再排序（scopeItems 叠只读草稿）
    scopeItems(
      normItemRows(
        [...arr]
          // 脏行过滤（readSnapshot 同口径）：离线队列 update-upsert 可在服务端打出
          // title/body 全 null 的半行（2026-09-29 实锤 id 被截断的幽灵行炸白屏）——
          // body 非 string 的行不进渲染/reconcile（防 null 补推放大污染）
          .filter((i) => typeof i.body === "string")
      )
    )
      // 本地按 createdAt 倒序归位（2026-10-08 用户实锤「语音直存条目先排
      // 最后、AI 整理完才跳第一」：hold/跨窗乐观注入只 merge 进缓存 append
      // 尾部、不参与服务端 query 的 order 重排——注释一直写着要排，实现里
      // 丢了这半句）
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  /** 活跃+归档全集（live 双订阅去重合并；垫场期 = 快照同口径分流——非归档
   * 已解决不进 all（那是 resolved 集的范围），否则搜索 pool/计数把它们与
   * resolved 垫场重复拼接）。#1/#2 全量无 limit，窗口守卫不再需要。 */
  // 垫场基盘（2026-10-30 collector_2d17e9b2 搜索视图转待办后条目丢失）：
  // 快照**全量**行先 overlay 在途写、消费侧再按订阅 where（resolved/archived）
  // 分类——顺序不能反：先滤后 overlay 会让跨集写两头落空（reopen 把行改成
  // resolved:false，「all 垫场 = 快照 !resolved 行」里没有这行、overlay 无 id
  // 不 append；「resolved 垫场」里它又被终滤剔掉）= 条目从搜索/待办全部视图
  // 蒸发直到权威帧到达（真机实锤：垫场窗口内撤销已完成 + 转待办，条目消失
  // 数秒）。基盘职责 = 墓碑滤除 + 脏行滤除 + 账户域裁剪 + overlay + createdAt
  // 排序（sorted 一体），三处垫场各自分流；每次调用重算——量级 1-2k 行 O(n)
  // 可忽略，且与各 memo 的重算节奏同拍（写后 keyStore bump → live 引用变 →
  // memo 重算 → overlay 读到最新在途）。
  const snapBase = () => sorted(overlayLocalWrites("items", snapshot.filter((i) => !tombstones().has(i.id))));
  // 已解决权威 id 集（INDEX_QUERY 全量投影；声明提前到 all 之前——垫场剔除
  // 与下方待阅态对齐 effect 共用同一条订阅，同键引用计数零新增订阅）。
  const rIdx = db.useQuery(INDEX_QUERY);
  // ── 「已完成旧副本不进活跃池」即时兜底（2026-12-07 collector_d431e38c
  //    第三次报「标记为已完成后又进了进行中」）──：跨端（MCP agent / 别端
  //    App）resolve 时本端 #1（where resolved:false）只收 removed，快照里的
  //    旧形态行（resolved:false + metadata.claimedBy）会继续作为陈旧基底供给
  //    all——claimedOf 不查 resolved，旧副本就挂在进行中列/收集箱，而同 id
  //    的权威行在待阅（#3 窗口）里，呈「标记完成 → 又进进行中」。快照形态
  //    收敛（下方对齐 effect）受写队列 blocked 暂缓与帧滞后影响，等不及；
  //    视图层先即时兜底：投影已证明该 id 在服务端是 resolved，本端绝不再以
  //    未解决形态渲染它。
  //    剔除条件还要求「#1 行集里没有该 id」——本端 reopen 的乐观行会留在 #1
  //    （乐观 merge 不按 where 移除），此时投影可能仍是旧帧，不能把刚 reopen
  //    的条目藏掉；跨端 resolve 时 #1 已 removed，恰好命中剔除。
  //    只吃权威帧（fromCache 帧是旧窗口，reopen 后可能仍记 resolved）。
  const resolvedProjIds = useMemo(() => {
    if (rIdx.data == null || rIdx.fromCache) return null;
    const rows =
      (rIdx.data as { items?: { id?: unknown; archived?: unknown }[] }).items ?? [];
    const s = new Set<string>();
    for (const r of rows) if (r && typeof r.id === "string") s.add(r.id);
    return s;
    // rIdx.data 帧内字段引用随订阅帧变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rIdx.data, rIdx.fromCache]);
  const all = useMemo(() => {
    // 墓碑行不进渲染池（2026-10-28 collector_439efb02 桥垫场幽灵根治）：
    // Android 桥的 live 数据来自 rtstore 持久缓存，断连/僵尸连接期间垫场
    // 里的已删行（跨端删的——云端墓碑）会反复上屏（「工作」分类回魂的
    // 显示面）——数据出口统一滤，live 权威帧本就不含已删行，垫场同口径
    const dead = tombstones();
    // 快照旧形态行剔除（见上方 resolvedProjIds 注释）：投影证明已 resolved、
    // 且 #1 已无该 id（跨端 resolve 的 removed；本端 reopen 乐观行仍在 #1，
    // 不剔）——旧副本不再供给进行中列/收集箱。
    // ⚠️ 只算「仍以未解决形态存活的真行」（2026-12-08 collector_6453e22f 实锤
    // 「待阅点已完成→旧副本进收集箱」）：桥接 #1（rtstore 持久缓存）对跨端
    // resolve 是**就地转 resolved:true 而不按 where 移除**——转形态行不是
    // 「本端 reopen 乐观行」的保护对象；旧口径整集计入把它误当保护，剔除在
    // 桥接端（桌面/Android）恒不触发，快照旧副本（resolved:false）畅通过
    // 瀑布流出口的 !resolved 放行（对齐根修受写队列 blocked 暂缓时同样缺席
    // ——patchSnapshotMeta 只 merge metadata 不动 resolved，markReviewed 后
    // 快照行仍 resolved:false）。转形态行（resolved:true）不计入后：快照旧
    // 副本被剔、live 转形态行经 byId 覆盖供给已完成分组——两全。reopen 乐观
    // 行（resolved:false in #1）照常计入，守门语义不变。
    // ⚠️ 只认 body 为 string 的真行（2026-12-09 collector_f586df4f 第五次
    // 复发实锤污染链）：applyLocalPatch 对「任何行集都没有」的 update 会
    // append 半行（metadata-only → 无 body）进 #1——半行被整集计入 = 守门
    // 恒失效，见 review-align.liveActiveIdSet 头注释。
    const liveActiveIds = liveActiveIdSet(live1s ?? []);
    const snapRows = snapBase().filter(
      (i) => !i.resolved && !staleResolvedRow(i.id, resolvedProjIds, liveActiveIds)
    );
    // 空基线不能顶掉本地快照（2026-10-27 collector_44373477「一进来先是
    // 空白」）：SDK 在 init 未到的 1.5s 窗后种一条**空基线**（fromCache=true,
    // items: []），若此时无条件切到 live，本地明明有数据界面却空了——弱网/
    // 换号后首帧白的根因之一（另一条是早间的切号清场，已改隔离）。非权威帧
    // + live 空行集 + 快照有货 → 继续垫快照；权威 init（fromCache=false）到达
    // 立即整块接管，服务端真删空的场景由权威帧体现。
    const liveEmpty = (live1s?.length ?? 0) === 0 && (live2s?.length ?? 0) === 0;
    if (!ready || (fromCache && liveEmpty && snapRows.length > 0)) return snapRows;
    const byId = new Map<string, Item>();
    // #1 窗口化后的池分层（2026-11-23）：快照全量行做**陈旧基底**（窗口外
    // 老行、归档行、计数/分类浏览的近似供给），live 窗口行做**新鲜层**同 id
    // 覆盖——「all 全集」语义不因 #1 瘦身回退（搜索态 #1 全量窗 = 整池新鲜）。
    // 快照由写路径防抖落盘持续自新（窗口内行写后回流快照）。
    for (const i of snapRows) byId.set(i.id, i);
    for (const i of [...(live1s ?? []), ...(live2s ?? [])])
      if (!dead.has(i.id)) byId.set(i.id, i);
    return sorted([...byId.values()]);
    // live1s/live2s 是 data 内字段，引用随订阅帧变化；tombV = 墓碑版本（删除
    // 的本地乐观跨窗/无落点场景也要立即重算，见上 tombV 声明处注释）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fromCache, live1s, live2s, snapshot, draftV, tombV, resolvedProjIds]);
  const home = all.filter((i) => !i.archived);
  // ── 本端 resolve 哨兵（2026-10-28 新账户死锁根治）──
  // 死锁链：新账户唯一条目 resolve → #1 removed（待处理空）→ resolved 池=0
  //（乐观补集退场、垫场快照从未持有 resolved 形态——ack 常先于 800ms 防抖
  // 落盘且防抖 lastItems 被 ack 帧覆盖、#3 未激活）→ Main 的 EmptyState 整页
  // 分支（items 空 && resolvedFiltered 空）把整个列表结构连同 ResolvedSection
  // 一起换掉 → 没有入口点开已完成 → #3 永不激活 → 永久死锁（老账户不中：
  // 历史快照垫场/带 aiNote 的待阅行早回灌过 zoneActive）。
  // 判据 = **#1 行集里出现 resolved:true 形态**：乐观 merge 不按订阅 where
  // 移除（本地 patch 后行留在 #1 行集），而服务端增量分发对 #1
  //（where resolved:false）只会 removed 不会 put 该形态——它是「本端刚
  // resolve」的独有信号，天然覆盖全部写点（卡片/编辑弹窗/多选/Q&A/未来的
  // 新入口），跨端 resolve 不触发（本端 #1 只收 removed）。
  // 两个动作：①行就地转 resolved 形态写穿透快照（垫场立即接住 + reload 后
  // 兜底——快照层从此持有 resolved 形态）；②激活 #3（权威帧接管）。
  const resolveSeededRef = useRef<Set<string>>(new Set());
  const optimisticResolved = all.filter((i) => i.resolved);
  useEffect(() => {
    const fresh = optimisticResolved.filter((i) => !resolveSeededRef.current.has(i.id));
    for (const i of fresh) resolveSeededRef.current.add(i.id);
    // reopen 撤销反向清：#1 里 resolved:false 的行不得以 resolved 形态残留在
    // 快照垫场（会话内 snapshot state 不回灌，残留 = 已完成分组显示已撤销
    // 条目直到 reload）；写入层由防抖快照的 all 覆盖序自愈，state 层就地摘。
    // ⚠️ 只对 !resolved 的 #1 行摘（乐观 resolve 行以 resolved:true 在 #1，
    // 不能摘——那是本哨兵刚种下的）
    const liveOpenIds = new Set(all.filter((i) => !i.resolved).map((i) => i.id));
    setSnapshot((prev) => {
      let next = prev;
      for (const i of fresh) next = upsertRow(next, i);
      const cleaned = next.filter((i) => !(i.resolved && liveOpenIds.has(i.id)));
      return cleaned.length === next.length ? next : cleaned;
    });
    if (fresh.length === 0) return;
    for (const i of fresh) upsertIntoSnapshot(i);
    setResolvedOn(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optimisticResolved, all]);
  // 已处理：激活前用快照垫场（离线/折叠期——分类菜单计数与全局搜索的近似
  // 值）；激活后**权威帧**（fromCache=false 的 init）到达才切 live3s 分页窗口
  // （resolvedAt 倒序，服务端排好的顺序本地不动）——SWR 中间态（缓存帧/
  // 1.5s 空基线 seedEmpty）继续垫快照，防「快照 → 空基线闪没 → init」三连跳
  const resolved = useMemo(() => {
    const rows = scopeItems(
      // live3s 直排路径补 tags 归一（snapBase 垫场路径已在 sorted 内归一）——
      // web 直连 SDK 无桥单点，2026-11-08 collector_95e9833c
      (resolvedOn && !r3.fromCache && r3.data !== null
        ? normItemRows(live3s ?? [])
        : // 垫场走全量基盘再按 resolved 分流（见 snapBase 注释——overlay 先于
          // 分类，跨集写不落空；2026-10-30 collector_b78740e3 的 overlay 语义
          // 并入基盘，对已解决条目的写在垫场期照常即时生效）
          snapBase().filter((i) => i.resolved && !i.archived)
      ).filter((i) => !tombstones().has(i.id))
    );
    // 本会话乐观 resolve 补集（2026-10-14 实锤「打勾后已处理分组要等一会儿」）：
    // #3 是条件订阅（展开已处理才激活），激活前 resolve 的乐观补丁无处 merge、
    // 垫场快照又是会话初值——刚 resolve 的条目三处都拿不到，要等权威 init 帧。
    // 但乐观 merge 不按 where 移除：该行还留在 #1/#2 行集里（resolved:true）——
    // 从活跃集 all 补进来，展开分组立即可见；权威帧到达后服务端按订阅 where
    // 分发（#1 移除/#3 put），补集自然退场由 live3s 接管，无重叠窗口。
    const byId = new Map<string, Item>();
    for (const i of rows) byId.set(i.id, i);
    for (const i of all) if (i.resolved) byId.set(i.id, i);
    return [...byId.values()]
      // live3s 里 reopen 的乐观残留（resolved:false 行仍在 #3 lastData）一并滤掉
      .filter((i) => typeof i.body === "string" && !i.archived && i.resolved)
      .sort((a, b) => (b.resolvedAt ?? b.createdAt ?? 0) - (a.resolvedAt ?? a.createdAt ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedOn, r3.data, r3.fromCache, live3s, snapshot, all, draftV, tombV]);

  // ── 快照待阅态对齐（2026-11-15 collector_f4d36232「老条目重启后冒回待阅」，缺
  //    口链路见 lib/review-align.ts 头注释）──：挂计数侧的全量投影订阅
  //    （INDEX_QUERY 同键复用 Main 的 useResolvedIndex 那条服务端订阅——桥/SDK
  //    按查询键引用计数，零新增订阅），帧权威（非 fromCache）后把快照行的
  //    reviewedAt 态对齐服务端真值（只动有 aiNote 的未归档已解决行）。常驻对齐
  //    不烧 ref：跨端增量（agent 补新备注清 reviewedAt 重新待阅）同样回流；
  //    幂等——修复后引用稳定自停，快照写入 effect（deps 含 snapshot）自然落盘。
  //    drop 方向守门（2026-11-25 collector_0b08897c）：本地写队列在途
  //    （localWritesPending——WAL 补发/升级重启滞回窗口）时不清本地已阅——
  //    markReviewed 先落 WAL 再补发，服务端真值滞后 ≠ 用户没读过；队列清空
  //    后的下一个权威帧自然补上 drop 语义。
  //    形态对齐扩展（2026-11-28 collector_8f13d40d「条目既在收集箱又在待阅、
  //    待阅+进行中双份」）：同一条权威投影帧把快照 resolved:false 旧形态行
  //    （跨端 resolve 时本端 #1 只收 removed、快照永不吸收的滞留行）就地转
  //    resolved 形态——all 垫场陈旧基底不再供给同 id 双份行（收集箱/进行中
  //    列命中旧副本、待阅命中 #3 权威行）。对齐语义/守门见 review-align.ts
  //    的 alignResolvedShape。
  //    订阅声明已上移到 all 之前（resolvedProjIds 垫场剔除共用同一条 rIdx）。
  // blocked 补跑（2026-12-07 collector_7ca64a53「待阅标记完成→跳回进行中」）：
  // 写队列在途（localWritesPending）时 shape 对齐/drop 对齐整段暂缓是守门
  // 设计（防洗在途写），但暂缓后本 effect 的 deps（帧/快照）在滞留窗口内
  // 都不再变化——队列清空后若没有新增量帧就永不重触发，被挡下的对齐
  // （快照旧形态行收敛）永久丢失。补跑：blocked 时记 missed，队列归零
  // 事件（db.onQueueChange——仅桥接路径存在；web 无桥恒不 blocked，防御
  // 可选访问）bump tick 重入本 effect，用最后一帧把对齐补上。
  const [alignKick, setAlignKick] = useState(0);
  const alignMissedRef = useRef(false);
  useEffect(() => {
    const withQueue = db as unknown as {
      /** 第二参 = items 待发条数（遥测写滞留不阻塞条目对齐，2026-12-09
       *  collector_f586df4f——见 rt-bridge.localWritesPending 注释）。 */
      onQueueChange?: (cb: (n: number, items: number) => void) => () => void;
    };
    if (!withQueue.onQueueChange) return;
    return withQueue.onQueueChange((_n, items) => {
      if (items === 0 && alignMissedRef.current) setAlignKick((t) => t + 1);
    });
  }, []);
  useEffect(() => {
    if (rIdx.data == null || rIdx.fromCache) return;
    const projRows = (
      rIdx.data as {
        items?: { id: string; archived?: boolean | null; metadata?: Record<string, unknown> | null }[];
      }
    ).items;
    if (!Array.isArray(projRows)) return;
    const projMeta = new Map(
      projRows.filter((r) => r && !r.archived).map((r) => [r.id, r.metadata ?? {}]),
    );
    const blocked = localWritesPending();
    // missed 标记：blocked 跳过（可能挡下 shape/drop 对齐）时记上等队列清空
    // 补跑；非 blocked 跑完即清（对齐已尽力，无论有无修复行）。
    // 首次暂缓留痕（2026-12-09 collector_f586df4f：第五次复发的现场里这条
    // 从没出现过，导致「对齐从未跑」不可见）：每轮暂缓只在入口记一次。
    if (blocked && !alignMissedRef.current)
      logDiag("review-sync", "写队列有 items 在途，条目形态对齐本轮暂缓（队列清空后自动补跑）", "info");
    alignMissedRef.current = blocked;
    const { next: aligned, fixed } = alignReviewPending(snapshot, projMeta, {
      dropBlocked: blocked,
    });
    // 形态对齐用未滤归档的全集（归档+已解决的旧副本同样要转出收集箱垫场）
    const projAll = new Map(
      projRows.filter((r) => r && typeof r.id === "string").map((r) => [r.id, r]),
    );
    const { next, fixed: shapeFixed } = alignResolvedShape(aligned, projAll, { blocked });
    if (fixed.length === 0 && shapeFixed.length === 0) return;
    const added = fixed.filter((f) => f.dir === "add").length;
    logDiag(
      "review-sync",
      `快照待阅态按服务端对齐：补 reviewedAt ${added} 条、清陈旧 ${fixed.length - added} 条（${fixed
        .slice(0, 3)
        .map((f) => f.id)
        .join("、")}${fixed.length > 3 ? " 等" : ""}）——修复「重启后老条目冒回待阅」的陈旧快照行` +
        (shapeFixed.length > 0
          ? `；跨端 resolve 形态收敛 ${shapeFixed.length} 条（${shapeFixed
              .slice(0, 3)
              .join("、")}${shapeFixed.length > 3 ? " 等" : ""}）——修复「同 id 双份行」的快照旧形态滞留`
          : ""),
    );
    setSnapshot(next);
  }, [rIdx.data, rIdx.fromCache, snapshot, alignKick]);

  // 快照持久化：写入集 = 活跃+归档（live 全量）+ 已处理（激活窗口 ∪ 旧快照
  // 已处理存量——未激活/窗口外不能把已处理历史写薄，离线垫场靠它保全量近似）。
  // live3s 只取权威帧（fromCache=false）——SWR 缓存帧是旧窗口，混入会把
  // 快照里新近 resolve 的条目回写成旧值。
  // 门 = live1s 有帧（种子帧也算——离线创建经乐观 merge 进种子后照样防抖落盘
  // 快照，保住 kill 前的冗余副本）；不设 ready（权威帧）门——那是 stale 徽标
  // /reconcile 的口径，落盘跟着数据走。⚠️ 只看 live1s：#2 是条件订阅（纯首页
  // 会话 archivedOn 恒 false，live2s 恒 undefined）——旧守卫 `!live1s || !live2s`
  // 在 2026-10-14 订阅分工后漏改，纯首页会话快照一次不写，重启垫场只剩上个
  // 激活过 #2 的会话的旧数据（用户实锤「重启后要等一会儿数据才齐、像没持久
  // 化」）。首页可见集 = live1s 未解决全量（含归档未解决），live2s 缺席的归档
  // 已解决由下方写入集的旧快照存量支兜底——写不薄
  useEffect(() => {
    if (!live1s) return;
    // 写入序 = 新鲜度序（后者覆盖前者）：旧快照已处理存量（未激活窗口外的
    // 保全量）→ live 活跃+归档（新值）→ live3s 激活窗口（最新）。**与归档
    // 已解决有交集**，按 id 去重否则快照逐轮膨胀（2026-10-14 首版实锤）
    const byId = new Map<string, Item>();
    // 存量保留扩归档（2026-10-14 #2 条件化）：未激活时归档已解决不在 all，
    // 快照不能写薄（离线垫场靠它）；激活后 all/live2s 已含，Map 后写覆盖保新。
    // ⚠️ 墓碑行不保留（2026-10-28 collector_439efb02）：已删条目（含跨端删
    // 的——云端墓碑）留在快照 = 下次 reconcile 又被当「服务端丢数据」补推
    // 复活（archived 行曾靠这条无条件保留，跨端删不掉的死循环主链）
    const deadTomb = tombstones();
    for (const i of snapshot)
      if (
        (i.resolved || i.archived) &&
        typeof i.body === "string" &&
        inAccountScope(i) &&
        !deadTomb.has(i.id)
      )
        byId.set(i.id, i);
    for (const i of all) byId.set(i.id, i);
    if (resolvedOn && !r3.fromCache) for (const i of live3s ?? []) byId.set(i.id, i);
    debounceWriteSnapshot([...byId.values()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, live1s, live2s, live3s, r3.fromCache, all, snapshot, tombV]);

  // reconcile 自愈已抽至 ./use-reconcile.ts（2026-11-23 行数守卫拆分，逻辑
  // 零变化；满窗守卫口径见该文件头注释）
  useReconcileMissing({
    ready: ready && markersReady,
    fromCache,
    live1s,
    live2s,
    live3s,
    resolvedOn,
    r3FromCache: r3.fromCache,
    archivedOn,
    r2FromCache: r2.fromCache,
    limit,
    // 全量窗信号（搜索态或空闲预取后 #1 无 limit——missing 可判，见该文件
    // 满窗守卫注释）
    searching: opts?.searching || opts?.prefetch,
    snapshot,
  });

  // 截断判定：服务端返回行数 ≥ 当前 limit = 大概率还有更早的（恰好相等是
  // 误报，多点一次后自纠）；离线/垫场/未激活/SWR 缓存帧期不提供（扩窗数据
  // 要等 init 权威帧）。#1 满窗分量（2026-11-23 窗口化）：首页活跃条目超出
  // 窗口时同样可加载更早（searching/prefetch 全量窗恒 false——limit 已无
  // 约束力，按钮不出现）
  const hasMore =
    (!opts?.searching &&
      !opts?.prefetch &&
      !r1.fromCache &&
      (live1s?.length ?? 0) >= limit) ||
    (resolvedOn && !r3.fromCache && (live3s?.length ?? 0) >= limit);
  const loadMore = () => {
    // 离线不扩窗：新窗口数据要等 init（扩了也拿不到，反而触发空基线垫场闪空）
    if (db.getStatus() !== "open") return;
    setLimit((n) => n + PAGE);
  };
  return {
    // 待处理（2026-09-27 已解决语义：与归档正交——归档=暂时不想看；已解决=
    // 明确完成，首页底部「已处理」分组按解决时间倒序）
    items: home.filter((i) => !i.resolved),
    resolved,
    // 归档视图（logo 点开）。#2 激活后 all 已含 live2s 全量；未激活垫快照归档
    //（归档未解决本就在 #1，快照补的只是归档已解决——垫场近似）
    archived: archivedOn
      ? all.filter((i) => i.archived)
      : dedupeById([
          ...all.filter((i) => i.archived),
          // 垫场快照同裁（all 已由 sorted 裁剪；墓碑行同滤——断连垫场不显示
          // 已删幽灵）。走全量基盘再按 archived 分流（见 snapBase 注释——
          // 归档翻转的跨集写在途即生效；归档已解决行不进 all 垫场，从这里补）
          ...snapBase().filter((i) => i.archived),
        ]),
    stale: !ready && snapshot.length > 0,
    // 首屏无本地数据的加载态（2026-10-27 collector_44373477）：本地一行都
    // 没有（快照空 + live 空）且还没有**权威**帧时，界面要表达「正在载入本
    // 账号的数据」，而不是落空态（空态会被读成「这个账号没有数据」）。
    // 权威 init 说空（fromCache=false）即让位空态；弱网期的空基线
    //（fromCache=true）不算数——否则 1.5s 后又回到「一进来空白」。
    firstLoading: all.length === 0 && (!ready || r1.fromCache),
    hasMore,
    loadMore,
    resolvedReady: resolvedOn && r3.data !== null && !r3.fromCache,
    // 订阅级错误（2026-11-24 collector_f095002a）：桌面桥接路径来自 Rust
    // rt-sub-error（连接保持 open，仅该查询失败）；web 直连 SDK 路径来自其
    // per-sub errCbs。#1 失败且无本地数据时，消费端据此显示「该查询拉取
    // 失败」而不是空态（空态会被读成「这个账号没有数据」）。
    error,
  };
}

// 同步状态 hook 已抽至 ./use-sync-status.ts（2026-11-23 行数守卫拆分），
// 此处 re-export 保持既有 import 路径兼容
export { useSyncStatus } from "./use-sync-status";
