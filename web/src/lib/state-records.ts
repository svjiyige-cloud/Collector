import { useCallback, useMemo } from "react";
import { db } from "@/lib/realtime";
import { useLegacyList, useLegacyState } from "@/lib/legacy-lists";
import { useRowChanges } from "./use-row-changes";
import { myUid } from "@/lib/platform-auth";
import {
  readonlyOwnerUid,
  readonlyDraftValue,
  readonlySettingIds,
  useReadonlyDraftVersion,
} from "./readonly-core";
import { stateOp, statePrefix } from "./state-ops";
import { reportWriteFailure } from "./save-error";

function prefixOf(kind: string) {
  const uid = readonlyOwnerUid() ?? myUid();
  return uid && kind.startsWith("share") ? "u:" + uid + ":state:" : statePrefix();
}
export function useRecords<T>(kind: string) {
  const root = prefixOf(kind);
  const prefix = root + kind + ":";
  const { rows, query, seeded, loaded, fresh } = useRowChanges(root, { $gte: root, $lt: root.slice(0, -1) + ";" });
  const draft = useReadonlyDraftVersion();
  const records = useMemo(() => {
    const result = new Map<string, T>();
    for (const r of rows) if (r.id.startsWith(prefix)) result.set(r.id.slice(prefix.length), r.value as T);
    for (const id of readonlySettingIds(prefix))
      result.set(id.slice(prefix.length), readonlyDraftValue("settings", id) as T);
    return result;
  }, [rows, prefix, draft]);
  const save = useCallback(
    (ids: string[], value: T) => {
      if (prefixOf(kind) !== root || !ids.length) return;
      if (!seeded && query) db.seedQuery(query, { settings: [] });
      const keys = [...new Set(ids.filter(Boolean))];
      for (let i = 0; i < keys.length; i += 64) {
        const ops = keys.slice(i, i + 64).map((id) => stateOp(kind, id, value, root));
        void db.transact(ops).catch((e) => reportWriteFailure({ msg: String(e) }, ops));
      }
    },
    [root, kind, seeded, query],
  );
  return { records, save, loaded, fresh };
}

export function useFlags(kind: string) {
  const { list: legacy, fresh: prior } = useLegacyState(kind);
  const old = useLegacyList(kind === "shareHidden" ? "shareDeleted" : kind);
  const { records, save, loaded, fresh } = useRecords<boolean>(kind);
  const ids = useMemo(() => {
    const merged = new Set(legacy);
    if (kind === "shareHidden") for (const id of old) merged.add(id);
    for (const [id, active] of records) {
      if (active === true) merged.add(id);
      if (active === false) merged.delete(id);
    }
    return merged;
  }, [legacy, old, records, kind]);
  return { ids, save, loaded, records, fresh: prior && fresh };
}
