// 兼容旧数组，首次访问拆成独立键。迁移全部落盘才移除旧值，空间不足时可重试。
// 使用方提供稳定业务键。写入只序列化改动的行，其他窗口通过 storage 事件失效。
export function localRows<T>(name: string, key: (row: T) => string, decode = (raw: unknown) => raw as T[]) {
  const prefix = name + ":row:";
  let storage: Storage | undefined;
  let cache: Map<string, T> | undefined;
  if (typeof window !== "undefined")
    window.addEventListener("storage", (e) => {
      if (!e.key || e.key === name || e.key.startsWith(prefix)) cache = undefined;
    });
  function all() {
    if (storage !== localStorage) {
      cache = undefined;
      storage = localStorage;
    }
    if (cache) return cache;
    const rows = new Map<string, T>();
    const raw = localStorage.getItem(name);
    if (raw) {
      try {
        const old = decode(JSON.parse(raw));
        if (Array.isArray(old)) for (const r of old) if (r != null && key(r)) rows.set(key(r), r);
      } catch {}
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix)) {
        try {
          rows.set(k.slice(prefix.length), JSON.parse(localStorage.getItem(k)!));
        } catch {}
      }
    }
    if (raw && rows.size) {
      try {
        for (const [id, row] of rows) {
          if (localStorage.getItem(prefix + id) === null) localStorage.setItem(prefix + id, JSON.stringify(row));
        }
        localStorage.removeItem(name);
      } catch {
        /* 旧键完整保留，依然可以读。 */
      }
    }
    cache = rows;
    return rows;
  }
  return {
    all,
    put(row: T) {
      const id = key(row);
      localStorage.setItem(prefix + id, JSON.stringify(row));
      cache?.set(id, row);
    },
    remove(id: string) {
      localStorage.removeItem(prefix + id);
      cache?.delete(id);
    },
    reset() {
      cache = undefined;
    },
  };
}
