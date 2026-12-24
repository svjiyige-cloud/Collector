import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { db } from "@/lib/realtime";
import { isDesktop } from "@/lib/platform";
import { isAdmin, isReadonly } from "@/lib/platform-auth";
import { settingRowId } from "@/lib/setting-scope";
import { SETTING_KEYS, isTelemetrySettingKey } from "@/lib/setting-keys";
import { readonlyDraftValue } from "@/lib/readonly-core";

/** member 写 settings 的提示去抖（会话一次——拦截在写路径，非弹层态）。 */
let warnedNoSettingWrite = false;

/**
 * 云端个人偏好（settings entity，RealtimeDB 实时同步）。
 *
 * 行 id = 偏好名，value = json 值。useSetting 返回 [值, 写函数]：
 * 写 = transact update（upsert），任何端的写入经 WS live query 推到所有端。
 *
 * 双模式（2026-09-28 quick 被动实例）：
 * - 主窗/普通端 = live 模式（WS live query，现状）；有效值变化时**双写
 *   localStorage 镜像**（collector:setting:<name>）——供 quick 跨窗读
 * - 桌面 quick 小窗 = 镜像模式：**零 WS**（SDK passive 实例）——读镜像 +
 *   storage 事件实时收主窗改动（同 origin 广播，主题跨窗同步同款通道）；
 *   写 = 本地镜像 + transact 入队（主窗 flusher 代发，云端最终一致）
 *
 * 乐观更新（模块级共享 store，跨组件实例）：vendor SDK 的 transact 无
 * SDK 级乐观预演（发 WS 等 ack，live query 数据等回包才变）——不加乐观
 * 的话网络慢/断线时「点了没反应」（真机踩过）。且乐观值必须**模块级共享**：
 * 组件内 useState 只让写入方（设置面板）自己看见，读方（Main 的
 * openExternal）是另一实例，等回包期间/写失败时拿到旧值 → 切换了不生效
 * （真机踩过第二批）。写入方 set → store 立即变 + 广播，所有实例同帧读到。
 * 云端值真正变化时乐观值让位（写回包 / 他端写入），判定用值级比较（JSON），
 * live query 重推导致的引用变化不误清；写失败乐观值保持（本次会话仍生效，
 * 重启回退——静默语义不变，下次改动重写）。
 *
 * 存储分层原则：个人偏好放这里（云端跨端同步）；仅本机临时/机器相关状态
 * 才进 localStorage——outbox 待同步队列、访问口令、本机快捷键录制、Dock
 * 隐藏、主题。fallback 可传旧 localStorage 值（历史偏好未上云时保持生效，改动即上云）。
 * 镜像是**派生缓存**（live 端的值投影），不属于本机状态，quick 的零连接
 * 实时性靠它，删除即退化为 fallback。
 *
 * 断网读 = fallback；写失败静默（下次改动重写），不阻塞 UI。
 */

/** 桌面 quick 小窗判定（与 realtime.ts 的 passive 判定同源同式）。 */
const QUICK_WIN =
  isDesktop && typeof location !== "undefined" && location.hash.startsWith("#/quick");

const mirrorKey = (k: string) => `collector:setting:${k}`;

