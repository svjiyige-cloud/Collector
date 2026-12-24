import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useRecords } from "@/lib/state-records";
import { useLegacyList } from "@/lib/legacy-lists";

// 一次交接可能同时出现在多张通知里。按事件版本共享回执，避免派发返回时
// 将旧的 incident 整块写回，覆盖处置会话刚同步的新进展。仅保留选项序号。
type Receipt = { key: string; choice: number };
type Receipts = {
  get: (key: string) => Receipt | undefined;
  begin: (key: string, choice: number) => boolean;
  finish: (key: string, ok: boolean) => void;
};
const Context = createContext<Receipts | null>(null);
export const useHandoffReceipts = () => useContext(Context);

export function HandoffReceipts({ children }: { children: ReactNode }) {
  const records = useLegacyList<Receipt>("noticeHandoffReplies");
  const { records: choices, save } = useRecords<number>("noticeHandoffReplies");
  const pending = useRef(new Map<string, Receipt>());
  const [revision, refresh] = useState(0);
  const value = useMemo<Receipts>(() => ({
    get: key => pending.current.get(key) ?? (choices.has(key) ? { key, choice: choices.get(key)! } : records.find(x => x.key === key)),
    begin(key, choice) {
      if (pending.current.has(key)) return false;
      pending.current.set(key, { key, choice });
      refresh(n => n + 1);
      return true;
    },
    finish(key, ok) {
      const receipt = pending.current.get(key);
      if (ok && receipt) save([key], receipt.choice);
      pending.current.delete(key);
      refresh(n => n + 1);
    },
  }), [revision, records, choices, save]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
