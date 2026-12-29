import type { Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import { isDesktop } from "@/lib/platform";
import { currentScopeTag, sessionScopeSwitched } from "@/lib/account-scope";
import { inAccountScope } from "@/lib/item-scope";
import { payloadRowSig } from "@unified-service/realtime/rt-cache";
import { lsQuotaFused } from "@/lib/snapshot-trim";
import { createDeferredPersist } from "@/lib/snapshot-persist";

/**
 * 本地优先快照（读路径）：live query 数据落本地一份，启动/离线时先渲染
 * 快照——断网打开 app 列表不再空白，live query 首包到达后自然覆盖。
 *
 * 三层存储（2026-11-22 collector_ed2b4233 桌面重构后）：
 * - **IDB 主写**（全平台）：异步 + 结构化克隆（零 JSON.stringify、零
 *   localStorage 同步磁盘写——几百条 ≈1MB 的序列化是数据变化后 ~800ms
 *   的 long task 尖刺，WebView 上 100-300ms 卡一次操作的用户实锤「卡片
 *   半天才变化」的帮凶）；
 * - **桌面（Tauri）= 快照文件**：`~/.config/collector/snapshot.json`（Rust
 *   原子写）——全库大值彻底离开 localStorage。此前 LS 副本在 WKWebView
 *   上是 5MB 配额里的绝对大头，低频全量重写让 SQLite 文件 + WAL 物理膨
 *   胀后写通道整体失效（deviceLog 实锤：值不超限也 QuotaExceededError、
 *   removeItem 自愈无效——删除只标记不回收页）。MCP 跨进程读（
 *   desktop-local.ts）随之改读文件（Node 读 JSON 比读 LS SQLite 简单可
 *   靠：无 UTF-16 编码/多 origin 扫描/锁竞争）。写者唯一 = 主窗（hidden
 *   + 120s 兜底）；quick/浮层窗不写（它们的召回走 IDB/内存合并层）。
 * - **web 浏览器 / Android = localStorage 低频副本**（唯一持久层形态）：
 *   visibilitychange hidden + 120s 兜底 + 瘦身穿件（snapshot-trim，超预
 *   算截最新条目再写）。
 * 读：readSnapshot() 同步初值（桌面 = 文件层内存镜像 / 其余 = LS 副本）→
 * hydrateSnapshot() 异步取 IDB 新值。
 *
 * 尽力而为：quota 超限/序列化失败/IDB 不可用（隐私模式）静默回落——快照
 * 是缓存不是真相源，真相在服务端 + outbox。
 */
const KEY = "collector:items-snapshot";

// ── IDB 主存键按数据域分键（2026-10-27 collector_3bc70d53「切账户不要清空本地
//    数据，要做隔离」+ 2026-10-28 多租户「团队 = 平台 app」）──：切号/切团队都
//    不清库，每个数据域一份主存（`items-snapshot@<appId>/<uid>`），切回去还在、
//    互不相见；未登录/浮层沿用旧键名（旧版本升级首启由 account-scope 一次性
//    迁移到分键）。tag 口径唯一出处 = account-scope.currentScopeTag（零依赖
//    模块，不拉 platform-auth 环）。
function idbKey(): string {
  const tag = currentScopeTag();
  return tag ? `items-snapshot@${tag}` : "items-snapshot";
}

// ── IDB mini wrapper（db「collector」/ kv store）──：拆至 `@/lib/idb-kv`
//    （2026-11-28 墓碑持久化拆分时抽出共用连接，本文件仅保留快照域用法）──
import { persistRows, readRows, snapshotDelta } from "./snapshot-rows";
import { localRows } from "./local-rows";
const backup = localRows<Item>(KEY, r=>r.id);
function writeBackup(items:Item[]) {
  if (lsQuotaFused()) return;
  try {
    const ordered = [...items].sort((a,b)=>(b.createdAt??0)-(a.createdAt??0)).slice(0,400);
    const {changed,removed} = snapshotDelta(backup.all(),ordered);
    for (const id of removed) backup.remove(id);
    for (const row of changed) backup.put(row);
    bustLsSnapCache();
  } catch {
    // 空间不足仍保留 IDB 完整数据，避免在每次保存时重复编码全量。
    bustLsSnapCache();
  }
}

function validItems(arr: unknown): Item[] {
  if (!Array.isArray(arr)) return [];
  return (arr as Item[]).filter(
    (i) => i && typeof i.id === "string" && typeof i.body === "string"
  );
}

// ── 桌面快照文件层（2026-11-22 collector_ed2b4233「不该放 localStorage 的
//    就不要放」重构）──：抽至 @/lib/snapshot-file（守 550 行守卫线）——
// 模块加载读 `snapshot.json` 喂内存镜像 + 清 LS 旧快照键（配额自愈）+ 唯一
// 写通道；tag 域校验与设计动机见该文件头注释。
import { fileSnapshot, setFileSnapshot, writeSnapshotFile } from "@/lib/snapshot-file";

// ── readSnapshot 读缓存（2026-11-06 collector_e1808196 分类页保存卡顿）──
// 全库几千条的 JSON.parse 每次调用 5-20ms（真机更慢）；keepForeignRows（快照
// 镜像 1s 节流的 leading+trailing 各一次）/防降级守卫/删除路径都读它，保存
// 链路里串成一排主线程尖刺。与 tombstones 读缓存同款：模块级缓存 + 写点
// 失效（trySetLs 是 KEY 的唯一 setItem 通道，含失败自愈 removeItem 分支）
// + 跨窗 storage 事件兜底。调用方全部只读消费（find/filter/map/length，
// 逐一核对过），共享同一数组引用安全。
let lsSnapCache: Item[] | null = null;
function bustLsSnapCache(): void {
  lsSnapCache = null;
}
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key?.startsWith(KEY) || e.key === null) bustLsSnapCache();
  });

