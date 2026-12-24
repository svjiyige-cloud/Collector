// ─── 账号数据域隔离（2026-10-27 collector_3bc70d53 / cGcZLcsK「切账户不要清
// 空本地数据，要做的是隔离」「一进来先是空白，要能看到本账号的数据」）───
//
// 演变：Syh6yz1w（同日早间）为治「切号后旧数据残留」上了「uid 变更即清场」
// ——残留是治住了，但把本地优先应用的根本（离线可用的本地数据）一刀砍掉：
// 切一次号，上一个账号的全部本地条目/草稿/队列蒸发；而且清场后新账号没有
// 任何快照可垫场，**首帧只能空白**（CgZLcsK 的直接成因）。
//
// 现行方案：**按数据域命名空间存 + 换域换空间**（park / restore），一条不丢、
// 一条不串。数据域 tag = `<appId>/<uid>`（团队 × 账号；见文末多租户段）：
//   live 键空间（其他模块零改动，键名照旧）：
//     collector:items-snapshot / collector:setting:* / realtime_mutations:*
//   停放键空间（离开的数据域挪到这里）：
//     collector:acct:<appId>/<uid>:<live 键>
// boot 时比对 collector:scope-uid（= live 键空间当前属主 tag）与当前 tag：
//   - 不同 → park(旧属主) 再 restore(新 tag)：新域的缓存**同步**回到 live，
//     首帧就有本域数据（IDB 主存同理由 snapshot.ts 按 tag 分键）
//   - 相同 → 零成本快路径（live 为空则从 park 还原一次——上次切换中断的自愈）
//   - 无属主（旧版本升级首启）→ 直接认领：live 键归当前数据域
//
// IDB 不走 park：快照主存键自带 tag（snapshot.ts 的
// `items-snapshot@<appId>/<uid>`）——那份是权威本地副本，localStorage 副本
// 只是同步首帧的加速层（park 失败只损失「切回来首帧略慢」，IDB 主存还在），
// 所以停放区不必替它做备份。
//
// 清除的只剩两类**非数据**：`realtime_ticket:*`（凭据，换号必须弃）；query
// 结果缓存 IDB `unified-realtime-swr`（同一份 DB 无法按账号分区，且它是服务
// 端行的派生缓存不是本地数据——不删就会把旧账号的订阅帧喂给新账号）。切号后
// 两个账号的 SWR 缓存都会重建，条目本身由快照/IDB 主存保管，不丢。
//
// 设备级偏好（主题/键位/语言/图标缓存/剪贴板记账/账号簿/邀请链接等）不
// park：分层原则里「仅本机临时/机器相关状态」跨账号共用是设计内。
//
// ⚠️ 本模块刻意**零静态 import**：platform-auth 顶层会拉起 relay→settings→
// realtime 环（main.tsx 的 i18n TDZ 事故同源），auth uid 就地解析
// collector:platform-auth——键名与 platform-auth.ts 的 KEY 刻意重复定义
// （OPERATOR_EMAIL 先例，防循环依赖的既定手法）。诊断日志走动态 import。
//
// 2026-10-28 多租户（团队 = 平台 realtime app，契约 docs/claude/multi-tenant.md）：
// 数据域从 `<uid>` 扩成 **`<appId>/<uid>` 双维度**——同一账号在不同团队是两份
// 完全独立的数据（快照/词表/水位/草稿各归各的）。标记值、停放前缀、IDB 键
// 全部换 tag 形态；旧版本的裸 uid 标记/停放键/IDB 键在 boot 一次性迁移到
// `unified-collector/<uid>`（迁移只搬不删数据）。
const AUTH_KEY = "collector:platform-auth";
const SCOPE_KEY = "collector:scope-uid";
const APP_KEY = "collector:app";
/** 默认团队 app id（与 lib/app-scope 的 DEFAULT_APP_ID 同值——刻意重复定义，
 *  本模块保持零静态 import，见文件头）。 */
const DEFAULT_APP = "unified-collector";
const SWITCH_FLAG = "collector:account-switched";
const SWITCH_FLAG_TTL = 60_000;
const PARK_PREFIX = "collector:acct:";
/** 停放区 LRU 索引（数组，最近的在前）——localStorage 配额有限，只留最近
 *  两个账号的停放数据；更早的账号靠 IDB 主存（按 uid 分键）还原。 */
