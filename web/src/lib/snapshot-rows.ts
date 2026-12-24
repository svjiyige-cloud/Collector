import type { Item } from "@/lib/realtime";
import { openIdb } from "@/lib/idb-kv";

// 订阅恢复连接时会重建对象。相同内容不触发结构化克隆或 JSON 编码。
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) => Object.hasOwn(b, k) && equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}
export function snapshotDelta(prev: Map<string, Item>, rows: Item[]) {
  const next = new Map<string, Item>();
  const changed: Item[] = [];
  for (const row of rows) {
    next.set(row.id, row);
    if (!equal(prev.get(row.id), row)) changed.push(row);
  }
  const removed = [...prev.keys()].filter((id) => !next.has(id));
  return { changed, removed, next };
}
const byKey = new Map<string, Map<string, Item>>();
const root = (key: string) => "snap/" + key + "/";
export async function readRows(key: string): Promise<Item[] | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction("kv", "readwrite");
    const kv = tx.objectStore("kv");
    const old = kv.get(key);
    const pre = root(key);
    const req = kv.getAll(IDBKeyRange.bound(pre, pre.slice(0, -1) + "0", false, true));
    let rows: Item[] = [];
    req.onsuccess = () => {
      rows = req.result;
      if (Array.isArray(old.result)) {
        const ids = new Set(rows.map((r) => r.id));
        for (const item of old.result)
          if (item?.id && !ids.has(item.id)) {
            kv.put(item, pre + item.id);
            rows.push(item);
          }
        kv.delete(key);
      }
    };
    tx.onabort = () => resolve(rows);
    tx.oncomplete = () => {
      if (!byKey.has(key)) byKey.set(key, new Map(rows.map((item) => [item.id, item])));
      resolve(rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)));
    };
  });
}

export async function persistRows(key: string, rows: Item[], partial = false, remove: string[] = []) {
  const db = await openIdb();
  if (!db) return;
  const prev = byKey.get(key) ?? new Map<string, Item>();
  const { changed, removed, next } = partial
    ? { changed: rows, removed: remove, next: prev }
    : snapshotDelta(prev, rows);
  if (!changed.length && !removed.length) return;
  const pre = root(key);
  try {
    const tx = db.transaction("kv", "readwrite");
    const kv = tx.objectStore("kv");
    for (const id of removed) {
      kv.delete(pre + id);
      next.delete(id);
    }
    for (const row of changed) {
      kv.put(row, pre + row.id);
      next.set(row.id, row);
    }
    byKey.set(key, next);
    tx.onabort = () => byKey.delete(key);
  } catch {
    byKey.delete(key);
  }
}

export function parseSnapshot(text: string) {
  const [base, ...patches] = text.split("\n");
  const data = JSON.parse(base) as { tag?: string; gen?: string; rows?: Item[] };
  const map = new Map<string, Item>();
  if (Array.isArray(data.rows)) for (const row of data.rows) if (row?.id) map.set(row.id, row);
  for (const line of patches) {
    if (!line) continue;
    try {
      const p = JSON.parse(line);
      if (p.tag !== data.tag || p.gen !== data.gen) continue;
      for (const id of p.removed ?? []) map.delete(id);
      for (const row of p.changed ?? []) map.set(row.id, row);
    } catch {
      /* 崩溃时的半行不影响其余事务。 */
    }
  }
  return { tag: data.tag, gen: data.gen, rows: [...map.values()], patches: patches.length };
}