export function readSnapshot(): Item[] {
  // 桌面文件层优先（2026-11-22 重构）：文件行 tag 匹配当前数据域才垫场——
  // LS 副本在桌面已退役（模块加载时清键），不匹配时落到下面的 LS 读
  //（web/Android 路径；桌面 LS 已空自然返回 []，IDB 预热接管）
  const fs = fileSnapshot();
  if (fs) return fs;
  if (lsSnapCache) return lsSnapCache;
  let out: Item[];
  try {
    out = validItems([...backup.all().values()]).sort((a,b)=>(b.createdAt??0)-(a.createdAt??0));
  } catch {
    out = [];
  }
  lsSnapCache = out;
  return out;
}

// ── IDB 主存兜底（2026-10-26 quick 召回丢失事故）──
// readSnapshot 同步读的 localStorage 副本有两个失效面：①低频副本天然滞后
// （hidden + 120s 周期，quick 保存路径靠 upsert 写穿透补）；②localStorage
// 存储层坏态时写穿透的 setItem 静默失败（WAL 被旧数据洗爆后写通道全灭，
// 用户实锤「刚保存的条目 ↑ 召回不到、召回的是之前的」）。写穿透本身双写
// IDB 主存（另一条通道，实测存活）——读侧也合并 IDB：模块加载异步预热
// （quick 常驻窗启动即拉，唤起前就绪），同步合并取同 id createdAt 大者、
// 并集保 LS 独有 id——任一层被洗掉/写不进，另一层把最新条目兜回来。
let idbItems: Awaited<ReturnType<typeof hydrateSnapshot>> = null;
void hydrateSnapshot().then((v) => {
  if (v && v.length > 0) idbItems = v;
});
/** 读入口顺带刷新 IDB 兜底层（2026-10-28 quick 召回丢条目 collector_7ce2d717）：
 *  兜底层此前只在模块加载时预热一次——quick 常驻窗跑几天它就停在几天前，
 *  另一层兜底名不副实（主窗 800ms 防抖一直在写共享 IDB，这里节流拉新）。
 *  读入口（readQuickHistory 等）调用，5s 节流防按键级放大 IO。 */
let idbRefreshAt = 0;
export function refreshIdbCache(): void {
  if (Date.now() - idbRefreshAt < 5_000) return;
  idbRefreshAt = Date.now();
  void hydrateSnapshot().then((v) => {
    if (v && v.length > 0) idbItems = v;
  });
}
/** 同步读快照：localStorage 副本 ∪ IDB 主存（同 id IDB 版本胜出）。对
 *  同步调用方（quick 历史召回/编辑路径 prev 查找）透明替换 readSnapshot。 */