const PARK_INDEX = "collector:acct.index";
const PARK_KEEP = 2;

// 账号数据缓存清单（增删新缓存时同步维护——判据：内容属于某个账号的条目
// /设置/记账，而非设备偏好）：
// - 快照与墓碑/回收站（snapshot.ts/trash.ts）
// - 图片与旧 outbox（editor-images/outbox 迁移）+ 语音延迟同步的 hold 槽
// - settings 镜像（useSetting 的 localStorage 副本——词表/热词/开关镜像）+
//   学习模型白名单镜像
// - 各记账水位（提醒/发给我的/疑问已看/AI 归类/自动派发）——键
//   内容全是旧账号条目的 id
// - quick 草稿与历史（旧账号的输入内容）
// - SDK 写队列（realtime_mutations:*——换号补发会跨账号污染，必须随账号走）
const DATA_KEYS = [
  "collector:items-snapshot",
  "collector:deletions",
  "collector:trash",
  "collector:cos-migrate",
  "collector:image-outbox",
  "collector:outbox",
  "collector:reminded",
  "collector:shared-seen",
  "collector:notice-seen-pending",
  "collector:notice-read-before-pending",
  "collector:askSeen",
  "collector:autoCat:lastSeen",
  "collector:autoRun:seen",
  "collector:memberMentions",
  "collector:draft",
  "collector:draft-quick",
  "collector:quick-stash", // /草稿 暂存栈（2026-11-07）：本机搁置的草稿属账号数据，切号同弃
  "collector:learnModels:v4",
  // 只读分享身份的本地草稿（2026-11-20）：按域停放/还原——切回只读身份草稿
  // 还在，且绝不串到其他账户（只读快照/草稿隔离是需求红线）
  "collector:ro-draft",
];
const DATA_PREFIXES = [
  "collector:ro-draft:row:",
  "collector:trash:row:",
  "collector:image-outbox:row:",
  "collector:metaPatches",
  "collector:file-replica-queue",
  "collector:file-replica-queue:row:",
  "collector:metaPatches:row:",
  "collector:items-snapshot:row:",
  "collector:deletions:row:",
  "collector:notice-seen-pending:row:",
  "collector:setting:",
  "collector:draft-quick:",
  "collector:rt-hold:",
  "collector:members-data:", // 成员表快照：团队不同成员不同（键已带 uid，仍需按 app 分）
  "collector:share-tr:", // 收件侧 AI 译文缓存（2026-10-28）：收件条目内容的翻译属于账号数据
  "collector:notice-tr:", // 通知外文块的机器译文缓存（2026-12-24）：通知是个人数据，译文跟着账号走
  "collector:noticeNotified", // 通知到达去重记账（2026-10-30）：键内容全是条目 id，
  // 且已按数据域二次分键（`collector:noticeNotified:<tag>`）——停放保一手，
  // 切号不把上一个账户的到达记录带过去
  "collector:sharedNotified", // 收件通知到达去重（2026-10-30 同款）：同上，
  // 已按数据域二次分键（`collector:sharedNotified:<tag>`）
  "realtime_mutations:",
];
/** 换号必弃（凭据，不是数据）。 */
const DROP_PREFIXES = ["realtime_ticket:"];
// IDB 两库（键名/库名与实现侧刻意重复定义的契约）：
// - snapshot.ts 的主存（db「collector」/ kv / items-snapshot@<uid>；@ 前是
//   旧版本的单键名，升级首启一次性迁移到这里）
const IDB_SNAPSHOT_DB = "collector";
const IDB_SNAPSHOT_STORE = "kv";
const IDB_SNAPSHOT_KEY = "items-snapshot";
const SWR_DB = "unified-realtime-swr";

function currentUid(): string | null {
  try {
    const a = JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null") as
      | { uid?: string }
      | null;
    return a?.uid ?? null;
  } catch {
    return null;
  }
}

/** 当前团队 app id（就地从 `collector:app` 读——本模块零静态 import，见文件头）。
 *  ⚠️ 形状校验与 lib/app-scope 的 currentAppId 同口径：手改 localStorage 塞进
 *  带 `/`/`:` 的脏值会把 tag 与停放键分隔符搞乱（隔离全失效），坏值一律回默认。 */
const APP_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
function currentApp(): string {
  try {
    const v = localStorage.getItem(APP_KEY)?.trim();
    return v && APP_ID_RE.test(v) ? v : DEFAULT_APP;
  } catch {
    return DEFAULT_APP;
  }
}

