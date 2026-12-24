// SDK 新建行被拒时没有可回填的旧行，回到最后一份服务端快照。
// 行有更新的服务端版本、或用户重新提交时，恢复正常合并。
const rejected = new Set<string>();
let revision = 0;
const subs = new Set<() => void>();
export const subscribeRejections = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
export const rejectionVersion = () => revision;
export function rejectState(id: string) {
  rejected.add(id);
  revision++;
  subs.forEach((fn) => fn());
}
export function retryState(id: string) {
  if (!rejected.delete(id)) return;
  revision++;
  subs.forEach((fn) => fn());
}
export const rejectedState = (id: string) => rejected.has(id);