export function mergedSnapshot(): Item[] {
  const ls = readSnapshot();
  if (!idbItems || idbItems.length === 0) return ls;
  const byId = new Map(ls.map((i) => [i.id, i]));
  for (const i of idbItems) {
    const cur = byId.get(i.id);
    // 同 id：createdAt 是创建时间基本不变，>= 让 IDB 版本（主写，内容常新）胜出
    if (!cur || (i.createdAt ?? 0) >= (cur.createdAt ?? 0)) byId.set(i.id, i);
  }
  return [...byId.values()];
}

// ── LS 写自愈 + 配额熔断：2026-11-22 拆至 snapshot-trim（LS 配额域收拢，
//    三分支语义与事故史见该处注释）；桌面端快照迁文件后只剩 web/Android
//    走这条通道 ──

// ── 防降级守卫（同事故根治层）──
// live 订阅被旧端点/脏数据源接管时（0.28.0 桌面 rt-bridge 仍指旧栈——主窗
// 把旧栈陈年数据当全集反复写快照，本地新快照被洗回 uuid 时代、最新条目
// 回退十来天），快照越写越旧。判定：非空集合条数骤降（< 现有 50%）且最新
// createdAt 回退 >24h = 明显更旧的数据集，拒写留痕。连续 5 次拒写后放行
// 并复位（账号切换等合法骤降场景不会被永久锁死——快照是缓存，延迟几轮
// 无伤）。只拦 debounce 全量写；单条 upsert 路径不拦（单条永远比全集小）。
let staleRejects = 0;
function looksStaleWash(next: Item[]): boolean {
  if (next.length === 0) return false; // 空集走 debounce 既有的空集防护
  const cur = readSnapshot();
  if (cur.length === 0 || next.length >= cur.length * 0.5) return false;
  const maxAt = (arr: Item[]) => arr.reduce((m, i) => Math.max(m, i.createdAt ?? 0), 0);
  return maxAt(next) < maxAt(cur) - 24 * 3600_000;
}

/** IDB 新值（比 localStorage 副本新——主写在那）：use-items 挂载时异步刷
 *  一次，垫场从副本升级到主存值。null = IDB 不可用/无值（副本已够用）。 */
export async function hydrateSnapshot(): Promise<Item[] | null> {
  return validItems(await readRows(idbKey()));
}

/** 删除墓碑（本端已删条目 id）：数据自愈 reconcile 的排除表——否则快照里
 *  的已删条目会被「救回」。永久留存（FIFO 上限 500），跨会话生效。
 *
 *  ⚠️ 墓碑上云（2026-10-28 collector_439efb02「分类删不掉」根治）：本地墓碑
 *  只护**本端**——A 端删掉的条目，B 端快照里的残留（archived 行在快照写集
 *  里无条件保留——「#2/#3 未激活不写薄」的设计缺口）会被 B 端自己的
 *  reconcile 当「服务端丢数据」全字段补推复活，「删了又回来」跨端死循环
 *  （audit 实锤：同一条目 5 次 delete 之间 2 次被别端补推救活）。云端
 *  settings 行 deletions（主人裸行/成员 u:<uid>:deletions，与 useSetting
 *  行 id 同口径）由删除端追加；各端 settings 订阅（use-items 哑订阅）把帧
 *  喂进 setCloudTombstones —— 所有消费点的 tombstones() 从此含跨端墓碑：
 *  reconcile 不救、快照写集写薄（use-items）、分类批量改写不复活
 *  （category-edit-sheet 滤墓碑行）。弱一致辅助层：两端并写会互相覆盖
 *  （丢一条墓碑 = 该条可能复活一次，下次删除重写），本地墓碑仍是第一道。
 *
 *  2026-11-18 collector_e6e9c621：纯本地层（存储/读取/缓存）拆至
 *  `@/lib/tombstones`（零 db 依赖——rt-bridge 数据出口也读它，墓碑滤除
 *  下沉到数据层）。
 *  2026-11-28 collector_04b5f4aa（「删除通知后回魂、得删两遍」根治）：
 *  持久化组合层（云端广播写 + IDB 跨会话副本 + 启动 hydrate + 全集自愈
 *  基线）拆至 `@/lib/tombstone-store`（守行数线；IDB 连接抽至 `@/lib/idb-kv`
 *  共用）——本文件 re-export 维持既有 import 面不变。 */
