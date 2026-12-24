/**
 * Rust rtstore 桥接层（2026-10-14 数据层 Rust 化）——桌面 + Android Tauri
 * 窗口专用的 db 后端：与 JS SDK（lib/realtime.ts 的 web 路径）同一公开 API、
 * 两套实现。本模块**不得 import SDK 运行时**（类型-only 除外）——桌面
 * webview 永不下载/解析 SDK 代码是本次迁移的核心收益之一。
 *
 * 后端契约（desktop/src-tauri/src/rtstore/mod.rs 头注释）：
 * - 命令：rt_sub {key,q} / rt_unsub {key} / rt_get {key} / rt_status /
 *   rt_mutate {ops} / rt_set_url / rt_supply_ticket / rt_ticket / rt_wake
 * - 事件：rt-data {key,data} / rt-status {status,pending,needsTicket} /
 *   rt-write-failed / rt-ticket-needed
 *
 * 与 SDK 行为的对应关系（消费方无感知的等价拼装）：
 * - useQuery：key = 查询 JSON（调用点字面量形状稳定 → 序列化稳定；分页扩
 *   limit = 换 key 换窗重订）。Rust 端同 key 引用计数——多组件共享一条
 *   服务端订阅（useSetting 多实例聚合靠它）
 * - transact：断线 → Rust WAL（本地提交语义，resolve 不 reject）；服务端拒
 *   绝 → toast（等价 SDK onMutateError）。**v1 无本地乐观 echo**——ack（或
 *   queued）后靠 rt-data 事件刷新列表（自房写经服务端广播回来，中转环境
 *   ~百 ms 级，可接受的折中，勿在此过度工程）
 * - hold/finalizeHold（语音直存延迟同步）：hold 条目留 JS 层 + localStorage
 *   （`collector:rt-hold`），finalize 改写后一次上网；跨会话残留按原文补发
 *   （与 SDK「hold 标记不持久化、杀进程后原文照常补发」同语义）
 * - seedQuery（快照种子）：SDK 有 rt-cache（IndexedDB）渲染层、seedData 不
 *   触发回调；桥接层没有 rt-cache——**种子就是离线展示源**，种上时通知已
 *   挂载的订阅者（偏差点，fromCache=true 让 reconcile 仍只认权威数据）
 */
import { useEffect, useReducer, useRef } from "react";
import { toast } from "sonner";
import { logDiag } from "@/lib/diag";
import { reportWriteFailure } from "@/lib/save-error";
import { opsBrief } from "@/lib/rt-ops-brief";
import { tCurrent } from "@/i18n";
// relayApiUrl 在 realtime.ts（不 import 它——防循环依赖），这里用同款两常量拼
import { RELAY_API, relayEnabled } from "@/lib/relay";
import { AUTH_EVENT, loadAuth } from "@/lib/platform-auth";
import { currentScopeTag, previousScopeTag } from "@/lib/account-scope";
import { currentAppId } from "@/lib/app-scope";
import { createRtOptimistic } from "@/lib/rt-optimistic";
import { createRtWatchdog, type RtWatchdog } from "@/lib/rt-watchdog";
import { tombstones } from "@/lib/tombstones";
import { normItemRows } from "@/lib/norm-item";
import { resetStabilize, stabilizeItems } from "@/lib/stabilize-rows";
// 类型-only（编译期擦除，不进产物、不触发 SDK chunk 下载）
import type { InstantLikeDB } from "@unified-service/realtime/compat";
import type { QueryShape, TxOp } from "@unified-service/realtime/protocol";

export interface RtBridgeOpts {
  appId: string;
  /** 各端使用当前账户的团队票。 */
  onNeedTicket?: () => Promise<string>;
}

type RtStatus = "connecting" | "open" | "closed";
type DataMap = Record<string, unknown[]>;
interface KeyEntry {
  data: DataMap;
  /** false = 快照种子 / 换窗前旧数据（非当前查询的权威帧）。 */
  fresh: boolean;
}

/** tauri api 懒加载（与全仓动态 import 惯例一致——web 路径不打包它）。 */
let tauriApiP: Promise<{
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: <T>(ev: string, cb: (e: { payload: T }) => void) => Promise<() => void>;
}> | null = null;
function tauriApi() {
  return (tauriApiP ??= (async () => {
    const [core, event] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    return {
      invoke: core.invoke as <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
      listen: event.listen as <T>(ev: string, cb: (e: { payload: T }) => void) => Promise<() => void>,
    };
  })());
}

// ── 模块级状态（createRtBridgeDb 单例语义：每窗一份，Rust 端共享）──
let status: RtStatus = "connecting";
let pending = 0;
/** WAL 里**业务写（items）**的待发条数（2026-12-09 collector_f586df4f）：
 *  与 pending（总条数，含 settings/deviceLog 遥测）分开——条目态对齐的
 *  守门只看 items 在途写。遥测写（deviceLog 等）在连接 churn 期会长期滞留
 *  WAL，若按总数守门 = 对齐永久暂缓（陈旧 resolved:false 行永不收敛，
 *  「标已完成又进收集箱」根治被静默废掉）。旧 Rust 无此字段时回落总数。 */
let pendingItems = 0;
/** items 待发写的首次观测时刻 / 上一次积压告警时刻（2026-12-10
 *  collector_f2dbdd13）：条目写在手机后台链路上实测可延迟 16~26 分钟才补发
 *  （用户视角「记了没同步、router 也没处理」），而现场没有任何日志。积压
 *  连续 >3 分钟记一条 rt-queue-stall 诊断（10 分钟最多一条），让下次排查
 *  直接看到积压时长与条数。 */
let itemsPendingSince = 0;
let lastQueueStallDiagAt = 0;
/** 桥已建（Tauri 路径）／首个 rt-status 已到——localWritesPending 的守门口径（见其注释）。 */
let bridgeBuilt = false;
let pendingKnown = false;
/** 本窗口唯一标识：跨窗本地乐观广播的写方识别（2026-11-09 collector_99c95f4b
 *  「quick 窗记的条目主窗要立即看到」）。主窗/quick 窗共享同一个 Rust
 *  rtstore，但订阅行集（keyStore）是每窗一份 JS 内存——写批由 Rust 侧
 *  `rt-local-write` 事件广播给兄弟窗立即 merge，写方窗口自跳过（它已在
 *  transact 里 patch 过；重复 apply 会误触发 opt-miss 探针）。 */
const winUid =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `w${Math.random().toString(36).slice(2)}`;

/** 平台栈直连端点（与 realtime.ts 的 DIRECT_API 同值——两处各持一份防循环
 *  依赖；2026-10-25 切栈：旧栈 api.instantdb.pro 已停用，此处漏改曾把 Rust
 *  setUrl 校正回旧栈，新栈票被 401 死循环）。 */
const DIRECT_API = "https://api.realtimedb.pro";
/** 当前数据端点（上传 fetch 跟随；rt_set_url 热切换）。中转 = IP + /rtdb
 *  前缀（与 relayApiUrl 同步——nginx 按 Host 分流到 realtimedb zone）。 */
let curUrl = relayEnabled() ? `${RELAY_API}/rtdb` : DIRECT_API;
const statusCbs = new Set<(s: RtStatus) => void>();
/** 队列变化回调：`(总条数, items 待发条数)`——总条数服务顶栏徽标等
 *  「写队列非空」面；items 条数是条目态对齐/形态收敛的守门口径（遥测写
 *  滞留不应冻结业务面，见 pendingItems 注释）。 */
const queueCbs = new Set<(n: number, items: number) => void>();
const keyStore = new Map<string, KeyEntry>();
const keySubs = new Map<string, Set<() => void>>();
/** 订阅级错误面（key → Error）：`rt-sub-error` 事件写入，数据帧（pushData）
 *  到达即清。2026-11-24 collector_f095002a：crate 已把 snapshot-too-large
 *  等订阅级错误与连接解耦（连接保持 open、写路径照常），桥接层在这里把它
 *  暴露到 useQuery 的 error 面——消费端显示「该查询拉取失败」，而不是把
 *  失败订阅渲染成永久空列表。 */
