// Both the router and manual dispatchers use INSERT (never upsert). Realtime
// executes all ops atomically. Overlap adjacent slots so a crashed dispatcher
// can't permanently lock an item, including across a clock boundary.
export async function acquireDispatchLock(ids, mutate, now = Date.now()) {
  const slot = Math.floor(now / 300_000);
  const keys = [...new Set(ids)].flatMap(id => [slot, slot + 1].map(n => `dispatch:${n}:${id}`));
  await mutate(keys.map(id => ({ op: "create", entity: "settings", id, data: { key: id, value: true } })));
  return () => mutate(keys.map(id => ({ op: "delete", entity: "settings", id })));
}