export {
  tombstones,
  recordDeletions,
  unrecordDeletion,
  setCloudTombstones,
} from "@/lib/tombstone-store";
import { tombstones } from "@/lib/tombstone-store";

/** 同步从快照移除（删除路径即时调用，不等防抖覆盖——否则 800ms 窗口内
 *  强杀进程，快照仍含已删条目，下会话被 reconcile 误救回）。两层都清。
 *  ⚠️ IDB 侧必须**按现值差集**清（read-modify-write），不能用 LS 副本过滤集
 *  整组覆盖——Android/web 的 LS 副本是瘦身形态（超配额截断，实测 3404→1912），
 *  拿它覆盖 IDB 主存会把截断尾部的 ~1500 行写薄掉（合并读 mergedSnapshot
 *  的兜底基座随之缩水）。2026-11-24 collector_82091c37 幽灵收件行清扫接入
 *  本函数时发现并修正（此前 UI 删除路径同病，量小未爆）。 */
export function removeFromSnapshot(ids: string[]) {
  if (ids.length === 0 || sessionScopeSwitched()) return;
  const dead = new Set(ids);
  const next = readSnapshot().filter((i) => !dead.has(i.id));
  const key = idbKey();
  if (idbItems) idbItems = idbItems.filter(i=>!dead.has(i.id));
  lastItems = lastItems.filter(i=>!dead.has(i.id));
  void persistRows(key,[],true,ids);
  if (isDesktop) {
    const tag = currentScopeTag() ?? lastFileTag;
    writeSnapshotFile(next,tag);
    setFileSnapshot(next,tag);
  } else {
    try { backup.all(); for (const id of ids) backup.remove(id); } catch {}
    bustLsSnapCache();
  }
}

export function upsertIntoSnapshot(item: Item) {
  // 会话内已换数据域（切号当场 → 即将 reload）：本窗内存里是旧账号的数据，
  // 再写就落进新账号的域了
  if (sessionScopeSwitched()) return;
  // 2026-11-05 collector_bd1aa1ce「保存之后感觉卡死了」：保存点击瞬间同步
  // parse+stringify+setItem 整个快照（全库几千条）是主线程尖刺（真机
  // 100-300ms——正是本文件头注释 2026-10-15 治理掉的那类 long task，quick
  // 写穿透把它在保存路径带了回来），叠加 sheet 关闭动画窗 = 卡顿本体；浮层
  // 侧 WebView 树轻、无动画窗竞争，同函数跑了却无感（用户实锤「浮层那边就
  // 没有这个问题」）。去主线程化：构建源优先内存 IDB 层（零 LS parse），
  // IDB 主写照旧异步全量，LS 副本延到 idle 写（MCP desktop-local 只读 LS 的
  // 离线兜底路径保住——最终一致，只延后一拍）。
  // 本窗有 live 快照写者在场（主窗常态：use-items 持续受理 debounceWriteSnapshot）
  // 时，持久层整个交给它（2026-12-22 collector_482c726b「保存后卡卡的」主因：
  // 下面这次全库 IDB 主写 + idle 全库 LS 序列化正压在 sheet 退场 / 键盘收起的
  // 动画窗里，而写者随后写的是同一份全集——写穿透事件已把本行并进 use-items
  // state，这一拍纯属重复）。写者缺席的被动窗（桌面 quick / 浮层 / 主窗 live
  // 停摆超窗）维持 eager——没有别人替它们落盘。
  if (idbItems) idbItems = [item, ...idbItems.filter(i=>i.id !== item.id)];
  void persistRows(idbKey(), [item], true);
  if (!isDesktop) {
    try { backup.all(); backup.put(item); } catch {}
    bustLsSnapCache();
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("collector:snapshot-upsert", { detail: item }));
    } catch {
      /* 非浏览器环境（node 自测）忽略 */
    }
  }
}
/** 单行 metadata 写穿透（2026-11-15 collector_f4d36232「老条目重启后冒回待阅」
 *  的写侧根治）：markReviewed（用户「标记已完成」）的对象是已解决条目——不在
 *  #1（resolved:false 订阅）、resolvedAt 老的行也在 #3 分页窗口外（服务端增量
 *  不推、乐观 patch 无处落）→ 快照永不吸收 reviewedAt，每次重启垫场期又冒回
 *  待阅。自己的动作自己先记（与 quick 保存写穿透同哲学）：快照里找到该行就把
 *  metadata 整列替换为给定值（read-modify-write，与 markReviewed 的服务端写同
 *  语义）；没有该行不造行。undo 路径同用（写回标记前形态）。 */
