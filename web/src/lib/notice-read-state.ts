import { useEffect, useMemo, useRef } from "react";
import { myUid } from "@/lib/platform-auth";
import { db } from "@/lib/realtime";
import { useSetting, useSettingRows } from "@/lib/settings";
import { useLegacyList } from "@/lib/legacy-lists";
import { isReadonlyAuth, readonlyOwnerUid, readonlySettingIds, useReadonlyDraftVersion } from "@/lib/readonly-core";
import { useRowChanges } from "./use-row-changes";
import { reportWriteFailure } from "@/lib/save-error";
import {
  pendingReadBeforeAdvance, pendingSeenAdd, pendingSeenRemove, retryReceiptRows, usePendingNoticeSeen,
} from "./notice-seen";
import { receiptBatches, receiptItemId, receiptPrefix, receiptQuery, type ReadTarget } from "./notice-receipts";

const bridge = "__TAURI_INTERNALS__" in globalThis;
export function useNoticeReadState() {
  const uid = readonlyOwnerUid() ?? myUid();
  const legacy = useLegacyList("noticeSeen");
  const [before, setBefore] = useSetting<number>("noticeReadBefore", 0);
  const pending = usePendingNoticeSeen();
  const effReadBefore = Math.max(before, pending.readBefore);
  const range = uid ? receiptQuery(uid, effReadBefore).settings.$.where.id : null;
  const {rows, fresh, loaded, seeded, query} = useRowChanges("receipts:" + uid, range, true);

  const draftVersion = useReadonlyDraftVersion();
  const confirmed = useMemo(() => {
    const ids = new Set(legacy);
    if (uid) {
      const prefix = receiptPrefix(uid);
      // SDK 乐观帧可能包含同实体其他查询的行，始终校验账户和键格式。
      for (const row of rows) {
        if (!row.updated_at && pending.rejected.has(row.id)) continue;
        const id = receiptItemId(row.id, prefix);
        if (id) ids.add(id);
      }
      for (const row of readonlySettingIds(prefix)) {
        const id = receiptItemId(row, prefix);
        if (id) ids.add(id);
      }
    }
    return ids;
  }, [uid, legacy, rows, pending.rejected, draftVersion]);
  const seenSet = useMemo(() => pending.ids.length
    ? new Set([...confirmed, ...pending.ids]) : confirmed, [confirmed, pending]);

  const markSeen = (targets: readonly ReadTarget[]) => {
    if (!uid || uid !== (readonlyOwnerUid() ?? myUid())) return;
    const batches = receiptBatches(uid, targets, seenSet, effReadBefore);
    if (!batches.length) return;
    // Rust 桥对没有原行的 settings.update 不做乐观插入，按用户操作记一次在途。
    // Web 用 SDK 的补丁和持久队列，冷启动没有首帧时先种一个空基线。
    if (!isReadonlyAuth()) {
      if (bridge || !loaded) pendingSeenAdd(batches.flat().map((id) => receiptItemId(id, receiptPrefix(uid))!));
      else if (!seeded && query) db.seedQuery(query, { settings: [] });
    }
    for (const batch of batches) {
      retryReceiptRows(batch);
      const ops = batch.map((id) => db.tx.settings[id].update({ key: "noticeRead" }));
      void db.transact(ops).catch((e) => reportWriteFailure({ msg: String(e) }, ops));
    }
  };
  const advanceReadBefore = (at: number) => {
    if (at <= effReadBefore || !uid || uid !== (readonlyOwnerUid() ?? myUid())) return;
    pendingReadBeforeAdvance(at);
    setBefore(at);
  };
  return { seenSet, effReadBefore, markSeen, advanceReadBefore, confirmed, pending, before, setBefore, fresh, loaded };
}

// 只在常驻面板对账，消费方不重复写。已排队的逐条写交给 SDK / Rust WAL
// 补发，绝不因重连后的旧帧再把全部历史写回。
export function useNoticeReadWriter(items: ReadTarget[]) {
  const state = useNoticeReadState();
  const { confirmed, pending, before, setBefore, fresh } = state;
  const { fromCache } = useSettingRows();
  const repaired = useRef(0);
  useEffect(() => {
    if (fromCache || !fresh || isReadonlyAuth()) return;
    if (pending.readBefore > before && repaired.current !== pending.readBefore) {
      repaired.current = pending.readBefore;
      setBefore(pending.readBefore);
    }
    if (!pending.ids.length) return;
    const covered = new Set(pending.ids.filter((id) => confirmed.has(id)));
    if (covered.size < pending.ids.length && before > 0) {
      const waiting = new Set(pending.ids);
      for (const it of items) if (waiting.has(it.id) && (it.createdAt ?? Infinity) <= before) covered.add(it.id);
    }
    if (covered.size) pendingSeenRemove(covered);
  }, [fromCache, fresh, pending, before, confirmed, items]);
  return state;
}
