import { db } from "@/lib/realtime";
import { retryState } from "./rejected-state";
import { settingRowId } from "./setting-scope";

// 删除和撤销都用同一业务主键。false 必须保留，以便覆盖旧版数组里的 true。
export const statePrefix = () => settingRowId("state:");
export const stateOp = (kind: string, id: string, value: unknown, prefix = statePrefix()) => {
  const row = prefix + kind + ":" + id;
  retryState(row);
  return db.tx.settings[row].update({ key: "state", value });
};