export function patchSnapshotMeta(id: string, meta: Record<string, unknown>) {
  if (sessionScopeSwitched()) return;
  const base = idbItems && idbItems.length > 0 ? idbItems : readSnapshot();
  const row = base.find((i) => i.id === id);
  if (!row) return;
  upsertIntoSnapshot({ ...row, metadata: meta });
}

/** markReviewed 专用：metadata 补丁 + **resolved 形态一并落快照**（2026-12-08
 *  collector_6453e22f 实锤「待阅点已完成→旧副本进收集箱」根修加固）。
 *  调用方（actions.ts markReviewed）手里的 item 是 #3 权威行（resolved:true +
 *  resolvedAt + 全字段），而快照里同 id 行可能是跨端 resolve 的滞留旧形态
 *  （resolved:false——写队列 blocked 期间 alignResolvedShape 根修暂缓、
 *  patchSnapshotMeta 又只换 metadata 不动 resolved）——点完已完成这行还以
 *  未解决形态躺在快照，瀑布流出口的 !resolved 放行 = 收集箱滞留。这里把
 *  手里的权威形态直接写进去（行不存在则插入——#3 行字段全，不写薄）；大
 *  字段以快照行为准（跨端编辑竞态时本端快照的 body 更新鲜），只吸收
 *  resolved/resolvedAt/metadata。 */
export function upsertSnapshotResolved(
  row: Pick<Item, "id"> & Partial<Item>,
  meta: Record<string, unknown>
) {
  if (sessionScopeSwitched()) return;
  const base = idbItems && idbItems.length > 0 ? idbItems : readSnapshot();
  const old = base.find((i) => i.id === row.id);
  // 快照窗口外也要把手中的完整行交给当前视图，不能凭投影造半行。
  const source = old ?? (typeof row.body === "string" && typeof row.title === "string" ? row as Item : null);
  if (!source) return;
  upsertIntoSnapshot({
    ...source,
    resolved: true,
    resolvedAt: row.resolvedAt ?? source.resolvedAt ?? null,
    updated_at: row.updated_at ?? source.updated_at,
    claimed: false,
    inProgress: false,
    metadata: meta,
  });
}

// ── 写路径（双层）：SDK writeThroughCache 组合入口（2026-11-05 迁移，自建
//    800ms 防抖退役）→ 行引用签名守卫 + 1s leading/trailing 节流 → mirror.put
//    落点回调 IDB 异步主写；localStorage 副本只低频同步（离开时 + 120s 兜底）
//    ——同步磁盘写不高频卡主线程。桌面/Android 数据帧走 Rust rt-bridge 不经
//    JS SDK（config.snapshotMirror 挂接点收不到桥接路径），本文件就是官方说
//    的「汇聚点手动调用」消费方式；web 浏览器路径的 JS SDK core 订阅自写
//    rt-cache（真实查询键），与本处固定键互不干扰、不会双写 ───
let lastItems: Item[] = [];
/** 批次写入计划的账号域键（2026-10-27）：uid 在受理时捕获——节流窗内落盘
 *  时账号可能已切（切号到 reload 之间的窗口），按落盘时刻现取 uid 会把上一
 *  个账号的条目写进新账号域。 */
