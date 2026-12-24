// ─── 删除墓碑·纯本地层（2026-11-18 collector_e6e9c621 拆出）───
// 「本端已删条目 id」的存储与读取：localStorage collector:deletions（本地
// 墓碑，FIFO 500）∪ 会话内存兜底 ∪ 云端 settings 行 deletions 喂入的集合。
// 零 db 依赖——rt-bridge 的数据出口（pushData）从这里读，把墓碑滤除下沉到
// **数据层**（此前只在 use-items 视图出口滤，订阅重建的全量帧带着服务端滞留
// 行整块覆盖 keyStore 时行会回魂——「删了又回来」的桌面实锤，见 pushData
// 注释）。云端墓碑的**广播写**（settings 行 transact）与 IDB 跨会话副本留在
// snapshot.ts（那里有 db），本模块只管集合状态与本地持久化。
import { localRows } from "./local-rows";
import { logDiag } from "@/lib/diag";

const TOMB_KEY = "collector:deletions";
const disk = localRows<string>(TOMB_KEY, id => id);

/** 云端墓碑缓存（settings deletions 行的镜像）；fed = 首帧是否已到。 */
let cloudTomb = new Set<string>();
let cloudFed = false;

// ── 读缓存（2026-11-05 collector_0dd47838 真机卡顿实锤）──
// 一次 quick 保存流程渲染管道调 tombstones() 22,920 次——每次 getItem+
// JSON.parse 全量墓碑 + new Set 实测 ~940ms 主线程尖刺。读侧缓存，写/喂入
// 点失效；跨窗写（桌面多 WebView 的 storage 事件）一并失效兜底。调用方全部
// 只读 .has()，共享同一 Set 引用安全。
// 失效即广播（2026-11-24 collector_aabb05d4「删除后卡片滞留直到下次写」）：
// 墓碑只在 useMemo 渲染层消费（use-items 的 all/resolved 滤除、pushData 滤除
// ），集合变化本身不触发任何 React 重算——跨窗删除（quick 清空=删）后主窗
// 只 bust 了缓存、没有重渲信号 = 垫场里的已删行一直挂着，直到删除落库的
// 权威帧（WAL 积压时数分钟）。bust 点统一 dispatch 事件，渲染层订阅 bump。
const TOMB_EVENT = "collector:tombstones";
let tombCache: Set<string> | null = null;
/** 失效读缓存并广播（tombV 消费面重算的信号）。组合层（snapshot.ts 的
 *  IDB hydrate 回填 LS 后）也走这里，别硬编码事件名。 */
export function bustTombCache(reset = true): void {
  if (reset) disk.reset();
  tombCache = null;
  try {
    window.dispatchEvent(new Event(TOMB_EVENT));
  } catch {
    /* SSR/无 window 环境静默 */
  }
}
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key?.startsWith(TOMB_KEY) || e.key === null) bustTombCache();
  });

// ── 会话内存兜底（2026-11-28 collector_04b5f4aa「删除通知后回魂、得删两遍」
//    根治的内存层）──：Android WebView 的 LS 配额是全 origin 总量共享（快照
//    常贴上限、删除路径先写回收站大值），setItem 抛 QuotaExceededError 的
//    窗口真实存在——墓碑一旦没落盘，pushData/snapBase 的滤除无碑可查，WAL
//    在途窗口内订阅重建的种子帧把已删行带回 keyStore = UI 回魂。本会话内
//    墓碑至少活在内存里（写失败也记，跨会话由 snapshot.ts 的 IDB 副本恢复）。
let memTomb = new Set<string>();

/** 墓碑全集（本地 LS ∪ 会话内存 ∪ 云端）——reconcile 排除表 / 数据出口滤除
 *  的统一口径。 */
export function tombstones(): Set<string> {
  if (tombCache) return tombCache;
  let out: Set<string>;
  try {
    const local = [...disk.all().keys()];
    out =
      memTomb.size === 0 && cloudTomb.size === 0
        ? new Set(local)
        : new Set([...local, ...memTomb, ...cloudTomb]);
  } catch {
    out = new Set([...memTomb, ...cloudTomb]);
  }
  tombCache = out;
  return out;
}

/** 本地墓碑写入（去重保鲜度：重复删除同 id 不占多槽——FIFO 500 有效容量
 *  不被虚耗）。云端广播由 snapshot.ts 的 recordDeletions 组合层负责。
 *  等值跳过（collector_aabb05d4 修复续）：写入未改变集合（重复删同 id）时
 *  不 bust 不广播——bust 会 dispatch 事件驱动渲染面重算，等值场景刷事件
 *  会和 useSetting 的订阅引用合成环（Maximum update depth）。
 *  ⚠️ 写失败必须可见 + 内存兜底（2026-11-28 回魂根治）——墓碑下沉 pushData
 *  后它就是数据层全部防线，「只影响 reconcile 极端场景」的旧判断已失效。 */
export function recordLocalTombstones(ids: string[]): void {
  if (ids.length === 0) return;
  try {
    const old = disk.all();
    if (ids.every(id=>old.has(id))) return;
    for (const id of ids) if (!old.has(id)) disk.put(id);
    for (const id of ids) memTomb.add(id);
  } catch {
    // LS 配额满/坏态：本会话走内存兜底（memTomb），跨会话由 IDB 副本恢复
    // （snapshot.ts 的墓碑镜像）——deviceLog 留痕，这个窗口不再是静默黑洞。
    for (const id of ids) memTomb.add(id);
    logDiag(
      "tomb-ls-fail",
      `本地墓碑 LS 写入失败（配额满/存储坏态），本会话内存兜底：${ids.join(",").slice(0, 160)}`,
      "warn"
    );
  }
  bustTombCache(false);
}

/** 本地墓碑摘除（回收站恢复路径：条目重新合法存在，别让排除表拦它）。
 *  摘不存在的 id（LS 与 memTomb 都没变）不广播；任一层变了都要 bust。 */
export function removeLocalTombstone(target: string | Set<string>): void {
  const ids = typeof target === "string" ? new Set([target]) : target;
  let hadMem = false;
  for (const id of ids) if (memTomb.delete(id)) hadMem = true;
  let lsChanged = false;
  try {
    const all = disk.all();
    for (const id of ids) if (all.has(id)) { disk.remove(id); lsChanged = true; }
  } catch {}
  if (hadMem || lsChanged) bustTombCache(false);
}

/** 云端墓碑帧喂入（settings deletions 行到达时重建集合）。等值跳过：帧重发
 *  （settings 全表常驻订阅的整块 update 帧）集合未变时不 bust 不广播——
 *  useSetting 的 effect 每帧都跑，无值等检查会与 tombV 的重渲合成死环。 */
export function feedCloudTombstones(ids: string[]): void {
  const next = new Set(Array.isArray(ids) ? ids.filter((x) => typeof x === "string") : []);
  if (next.size === cloudTomb.size && [...next].every((x) => cloudTomb.has(x))) return;
  cloudTomb = next;
  bustTombCache(false);
}

/** 云端墓碑首帧是否已到（snapshot.ts 的 fed-前暂存逻辑用）。 */
export function isCloudFed(): boolean {
  return cloudFed;
}
export function markCloudFed(): void {
  cloudFed = true;
}
/** 云端集合只读（组合层判定/合并用）。 */
export function cloudTombstones(): Set<string> {
  return cloudTomb;
}