/** 数据域 tag：`<appId>/<uid>`（appId/uid 都不含 `/` 与 `:`，停放键解析安稳）。 */
function scopeTagOf(uid: string): string {
  return `${currentApp()}/${uid}`;
}

/** live 键空间当前属主 tag（未登录 null）。旧版本只写裸 uid、旧停放键也是
 *  裸 uid 形状——统一在这里归一成 `unified-collector/<uid>`（升级零迁移口径）。 */
function readScope(): string | null {
  try {
    const v = localStorage.getItem(SCOPE_KEY) || null;
    if (!v) return null;
    return v.includes("/") ? v : `${DEFAULT_APP}/${v}`;
  } catch {
    return null;
  }
}

function writeScope(tag: string): void {
  try {
    localStorage.setItem(SCOPE_KEY, tag);
  } catch {
    /* 写不进 = 下次 boot 再走一次恢复（幂等），无害 */
  }
}

/** 当前窗口的数据域 tag（`<appId>/<uid>`；未登录 = null）。快照 IDB 分键
 *  （snapshot.ts）与诊断消费；口径唯一出处。 */
export function currentScopeTag(): string | null {
  const uid = currentUid();
  return uid ? scopeTagOf(uid) : null;
}

/** 弹层/异步路径的诊断留痕（动态 import 保住本模块的零静态依赖）。 */
function diag(kind: string, detail: string, level: "info" | "warn" = "info") {
  void import("@/lib/diag")
    .then((m) => m.logDiag(kind, detail, level))
    .catch(() => {});
}

function lsKeys(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) out.push(k);
    }
  } catch {
    /* 隐私模式：没有可搬的东西 */
  }
  return out;
}

function isDataKey(k: string): boolean {
  return (
    DATA_KEYS.includes(k) || DATA_PREFIXES.some((p) => k.startsWith(p))
  );
}

/** 当前 live 键空间里属于账号数据的键（停放区/控制键不算）。 */
function liveDataKeys(): string[] {
  return lsKeys().filter((k) => !k.startsWith(PARK_PREFIX) && isDataKey(k));
}

/** 把 live 上这些键挪进 tag 的停放区（copy → delete，幂等）。失败时：
 *  快照键宁可删 live（IDB 主存按 tag 分键，数据不会丢，见文件头），其他键
 *  留在 live 保数据完整——隔离的主战场是快照。 */
function park(tag: string, keys: string[]): void {
  const pre = PARK_PREFIX + tag + ":";
  for (const k of keys) {
    let v: string | null = null;
    try {
      v = localStorage.getItem(k);
      if (v == null) continue;
      localStorage.setItem(pre + k, v);
      localStorage.removeItem(k);
    } catch {
      diag("acct-park", `停放失败（${k}）——已保留 live 副本`, "warn");
      if (k === "collector:items-snapshot" || k.startsWith("collector:items-snapshot:row:")) {
        // 大值最容易撞配额：live 只留本账号的，旧账号那份靠 IDB 主存
        try {
          localStorage.removeItem(k);
        } catch {
          /* 尽力而为 */
        }
      }
    }
  }
}

/** 把 tag 停放区的键还原回 live（同步 = 首帧即用）。onlyMissing = 只补 live
 *  里缺的键（中断自愈用：停放值是旧副本，不能盖掉 live 的新值）。 */
function restore(tag: string, onlyMissing = false): number {
  const pre = PARK_PREFIX + tag + ":";
  let n = 0;
  for (const k of lsKeys()) {
    if (!k.startsWith(pre)) continue;
    const liveKey = k.slice(pre.length);
    try {
      if (onlyMissing && localStorage.getItem(liveKey) != null) continue;
      const v = localStorage.getItem(k);
      if (v != null) localStorage.setItem(liveKey, v);
      localStorage.removeItem(k);
      n++;
    } catch {
      diag("acct-restore", `还原失败（${liveKey}）`, "warn");
    }
  }
  return n;
}

function readIndex(): string[] {
  try {
    const a = JSON.parse(localStorage.getItem(PARK_INDEX) ?? "[]") as unknown;
    return Array.isArray(a)
      ? a
          .filter((x): x is string => typeof x === "string")
          // 旧版本索引是裸 uid（2026-10-28 多租户前）——归一成默认团队 tag，
          // 否则第一条 touchIndex 就会把它们当成过期项裁掉（数据白丢）
          .map((x) => (x.includes("/") ? x : `${DEFAULT_APP}/${x}`))
      : [];
  } catch {
    return [];
  }
}

