import type { DiagEntry } from "./diag";
import type { db as client } from "@/lib/realtime";
export async function uploadDiag(
  db: typeof client,
  id: string,
  value: object,
  entries: DiagEntry[],
  cap: number,
  translate: (s: string) => string,
) {
  // 心跳不重传历史。每个设备窗口的最近 400 条分别占据一个循环槽。
  // 游标记录最后一条已交给持久发送队列的事件。重试覆写同一个槽。
  const marker = "collector:diag-upload:" + id;
  let at = 0,
    slot = 0;
  try {
    const last = JSON.parse(localStorage.getItem(marker) ?? "null");
    at = Number(last?.at) || 0;
    slot = Number(last?.slot) || 0;
  } catch {}
  const delta = entries.filter((e) => e.ts > at);
  const ops = [db.tx.settings[id].update({ key: "deviceHeartbeat", value })];
  for (const e of delta) {
    const row = id + ":event:" + slot;
    ops.push(db.tx.settings[row].update({ key: "deviceEvent", value: { ...e, detail: translate(e.detail) } }));
    slot = (slot + 1) % cap;
  }
  for (let i = 0; i < ops.length; i += 48) await db.transact(ops.slice(i, i + 48));
  if (delta.length) {
    try {
      localStorage.setItem(marker, JSON.stringify({ at: delta.at(-1)!.ts, slot }));
    } catch {}
  }
}