const keyErrors = new Map<string, Error>();

function setKeyError(key: string, code: string, error: string) {
  const err = new Error(`${code}: ${error}`) as Error & { code?: string };
  err.code = code;
  keyErrors.set(key, err);
  keySubs.get(key)?.forEach((f) => f());
}
/** 账号数据域就绪（切号后 = Rust 重置完成；平时 = 立即 resolve）。订阅必须
 *  等它——否则旧账号的 Rust 订阅缓存会被当成新账号的数据（见 createRtBridgeDb
 *  的账号切换重置段）。 */
let scopeReady: Promise<void> = Promise.resolve();

function pushData(key: string, data: DataMap, fresh: boolean) {
  const cur = keyStore.get(key);
  if (cur && cur.fresh && !fresh) return; // 权威帧不被种子覆盖
  // items 行 tags 脏形态归一（2026-11-08 collector_95e9833c 已发送视图崩溃）：
  // 桥是桌面/Android 全部订阅数据的唯一 JS 入口（rt_sub 快照/广播帧都过这），
  // 在此单点归一 = 主窗/quick/浮层所有消费面一次覆盖（干净集原引用零开销）
  const items = data.items;
  if (Array.isArray(items)) {
    let rows = normItemRows(items as { tags?: unknown; id?: unknown }[]);
    // 墓碑行滤除（2026-11-18 collector_e6e9c621「桌面删除后马上回来」根治）：
    // UI 删除是乐观语义（applyLocalPatch 先删，服务端确认/WAL 补发随后）——
    // 服务端行未删净的窗口内，任何订阅重建（respawn/fullReset/窗口重挂载
    // rt_sub）的全量帧会带着该行整块覆盖 keyStore = 行回魂（dev 探针场景 B
    // 实证：删除未生效 + respawn init 帧 → 10s 后行仍在 UI）。此前墓碑滤除
    // 只在 use-items 视图出口，通知横幅等消费面与「帧落地层」之间没有防线；
    // 下沉到数据出口后所有订阅消费者一次覆盖（与 tags 归一同构）。恢复路径
    // 不受影响：回收站恢复摘墓碑后走 transact upsert 的乐观 merge 回 keyStore。
    const dead = tombstones();
    if (dead.size > 0)
      rows = rows.filter((r) => typeof r.id !== "string" || !dead.has(r.id));
    // 行引用稳定化（2026-11-23 collector_ebbc2836「已完成区块展开时保存卡爆」）：
    // 服务端对过滤/排序订阅只能整块下发全量帧，JSON 重建后所有行换新对象——
    // 内容没变也打穿全部已挂载卡片的 memo（真机秒级 long task）。按 id 与上
    // 一帧比对，内容等值的行沿用旧引用、整集未变连数组引用一起保持（下游
    // useItems memo / 卡片 memo / Masonry sameContent 全链恢复引用相等）。
    // 稳定化未变（rows === 原 items）时不重建 data 对象，订阅通知零成本。
    rows = stabilizeItems(`bridge:${key}`, rows as import("./realtime").Item[]);
    if (rows !== items) data = { ...data, items: rows };
  }
  keyStore.set(key, { data, fresh });
  keyErrors.delete(key); // 数据到达 = 该订阅恢复（错误面清空；下方 bump 一并通知）
  keySubs.get(key)?.forEach((f) => f());
}

/** 增量帧形状（Rust rtstore diff 产物，collector_4fff2640）：put 按 entity
 * 分组只含变化行；行集序列由 Rust 侧保证与基线一致（序列变化走全量 reset
 * 帧），这里按 id 定位替换即可。 */
type RtPatch = { put: Record<string, unknown[]> };

/** 无基线兜底：请求 Rust 用当前缓存补发一帧全量 reset（帧路径单一，顺序
 * 天然正确——比 invoke rt_get 后本地拼装多一条竞态窗口强）。 */
function rtTouch(key: string) {
  void tauriApi()
    .then(({ invoke }) => invoke("rt_touch", { key }).catch(() => {}));
}

/** 应用增量帧（collector_4fff2640 根治 WebView 慢性内存增长：服务端对
 * where/order/limit 订阅只能整块下发全量帧，items 表任何写入（夜间
 * router/MCP 也有 11-18 次/小时）× 每订阅 × MB 级 JSON × 广播全部 webview，
 * JS 每帧全量 parse 让 WebKit 堆慢性扩张——夜间零交互实测 45-52MB/h，一天
 * 爬回 1.4GB。Rust 侧现在只 emit 变化行，这里按 id 替换基线行）。
 *
 * merge 天然引用稳定：未提到的行沿用基线旧引用（等价 stabilizeItems 的
 * 语义前置到帧层），只有真变化的行走新引用触发重渲。items 行走 pushData
 * 同款归一（tags 脏形态）与墓碑滤除。无基线/形状不符 → rt_touch 补全量。
 * 返回是否应用成功（false = 已请求全量兜底，调用方无需处理）。 */
function pushPatch(key: string, patch: RtPatch): boolean {
  const cur = keyStore.get(key);
  if (!cur?.fresh) {
    rtTouch(key);
    return false;
  }
  const base = cur.data as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  let changed = false;
  for (const [entity, putRows] of Object.entries(patch.put ?? {})) {
    if (!Array.isArray(putRows) || putRows.length === 0) continue;
    const arr = base[entity];
    if (!Array.isArray(arr)) {
      rtTouch(key);
      return false;
    }
    let rows: { tags?: unknown; id?: unknown }[] = putRows as {
      tags?: unknown;
      id?: unknown;
    }[];
    // items 行归一/墓碑滤除与 pushData 同口径（新到行需要 tags 归一；墓碑
    // 行不应用替换——乐观删除的行不让服务端帧拉回魂）
    if (entity === "items") {
      rows = normItemRows(rows);
      const dead = tombstones();
      if (dead.size > 0)
        rows = rows.filter((r) => typeof r.id !== "string" || !dead.has(r.id));
      if (rows.length === 0) continue;
    }
    const byId = new Map(
      (rows as { id?: unknown }[]).map((r) => [
        typeof r.id === "string" ? r.id : null,
        r,
      ]),
    );
    byId.delete(null);
    const merged = (arr as unknown[]).map((r) => {
      const id = (r as { id?: unknown })?.id;
      return typeof id === "string" ? byId.get(id) ?? r : r;
    });
    if (merged.some((r, i) => r !== arr[i])) {
      next[entity] = merged;
      changed = true;
    }
  }
  if (!changed) return true; // 零变化帧：不 bump（引用全等，重渲无意义）
  const data = { ...base, ...next } as DataMap;
  keyStore.set(key, { data, fresh: true });
  keyErrors.delete(key);
  keySubs.get(key)?.forEach((f) => f());
  return true;
}

/** 把本窗口的一个订阅钉为「窗口隐藏/最小化期间也照常收帧」（macOS 下行闸门，
 *  Rust 侧 rtstore/gate.rs 第 2 道闸）。2026-12-24 collector_8f958c1d 续做：人
 *  在电脑前、主窗收在托盘时，没钉的订阅不再推给这个窗口（WebView 不为没人看
 *  的帧付内存）；但到期提醒、「发给我的」到达通知这些后台职能就挂在主窗、读
 *  收件箱行集——它们依赖的订阅必须钉住。`query` 传 null = 解除。
 *  同一槽位重复钉同一个 key 是空操作（换窗/扩 limit = 换 key 重钉）。 */
const pinnedKeys = new Map<string, string | null>();
export function pinBackgroundQuery(slot: string, query: unknown): void {
  const key = query ? JSON.stringify(query) : null;
  if (pinnedKeys.get(slot) === key) return;
  pinnedKeys.set(slot, key);
  void tauriApi()
    .then(({ invoke }) => invoke("rt_gate_pin", { slot, key }))
    .catch(() => {});
}

