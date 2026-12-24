import { db } from "@/lib/realtime";
import type { Item } from "@/lib/realtime";

/**
 * 旧版应用层 outbox 的迁移层（写路径已下沉进 SDK，2026-09-24）。
 *
 * 历史：vendor SDK 无离线能力（transact 断线 reject），应用层以 localStorage
 * 队列补——入队即已保存 + 谁在线谁补推。现 SDK 内建持久 mutation 队列 +
 * 乐观更新（transact 入队即 resolve、断线积压重连补发、写完立即可见），
 * quick 保存直接 db.transact，本文件只剩一次性职责：把旧 `collector:outbox`
 * 队列里的存量条目搬进 SDK 队列（db.transact 幂等 upsert，重推无副作用），
 * 搬完清键。迁移在 Main 挂载时调一次。
 */
const KEY = "collector:outbox";

type OutboxItem = Pick<
  Item,
  "id" | "title" | "body" | "tags" | "source" | "metadata" | "createdAt"
>;

function read(): OutboxItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? (arr as OutboxItem[]) : [];
  } catch {
    return [];
  }
}

/** 旧队列存量 → SDK 持久队列（幂等，可安全重复调用；无存量零成本）。 */
export function migrateLegacyOutbox() {
  const items = read();
  if (items.length === 0) return;
  localStorage.removeItem(KEY);
  for (const it of items) {
    db.transact(
      db.tx.items[it.id].update({
        title: it.title,
        body: it.body,
        tags: it.tags,
        source: it.source,
        metadata: it.metadata,
        createdAt: it.createdAt,
      })
    );
  }
}