let lastIdbKey = "";
/** 桌面文件副本的域 tag（受理时捕获——同 lastIdbKey 的切号窗口语义）。 */
let lastFileTag = "";
let lastLsAt = 0;
let lsTimer: number | undefined;
/** 低频副本的可见态兜底周期。桌面 = 快照文件（MCP 离线读的本地权威，120s
 *  保新鲜）；web/Android = localStorage，2026-12-22 collector_482c726b 起
 *  120s → 10 分钟：LS 整副本写一次是真机 150ms+ 的主线程尖刺，2 分钟一跳等于
 *  用户在前台时随机卡一下；hidden 时本就即时落（用户看不到），可见态只剩
 *  「进程被杀时副本太旧」这一种损失，而 IDB 主写是全的、hydrate 紧随其后。 */
const LS_BACKUP_MS = isDesktop ? 120_000 : 600_000;
/** live 写者最近受理时刻：upsertIntoSnapshot 据此判断「本窗有没有人替我落盘」。 */

/** 可见态落盘推迟（错开保存触发的退场 / 键盘 / 定位动画；隐藏态立即、转隐藏
 *  冲掉排期——机制注释见 lib/snapshot-persist.ts）。 */
const PERSIST_DEFER_MS = 450;
/** 可见态两次落盘的最小间隔（对齐原 SDK 节流的 1s 窗口：每秒至多一次全库克隆）。 */
const PERSIST_HOLD_MS = 1000;

const persist = createDeferredPersist(() => persistNow(), PERSIST_DEFER_MS, PERSIST_HOLD_MS);

/** 落盘本体（写者节流放行后的实际写入点；调用方保证 lastItems 已是最新）。 */
function persistNow() {
  // 受理后到落盘之间可能**当场换号**（见 debounceWriteSnapshot 注释）
  if (sessionScopeSwitched() || lastItems.length === 0) return;
  // 跨窗保行后的落盘值（见 keepForeignRows——quick 写穿透的行不在本窗
  // live 全集时，IDB 主写同样不能写薄）：IDB 主写与 LS 副本（内部同样
  // 保行）共用这一份，两层永不落后于 LS 现值。桌面例外（2026-11-22）：
  // 文件/IDB 唯一写者都是本窗主窗（quick 桌面不写持久层），无外来行概念
  const next = isDesktop ? lastItems : keepForeignRows(lastItems);
  // IDB 主写：异步 + 结构化克隆（零 stringify 零主线程阻塞）
  void persistRows(lastIdbKey,next);
  // 低频副本（桌面 = 文件 / 其余 = LS）：超周期才写一次，高频变化不同步盘
  if (Date.now() - lastLsAt > LS_BACKUP_MS) {
    syncBackup(lastItems);
    return;
  }
  // 未到副本周期：定时器兜底到点补一次（防一直前台不 hidden 时副本太旧）
  if (lsTimer === undefined) {
    lsTimer = window.setTimeout(() => {
      lsTimer = undefined;
      if (lastItems.length > 0 && Date.now() - lastLsAt > LS_BACKUP_MS) syncBackup(lastItems);
    }, LS_BACKUP_MS);
  }
}

/** 低频副本落盘（hidden + 周期兜底）：桌面 = 快照文件（全量、无 LS 配额
 *  限制）；web/Android = localStorage（瘦身 + 跨窗保行）。 */
function syncBackup(items: Item[]) {
  if (isDesktop) {
    // 内存镜像同步（本窗 readSnapshot 立即最新——LS 时代靠写后失效读缓存
    // 重读达成，文件时代直接换引用）；keepForeignRows 桌面不需要（文件唯一
    // 写者 = 本窗主窗，无 quick 写 LS 的「外来行」——quick 桌面端不写持久层）
    setFileSnapshot(items, lastFileTag);
    writeSnapshotFile(items, lastFileTag);
    lastLsAt = Date.now();
    return;
  }
  if (lsQuotaFused()) return; // 熔断短路：连 stringify 都省（全库序列化的主线程尖刺别白付）
  // 瘦身穿件（LS 副本瘦身）：超预算截到目标内再写——LS 不再永久冻结
  writeBackup(keepForeignRows(items));
  lastLsAt = Date.now();
}