/** 记 tag 为最近使用并裁剪停放区（超出 PARK_KEEP 的数据域直接丢弃停放副本）。
 *  ⚠️ 必须把**离开的数据域**一起记进去（prev）——只记新 tag 会把刚停放好的
 *  上一个数据域当成过期项立刻裁掉，等于白搬（2026-10-27 自测实锤）。 */
function touchIndex(tag: string, prev?: string): void {
  const seen = [tag, ...(prev ? [prev] : []), ...readIndex()];
  const next = seen.filter((u, i) => seen.indexOf(u) === i).slice(0, PARK_KEEP);
  try {
    localStorage.setItem(PARK_INDEX, JSON.stringify(next));
  } catch {
    /* 尽力而为 */
  }
  const keep = new Set(next);
  for (const k of lsKeys()) {
    if (!k.startsWith(PARK_PREFIX)) continue;
    const rest = k.slice(PARK_PREFIX.length);
    const sep = rest.indexOf(":");
    const owner = sep > 0 ? rest.slice(0, sep) : "";
    if (owner && !keep.has(owner)) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* 尽力而为 */
      }
    }
  }
}

/** 旧版本（无 app 维度）的停放键 `collector:acct:<uid>:<key>` → 默认团队 tag
 *  形状。boot 一次性搬移：不搬的话旧的停放数据既不会被任何数据域还原，
 *  还会被 touchIndex 的裁剪当成孤儿删掉（切回旧账号数据凭空少一半）。 */
function migrateLegacyPark(): void {
  const legacy: string[] = [];
  for (const k of lsKeys()) {
    if (!k.startsWith(PARK_PREFIX)) continue;
    const rest = k.slice(PARK_PREFIX.length);
    const sep = rest.indexOf(":");
    if (sep <= 0) continue;
    if (!rest.slice(0, sep).includes("/")) legacy.push(k);
  }
  for (const k of legacy) {
    const rest = k.slice(PARK_PREFIX.length);
    const sep = rest.indexOf(":");
    const owner = rest.slice(0, sep);
    const tail = rest.slice(sep + 1);
    try {
      const v = localStorage.getItem(k);
      if (v != null)
        localStorage.setItem(`${PARK_PREFIX}${DEFAULT_APP}/${owner}:${tail}`, v);
      localStorage.removeItem(k);
    } catch {
      diag("acct-park", `旧停放键迁移失败（${k}）——保留原键`, "warn");
    }
  }
  if (legacy.length > 0)
    diag("acct-park", `旧停放键已迁移到默认团队 tag：${legacy.length} 个`);
}

/** 换号必弃的凭据（JS SDK 的 ws 票缓存）。 */
function dropCredentials(): void {
  for (const k of lsKeys()) {
    if (DROP_PREFIXES.some((p) => k.startsWith(p))) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* 尽力而为 */
      }
    }
  }
}

/** 订阅结果缓存（SWR）跨账号会喂错帧：同一份 IDB 无法按账号分库，换号时
 *  整库丢弃（条目数据本身在快照/IDB 主存，不受影响）。切换团队同理（虽然
 *  切片键自带 appId 维度，仍整库弃——跨 app 派生缓存没有保留价值）。 */
function dropSwrCache(): void {
  try {
    indexedDB.deleteDatabase(SWR_DB);
  } catch {
    /* IDB 不可用 = 本来就没有 */
  }
}

/** JS SDK 写队列（`realtime_mutations:<appId>:<url>`）：换团队**弃，绝不跨
 *  app 重放**（契约表格）。键本身带 appId、跨 app 本不会重放，但重放旧团队
 *  的写会让用户「切回来发现数据变了」——宁可丢队列（服务端仍持有已上网的写）。
 *  账号切换（同 app）不弃：那条路径沿用「随账号停放」，切回来照常补发。 */
function dropSdkQueues(): void {
  for (const k of lsKeys()) {
    if (k.startsWith("realtime_mutations:")) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* 尽力而为 */
      }
    }
  }
}

/** 切团队当场要清的跨 app 缓存（写队列 / 票 / SWR）——app-scope 的切换
 *  执行序第 2 步。幂等。 */