// ── 一次性查询（queryOnce 的桥接实现，接口注释见 RtBridgeDb）──
let qonceSeq = 0;
/** 首帧等待上限：与 image-outbox tick 的 withTimeout 同量级——离线/断连时
 *  Rust 侧订阅注册后首帧永不到达，reject 让调用方走 catch（下轮重试），
 *  绝不能永久挂起（flush 的 flushing 旗标会被卡死 = 整个 outbox 停摆）。 */
const QONCE_TIMEOUT_MS = 8_000;
async function queryOnceImpl(query: QueryShape): Promise<{ data: DataMap | null }> {
  const key = `qonce:${++qonceSeq}:${winUid}`;
  // 首帧信号必须在 rt_sub **之前**挂上（keySubs 是 pushData 的通知面），
  // 否则快反帧（已连接时毫秒级）会落在等待注册之前
  let signal: () => void;
  const firstFrame = new Promise<void>((r) => {
    signal = r;
  });
  const watchers = new Set<() => void>();
  watchers.add(() => signal());
  keySubs.set(key, watchers);
  let timer = 0;
  try {
    await scopeReady;
    const { invoke } = await tauriApi();
    await invoke("rt_sub", { key, q: query });
    await Promise.race([
      firstFrame,
      new Promise<void>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error(`queryOnce 超时（${QONCE_TIMEOUT_MS}ms）`)),
          QONCE_TIMEOUT_MS
        );
      }),
    ]);
    // 订阅被拒（bad-query / validation…）：错误面也会 bump 订阅者——把它和
    // 「查到空集」分开，调用方才知道是读失败而不是行不存在
    const rejected = keyErrors.get(key);
    if (rejected) throw rejected;
    return { data: keyStore.get(key)?.data ?? null };
  } finally {
    window.clearTimeout(timer);
    keySubs.delete(key);
    keyErrors.delete(key);
    keyStore.delete(key); // 一次性 key 不留缓存（防 keyStore 无界增长）
    void tauriApi().then(({ invoke }) => invoke("rt_unsub", { key }).catch(() => {}));
  }
}

// ── 本地乐观 + 在途对账（2026-10-15 离线优先欠债补齐 + 断网恢复闪没根治；
//    实现抽在 rt-optimistic.ts——写后立即进显示层、rt-data 帧落地后重放
//    未落库的在途行。真机实测 resolve 卡片消失 550ms → 18ms）──
const {
  applyLocalPatch,
  trackInflight, rejectDeletes,
  reconcileInflight,
  reconcileInflightPatch,
  overlayInflight,
} = createRtOptimistic({
  keyStore,
  keySubs,
  // 写队列非空（items 在途，与对齐守门同口径）：在途写不过 60s TTL——WAL
  // 积压期间（连接假活/反复重连，实测 3-7 分钟）重连 init 帧带着未含本地写
  // 的服务器行到达时，乐观值不再被冲掉（待阅回弹根治，collector_67abae75）。
  // ⚠️ 2026-12-09 collector_f586df4f 第五次复发收窄：原先按**总**队列判，
  // deviceLog 等遥测写长期滞留 WAL 时在途记账永不过期——每个 rt-data 帧都
  // 重放（旧实现每次重放还 append 半行），陈旧状态行被无限次续命。遥测写
  // 与条目的惰性无关，只按 items 在途判（见 pendingItems/localWritesPending）。
  hasQueuedWrites: localWritesPending,
});
/** 垫场行集合并本地在途写（消费侧通用接口，use-items 的 resolved/all
 *  垫场分支用——2026-10-30 collector_b78740e3 待阅删备注驻留根治，语义见
 *  rt-optimistic 的 overlayInflight 注释）。模块级工厂产物直接转发——
 *  inflight 记账与桥实例同源（每窗一份）；web 路径不建桥，inflight 恒空，
 *  overlay 原样返回。 */
export function overlayLocalWrites<T>(entity: string, rows: T[]): T[] {
  return overlayInflight(entity, rows as unknown[]) as T[];
}
/** 本地写队列在途（WAL pending + JS hold，与顶栏徽标同口径）：消费侧守门
 *  接口——review-align 的 drop 方向在写在途时不清本地已阅态（2026-11-25
 *  collector_0b08897c：markReviewed 走 WAL-first 落盘补发，连接 churn / 升级
 *  重启杀进程期间服务端真值滞后于用户动作，权威帧不能据此把已阅标记洗回
 *  待阅）。web 路径不建桥（pending/holds 恒 0 → false）——web 的 JS SDK 写
 *  队列持久在 localStorage、重连即补发，滞回窗口小，不设同款守门。
 *  ⚠️ 口径 = **items 业务写**（2026-12-09 collector_f586df4f 第五次复发）：
 *  遥测/settings 写（deviceLog、noticeSeen…）滞留 WAL 是常态（连接 churn 时
 *  可数分钟至永久），按总队列守门会让条目态对齐（alignResolvedShape /
 *  alignReviewPending）永久暂缓——「已完成后旧副本回收集箱」的根治被静默
 *  废掉。消费面（use-items 的 blocked）不碰业务行以外的写，只看 items。 */
export function localWritesPending(): boolean {
  // web 路径不建桥（无 Rust WAL）：false——web 的 JS SDK 写队列持久在
  // localStorage、重连即补发，滞回窗口小，不设同款守门
  if (!bridgeBuilt) return false;
  // 首个 rt-status（事件或 init 读）到达前 pending 未知——按「可能有」保守
  // （boot 早帧抢在 init rt_status 读之前的竞态窗口，帧到对齐早于状态就绪）
  if (!pendingKnown) return true;
  return pendingItems > 0 || holds.some((h) => h.ops.some(isItemsOp));
}
/** 单条 op 是否业务行写（items entity）。hold 补发内容来自语音/快捷保存，
 *  正常都是 items——防御性判定，不改变既有语义（items 写仍算在途）。 */
function isItemsOp(op: TxOp): boolean {
  return (op as { entity?: unknown }).entity === "items";
}
function setStatus(s: RtStatus) {
  if (s === status) return;
  status = s;
  statusCbs.forEach((cb) => cb(s));
}
function broadcastQueue() {
  const n = pending + holds.length;
  const items = pendingItems + holds.filter((h) => h.ops.some(isItemsOp)).length;
  queueCbs.forEach((cb) => cb(n, items));
}

// ── hold 条目（语音直存延迟同步；跨会话持久化防丢）──
interface HoldEntry {
  mid: string;
  ops: TxOp[];
}
/** hold 文件按窗口隔离（`#/quick?w=quick-x3` → quick-x3；主窗 main）——语音
 *  hold 在主窗与 quick 窗都会发生，共用一个 key 会互相整表覆盖（后写窗口
 *  的旧数组把别窗在途 hold 抹掉）。孤儿 key（quick-x 销毁在 hold 窗口内）
 *  由各窗启动时的全量 sweep 收走（见 createRtBridgeDb 的 flush）。 */
