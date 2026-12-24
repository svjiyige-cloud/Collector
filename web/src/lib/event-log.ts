import { useMemo } from "react";
import { db } from "@/lib/realtime";
import { settingRowId } from "./setting-scope";
import { useRowChanges } from "./use-row-changes";

type EventRow = { at: number; removed?: boolean };
export const logPrefix = (kind: string) => settingRowId("log:" + kind + ":");
export const logId = (kind: string, at: number) => logPrefix(kind) + String(at).padStart(16, "0");
export const logOp = (kind: string, row: EventRow, suffix = "") =>
  db.tx.settings[logId(kind, row.at) + suffix].update({ key: kind, value: row });

// 清理只查询越过保留窗口的主键。失败交给下一次追加，不影响业务写。
export async function trimLog(kind: string, keep: number) {
  const prefix = logPrefix(kind);
  const id = { $gte: prefix, $lt: prefix.slice(0, -1) + ";" };
  try {
    const query = {
      settings: {
        $: { where: { id }, fields: ["id"], order: { field: "id", dir: "desc" }, offset: keep, limit: 32 },
      },
    } as const;
    const { data } = await db.queryOnce(query);
    const rows = (data?.settings ?? []) as { id: string }[];
    const ops = rows.filter((r) => r.id.startsWith(prefix)).map((r) => db.tx.settings[r.id].delete());
    if (ops.length && prefix === logPrefix(kind)) await db.transact(ops);
  } catch {}
}

export function useEventLog<T extends EventRow>(kind: string, keep: number) {
  const prefix = logPrefix(kind);
  const { rows: old } = useRowChanges("old:" + kind, { $in: [settingRowId(kind)] });
  // 只有语音徽标常驻。日志页按需订阅，范围查询无需 order/limit，支持增量推送。
  const query = useMemo(
    () => ({ settings: { $: { where: { id: { $gte: prefix, $lt: prefix.slice(0, -1) + ";" } } } } }),
    [prefix],
  );
  const { data } = db.useQuery(query);
  const rows = data?.settings as { id: string; value: T }[] | undefined;
  return useMemo(() => {
    const byId = new Map<string, T>();
    const legacy = old[0]?.value;
    if (Array.isArray(legacy)) for (const e of legacy) if (e?.at) byId.set(logId(kind, e.at), e);
    for (const r of rows ?? []) if (r.id.startsWith(prefix) && r.value?.at) byId.set(r.id, r.value);
    const cutoff = kind === "auditLog" ? Date.now() - 7 * 86400_000 : 0;
    return [...byId.values()]
      .filter((e) => e.at >= cutoff)
      .sort((a, b) => a.at - b.at)
      .slice(-keep);
  }, [rows, old, prefix, keep, kind]);
}