function readMirror<T>(k: string): T | undefined {
  try {
    const raw = localStorage.getItem(mirrorKey(k));
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeMirror(k: string, v: unknown) {
  try {
    localStorage.setItem(mirrorKey(k), JSON.stringify(v));
  } catch {
    // 尽力而为（quota 等）：quick 退化为 fallback，可接受
  }
}

/** 镜像模式（quick 被动窗）：读 localStorage 镜像 + storage 事件实时跟随
 *  主窗；写 = 镜像 + transact 入队（主窗代发）。
 *  **成员命名空间行同样吃镜像**（2026-10-30 collector_5f2151e2 翻案）：镜像键
 *  不区分账号（`collector:setting:<key>`），但整组 `collector:setting:*` 随
 *  账号数据域停放/还原（account-scope）——还原到 live 的**就是当前账号自己的
 *  那份**，读它不会串号。2026-10-27 65016e6 的「成员不吃镜像」是当时成员
 *  写不了 settings、镜像只可能是共用行抄来的别人值；2026-10-28 c2887e1 起
 *  成员有自己的可写命名空间行，镜像天然跟着自己的行走。 */
function useSettingMirror<T>(key: string, fallback: T): [T, (v: T | ((prev: T) => T)) => void] {
  const read = () => readMirror<T>(key) ?? fallback;
  const [v, setV] = useState<T>(read);
  useEffect(() => {
    const h = (e: StorageEvent) => {
      if (e.key === mirrorKey(key)) setV(read());
    };
    window.addEventListener("storage", h);
    return () => window.removeEventListener("storage", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = (nv: T | ((prev: T) => T)) => {
    const val = typeof nv === "function" ? (nv as (p: T) => T)(v) : nv;
    const row = settingRowId(key);
    setV(val);
    writeMirror(key, val);
    void db.transact(db.tx.settings[row].update({ key: row, value: val })).catch(() => {});
  };
  return [v, set];
}

const optimistic = new Map<string, unknown>();
/** 各 key 最近一次乐观写入的时间（让位防误清，见下方 effect 注释）。 */
const optimisticAt = new Map<string, number>();
const optimisticCbs = new Set<() => void>();
const emitOptimistic = () => optimisticCbs.forEach((cb) => cb());

// ── 偏好订阅行集（2026-12-05 collector_69cca5ac：全表 {settings:{}} → 白名单
//    $in 精准订阅——settings 表里 auditLog/digest:*/deviceLog:*/learnLog 等
//    日志报告巨行（全表实测 1.14MB）不再进常驻管道，noticeSeen 等水位小帧
//    增量直达，见 setting-keys.ts 头注释）──
/** $in 单块上限：服务端 DO SQLite 变量上限 100（where 参数 + 评估 id 批要
 *  留预算，unified-service splitPutByWhere 的预算式 chunk 按 92 封顶），80
 *  留余量。 */
const SUB_CHUNK = 80;
/** 固定订阅块数（hooks 数量必须稳定——空块挂 useQuery(null) 零订阅开销）。
 *  2 块 = 160 个偏好 key 上限，现 66 个，余量充足；超限时加第三条 useQuery。 */
const SUB_CHUNKS = 2;

/** 动态登记的偏好 key（useSetting 挂载时遇到白名单外的 key 自动入集——
 *  漏登记不致命，代价一次重订往返）。 */
const extraSubKeys = new Set<string>();
/** 当前订阅行 id（SETTING_KEYS ∪ extra − 毒瘤，经 settingRowId 按当前
 *  身份换算；排序稳定——分块切块随集合增长只追加尾块）。 */
let subRowIds: string[] = [];
/** 行集版本（变化 bump → 全部消费 hook 重渲换查询 key 重订）。 */
let subVersion = 0;
const subCbs = new Set<() => void>();

function computeSubRowIds(): string[] {
  const keys = [...new Set([...SETTING_KEYS, ...extraSubKeys])].filter(
    (k) => !isTelemetrySettingKey(k)
  );
  return [...new Set(keys.map((k) => settingRowId(k)))].sort();
}

function recomputeSubRows(): void {
  const next = computeSubRowIds();
  if (next.length === subRowIds.length && next.every((x, i) => x === subRowIds[i])) return;
  subRowIds = next;
  subVersion++;
  subCbs.forEach((f) => f());
}
subRowIds = computeSubRowIds();
// 登录/登出/切号（SPA 内不 reload 的路径）：身份变 → 行 id 命名空间换算变
//（成员 u:<uid>: 前缀），重算重订。切号 reload 的主路径模块重建自然覆盖。
// ⚠️ 事件名用字面量（platform-auth 的 AUTH_EVENT 同值）——静态 import 会在
// platform-auth→relay→settings 环上 TDZ（求值顺序反向时 AUTH_EVENT 未初始
// 化，dev 实测 ReferenceError；setting-scope 零 import 同款手法）。
if (typeof window !== "undefined") {
  window.addEventListener("collector:auth-changed", () => recomputeSubRows());
}

/** 白名单分块查询形状（与 seedSettingsFromMirrors 的种子形状必须 JSON 全等
 *  ——seedQuery/订阅都按查询 JSON 做 key）。 */
function subChunkQuery(i: number): { settings: { $: { where: { id: { $in: string[] } } } } } | null {
  const part = subRowIds.slice(i * SUB_CHUNK, (i + 1) * SUB_CHUNK);
  return part.length
    ? { settings: { $: { where: { id: { $in: part } } } } }
    : null;
}

interface SettingRow {
  id: string;
  value?: unknown;
}

/** 白名单订阅 hook（useSetting / Onboarding 共用）：固定 SUB_CHUNKS 条
 *  useQuery，合并各块 settings 行。fromCache = 任一块仍是种子/未达（冷启动
 *  判定信号，语义与旧全表订阅的单条 fromCache 等价）。 */
export function useSettingRows(): {
  rows: SettingRow[] | null;
  fromCache: boolean;
} {
  // 行集版本变化 → 重渲 → chunks 换新对象 → useQuery 换 key 重订
  useSyncExternalStore(
    (cb) => {
      subCbs.add(cb);
      return () => {
        subCbs.delete(cb);
      };
    },
    () => subVersion,
    () => subVersion
  );
  // subRowIds 只随 subVersion bump 变化（recomputeSubRows 单点维护）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 模块级行集由 subVersion 驱动
  const chunks = useMemo(
    () => Array.from({ length: SUB_CHUNKS }, (_, i) => subChunkQuery(i)),
    [subVersion]
  );
  const r1 = db.useQuery(chunks[0]);
  const r2 = db.useQuery(chunks[1]);
  const rows1 = (r1.data as Record<string, SettingRow[]> | null)?.settings ?? null;
  const rows2 = (r2.data as Record<string, SettingRow[]> | null)?.settings ?? null;
  const rows = rows2 ? (rows1 ?? []).concat(rows2) : rows1;
  return { rows, fromCache: r1.fromCache || (chunks[1] !== null && r2.fromCache) };
}

/** key 的行未在白名单订阅内时动态入集（幂等）。毒瘤键不入集——它们走
 *  useTelemetrySetting 的定点订阅，混进来等于把巨行塞回常驻管道。 */
function ensureRowSubscribed(key: string): void {
  if (isTelemetrySettingKey(key)) return;
  if (extraSubKeys.has(key) || SETTING_KEYS.includes(key)) return;
  extraSubKeys.add(key);
  recomputeSubRows();
}

export function useSetting<T>(key: string, fallback: T): [T, (v: T | ((prev: T) => T)) => void] {
  // quick 被动窗走镜像（QUICK_WIN 模块级常量，同窗恒定分支——hook 调用
  // 形状稳定；eslint hook 规则误报）
  // eslint-disable-next-line react-hooks/rules-of-hooks
  if (QUICK_WIN) return useSettingMirror(key, fallback);

  // 白名单外的偏好 key 动态入集（幂等——首次加入 bump 重订，之后 no-op）
  ensureRowSubscribed(key);
  const { rows } = useSettingRows();
  return useSettingFromRows(key, fallback, rows);
}

/** 毒瘤键（auditLog/learnLog/voiceLog 等大 value 日志行）的定点订阅入口
 *  （2026-12-05 collector_69cca5ac）：单行 $in 订阅——设置页诊断面板等
 *  消费点**挂载才订阅、卸载即退订**（桥接层同 key 引用计数），巨行只在
 *  用户真正打开面板时走一次管道，不再毒化常驻偏好订阅。语义与 useSetting
 *  完全一致（乐观更新/让位/镜像/成员写拦截复用同一实现）。 */
export function useTelemetrySetting<T>(
  key: string,
  fallback: T
): [T, (v: T | ((prev: T) => T)) => void] {
  // eslint-disable-next-line react-hooks/rules-of-hooks
  if (QUICK_WIN) return useSettingMirror(key, fallback);
  const rowId = settingRowId(key);
  const q = useMemo(
    () => ({ settings: { $: { where: { id: { $in: [rowId] } } } } }),
    [rowId]
  );
  const { data } = db.useQuery(q);
  const rows = (data as Record<string, SettingRow[]> | null)?.settings ?? null;
  return useSettingFromRows(key, fallback, rows);
}

/** useSetting 的共享主体：给定订阅行集（白名单分块 / 定点单行均可），
 *  云端值解析 + 乐观叠加 + 镜像双写 + 写函数。 */
function useSettingFromRows<T>(
  key: string,
  fallback: T,
  rows: SettingRow[] | null
): [T, (v: T | ((prev: T) => T)) => void] {
  // 账号数据域（2026-10-27 collector_fa1ff936「切号后分类还是上一个账户的」）：
  // 成员账户读自己命名空间的行（`u:<uid>:<key>`），主人/管理员沿用裸行名——
  // 见 lib/setting-scope.ts。镜像键仍是裸名（account-scope 按账号停放/还原）。
  const rowId = settingRowId(key);
  const cloud = rows?.find((r) => r.id === rowId)?.value as T | undefined;

  // 订阅共享乐观 store（跨实例即时可见）
  const subscribe = useCallback((cb: () => void) => {
    optimisticCbs.add(cb);
    return () => {
      optimisticCbs.delete(cb);
    };
  }, []);
  const local = useSyncExternalStore(
    subscribe,
    () => optimistic.get(key) as T | undefined
  );

  // 云端值真变（值级）→ 乐观让位（写回包/他端写入）；引用重推不误清。
  // ⚠️ 写后 5s 防误清窗（2026-10-05 真机实锤）：applyRelay 类开关在写入的
  // 同时 setUrl 热切换 → WS 立即重连 → 重连后 live query 重推**旧云端值**
  //（transact 还在队列没到服务端）——cloudKey 变化触发让位、乐观被清，
  // UI 弹回旧值（真机「点开中转不打钩、再点才好」的根因；web/dev 连接稳
  // 重连快，弹回窗口几十 ms 看不见）。写后 5s 内的 cloud 异动不让位——
  // 自己的 ack 也在窗内到达且值=乐观值（无冲突，让不让位结果一致）；他端
  // 写入撞窗的代价是延迟 ≤5s 生效，可接受
  const cloudKey = JSON.stringify(cloud);
  useEffect(() => {
    const at = optimisticAt.get(key);
    if (at !== undefined && Date.now() - at < 5000) return;
    optimisticAt.delete(key);
    if (optimistic.delete(key)) emitOptimistic();
  }, [cloudKey, key]);

  // 离线冷启动 fallback 链加镜像（2026-09-28 用户定调「离线优先」）：live
  // 端每次有效值变化都会双写 mirror（下方 effect），断网重启时 cloud 拉不到
  // → 用上次镜像值而非出厂默认（词表/键位等全部偏好离线保留）。
  // **成员命名空间行同样吃镜像**（2026-10-30 collector_5f2151e2 翻案）：镜像键
  // 虽不区分账号，但整组 `collector:setting:*` 随账号数据域停放/还原
  //（account-scope）——live 里的就是当前账号自己那份，读它不会串号。
  // 2026-10-27 65016e6 的「成员不吃镜像」写于成员还写不了 settings 的年代
  //（镜像只可能是共用行抄来的主人值）；2026-10-28 c2887e1 成员有了自己的可写
  // 命名空间行后，镜像跟着自己的行走——还跳过镜像的直接后果是**切号/冷启动
  // 时每个偏好都先退回出厂默认，等云端帧才恢复**：dierbo 账户切过去必先看到
  // 收件横幅「3 条新内容」（shared 水位 shareSeenAt 读到 0）、通知/提醒/疑问
  // 水位同病，一两秒后才自然消失（用户实锤「状态没持久化，一切换就回来」）。
  const localCopy = readMirror<T>(key);
  // 只读分享身份（2026-11-20）：本域草稿值优先（用户在本机改过偏好——切号
  // 草稿随域停放/还原；云端值仍垫在下面兜底）
  const draft = readonlyDraftValue("settings", rowId) as T | undefined;
  const effective =
    local !== undefined
      ? local
      : draft !== undefined
        ? draft
        : cloud !== undefined
          ? cloud
          : (localCopy ?? fallback);
  // 有效值变化 → 双写镜像（quick 被动窗的实时数据源；本窗写/云端推送都覆盖）
  const effectiveKey = JSON.stringify(effective);
  useEffect(() => {
    writeMirror(key, effective);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, effectiveKey]);

  // setter 支持函数式（2026-10-20 `+新分类` 词表追加场景）：prev 取本窗
  // 有效值（optimistic ∪ cloud 最新）——闭包旧值整组写回会洗掉他端刚建的
  // 分类；值形式照旧兼容
  const set = (v: T | ((prev: T) => T)) => {
    // 多用户写侧收口（2026-10-25；2026-10-28 用户定案「成员要有独立的账户
    // 和操作空间」改口径）：admin 实体级全权；成员只放行**自己的命名空间行**
    //（u:<uid>:<key>——服务端 permissions 的 selfWriteRowIdPrefix 同口径硬
    // 收口，本端预拦只是省掉注定失败的往返），共用行（release/routerStatus/
    // deviceLog:*）与主人的裸行成员只读（成员 UI 本无写入口，toast 兜底）
    const rowId = settingRowId(key);
    if (!isAdmin() && !isReadonly() && rowId === key) {
      if (!warnedNoSettingWrite) {
        warnedNoSettingWrite = true;
        // 文案走 i18n（2026-10-28 英文环境弹中文实锤）；刻意动态 import——
        // i18n → platform-auth → relay → 本模块是一条环，静态引会踩 TDZ
        //（main.tsx 的 i18n TDZ 事故同源，setting-scope 零 import 先例）
        import("@/i18n").then(({ tCurrent }) =>
          toast.error(tCurrent("settings.memberReadonly"))
        );
      }
      return;
    }
    const val = typeof v === "function" ? (v as (p: T) => T)(effective) : v;
    optimistic.set(key, val);
    optimisticAt.set(key, Date.now()); // 让位防误清窗起点（见上方 effect 注释）
    emitOptimistic();
    void db.transact(db.tx.settings[rowId].update({ key: rowId, value: val })).catch(() => {});
  };
  return [effective, set];
}

// ── settings 订阅本地种子（2026-10-27 collector_06ff371e「本地优先自检」）──
// 桥接路径（Android/桌面）没有 JS SDK 的 rt-cache（IndexedDB SWR），settings
// 订阅冷启动全等网络 init——词表/偏好虽有上方 fallback 链的镜像兜底，但那是
// 「每键 hook 挂载过才焐热」的补丁式覆盖。把镜像全集一次性种进 {settings:{}}
// 订阅（与 use-items 的快照种子同款手法），settings 消费面统一本地优先：
// 冷启动 cloud 值即时来自本地镜像，init 到达权威覆盖（seedQuery 幂等——权威
// 帧已到不覆盖；种子 fresh=false 不挡后续 rt-data）。web 路径已有 rt-cache，
// 种子是冗余无害的双保险。
// 行 id 口径对齐 settingRowId：镜像键是裸名，行 id 按当前账号换算——成员
// 命名空间行（u:<uid>:key）**同样种**（2026-10-30 collector_5f2151e2：镜像
// 随账号数据域停放/还原，live 里那份就是本账号自己的值；不种的话成员的
// 水位/词表/开关冷启动一律先回出厂默认，等云端 init 才恢复——切号后横幅
// 「先冒出来再消失」即此）。共用行（release/routerStatus/deviceLog:*）
// settingRowId 恒返回裸键，天然同口径。
function seedSettingsFromMirrors(): void {
  try {
    const pre = mirrorKey("");
    const rows: { id: string; value: unknown }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(pre)) continue;
      const key = k.slice(pre.length);
      const id = settingRowId(key);
      try {
        const v = JSON.parse(localStorage.getItem(k) ?? "");
        // null 不进种子（useSetting 值域无 null；"undefined" 哨兵 parse 抛错走
        // catch）——防 null cloud 值毒化 effective 链
        if (v !== null && v !== undefined) rows.push({ id, value: v });
      } catch {
        /* 坏值镜像跳过，权威帧兜底 */
      }
    }
    // 2026-12-05 白名单分块订阅：种子按块种（形状与 subChunkQuery JSON 全等
    // ——seedQuery/订阅同按查询 JSON 做 key）。毒瘤行的镜像若存在也会被
    // include 过滤（不在 subRowIds），不进种子。
    for (let i = 0; i < SUB_CHUNKS; i++) {
      const part = subRowIds.slice(i * SUB_CHUNK, (i + 1) * SUB_CHUNK);
      if (!part.length) continue;
      const partRows = rows.filter((r) => part.includes(r.id));
      db.seedQuery(
        { settings: { $: { where: { id: { $in: part } } } } },
        { settings: partRows }
      );
    }
  } catch {
    /* 尽力而为：种子失败退回每键 fallback 链（既有行为） */
  }
}
seedSettingsFromMirrors();

/** 「删除无需确认」偏好上云迁移（2026-11-23 collector_27e1bed9 用户实锤
 *  「我勾选了删除无需确认，怎么桌面端删除通知还要确认」）：旧实现只写本机
 *  localStorage，他端勾选在本机不生效。本机旧键为开、云端行尚未建立 →
 *  写一次云端，把已勾选设备的偏好推给全端；云端行已存在则尊重云端值
 *  （用户后来在他端关掉，不会被别的设备的旧键顶回）。离线/桥接后端无
 *  queryOnce/写失败一律静默，下次启动再试。 */
export async function migrateSkipDeleteConfirmSetting(): Promise<void> {
  try {
    if (localStorage.getItem("collector:skipDeleteConfirm") !== "1") return;
    const row = settingRowId("skipDeleteConfirm");
    const q = db as unknown as {
      queryOnce?: (query: unknown) => Promise<{ data: unknown }>;
    };
    if (typeof q.queryOnce !== "function") return;
    const res = await q.queryOnce({ settings: { $: { where: { id: row } } } });
    const rows = (res?.data as { settings?: unknown[] } | null)?.settings;
    if (Array.isArray(rows) && rows.length > 0) return;
    await db.transact(db.tx.settings[row].update({ key: row, value: true }));
  } catch {
    /* 尽力而为：迁移失败不影响本机读路径（skipDeleteConfirm 仍读旧键） */
  }
}
