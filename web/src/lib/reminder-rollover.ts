// A cached overdue row can survive many renders (or never be in a live query).
// Reserve the period before writing. A local commit can still be waiting in the WAL.
export function rolloverGuard() {
  const sent = new Map<string, { from: number; to: number; at: number }>();
  return (scope: string | null, id: string, from: number, to: number, now: number,
          pending: () => boolean, write: () => Promise<unknown>) => {
    const key = JSON.stringify([scope, id]);
    const last = sent.get(key);
    if (last && from === last.from && to === last.to &&
        (now - last.at < 300_000 || pending())) return;
    const mark = { from, to, at: now };
    sent.set(key, mark);
    const retry = () => { if (sent.get(key) === mark) sent.delete(key); };
    try { void write().catch(retry); } catch { retry(); }
    if (sent.size > 512) {
      for (const [k, v] of sent) if (now - v.at > 86400_000) sent.delete(k);
    }
  };
}
