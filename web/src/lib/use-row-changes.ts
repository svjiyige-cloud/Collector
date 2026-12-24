import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { db } from "@/lib/realtime";
import { rejectedState, rejectionVersion, subscribeRejections } from "./rejected-state";
import { currentScopeTag } from "./account-scope";
import {
  changeQuery,
  pageQuery,
  finishPages,
  loadRows,
  matches,
  putRows,
  type Selection,
  type StateRow,
} from "./row-cache";

const EMPTY: StateRow[] = [];
const pools = new Map<string, ReturnType<typeof createPool>>();
function createPool(root: string, range: Selection, scope: string | null, previous?: string) {
  const listeners = new Set<() => void>();
  let saved = new Map<string, StateRow>();
  let position = 0;
  const span = typeof range !== "string" && "$gte" in range ? range : null;
  let paging = !!scope && !!span;
  let reading = false;
  let snapshot = { rows: EMPTY, start: scope ? -1 : 0, paging };
  let loading = false;
  let writes = Promise.resolve();
  const unsaved = new Map<string, StateRow>();
  const emit = (start: number) => {
    snapshot = { rows: Array.from(saved.values()), start, paging };
    listeners.forEach((cb) => cb());
  };
  const read = () => snapshot;
  async function accept(rows: StateRow[]) {
    if (!paging || !span || reading) return;
    reading = true;
    try {
      const { out, cursor } = await finishPages(
        rows.filter((r) => r.updated_at && matches(r.id, range)),
        span,
        position,
        async (q) => {
          if (!listeners.size || currentScopeTag() !== scope) throw Error("scope changed");
          const frame = await db.queryOnce(q);
          if (!Array.isArray(frame.data?.settings)) throw Error("incomplete settings page");
          return frame.data.settings as StateRow[];
        },
      );
      if (!listeners.size || currentScopeTag() !== scope) return;
      paging = false;
      merge(out, cursor);
    } catch {
      // 分页中断不写游标，恢复原来的实时范围订阅。
      paging = false;
      emit(position);
    } finally {
      reading = false;
    }
  }
  function merge(rows: StateRow[], cursor?: number) {
    const changed: StateRow[] = [];
    const previous = position;
    for (const row of rows) {
      if (!row.updated_at || !matches(row.id, range)) continue;
      position = Math.max(position, row.updated_at);
      const old = saved.get(row.id);
      if (old?.updated_at && old.updated_at >= row.updated_at) continue;
      changed.push(row);
      saved.set(row.id, row);
    }
    if (cursor !== undefined) position = cursor;
    if (!changed.length && previous === position) {
      if (cursor !== undefined) emit(position);
      return;
    }
    if (scope) {
      const at = position;
      writes = writes
        .then(async () => {
          for (const row of changed) unsaved.set(row.id, row);
          await putRows(root, range, [...unsaved.values()], at);
          unsaved.clear();
        })
        .catch(() => {
          /* 同一进程下次写包含本次失败的行，重启从磁盘旧进度补齐。 */
        });
    }
    // 周期性收窄长期连接的订阅，防止重连再拉一次首帧。
    emit(
      cursor ??
        (position > snapshot.start && (snapshot.start === 0 || rows.length >= 128) ? position : snapshot.start),
    );
  }
  return {
    subscribe(cb: () => void) {
      listeners.add(cb);
      if (scope && !loading) {
        loading = true;
        void loadRows(root, range, previous)
          .then(({ rows, at }) => {
            saved = rows;
            position = at;
            emit(at);
          })
          .catch(() => emit(0));
      }
      return () => {
        listeners.delete(cb);
        if (!listeners.size)
          queueMicrotask(() => {
            if (listeners.size) return;
            for (const [key, value] of pools) if (value.read === read) pools.delete(key);
          });
      };
    },
    read,
    receive(rows: StateRow[], initial: boolean) {
      if (initial) void accept(rows);
      else merge(rows);
    },
  };
}

// 同一渲染进程的不同组件共用加载与写盘，订阅由 SDK 按 query 复用。
export function useRowChanges(name: string, range: Selection | null, migrateReads = false) {
  const scope = currentScopeTag();
  const root = "delta:" + scope + "/" + name;
  const key = root + JSON.stringify(range);
  const pool = useMemo(() => {
    let p = pools.get(key);
    if (!p) {
      p = createPool(root, range ?? "", range ? scope : null, migrateReads ? "read:" + scope + "/" : undefined);
      pools.set(key, p);
    }
    return p;
  }, [key]);
  const { rows, start, paging } = useSyncExternalStore(pool.subscribe, pool.read, pool.read);
  const query = useMemo(
    () =>
      !range || start < 0
        ? null
        : paging && typeof range !== "string" && "$gte" in range
          ? pageQuery(range, start)
          : changeQuery(range, start),
    [key, start, paging],
  );
  const res = db.useQuery(query);
  // Web SDK 在换查询后的第一帧可能保留上一个结果，不能用它推进新范围游标。
  const prev = useRef({ query, data: res.data });
  const stale = prev.current.query !== query && !!res.data && prev.current.data === res.data;
  if (!stale) prev.current = { query, data: res.data };
  const live: StateRow[] = stale ? EMPTY : (res.data?.settings ?? EMPTY);
  const fresh = !stale && !!query && !!res.data && !res.fromCache && !res.error;
  useEffect(() => {
    if (fresh) pool.receive(live, paging);
  }, [pool, fresh, live, paging]);
  const version = useSyncExternalStore(subscribeRejections, rejectionVersion, rejectionVersion);
  const data = useMemo(() => {
    if (!range || !live.length) return rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const r of live) {
      if (!matches(r.id, range)) continue;
      const prev = byId.get(r.id);
      if (rejectedState(r.id) && (!r.updated_at || r.updated_at === prev?.updated_at)) continue;
      if (prev?.updated_at && r.updated_at && prev.updated_at > r.updated_at) continue;
      byId.set(r.id, r);
    }
    return [...byId.values()];
  }, [rows, live, key, version]);
  return { rows: data, fresh: fresh && !paging, query, loaded: start >= 0, seeded: !!res.data };
}
