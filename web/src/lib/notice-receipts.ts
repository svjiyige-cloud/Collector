// 单条已读只写自己的 settings 行。时间取原通知创建时间，重试、跨端同时点
// 都更新同一个主键。与旧 noticeSeen 数组只读合并，旧端整行覆盖不影响新记录。
// 使用 settings 已有的成员自写命名空间，管理员也按本人 uid 隔离。
export type ReadTarget = { id: string; createdAt?: number };
const stamp = (at: number) => String(at).padStart(16, "0");

export function receiptPrefix(uid: string) {
  return `u:${uid}:noticeRead:`;
}

export function receiptQuery(uid: string, before: number) {
  const prefix = receiptPrefix(uid);
  return { settings: { $: { where: { id: {
    $gte: prefix + stamp(before + 1) + ":",
    $lt: prefix.slice(0, -1) + ";",
  } } } } };
}

export function receiptItemId(row: string, prefix: string): string | null {
  if (!row.startsWith(prefix)) return null;
  const rest = row.slice(prefix.length);
  return /^\d{16}:./.test(rest) ? rest.slice(17) : null;
}

export function receiptBatches(
  uid: string, targets: readonly ReadTarget[], seen: ReadonlySet<string>, before: number
) {
  const batches: string[][] = [];
  const added = new Set<string>();
  for (const { id, createdAt } of targets) {
    if (!uid || !id || !createdAt || !Number.isSafeInteger(createdAt) || createdAt <= before ||
        seen.has(id) || added.has(id)) continue;
    added.add(id);
    const last = batches.at(-1);
    if (!last || last.length >= 64) batches.push([]);
    batches.at(-1)!.push(receiptPrefix(uid) + stamp(createdAt) + ":" + id);
  }
  return batches;
}
