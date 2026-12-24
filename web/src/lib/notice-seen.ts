// ─── 通知已读的本地在途镜像（2026-11-25 collector_af10a5a4「通知已读状态
//     重装后回退」）───
// 背景（与 collector_0b08897c 待阅已读回退同根）：「知道了」写 settings 行
// noticeSeen/noticeReadBefore，走 Rust WAL 先落盘再补发——连接 churn / 升级
// 重装杀进程期间写在途（当晚实锤：noticeSeen 行的 YqLgTxz2 在用户报障 3
// 分钟后才落库），期间新进程按服务端真值起视 → 已读通知复活成未读。
//
// 镜像语义（markReviewed 的 patchSnapshotMeta 同哲学——自己的动作自己先记）：
// - markSeen / advanceReadBefore 时同步把 id / 水位写进 localStorage（在途
//   记账，跨重启跨窗口存活）；
// - 消费侧（横幅 / 通知中心 / Ask 计数 / 到达提醒）把镜像并入有效已读集、
//   有效水位取 max——写在途期间已读态不回退；
// - 写落库后服务端行自然含该 id / 水位（并集幂等，无需主动对账）；镜像条
//   目 TTL 7 天 兜底——写被毒条隔离等彻底丢的形态，过期退回
//   服务端真值（配合 rt-drain-stuck 的 toast，用户知道重标一次）。
import { localRows } from "./local-rows";
import { useSyncExternalStore } from "react";
import { receiptItemId, receiptPrefix } from "./notice-receipts";

const SEEN_KEY = "collector:notice-seen-pending";
const BEFORE_KEY = "collector:notice-read-before-pending";
const EV = "collector:notice-seen-pending";
/** 镜像条目 TTL：写彻底丢（毒条隔离）时退回服务端真值的期限。 */
const TTL_MS = 7 * 24 * 3600_000;
interface PendingEntry {
  id: string;
  at: number;
}

const waiting = localRows<PendingEntry>(SEEN_KEY, r => r.id);
function readPending(): PendingEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const now = Date.now();
    return [...waiting.all().values()].filter(e => now - e.at < TTL_MS);
  } catch { return []; }
}

function bust(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EV));
}

/** 已读 id 镜像写入（桌面桥在等权威帧时保留本地反馈）。 */
export function pendingSeenAdd(ids: string[]): void {
  if (ids.length === 0) return;
  try {
    const at = Date.now();
    for (const e of waiting.all().values()) if (at-e.at >= TTL_MS) waiting.remove(e.id);
    for (const id of ids) waiting.put({id,at});
  } catch { /* 写盘失败时由 Rust WAL 重放。 */ }
  bust();
}

export function pendingSeenRemove(ids: ReadonlySet<string>): void {
  try {
    const entries = waiting.all();
    for (const id of ids) if (entries.has(id)) waiting.remove(id);
  } catch {}
  bust();
}

/** 时间水位镜像写入（advanceReadBefore 调用；只增不减——max 语义）。 */
export function pendingReadBeforeAdvance(v: number): void {
  if (typeof v !== "number" || !v || v <= 0) return;
  if (typeof localStorage === "undefined") return;
  try {
    const cur = Number(localStorage.getItem(BEFORE_KEY) ?? "0");
    if (v > cur) {
      localStorage.setItem(BEFORE_KEY, String(v));
      bust();
    }
  } catch {
    /* quota：跳过（watermark 镜像缺失只丢「全部知道了」的保护，单条不受影响） */
  }
}

export interface PendingNoticeSeen {
  /** 在途已读 id（含 TTL 过滤；引用随版本稳定）。 */
  ids: string[];
  rejected: ReadonlySet<string>;
  /** 在途时间水位（与服务端行取 max 用）。 */
  readBefore: number;
}

/** 消费侧 hook（横幅 / 通知中心 / Ask 计数 / 到达提醒）：镜像值随 LS 变化
 *  （跨窗 storage 事件 + 本窗写入事件）重取。 */
export function usePendingNoticeSeen(): PendingNoticeSeen {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EV, cb);
      window.addEventListener("storage", cb);
      return () => {
        window.removeEventListener(EV, cb);
        window.removeEventListener("storage", cb);
      };
    },
    () => {
      if (typeof localStorage === "undefined") return EMPTY;
      const ids = readPending().map((e) => e.id);
      const readBefore = Number(localStorage.getItem(BEFORE_KEY) ?? "0") || 0;
      // 快照缓存：同值同引用（useSyncExternalStore 要求 getSnapshot 引用稳定，
      // 每次新数组会让 React 认为恒变重渲）
      if (cacheVal && cacheVal.readBefore === readBefore && cacheVal.rejected === rejected &&
          cacheVal.ids.length === ids.length && ids.every((id,i) => cacheVal!.ids[i] === id)) return cacheVal;
      return cacheVal = { ids, readBefore, rejected };
    },
    () => EMPTY
  );
}
// SDK 对原先不存在的 update 行没有可还原的旧行。只忽略明确被拒且没有
// 服务端 updated_at 的乐观行；其他设备成功写入同一记录时，权威帧照常生效。
let rejected = new Set<string>();
export function rejectReceiptRows(rows: string[], uid: string | null) {
  if (!uid) return;
  const ids = new Set<string>();
  for (const row of rows) {
    const id = receiptItemId(row, receiptPrefix(uid));
    if (id) ids.add(id);
  }
  if (!ids.size) return;
  rejected = new Set([...rejected, ...rows]);
  pendingSeenRemove(ids);
  bust();
}

export function retryReceiptRows(rows: string[]) {
  if (!rejected.size || !rows.some((id) => rejected.has(id))) return;
  rejected = new Set(rejected);
  for (const id of rows) rejected.delete(id);
  bust();
}

const EMPTY: PendingNoticeSeen = { ids: [], readBefore: 0, rejected };
let cacheVal: PendingNoticeSeen | null = null;
