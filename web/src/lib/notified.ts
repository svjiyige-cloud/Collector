import { localRows } from "./local-rows";
type Mark = { id: string; at: number };
function marks(name: string) {
  return localRows<Mark>(
    name,
    (m) => m.id,
    (raw) => (Array.isArray(raw) ? raw : []).map((id, i) => ({ id, at: i })),
  );
}
const stores = new Map<string, ReturnType<typeof marks>>();
function disk(name: string) {
  if (!stores.has(name)) stores.set(name, marks(name));
  return stores.get(name)!;
}
export function readNotified(name: string) {
  try {
    return new Set(disk(name).all().keys());
  } catch {
    return new Set<string>();
  }
}
export function markNotified(name: string, value: Set<string>, cap: number) {
  try {
    const store = disk(name);
    const rows = store.all();
    for (const id of value) if (!rows.has(id)) store.put({ id, at: Date.now() });
    if (rows.size > cap)
      for (const r of [...rows.values()].sort((a, b) => a.at - b.at).slice(0, -cap)) store.remove(r.id);
  } catch {}
}
