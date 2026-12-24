// 静音反应提示仍用 settings 去重。需要响铃的事件走 sound-claim.ts。
import { useMemo, useRef } from "react";
import { useEventLog, logOp, trimLog } from "./event-log";
import { db } from "@/lib/realtime";

interface ClaimRow {
  by: string;
  at: number;
}

const CLAIMS_KEY = "notifyClaims";
const CLAIM_TTL = 10 * 60_000;
const CLAIM_CAP = 200;

/** 惰性清理 + 截尾（纯函数）：读到的值恒是「有效期内、≤上限」的。 */
export function useNotifyClaims() {
  const rows = useEventLog<ClaimRow & {id:string}>(CLAIMS_KEY, CLAIM_CAP);
  const claimsRef = useRef(new Map<string,ClaimRow>());
  claimsRef.current = useMemo(()=>new Map(rows.map(r=>[r.id,r])),[rows]);
  const deviceId = useMemo(() => {
    try {
      return localStorage.getItem("collector:deviceId") ?? "anon";
    } catch {
      return "anon";
    }
  }, []);
  const claimed = (key: string): boolean => {
    const c = claimsRef.current.get(key);
    return !!c && Date.now()-c.at < CLAIM_TTL && c.by !== deviceId;
  };
  const claim = (key: string) => {
    const now = Date.now();
    const row = {id:key,by:deviceId,at:now};
    void db.transact(logOp(CLAIMS_KEY,row,":"+key)).then(()=>trimLog(CLAIMS_KEY,CLAIM_CAP)).catch(()=>{});
  };
  return { claimed, claim };
}

/** 通知延迟分层（ms）：桌面 0（屏幕开 = 在场即响），移动/web 2.5s（等桌面
 *  的领取传播；桌面缺席则自己领）。 */
export const NOTIFY_CLAIM_DELAY = 2_500;