export function clearAppSwitchCaches(): void {
  dropSdkQueues();
  dropCredentials();
  dropSwrCache();
}

/** 旧版本单键主存 → 按 tag 分键（升级首启一次性；live 是什么数据域就归谁）。
 *  认两种旧键名：单键 `items-snapshot`（最老）与 `items-snapshot@<uid>`
 *  （多租户之前按账号分的那版）。 */
function migrateSnapshotDb(tag: string): void {
  try {
    const req = indexedDB.open(IDB_SNAPSHOT_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_SNAPSHOT_STORE))
        req.result.createObjectStore(IDB_SNAPSHOT_STORE);
    };
    req.onerror = () => {};
    req.onblocked = () => {};
    req.onsuccess = () => {
      try {
        const store = req.result
          .transaction(IDB_SNAPSHOT_STORE, "readwrite")
          .objectStore(IDB_SNAPSHOT_STORE);
        const scoped = `${IDB_SNAPSHOT_KEY}@${tag}`;
        const existing = store.get(scoped);
        existing.onsuccess = () => {
          if (existing.result != null) return; // 本数据域主存已就位
          const uid = tag.slice(tag.indexOf("/") + 1);
          const candidates = [IDB_SNAPSHOT_KEY, uid ? `${IDB_SNAPSHOT_KEY}@${uid}` : ""].filter(
            Boolean
          );
          const tryNext = (i: number) => {
            if (i >= candidates.length) return;
            const legacy = store.get(candidates[i]!);
            legacy.onsuccess = () => {
              if (legacy.result == null) return tryNext(i + 1);
              try {
                store.put(legacy.result, scoped);
                store.delete(candidates[i]!);
              } catch {
                /* 迁移失败 = 退回旧键名读（下次写入自然补上） */
              }
            };
          };
          tryNext(0);
        };
      } catch {
        /* store 不存在（新装）= 无需迁移 */
      }
    };
  } catch {
    /* IDB 不可用 */
  }
}

/** 本窗是否在**会话内**换过数据域（切号/切团队当场）：换过之后本窗内存里
 *  的条目仍是旧域的，任何写（快照防抖落盘 / visibilitychange 兜底 / quick
 *  写穿）都会污染新域——写入方据此停笔，直到 reload 重建。 */
let switchedNow = false;
/** 切团队当场（app-scope.setCurrentApp 第 1 步）置位：写入口立即停笔，本窗
 *  随后的 reload 才重建；与 switchedNow 同一消费面（sessionScopeSwitched）。 */
let appFrozen = false;
export function sessionScopeSwitched(): boolean {
  return switchedNow || appFrozen;
}

/** 切团队前的写冻结（切换执行序第 1 步）。 */
export function freezeForAppSwitch(): void {
  appFrozen = true;
}

/** 本窗换域时**离开的**数据域 tag（未换域 = null）。Rust rtstore 用它把旧域
 *  的离线写队列归档回自己的文件（rt_reset 的 prev，见 lib/rt-bridge）。 */
let switchedFrom: string | null = null;
export function previousScopeTag(): string | null {
  return switchedFrom;
}

/** 切换 live 键空间的属主：park 旧域 → restore 新域（同步完成）。 */
function swapScope(prev: string, tag: string): number {
  const keys = liveDataKeys();
  if (keys.length > 0) park(prev, keys);
  const restored = restore(tag);
  dropCredentials();
  dropSwrCache();
  touchIndex(tag, prev);
  diag(
    "acct-switch",
    `数据域切换（${prev} → ${tag}）：${keys.length} 个缓存键停放给上一域，还原 ${restored} 个本域缓存键`
  );
  return restored;
}

/** 按当前「登录 uid + 当前团队」立即换数据域（boot 守卫与「切号/切团队
 *  当场」共用一份逻辑）。
 *  切号窗口收口：`switchAccount` 写完 auth 到 reload 之间有 ~800ms，本窗
 *  若在这段时间触发快照/队列写（防抖落盘、用户操作），会落进**新账号**的
 *  数据域——所以 auth 一变更就当场换域，随后的 reload 走幂等快路径。
 *  切团队（app-scope.setCurrentApp）同理：只写 `collector:app` + reload，
 *  park/restore 交给 reload 后的这次 boot（口径唯一，见 app-scope 文件头）。 */
