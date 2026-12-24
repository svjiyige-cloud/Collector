import { db } from "@/lib/realtime";
import { stateOp } from "./state-ops";
import { openIdb } from "@/lib/idb-kv";
import { currentScopeTag } from "./account-scope";
import {
  tombstones,
  recordLocalTombstones,
  removeLocalTombstone,
  feedCloudTombstones,
  markCloudFed,
  cloudTombstones,
} from "./tombstones";

export { tombstones };
export function setCloudTombstones(ids: string[], records?: Map<string, boolean>) {
  feedCloudTombstones(ids);
  markCloudFed();
  if (!records) return;
  const restored = new Set<string>();
  for (const [id, dead] of records) if (dead === false && tombstones().has(id)) restored.add(id);
  if (restored.size) {
    removeLocalTombstone(restored);
    mirror([], [...restored]);
  }
}

// 与 items.delete 同一事务，无需等待读取旧墓碑。冷启动、离线也写完整的一对操作。
export function prepareDeletion(ids: string[]) {
  recordLocalTombstones(ids);
  mirror(ids);
  return [...new Set(ids)].map((id) => stateOp("deletions", id, true));
}
export function rejectDeletions(ids: string[]) {
  const rejected = new Set(ids);
  removeLocalTombstone(rejected);
  mirror([], ids);
  feedCloudTombstones([...cloudTombstones()].filter((id) => !rejected.has(id)));
}
export function recordDeletions(ids: string[]) {
  const missing = ids.filter((id) => !tombstones().has(id));
  if (missing.length) void db.transact(prepareDeletion(missing)).catch(() => {});
}
export function unrecordDeletion(id: string) {
  removeLocalTombstone(id);
  mirror([], [id]);
  if (cloudTombstones().has(id)) feedCloudTombstones([...cloudTombstones()].filter((x) => x !== id));
  return stateOp("deletions", id, false);
}

function mirror(ids: string[], removed: string[] = []) {
  const scope = currentScopeTag();
  if (!scope) return;
  const prefix = "tomb:" + scope + "/";
  void openIdb()
    .then((store) => {
      if (!store) return;
      const kv = store.transaction("kv", "readwrite").objectStore("kv");
      for (const id of ids) kv.put(true, prefix + id);
      for (const id of removed) kv.delete(prefix + id);
    })
    .catch(() => {});
}
async function hydrate() {
  const scope = currentScopeTag();
  if (!scope) return;
  const store = await openIdb();
  if (!store) return;
  const prefix = "tomb:" + scope + "/";
  const req = store
    .transaction("kv", "readonly")
    .objectStore("kv")
    .getAllKeys(IDBKeyRange.bound(prefix, prefix.slice(0, -1) + "0", false, true));
  req.onsuccess = () => {
    if (currentScopeTag() !== scope) return;
    const missing = req.result.map((k) => String(k).slice(prefix.length)).filter((id) => !tombstones().has(id));
    if (missing.length) recordLocalTombstones(missing);
  };
}
void hydrate().catch(() => {});
