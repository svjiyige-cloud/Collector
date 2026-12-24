// 每个账号、每类行独立保存服务端时间和数据。只对不做物理删除的行使用，
// 撤销也必须写明值。游标和行在同一事务提交，断电或超额不会跳过数据。
import { openIdb } from "./idb-kv";

export type StateRow = { id: string; updated_at?: number; value?: unknown };
export type Selection = string | { $gte: string; $lt: string } | { $in: string[] };

export function changeQuery(id: Selection, at: number) {
  // 同一事务内多条记录可以同毫秒，重叠边界后按主键去重。
  return {
    settings: {
      $: {
        where: {
          id,
          ...(at > 0 ? { updated_at: typeof id !== "string" && "$in" in id ? { $gt: at } : { $gte: at } } : {}),
        },
      },
    },
  };
}

export function matches(id: string, range: Selection) {
  if (typeof range === "string") return id === range;
  if ("$in" in range) return range.$in.includes(id);
  return id >= range.$gte && id < range.$lt;
}

export async function loadRows(root: string, range: Selection, previous?: string) {
  const store = await openIdb();
  const rows = new Map<string, StateRow>();
  if (!store) return { rows, at: 0 };
  return new Promise<{ rows: typeof rows; at: number }>((resolve, reject) => {
    const tx = store.transaction("kv", "readonly");
    const kv = tx.objectStore("kv");
    const cursor = kv.get(root);
    const span = typeof range !== "string" && "$gte" in range ? range : null;
    const data = kv.getAll(
      IDBKeyRange.bound(root + "/" + (span?.$gte ?? ""), span ? root + "/" + span.$lt : root + "0", false, true),
    );
    const legacy =
      previous && span
        ? kv.getAllKeys(IDBKeyRange.bound(previous + span.$gte, previous + span.$lt, false, true))
        : null;
    tx.oncomplete = () => {
      for (const key of legacy?.result ?? []) {
        const id = String(key).slice(previous!.length);
        rows.set(id, { id });
      }
      for (const row of data.result) if (matches(row.id, range)) rows.set(row.id, row);
      // 已读时间回退时需要找回先前被忽略的记录，不能复用更窄范围的游标。
      const c = cursor.result;
      resolve({ rows, at: c && (!span || c.start <= span.$gte) ? c.at : 0 });
    };
    tx.onabort = () => reject(tx.error);
  });
}

export async function putRows(root: string, range: Selection, rows: StateRow[], at: number) {
  const store = await openIdb();
  if (!store) return;
  return new Promise<void>((resolve, reject) => {
    const tx = store.transaction("kv", "readwrite");
    const kv = tx.objectStore("kv");
    const span = typeof range !== "string" && "$gte" in range ? range : null;
    const check = kv.get(root);
    check.onsuccess = () => {
      const prev = check.result;
      // 较旧窗口的迟到帧不能覆盖另一个窗口已存好的新值。
      for (const row of rows) {
        const key = root + "/" + row.id;
        if (prev || row.updated_at! > at) {
          const current = kv.get(key);
          current.onsuccess = () => {
            if (!(current.result?.updated_at > row.updated_at!)) kv.put(row, key);
          };
        } else kv.put(row, key);
      }
      // 旧窗口的时间范围更宽时可保守地回退游标，多读好过漏读。
      if (!prev || at >= prev.at || (span && span.$gte < prev.start)) kv.put({ at, start: span?.$gte }, root);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export const PAGE_SIZE = 256;
export type Span = { $gte: string; $lt: string };
export function pageQuery(range: Span, at: number, after?: string) {
  const id = after ? { $gt: after, $lt: range.$lt } : range;
  const where = at ? { id, updated_at: { $gte: at } } : { id };
  return {
    settings: {
      $: {
        where,
        order:
          after === undefined
            ? { field: "updated_at", dir: "desc" as const }
            : { field: "id", dir: "asc" as const },
        limit: PAGE_SIZE,
      },
    },
  };
}

// 使用第一批的最大服务端时间衔接订阅。翻页期间已经读过的键可能再次变化，
// 不可拿最后一页的时间直接推进游标，否则会跨过这次并发写。
export async function finishPages(
  first: StateRow[],
  range: Span,
  at: number,
  read: (q: ReturnType<typeof pageQuery>) => Promise<StateRow[]>,
) {
  const out: StateRow[] = [];
  const cursor = first.reduce((n, r) => Math.max(n, r.updated_at ?? 0), at);
  if (first.length < PAGE_SIZE) return { out: first, cursor };
  let last = "";
  while (true) {
    const page = await read(pageQuery(range, at, last));
    if (page.some((r) => r.id <= last || !matches(r.id, range))) throw Error("invalid settings page");
    out.push(...page);
    if (page.length < PAGE_SIZE) break;
    last = page[page.length - 1].id;
  }
  return { out, cursor };
}
