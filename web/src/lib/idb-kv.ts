// ─── IDB mini wrapper（db「collector」/ kv store；失败回落 null）───
// 从 snapshot.ts 拆出（2026-11-28 墓碑持久化拆分时抽出共用层）：快照主存
// 与墓碑 IDB 副本（tombstone-store.ts）共用同一把连接，零 db 依赖纯本地层。
let idbPromise: Promise<IDBDatabase | null> | null = null;
export function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!idbPromise) {
    idbPromise = new Promise((resolve) => {
      const req = indexedDB.open("collector", 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null); // 隐私模式/损坏：回落，不抛
      req.onblocked = () => resolve(null);
    });
  }
  return idbPromise;
}

/** kv 读（失败/缺键 → null；调用方自证形状）。 */
export function kvGet<T>(key: string): Promise<T | null> {
  return openIdb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const req = db.transaction("kv", "readonly").objectStore("kv").get(key);
          req.onsuccess = () => resolve((req.result ?? null) as T | null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      })
  );
}

/** kv 写（尽力而为，失败静默——各调用方自带兜底语义）。 */
export function kvPut(key: string, value: unknown): void {
  void openIdb().then((db) => {
    if (!db) return;
    try {
      db.transaction("kv", "readwrite").objectStore("kv").put(value, key);
    } catch {}
  });
}
