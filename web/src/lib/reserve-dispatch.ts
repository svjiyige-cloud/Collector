import { acquireDispatchLock } from "../../shared/dispatch-lock.mjs";
import { currentApiUrl, type Item } from "./realtime";
import { currentAppId } from "./app-scope";
import { appTicket } from "./platform-auth";
import { canDirect } from "./direct-project";

// A detached Android overlay can freeze before its SDK queue drains.
// Both overlay creation and route takeover need a server acknowledgement.
// label = 写入审计里的署名（缺省 manual-project；lib/meta-patch 传自己的名字，
// 云端审计一眼分得清是谁写的）。
export async function projectTransport(label = "manual-project") {
  const appId = currentAppId();
  const api = currentApiUrl();
  const ticket = await appTicket();
  const post = async (path: string, body: unknown) => {
    const res = await fetch(api + "/v1/" + path, {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", "X-App-Id": appId, Authorization: "Bearer " + ticket },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  };
  const mutate = (ops: unknown[]) => post("mutate", { ops, label });
  return { mutate, post };
}

// The offline queue resolves before the server acknowledges. A takeover
// needs an online lock and a fresh read before overwriting any routing data.
export async function reserveDispatch(items: Item[], pendingWrite?: Promise<unknown>) {
  const { mutate, post } = await projectTransport();
  const ids = items.map(it => it.id);
  const release = await acquireDispatchLock(ids, mutate);
  try {
    await pendingWrite;
    const fresh = await post("query", { query: { items: { $: { where: { id: { $in: ids } }, limit: ids.length } } } });
    const latest = new Map<string, Item>((fresh.data?.items ?? []).map((row: Item) => [row.id, row]));
    for (const it of items) {
      const row = latest.get(it.id);
      if (!row || !canDirect(row) || (row.ownerUid ?? null) !== (it.ownerUid ?? null))
        throw new Error("changed");
    }
    return { release, mutate, latest };
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
}
