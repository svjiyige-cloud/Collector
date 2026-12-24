// 老客户端的数组仍可更新。共享一个增量订阅，避免启动时随全部偏好反复下载。
import { useMemo } from "react";
import { settingRowId } from "./setting-scope";
import { useRowChanges } from "./use-row-changes";
const names = [
  "noticeSeen",
  "remindSeen",
  "agentChatSeen",
  "shareHidden",
  "shareDeleted",
  "shareRemoved",
  "sentHidden",
  "deletions",
  "noticeHandoffReplies",
];
const empty: never[] = [];
export function useLegacyList<T = string>(name: string): T[] {
  return useLegacyState<T>(name).list;
}
export function useLegacyState<T = string>(name: string) {
  const id = settingRowId(name);
  const range = useMemo(() => ({ $in: names.map(settingRowId) }), [id]);
  const { rows, fresh } = useRowChanges("legacy-v1", range);
  const value = rows.find((r) => r.id === id)?.value;
  const mirror = useMemo(() => {
    try {
      const old = JSON.parse(localStorage.getItem("collector:setting:" + name) ?? "null");
      if (Array.isArray(old)) return old;
    } catch {}
    return empty;
  }, [id]);
  return { list: (Array.isArray(value) ? value : mirror) as T[], fresh };
}
