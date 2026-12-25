// 路由编辑只影响对应卡片，不能把乐观 metadata 写回订阅行（会遮住接单帧）。
import { useCallback, useEffect, useSyncExternalStore } from "react";

const listeners = new Map<string, Set<() => void>>();
const edits = new Map<string, { on: boolean; applied: boolean }>();

function notify(id: string) {
  listeners.get(id)?.forEach(fn => fn());
}

export function showRouteEdit(id: string, on?: boolean, applied = false) {
  const edit = { on: !!on, applied };
  if (on === undefined) edits.delete(id);
  else edits.set(id, edit);
  notify(id);
  // HTTP 回执可能早于订阅。等订阅确认，断线时也不长期遮挡权威状态。
  if (applied) setTimeout(() => {
    if (edits.get(id) === edit) showRouteEdit(id);
  }, 5000);
}

export function routeEdit(id: string) {
  return edits.get(id)?.on;
}

export function useRouteEdit(id: string, live: boolean) {
  const subscribe = useCallback((fn: () => void) => {
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set);
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) listeners.delete(id);
    };
  }, [id]);
  const edit = useSyncExternalStore(subscribe, () => edits.get(id));
  useEffect(() => {
    if (edit?.applied && edit.on === live && edits.get(id) === edit) showRouteEdit(id);
  }, [edit, id, live]);
  return edit?.on;
}