function holdWinId(): string {
  if (typeof location === "undefined") return "main";
  const m = location.hash.match(/^#\/quick(?:\?w=([\w-]+))?/);
  return m ? (m[1] ?? "quick") : "main";
}
const HOLD_KEY = `collector:rt-hold:${holdWinId()}`;
const HOLD_PREFIX = "collector:rt-hold:";
let holds: HoldEntry[] = [];
function persistHolds() {
  try {
    localStorage.setItem(HOLD_KEY, JSON.stringify(holds));
  } catch {
    /* quota 等：会话内 hold 仍有效，只是不跨会话 */
  }
}

// 拒绝时只从 Rust 订阅快照恢复可见行，不把回收站里的旧正文写回服务器。
function recoverDeletedRows(ids: string[], row?: string) {
  rejectDeletes(ids, row);
  void tauriApi().then(({ invoke }) => resyncFromRust(invoke, true));
}

function resyncFromRust(
  invoke: Awaited<ReturnType<typeof tauriApi>>["invoke"],
  deletion = false,
  only?: string[],
) {
  const ks = only ? only.filter((k) => keyStore.has(k)) : [...keyStore.keys()];
  if (!deletion && ks.length) logDiag("rt-resync", `回前台补拉 ${ks.length} 键现值`);
  for (const key of ks) {
    const prev = keyStore.get(key);
    if (deletion && !prev?.data.items && !prev?.data.settings) continue;
    void invoke<DataMap>("rt_get", { key }).then((data) => {
      if (!data || keyStore.get(key) !== prev) return;
      pushData(key, data, true);
      reconcileInflight(data);
    }).catch(() => {});
  }
}

/** ack 等待上限（2026-11-07 collector_1da8dd0b「点击应用后一直在转」根治）：
 *  桥接 mutate 连接态直发等 ack（store.rs Open→直发），半开连接（NAT 超时
 *  后 TCP 已死、status 仍 open）ack 永不回来——invoke 永挂，await transact
 *  驱动 UI 的调用方全部跟着挂死。超时放弃等待：WAL-first 已保证写落袋
 * （重连 drain 补发），晚到的 ack/拒绝由 promise 本体的观测链路兜底。 */
const ACK_WAIT_MS = 4_000;

/** 写发送（不 reject——fire-and-forget 调用点众多，失败走 toast）。 */
async function send(ops: TxOp[]): Promise<void> {
  const { invoke } = await tauriApi();
  // 失败观测挂在 promise 本体上（不在 race 外层 catch）：超时放弃等待后，
  // 晚到的服务端拒绝仍要 logDiag + toast——错误提示不因竞速而丢，
  // 也不会变成 unhandledrejection
  const done = invoke("rt_mutate", { ops, from: winUid }).catch((e: unknown) => {
    const raw = String(e);
    logDiag("rt-write-failed", `${raw}${opsBrief(ops as unknown[])}`);
    // 本地化文案（权限拒绝给专门说明，服务端协议串不直接给用户看）
    reportWriteFailure({ msg: raw }, ops, recoverDeletedRows);
  });
  // queued=true（断线入 Rust WAL，本地提交语义）或 ack（已上网）——都算
  // 落袋；至多等 ACK_WAIT_MS（半开连接保护，见常量注释）
  let timer: number | undefined;
  try {
    await Promise.race([
      done,
      new Promise<void>((r) => {
        timer = window.setTimeout(r, ACK_WAIT_MS);
      }),
    ]);
  } finally {
    if (timer != null) window.clearTimeout(timer);
  }
}

/** JS SDK 时代的写队列搬迁（realtime_mutations:*）：本窗切桥接后 SDK 永不
 *  加载，遗留积压必须并入 Rust WAL，否则永无补发之日（update 幂等，重发
 *  无害）。一次性，搬完即删 key。 */
async function migrateLegacyQueue() {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith("realtime_mutations:")) keys.push(k);
  }
  if (!keys.length) return;
  let n = 0;
  for (const k of keys) {
    try {
      const entries = JSON.parse(localStorage.getItem(k) ?? "[]") as {
        ops?: TxOp[];
      }[];
      for (const e of entries) {
        if (Array.isArray(e?.ops)) {
          n++;
          await send(e.ops);
        }
      }
    } catch {
      /* 坏行跳过（与 WAL 坏行口径一致） */
    }
    localStorage.removeItem(k);
  }
  logDiag("rt-migrate", `JS SDK 遗留写队列已并入 Rust WAL：${n} 条`);
}

// ── tx 构建器（SDK tx.ts 的本地等价——纯对象构造，无连接语义；不 import
//    SDK 运行时是硬约束，形状漂移由 tsc 的 InstantLikeDB["tx"] 断言把关）──
type LooseOp = Record<string, unknown> & { op: string };
interface ChainedOp extends LooseOp {
  link(links: Record<string, string>): [LooseOp, LooseOp];
  unlink(unlinks: Record<string, string>): [LooseOp, LooseOp];
}
function chainable(op: LooseOp, entity: string, key: string): ChainedOp {
  const c = op as ChainedOp;
  c.link = (links) => [op, { op: "link", entity, id: key, links }];
  c.unlink = (unlinks) => [
    op,
    { op: "unlink", entity, id: key, labels: Object.keys(unlinks), unlinks },
  ];
  return c;
}
function makeNode(entity: string, key: string, lookup?: [string, unknown]) {
  return {
    create: (data: Record<string, unknown>) =>
      chainable({ op: "create", entity, id: key, data }, entity, key),
    delete: () => ({ op: "delete", entity, id: key }) as LooseOp,
    link: (links: Record<string, string>) => ({ op: "link", entity, id: key, links }) as LooseOp,
    unlink: (unlinks: Record<string, string>) =>
      ({ op: "unlink", entity, id: key, labels: Object.keys(unlinks), unlinks }) as LooseOp,
    update: (data: Record<string, unknown>) =>
      chainable(
        lookup
          ? ({ op: "upsert", entity, lookup, data } as LooseOp)
          : ({ op: "update", entity, id: key, data } as LooseOp),
        entity,
        key
      ),
  };
}
const tx = new Proxy({} as Record<string, never>, {
  get(_t, entity: string) {
    const fn = ((id: string) => makeNode(entity, id)) as ((id: string) => ReturnType<typeof makeNode>) & {
      lookup?: (attr: string, value: unknown) => ReturnType<typeof makeNode>;
      [k: string]: unknown;
    };
    fn.lookup = (attr: string, value: unknown) => makeNode(entity, `lookup:${attr}:${String(value)}`, [attr, value]);
    return new Proxy(fn, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && prop in target)
          return Reflect.get(target, prop, receiver);
        return makeNode(entity, String(prop));
      },
    });
  },
});

/** 桥接 db 的公开面（realtime.ts 持引用做 stageTicket 供票转发）。 */
export interface RtBridgeDb {
  __rtBridge: true;
  /** 密码门接力票 / 前端取票后直供 Rust（Android）。 */
  supplyTicket(t: string): void;
  setUrl(url: string): void;
  useQuery(query: QueryShape | null): {
    cachedAt: number | null;
    error: Error | null;
    fromCache: boolean;
    isLoading: boolean;
    data: DataMap | null;
  };
  transact(ops: TxOp | TxOp[], opts?: { hold?: boolean }): Promise<string>;
  /** 仅本地可见性补丁（不上网，2026-12-13 collector_e8d1d474 浮层存档收养）：
   *  applyLocalPatch + trackInflight、跳过 send——服务端已由原生直写落库的
   *  条目，主窗收养时只需要它**立即出现在显示层**；不发送 = 绝不把存档里
   *  的旧字段回写到可能已被别端更新的服务端行上。权威帧到达后按字段比对
   *  清账（等值即确认；不等则本地重放保显示，60s TTL 后回正服务端真值）。
   *  ⚠️ 新行必须用 **create op** 传整行——applyLocalPatch 对无源行的 update
   *  op 走半行守卫直接跳过（collector_f586df4f），append 不发生。 */
  transactLocal(ops: TxOp | TxOp[]): Promise<string>;
  finalizeHold(mid: string, fn?: (e: { ops: TxOp[] }) => void): boolean;
  getStatus(): RtStatus;
  onStatus(cb: (s: RtStatus) => void): () => void;
  wake(source?: string): void;
  /** 一次性查询（SDK queryOnce 的桥接等价，2026-11-19 collector_b49c6573
   *  根治补齐）：唯一 key rt_sub → 等首帧 → rt_unsub。此前桥接后端没有
   *  该方法，调用点 TypeError 被 catch 静默吞 = 图片回填/已解决补拉等
   *  整类功能在 Android/桌面端从未生效（「dev 好真机不好」形态——回填
   *  空转 40 轮后放弃，marker 占位全端永久残留）。超时 reject，调用方
   *  catch 语义与 SDK 查询失败一致。 */
  queryOnce(query: QueryShape): Promise<{ data: DataMap | null }>;
  /** 手动重连的全量重置（2026-11-15 collector_8f00bf16「手动点击老样子」
   *  根治）：关旧连接 + 清退避 + 重新换票 + supervise 从头循环——对僵死的
   *  连接任务也有效（wake 只对活任务有意义）。仅桥接实现（JS SDK 路径的
   *  状态机自带 20s 看门狗，wake 够用）。 */
  fullReset(): void;
  pendingMutations(): number;
  /** 队列变化：`(总条数, items 待发条数)`——见 queueCbs 注释。 */
  onQueueChange(cb: (n: number, items: number) => void): () => void;
  seedQuery(query: QueryShape, data: DataMap): boolean;
  storage: {
    uploadFile(
      pathOrFile: string | Blob,
      fileOrOpts?: Blob | { path?: string }
    ): Promise<{ data: { id: string; path: string; url: string } }>;
  };
  tx: InstantLikeDB["tx"];
  id(): string;
}