/** 跨窗保行（2026-10-28 quick 召回丢条目根治 collector_7ce2d717）：主窗的
 *  整组覆盖写（防抖落盘 / hidden / 120s 副本）值来自本窗 live 全集——quick
 *  等被动窗（无 WS，无订阅）写穿透进 LS 的新行，在主窗 live 收到它之前
 *  （rt-bridge 队列 drain / 服务端推回有延迟；主窗挂起期两路都停）不在集合
 *  里，整组覆盖会把写穿透的行洗掉——quick 按 ↑ 召回 miss（WAL 时间轴实锤：
 *  03:24 记的行在后续 3 个 LS 写入版本反复缺席、03:34 推回后才回归）。写前
 *  重读 LS 差集并入：本集没有的 id 保守保住；已有的 id 不动（live 值更新）；
 *  墓碑（本端已删）与域外行排除——「不知情的第一删者」不可能是本窗。 */
function keepForeignRows(items: Item[]): Item[] {
  const seen = tombstones();
  const byId = new Map(items.map((i) => [i.id, i]));
  try {
    for (const i of readSnapshot()) {
      if (byId.has(i.id) || seen.has(i.id) || !inAccountScope(i)) continue;
      byId.set(i.id, i);
    }
  } catch {
    /* 读失败按原集写——保行是尽力而为 */
  }
  return byId.size === items.length ? items : [...byId.values()];
}

/** 离开时兜底同步副本（hidden 时写盘用户无感；桌面托盘 hide 同样触发）。 */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "hidden" &&
      lastItems.length > 0 &&
      !sessionScopeSwitched()
    ) {
      persist.flush(); // 可见态推迟中的 IDB 主写先落（页面即将冻结，定时器等不到）
      syncBackup(lastItems);
    }
  });
}

/** 行引用签名守卫的状态位（原由 SDK writeThroughCache 承担，见 debounceWriteSnapshot）。 */
let snapSig: string | null = null;

/** 快照落盘入口（函数名沿用旧称——use-items 三订阅汇聚点调用，签名不变）。
 *  WS 推送/相关 state 变化都会触发，逐条写盘无意义；空列表不覆盖旧快照。
 *  2026-11-05 起受理后交给 SDK writeThroughCache 组合编排，本函数只保留
 *  入口闸门与受理时捕获。 */
export function debounceWriteSnapshot(items: Item[]) {
  if (items.length === 0 || sessionScopeSwitched()) return;
  // 防降级守卫（旧栈/脏数据源洗库拦截，见 looksStaleWash 注释）——拦在
  // 入口 = IDB 主写与低频副本两路一起保住
  if (looksStaleWash(items)) {
    if (++staleRejects < 5) {
      logDiag(
        "snapshot-stale",
        `快照防降级拒写 #${staleRejects}（候选 ${items.length} 条 vs 现有 ${readSnapshot().length} 条、最新时间大幅回退——数据源疑似陈旧）`
      );
      return;
    }
    logDiag("snapshot-stale", "连续拒写达上限，本轮放行（防账号切换等合法骤降被永久锁死）");
    staleRejects = 0;
  }
  // 受理时捕获（切号窗口竞态锚点）：lastIdbKey 供 put 回调按旧域键落 IDB；
  // lastFileTag 供桌面文件副本按受理时域写（同语义）；lastItems 供 put 回调
  // + visibilitychange/lsTimer 兜底路径取「已受理的全集」
  lastItems = items;
  lastIdbKey = idbKey();
  lastFileTag = currentScopeTag() ?? "";
  // 行引用签名守卫（原由 SDK writeThroughCache 承担）：use-items 合并三订阅时未变行
  // 保持对象引用（mergeDelta/overlay 语义），内容没变的触发（纯重渲/未变推送）
  // 签名全同 → 零成本跳过（连排期都不进）。
  // ⚠️ 2026-12-22 collector_482c726b 起不再走 SDK 的 writeThroughCache：它只被
  // 当「守卫 + 节流」组合入口借用，代价是每次受理都顺带一次 rt-cache 落盘——
  // 对这个**假查询键**做整库 JSON.stringify（5000 条 6.3M 字符，真机 56ms+）
  // + Blob 喂 gzip（26ms+）+ IDB 写，leading/trailing 各一遍，而那份缓存条目
  // 从来没有人读（键不是真实查询，不参与分发）。守卫与节流自持，浪费归零。
  const sig = payloadRowSig({ items });
  if (sig !== null) {
    if (sig === snapSig) return;
    snapSig = sig;
  }
  persist.schedule();
}