export function applyAccountScopeNow(): void {
  const uid = currentUid();
  if (!uid) return;
  migrateLegacyPark();
  const tag = scopeTagOf(uid);
  const prev = readScope();
  if (prev && prev !== tag) {
    // 旧键名 IDB 主存归**离开的**数据域（live 里就是它的数据）
    migrateSnapshotDb(prev);
    swapScope(prev, tag);
    switchedNow = true;
    switchedFrom = prev;
  } else if (prev === tag) {
    // 中断自愈：live 里缺的键从停放区补（停放值是旧副本，不盖 live 新值）
    restore(tag, true);
  } else {
    // 首次认领（旧版本升级首启 / 新账号首登）
    migrateSnapshotDb(tag);
  }
  writeScope(tag);
}

/** 显式清空当前 live 下的账号数据缓存（不再用于切号——切号走隔离；保留给
 *  运维/诊断手工清场，幂等、尽力而为）。 */
export function purgeAccountData(): void {
  try {
    for (const k of liveDataKeys()) localStorage.removeItem(k);
  } catch {
    /* 尽力而为 */
  }
  dropCredentials();
  dropSwrCache();
}

/** 当前「uid + 团队」与 live 键空间属主是否不一致（登录门 onPass 用——换号
 *  登录走 reload 换空间，同号登录保持原地的即时切换；切团队后 reload 也走
 *  这里兜一层）。 */
export function accountScopeChanged(): boolean {
  const uid = currentUid();
  if (!uid) return false;
  return readScope() !== scopeTagOf(uid);
}

/** 打切号广播旗（storage 事件叫醒其他窗口 reload；60s TTL 内各窗 boot 幂等
 *  换空间，过期自然失效，下次切换覆盖时戳）。 */
export function broadcastAccountSwitch(): void {
  try {
    localStorage.setItem(SWITCH_FLAG, String(Date.now()));
  } catch {
    /* 尽力而为 */
  }
}

/** 切号/切团队广播旗是否新鲜——「本窗 boot 是换数据域后的首启」跨 reload
 *  信号：内存标记 sessionScopeSwitched() 随 reload 归零，而切换的固定收尾
 *  就是立即 reload（collector_15dec082 悬浮球跟号收口）。 */
export function accountSwitchFlagFresh(): boolean {
  try {
    const at = Number(localStorage.getItem(SWITCH_FLAG));
    return !!at && Date.now() - at < SWITCH_FLAG_TTL;
  } catch {
    return false;
  }
}

/** 浮层窗（Android 浮层是**独立 origin**，localStorage 不共享）的当前团队：
 *  主窗经原生 token.txt 带过来（platform-auth.exportAuthToNative 把 appId 混
 *  在 auth JSON 里）。本模块 boot 早于一切业务模块、且 CollectorBridge 同步
 *  可用——就地 seed 才能让随后的 tag 计算读对（团队切换 ⇒ 浮层下次打开自动
 *  跟随，换空间走同一套 park/restore）。 */
function seedAppFromNative(): void {
  try {
    if (typeof location === "undefined" || !location.hash.startsWith("#/overlay"))
      return;
    const raw = (
      window as unknown as { CollectorBridge?: { getToken?: () => string | null } }
    ).CollectorBridge?.getToken?.();
    if (!raw) return;
    const app = (JSON.parse(raw) as { appId?: string }).appId;
    if (app && /^[a-z][a-z0-9-]{0,31}$/.test(app) && localStorage.getItem(APP_KEY) !== app)
      localStorage.setItem(APP_KEY, app);
  } catch {
    /* 尽力而为：读不到就按本机现值（缺省默认团队） */
  }
}

// ── boot 守卫 + 切号广播监听（模块体执行 = main.tsx 首位 import 时）───
if (typeof window !== "undefined") {
  seedAppFromNative();
  applyAccountScopeNow();
  // 旗新鲜只作「其他窗口该 reload 了」的信号（本窗的数据域由 uid 比对驱动，
  // 不清数据——同号来回切时本地数据原地保留，这正是本地优先的要求）
  if (currentUid() && accountSwitchFlagFresh())
    diag("acct-switch", "切号广播旗新鲜：其他窗口将 reload 换数据域");
  window.addEventListener("storage", (e) => {
    // 其他窗口切号/退出：就地 reload（本窗 boot 守卫自会换域/回登录门）
    if (e.key === SWITCH_FLAG) window.location.reload();
  });
}