export function createRtBridgeDb(opts: RtBridgeOpts): RtBridgeDb {
  bridgeBuilt = true;
  // ── 账号切换重置（2026-10-27 collector_fa1ff936「切号后分类还是旧账户的」）──
  // Rust rtstore 是**进程级常驻**（托盘语义，不随 webview reload 生死）：
  // 切号后 reload 只换 JS 层，Rust 手里的旧票、旧订阅、旧缓存帧照常在场——
  // 新账号的界面会被上一账号的连接喂数据（分类/偏好直接显示上一个账户的）。
  // 所以切号后本窗第一件事是让 Rust 重置：清订阅与票、等新票（票由前端用
  // 新账号的 app-ticket 重新供）。多窗（主窗 + 桌面 quick）同一次切换用
  // scope 幂等——第二个窗 no-op，不会把首窗刚订上的订阅清掉。
  // 订阅端等这个 Promise（下方 useQuery 的 rt_sub），保证重置先于订阅。
  // 2026-10-28 多租户：scope 从 uid 扩成 `<appId>/<uid>` tag，并把**新团队
  // app id 一并交给 Rust**（rtstore 的 app 是进程级常驻的：只 reload webview
  // 换不掉它，旧 app 的连接会继续把别的团队的帧喂进来——数据事故级）。
  // Rust 侧 rt_reset 用 tag 当 WAL 文件名，天然按 app+uid 分文件。
  // ⚠️ 无条件幂等调用（2026-10-28 collector_439efb02 续案实锤）：原条件
  // sessionScopeSwitched() 是内存 flag（切号/切团队动作的当场窗口）——但
  // 切换流程必然 reload，reload 后 flag 清零，本模块重新初始化时条件永不
  // 成立 → rt_reset 从不执行 → Rust 域永远停在旧账户（WAL/订阅缓存全旧），
  // 而写链路换票走新账户——读写分裂：UI 显示旧域幽灵数据、删除对空气删
  // （feng 手机「工作」删 8 次删不掉的真根因）。Rust 侧 rt_reset 同 scope
  // 幂等（第二窗 no-op），启动无条件跑一次，幂等快路径代价一次 invoke。
  {
    const scope = currentScopeTag() ?? "";
    const prev = previousScopeTag() ?? "";
    const app = currentAppId();
    scopeReady = tauriApi()
      .then(({ invoke }) => invoke("rt_reset", { scope, prev, app }))
      .then(() => {
        // 行稳定化缓存一并清（2026-11-23）：行集整体换血，旧引用无意义且防串域
        resetStabilize();
        logDiag("acct-switch", `Rust 数据层已校准（${app}/${scope}）：与当前账户一致`);
      })
      .catch((e) => {
        logDiag("acct-switch", `Rust 数据层重置失败：${String(e)}`, "warn");
      });
  }
  const db: RtBridgeDb = {
    __rtBridge: true,
    supplyTicket(t) {
      void tauriApi().then(({ invoke }) => invoke("rt_supply_ticket", { ticket: t }));
    },
    setUrl(url) {
      curUrl = url;
      void tauriApi().then(({ invoke }) => invoke("rt_set_url", { url }));
    },
    useQuery(query) {
      const key = query ? JSON.stringify(query) : null;
      const [, bump] = useReducer((n: number) => n + 1, 0);
      // 换窗（分页扩 limit）时保留旧窗数据直到新窗首帧——对齐 SDK react.ts
      // （useState 不随 key 重置），loadMore 不闪空
      const prevRef = useRef<KeyEntry | null>(null);
      useEffect(() => {
        if (!key || !query) return;
        const set = keySubs.get(key) ?? new Set<() => void>();
        keySubs.set(key, set);
        set.add(bump);
        let dead = false;
        void scopeReady
          .then(() => tauriApi())
          .then(({ invoke }) => invoke<unknown>("rt_sub", { key, q: query }))
          .then(async (snap) => {
            // Rust 侧已有该订阅缓存（同窗重挂载/引用复用）：立即落为权威数据
            if (dead) return;
            if (snap != null && !keyStore.get(key)) pushData(key, snap as DataMap, true);
            // 订阅级错误补读（错误帧可能早于本组件挂载——事件已进 keyErrors，
            // 这里拿 Rust 权威值兜底；数据已到 = 无错误）
            const { invoke } = await tauriApi();
            const err = await invoke<{ code: string; error: string } | null>(
              "rt_sub_error",
              { key }
            ).catch(() => null);
            if (dead) return;
            if (err) setKeyError(key, err.code, err.error);
          })
          .catch((e) => logDiag("rt-sub-fail", `${key}: ${String(e)}`));
        return () => {
          dead = true;
          set.delete(bump);
          if (set.size === 0) keySubs.delete(key);
          void tauriApi().then(({ invoke }) => invoke("rt_unsub", { key }).catch(() => {}));
        };
        // biome-ignore lint/correctness/useExhaustiveDependencies: bump 是 useReducer dispatch（稳定）
      }, [key]);
      const e = key ? keyStore.get(key) : undefined;
      if (e) prevRef.current = e;
      const shown = e ?? prevRef.current;
      return {
        data: (shown?.data as DataMap | undefined) ?? null,
        error: key ? (keyErrors.get(key) ?? null) : null,
        isLoading: !shown,
        cachedAt: null,
        fromCache: !e?.fresh,
      };
    },
    transact(ops, o) {
      const flat = (Array.isArray(ops) ? ops.flat(2) : [ops]) as TxOp[];
      const mid = `b${crypto.randomUUID()}`;
      // 本地乐观（离线优先）：hold 与普通写都立即进显示层（SDK 同语义——
      // hold 也 applyPatch）；广播回来 pushData 权威接管
      applyLocalPatch(flat);
      trackInflight(flat); // 在途记账（断网恢复对账，见 reconcileInflight）
      if (o?.hold) {
        holds.push({ mid, ops: flat });
        persistHolds();
        broadcastQueue();
        return Promise.resolve(mid);
      }
      return send(flat).then(() => mid);
    },
    transactLocal(ops) {
      // 仅本地补丁（接口注释见 RtBridgeDb.transactLocal）：乐观合并 + 在途
      // 记账，不 send——可见性立即可得，服务端真值由权威帧对账接管。
      const flat = (Array.isArray(ops) ? ops.flat(2) : [ops]) as TxOp[];
      const mid = `l${crypto.randomUUID()}`;
      applyLocalPatch(flat);
      trackInflight(flat);
      return Promise.resolve(mid);
    },
    finalizeHold(mid, fn) {
      const i = holds.findIndex((h) => h.mid === mid);
      if (i < 0) return false;
      const e = holds[i];
      fn?.(e);
      holds.splice(i, 1);
      persistHolds();
      broadcastQueue();
      applyLocalPatch(e.ops); // 改写后的 ops（整理后内容）立即替换本地行
      trackInflight(e.ops); // 记账同步为改写后的 ops
      void send(e.ops);
      return true;
    },
    getStatus: () => status,
    onStatus(cb) {
      cb(status); // 注册即回放当前值（与 SDK 同契约）
      statusCbs.add(cb);
      return () => {
        statusCbs.delete(cb);
      };
    },
    queryOnce: (query) => queryOnceImpl(query),
    wake(source) {
      logDiag("wakeup", source ?? "manual");
      void tauriApi().then(({ invoke }) => invoke("rt_wake"));
    },
    fullReset() {
      // 手动重连 = 全量重置（2026-11-15 collector_8f00bf16：crate 任务僵死时
      // wake 的 try_send 静默失败成 no-op——用户怎么点都「老样子」）。清看门狗
      // 计数，给 supervise 一轮心跳窗观察重建结果。
      logDiag("ws-reset", "手动全量重置：关旧连接 + 清退避 + 重新换票重连");
      stuckWatchdog?.beat();
      void tauriApi().then(({ invoke }) => invoke("rt_full_reset").catch(() => {}));
    },
    pendingMutations: () => pending + holds.length,
    onQueueChange(cb) {
      cb(
        pending + holds.length,
        pendingItems + holds.filter((h) => h.ops.some(isItemsOp)).length,
      );
      queueCbs.add(cb);
      return () => {
        queueCbs.delete(cb);
      };
    },
    seedQuery(query, data) {
      const key = JSON.stringify(query);
      if (keyStore.get(key)?.data) return false; // 权威已到/已种：不覆盖
      pushData(key, data, false);
      return true;
    },
    storage: {
      // 与 SDK compat.uploadFile 同构：multipart + X-Realtime-Ticket（票走
      // Rust 当前在用票，免一次换票往返）
      async uploadFile(pathOrFile, fileOrOpts) {
        const path =
          typeof pathOrFile === "string"
            ? pathOrFile
            : (fileOrOpts as { path?: string } | undefined)?.path;
        const file =
          typeof pathOrFile === "string" ? (fileOrOpts as Blob | undefined) : pathOrFile;
        if (!file) throw new Error("uploadFile: file required");
        const form = new FormData();
        form.append("file", file);
        if (path) form.append("path", path);
        const { invoke } = await tauriApi();
        let ticket: string;
        try {
          ticket = await invoke<string>("rt_ticket");
        } catch (e) {
          throw new Error(`换票失败，稍后重试：${String(e)}`);
        }
        const res = await fetch(`${curUrl}/v1/files`, {
          method: "POST",
          headers: { "X-App-Id": opts.appId, "X-Realtime-Ticket": ticket },
          body: form,
        });
        if (!res.ok)
          throw new Error(`uploadFile ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return { data: (await res.json()) as { id: string; path: string; url: string } };
      },
    },
    tx: tx as unknown as InstantLikeDB["tx"],
    id: () => crypto.randomUUID(),
  };

  // ── 初始化（事件接线 + 状态同步 + 遗留搬迁；fire-and-forget）──
  let resupplyInflight = false;
  /** 票剩余诊断记账（2026-12-09 collector_ba503044）：rt-status 每 30s 一条，
   *  只在票剩余 <2h（临期区）时记诊断，30 分钟最多一条——把「票过期 → 401
   *  重连风暴」的现场特征写进日志（此前日志只有 closed/connecting 看不出原因）。 */
  let lastTicketDiagAt = 0;
  // 僵死看门狗（见 rt-watchdog.ts 头注释）：Rust supervise 每 30s 心跳广播
  // rt-status，超过 90s 未到 = 数据层僵死 → 自动全量重置；连续 3 次仍僵死
  // → toast 提示（冷却 5min 后重试）。仅主窗跑（quick 窗被动语义，Rust
  // 进程共享——主窗救得了它）。
  let stuckWatchdog: RtWatchdog | null = null;
  async function resupply(via: string) {
    if (!opts.onNeedTicket || resupplyInflight) return;
    resupplyInflight = true;
    try {
      const t = await opts.onNeedTicket();
      const { invoke } = await tauriApi();
      await invoke("rt_supply_ticket", { ticket: t });
      logDiag("rt-ticket", `供票成功（${via}）`);
    } catch (e) {
      logDiag("ticket-fail", `rt 供票失败（${via}）：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      resupplyInflight = false;
    }
  }

  void (async () => {
    const { invoke, listen } = await tauriApi();
    // 切号重置先落地再挂监听（2026-10-27 collector_fa1ff936）：重置会清票并
    // 发 rt-ticket-needed，事件若早于监听注册就丢了——等它完成后再读一次
    // rt_status，needsTicket 必达（同一把兜底是冷启动的既有机制）。
    await scopeReady;
    await listen<{
      status: RtStatus;
      pending: number;
      pendingItems?: number;
      needsTicket: boolean;
      ticketLeft?: number | null;
    }>("rt-status", (e) => {
        stuckWatchdog?.beat(); // 心跳：Rust 数据层活着（值可能没变——去重不影响这里）
        setStatus(e.payload.status);
        pendingKnown = true;
        // items 待发条数（2026-12-09）：旧 Rust 无该字段 → 回落总数（守门
        // 保守，不误开闸）
        const itemsNow =
          typeof e.payload.pendingItems === "number" ? e.payload.pendingItems : e.payload.pending;
        if (e.payload.pending !== pending || itemsNow !== pendingItems) {
          pending = e.payload.pending;
          pendingItems = itemsNow;
          broadcastQueue();
        }
        // 积压可见性（2026-12-10 collector_f2dbdd13）：items 写连续滞留 >
        // 3 分钟即记诊断（10 分钟一条，避免刷屏）。正常写是秒级 ack，3 分钟
        // 还没补发出去 = 用户那头已经能感知「没同步」了。
        {
          const nowMs = Date.now();
          if (itemsNow > 0) {
            if (itemsPendingSince === 0) itemsPendingSince = nowMs;
            const heldMs = nowMs - itemsPendingSince;
            if (heldMs > 180_000 && nowMs - lastQueueStallDiagAt > 600_000) {
              lastQueueStallDiagAt = nowMs;
              logDiag(
                "rt-queue-stall",
                `items 待发写积压 ${Math.round(heldMs / 60_000)} 分钟（${itemsNow} 条，队列共 ${pending} 条）——连接 ${e.payload.status}，补发未推进`,
                "warn",
              );
            }
          } else {
            itemsPendingSince = 0;
          }
        }
        // 票临期标注（2026-12-09 collector_ba503044）：长连接期间票在后台
        // 过期，断开重连时服务端逐条 401（诊断里表现为 closed/connecting 风暴
        // + ws-unreachable）；Rust 侧用前验票 + 主动续票自愈，这里留现场痕迹。
        const left = e.payload.ticketLeft;
        if (
          typeof left === "number" &&
          left < 2 * 3600 &&
          Date.now() - lastTicketDiagAt > 30 * 60_000
        ) {
          lastTicketDiagAt = Date.now();
          const mins = Math.round(left / 60);
          logDiag(
            "rt-ticket",
            left <= 60
              ? `WS 票已过期/临期（剩余 ${mins} 分钟）——已丢弃换新票`
              : `WS 票剩余 ${mins} 分钟，已请求续期`,
            left <= 60 ? "warn" : undefined,
          );
        }
        // rt-ticket-needed 事件的兜底（冷启动窗口未起时事件会丢——状态轮询必达）
        if (e.payload.needsTicket) void resupply("status-poll");
      }
    );
    await listen<{
      key: string;
      data?: DataMap;
      patch?: RtPatch;
      reset?: boolean;
    }>("rt-data", (e) => {
      const p = e.payload;
      // 本窗未声明该 key（emit 是全 webview 广播）：跳过——quick 窗不再为
      // 主窗的订阅付全量 parse + keyStore 存储的内存代价（collector_4fff2640）。
      // 本窗自己的声明一定先于首帧到达（useQuery effect 先 keySubs.set 再
      // invoke rt_sub；queryOnce 同理），不会误杀。
      if (!keySubs.has(p.key)) return;
      if (p.patch) {
        // 增量帧：Rust 侧已保证序列与基线一致，按 id 替换；在途对账等价
        // （put 行到达 = 已落库，reconcileInflight 的全量语义由 reset 帧 /
        // 回前台 resync 兜底覆盖，patch 里不含的在途行不能下结论）
        if (pushPatch(p.key, p.patch)) reconcileInflightPatch(p.patch);
      } else {
        if (!p.data) return; // 形态防御（旧版 Rust 无标记全量帧走 data 分支）
        pushData(p.key, p.data, true);
        // 在途对账：帧是全量行集——帧里没有的在途行（WAL 未落库）重放补回，
        // 消除断网恢复时 init 覆盖把乐观行闪掉的窗口
        reconcileInflight(p.data);
      }
    });
    // 订阅级错误（crate 侧与连接解耦：连接保持 open，只有该 key 失败）：
    // 挂到 useQuery 的 error 面，消费端显示「该查询拉取失败」而非空列表。
    // 数据帧到达由 pushData 清错误（订阅恢复）。
    await listen<{ key: string; code: string; error: string }>("rt-sub-error", (e) => {
      const { key, code, error } = e.payload;
      logDiag("rt-sub-error", `${key} → ${code}: ${error}`, "warn");
      setKeyError(key, code, error);
    });
    // 跨窗本地乐观广播（2026-11-09 collector_99c95f4b「主窗打开时 quick 窗
    // 记的条目要在收集箱立即可见，不能等任何往返」）：兄弟窗的写批由 Rust
    // 在 rt_mutate 时广播过来——本窗按写方同款 applyLocalPatch 立即并入订阅
    // 行集（keyStore bump → useQuery 重渲），离线也当场可见；写方窗口自跳过
    // （自己已 patch，重复 apply 会误触发 opt-miss 探针）。trackInflight 同步
    // 记账：垫场 overlay / 权威帧到达前的重放（reconcileInflight）与写方同
    // 语义，不出现「垫场先丢行、帧到达才回来」的空窗。
    await listen<{ from?: string | null; ops?: TxOp[] }>("rt-local-write", (e) => {
      if (e.payload.from === winUid) return;
      const ops = Array.isArray(e.payload.ops) ? e.payload.ops : [];
      if (ops.length === 0) return;
      applyLocalPatch(ops);
      trackInflight(ops);
    });
    // Windows 内存/CPU 自诊断（2026-12-04 collector_3a156ffe）：Rust mem_probe
    // 5 分钟一拍 self + 子孙进程树构成（mem-snapshot 事件）——进 deviceLog
    // 云端通道，排查侧 get_device_log 看趋势定位「主进程 vs WebView2 谁在涨」。
    // 仅 Windows 端 Rust 会 emit，其他平台挂空监听零成本。
    await listen<{
      self?: { ws?: number; priv?: number; cpu?: number | null };
      children?: { n?: number; ws?: number };
    }>("mem-snapshot", (e) => {
      const s = e.payload.self ?? {};
      const c = e.payload.children ?? {};
      const mb = (v?: number) => (typeof v === "number" ? `${(v / 1048576).toFixed(1)}MB` : "?");
      logDiag(
        "mem",
        `self ws=${mb(s.ws)} priv=${mb(s.priv)} cpu=${
          typeof s.cpu === "number" ? `${s.cpu.toFixed(1)}%` : "?"
        } | children n=${c.n ?? "?"} ws=${mb(c.ws)}`
      );
    });
    await listen<{ mid: string; code: string; error: string; ops?: unknown[] }>("rt-write-failed", (e) => {
      logDiag(
        "rt-write-failed",
        `${e.payload.code}: ${e.payload.error}${opsBrief(e.payload.ops)}`
      );
      reportWriteFailure({ code: e.payload.code, msg: e.payload.error }, e.payload.ops, recoverDeletedRows);
    });
    // 毒条隔离（2026-11-25 collector_0b08897c 实锤补漏）：Rust drain 对连续
    // 多轮 ack 超时的写做 quarantine（挪 .stuck 侧车、不再自动补发）——此前
    // 事件无人监听 = 用户动作（待阅标记/编辑/通知已读）的写被搁置**完全无
    // 感**，直到状态莫名回退才被发现。现在必须可见：deviceLog 留痕 + 动了
    // 业务行（items）或用户可感 settings（已读水位等——deviceLog 遥测除外，
    // 它被隔离不值得打扰）的写弹 toast（用户得知道自己刚点的动作没发出去）。
    // ⚠️ 弹窗节流双闸（2026-12-10 collector_16295b73 toast 风暴实锤）：链路级
    // 故障期积压写会逐条走完 6 轮超时被隔离，每条弹一次 = 20 分钟 9 条 × 主窗
    // /quick 双窗 = 18 个 toast 连环轰炸。① Rust 侧 muted 标志（10 分钟窗口
    // 内非首条）——本窗不弹只留诊断；② quick 窗静音——同一进程的 Rust 事件
    // 广播到全部窗口，主窗弹一次就够了，quick 小窗不跟着弹。
    await listen<{ mid: string; ops?: unknown[]; muted?: boolean }>("rt-drain-stuck", (e) => {
      const ops = Array.isArray(e.payload?.ops) ? e.payload.ops : [];
      logDiag(
        "rt-write-stuck",
        `一条待发写连续多轮 ack 超时被隔离（不再自动补发，留证 .stuck）${e.payload?.muted ? "（10 分钟窗口内重复，静音不弹）" : ""}：${opsBrief(ops)}`,
        "warn"
      );
      const userFelt = (o: unknown) => {
        const op = o as { entity?: unknown; id?: unknown };
        if (op?.entity === "items") return true;
        // 遥测行不算（含成员命名空间的 u:<uid>:deviceLog:…）
        if (op?.entity === "settings") return !String(op?.id ?? "").includes("deviceLog:");
        return false;
      };
      if (e.payload?.muted) return; // 窗口内重复：只留诊断
      if (!ops.some(userFelt)) return;
      if (typeof location !== "undefined" && location.hash.startsWith("#/quick")) return; // quick 窗静音
      toast.error(tCurrent("diag.msg.rtWriteStuck"));
    });
    await listen("rt-ticket-needed", () => void resupply("event"));
    // 登出即断流（2026-10-27 collector_6a38a106 共存包串账户收口）：
    // signOut 清的是 JS 层凭据与 SDK 票缓存，Rust 侧 ext_ticket 不清会持
    // 旧票连到 TTL——登出态数据流持续，换号窗口内旧身份视角仍可能在场。
    // 监听 platform-auth 的本窗登录态事件（多窗走 storage 广播、各窗自听
    // loadAuth），登出态 rt_drop_ticket 清票断开（幂等；下次登录供票自愈）。
    window.addEventListener(AUTH_EVENT, () => {
      if (loadAuth()) return;
      void tauriApi().then(({ invoke }) =>
        invoke("rt_drop_ticket").catch(() => {})
      );
    });
    // 重连唤醒信号（对齐 JS SDK 四路事件——桥接路径下 Rust 侧盲退避对网络
    // 恢复不敏感，2026-10-25 Android 冷启动断连循环实锤）：online/focus/回
    // 前台轻唤醒 crate 立即重试且退避归零。open 态 Rust 侧本就 no-op，前端
    // 守卫只为少记无意义 wakeup 日志。
    const wakeIfDown = (source: string) => {
      if (db.getStatus() !== "open") db.wake(source);
    };
    window.addEventListener("online", () => wakeIfDown("online"));
    // 恢复补拉（2026-12-05 collector_a4bf9237「浮层 sheet 保存后主应用首页
    // 要等 ~1 分钟才看到」）：WebView 后台挂起期间 JS 冻结，Rust rtstore 收到
    // 的服务端 diff 以 rt-data 事件推给本窗时**收不到**（丢失不排队）——JS
    // 内存 keyStore（每窗一份）停在挂起前；恢复后连接本就 open 时
    // wakeIfDown 是 no-op，没有任何机制补，只能等下一次服务端 diff 的
    // rt-data（安静时段无界，观感即「过了一会儿/约一分钟才看到」）。恢复即
    // 对全部 active key rt_get 补拉 Rust 现值：事件没丢 = 同值幂等空转
    // （pushData 引用稳定化保零重渲）；丢了 = 立即补上，「写后可见」从依赖
    // 事件运气变成确定性。在途对账与 rt-data 帧同款（reconcileInflight）。
    // focus 补拉也要节流（2026-12-13 collector_9272eaff「quick 窗保存的条目
    // 要等一会儿才能在主窗看见」）：visibilitychange 与 focus 在切标签页回来
    // 时**接连触发**（先 visibility 后 focus），不节流 = 同一回合计双拉；
    // 窗口互切（quick ↔ 主窗）只走 focus 一路。2s 窗口内视为同一回合。
    let lastResyncAt = 0;
    const resyncThrottled = () => {
      const now = Date.now();
      if (now - lastResyncAt < 2_000) return;
      lastResyncAt = now;
      void resyncFromRust(invoke);
    };
    // 数据帧暂停后的恢复（macOS，Rust 侧 rtstore/gate.rs）：用户离开期间 rt-data
    // 不下发——WebView 不为没人看的帧付内存（2026-12-24 collector_d8af8f55
    // 根治内存告警重启）。回来时 Rust 发 rt-resume：全量补拉现值；离开期间才
    // 拿到首帧的订阅本地还没有基线，请 Rust 重发全量。
    await listen<{ secs?: number; dropped?: number; keys?: string[] | null }>(
      "rt-resume",
      (e) => {
        // 只补拉离开期间变过的订阅（Rust 记的 key 清单；清单缺失/记不全 = 全量）
        const changed = Array.isArray(e.payload?.keys) ? e.payload.keys : undefined;
        logDiag(
          "rt-resume",
          `离开 ${Math.round((e.payload?.secs ?? 0) / 60)} 分钟（扣住 ${e.payload?.dropped ?? 0} 帧），补拉 ${changed ? changed.length : keyStore.size} 键现值`,
        );
        lastResyncAt = Date.now();
        void resyncFromRust(invoke, false, changed);
        for (const k of keySubs.keys())
        if (!keyStore.has(k)) void invoke("rt_touch", { key: k }).catch(() => {});
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      wakeIfDown("visible");
      resyncThrottled();
    });
    // focus 补拉（collector_9272eaff，补 visibilitychange 的盲区）：macOS
    // WKWebView 对「被其他窗口完全遮盖但未最小化」的内容进程挂起，回来时
    // visibilityState 可能**全程没翻 hidden**——visibilitychange 补拉一次都
    // 不触发，只能干等下一条服务端 diff（安静时段无界，观感即「等一会儿才
    // 出现」）。focus 事件不受遮盖状态影响必达：quick 窗保存 → 点回主窗 →
    // focus → 补拉现值立即可见。open 态补拉是幂等空转（同值零重渲），关态
    // 先 wake 由重连 init 全量补。
    window.addEventListener("focus", () => {
      wakeIfDown("focus");
      resyncThrottled();
    });
    // 僵死看门狗启动（仅主窗，见上方声明处注释）：15s 一拍检查心跳。
    if (holdWinId() === "main") {
      stuckWatchdog = createRtWatchdog({
        heartbeatMs: 90_000, // 3× Rust 30s 心跳——两拍全丢才判死，防单拍抖动误杀
        maxAutoResets: 3,
        cooldownMs: 300_000,
        onStuck: (round, frozen) => {
          if (frozen) {
            logDiag(
              "ws-stuck",
              `自动重置 ${round} 轮后 Rust 数据层仍无心跳——建议重启应用`,
              "error",
            );
            toast.error(tCurrent("net.wsStuck"), { duration: 10_000 });
            return;
          }
          logDiag(
            "ws-stuck",
            `Rust 数据层心跳超时（第 ${round} 轮）——自动全量重置`,
            "warn",
          );
          void invoke("rt_full_reset").catch(() => {});
        },
      });
      window.setInterval(() => stuckWatchdog?.tick(), 15_000);
    }
    // 端点初始化：按本机中转镜像校正 Rust 默认值（默认一致则 Rust 端 no-op）
    void invoke("rt_set_url", { url: curUrl }).catch(() => {});
    try {
      const st = await invoke<{
        status: RtStatus;
        pending: number;
        pendingItems?: number;
        needsTicket: boolean;
      }>("rt_status");
      setStatus(st.status);
      pending = st.pending;
      pendingItems = typeof st.pendingItems === "number" ? st.pendingItems : st.pending;
      pendingKnown = true;
      broadcastQueue();
      if (st.needsTicket) void resupply("init");
    } catch (e) {
      logDiag("rt-init-fail", String(e));
    }
    await migrateLegacyQueue();
    // hold 残留 sweep（本窗 + 孤儿 quick-x key）：按原文补发（条目永不丢——
    // update/upsert 幂等，多窗并发 sweep 双发无害）；本窗文件清空重立
    const leftover: HoldEntry[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(HOLD_PREFIX)) continue;
      try {
        const arr = JSON.parse(localStorage.getItem(k) ?? "[]");
        if (Array.isArray(arr)) leftover.push(...(arr as HoldEntry[]));
      } catch {
        /* 坏行跳过 */
      }
      localStorage.removeItem(k);
    }
    holds = [];
    persistHolds();
    for (const h of leftover) await send(h.ops);
    broadcastQueue();

    // ── 30s 生存轮询（2026-12-11 盲测 🔴 根治：重连自愈失败/等票死锁）──
    // 事件驱动在 webview 挂起与竞态窗口会丢（盲测实录 02:18–02:47：FullReset
    // 清票后 rt-ticket-needed 丢失→supervise 等票 29 分钟；订阅丢失后
    // useQuery 声明 effect 依赖 [key] 不重挂载永不重声明→连接 open 但
    // sub=0、写落空、积压不推进，重启才恢复）。轮询双兜底：
    // ① needsTicket → resupply（治等票死锁——状态轮询必达，不依赖事件）；
    // ② subKeys 对账——keySubs 里活着但 Rust 侧缺失的 key 重新 rt_sub
    // （只放缺失的：sub() 对已有 key 是 refs+1，盲目重放会泄漏引用）。
    window.setInterval(() => {
      void (async () => {
        try {
          const st = await invoke<{ needsTicket: boolean; subKeys?: string[] }>("rt_status");
          if (st.needsTicket) void resupply("survival-poll");
          const live = [...keySubs.keys()];
          if (!live.length || !Array.isArray(st.subKeys)) return;
          const have = new Set(st.subKeys);
          const missing = live.filter((k) => !have.has(k));
          if (!missing.length) return;
          logDiag(
            "rt-sub-audit",
            `Rust 侧缺 ${missing.length}/${live.length} 个订阅——重新声明自愈（缺：${missing
              .map((k) => k.slice(0, 120))
              .join(" | ")}）`,
            "warn",
          );
          for (const key of missing) {
            try {
              const snap = await invoke<unknown>("rt_sub", { key, q: JSON.parse(key) });
              if (snap != null && !keyStore.get(key)) pushData(key, snap as DataMap, true);
            } catch {
              /* 单个失败不挡其余 */
            }
          }
        } catch {
          /* 桥未就绪/窗口销毁：下轮再试 */
        }
      })();
    }, 30_000);
  })();

  return db;
}
