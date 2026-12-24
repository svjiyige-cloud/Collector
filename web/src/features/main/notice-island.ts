/**
 * 应用内灵动岛·单例状态机（2026-10-29）：到达/收回的全部状态住在**模块级**
 * ——React 组件（NoticePopup 渲染层、NoticeBanner 让位层）只订阅快照。不走
 * window CustomEvent 桥：实锤事件已派发、探针可收，但组件侧监听间歇缺失
 * （useSetting 未就绪的抖动窗口里 effect 不挂 listener，到达事件即丢）；
 * 单例 + useSyncExternalStore 让显示逻辑与 React 挂载时序完全解耦。
 *
 * 「点击锁定」已退役（2026-11-01 collector_a79e1e8d「没点知道了怎么能移除
 * 通知横幅」）：旧 clicked 字段在胶囊被点击后把横幅抑制到未读归零——点开
 * 看了 ≠ 确认过，关掉通知中心未读还在时横幅必须回来；现在胶囊只在**展示
 * 窗内**让位（NoticeBanner 的 yielded 只看 shown），收回即放行横幅，横幅
 * 退场唯一路径是未读被「知道了」清零。
 */
/** 应用内灵动岛的数据形态（状态机与渲染层共用）。 */
export interface PopupPayload {
  title: string;
  n: number;
  level: "info" | "warn" | "error";
}

const SHOW_MS = 5000;

interface IslandState {
  payload: PopupPayload | null;
  shown: boolean;
}

let state: IslandState = { payload: null, shown: false };
let timer: ReturnType<typeof setTimeout> | null = null;
const subs = new Set<() => void>();

// 让位闸（2026-10-29 collector_9fad8129）：通知中心列表正开着时新到通知
// 直接进面板列表（notice.tsx 的合流 effect）——到达胶囊不再重复滑下
// （同一事件双呈现，且胶囊 z-60 浮在弹窗上方挡内容）。只抑制应用内胶囊，
// 系统通知（锁屏/状态栏/铃声/震动）不受影响。NoticeCenterHost 在中心
// 开/关时切换。
let suppressed = false;

function emit(next: Partial<IslandState>) {
  state = { ...state, ...next };
  for (const fn of subs) fn();
}

/** 让位开关（NoticeCenterHost 调）：true = 通知中心在开——在飞的胶囊立即
 *  收回（横幅可浮现）、后续到达不再弹胶囊。 */
export function islandSuppress(v: boolean) {
  if (suppressed === v) return;
  suppressed = v;
  if (v && state.shown) islandHide();
}

/** 到达（useNoticeNotify 调）：展示窗内累计计数，5s 自动收回。 */
export function islandArrive(detail: PopupPayload) {
  if (suppressed) return;
  // 只在展示窗内累计（已收回则从本批计数起算）
  emit({
    payload: state.payload && state.shown ? { ...detail, n: detail.n + state.payload.n } : detail,
    shown: true,
  });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => islandHide(), SHOW_MS);
}

/** 收回（超时自收/点击进中心/让位/未读归零——对横幅一律放行，见文件头）。 */
export function islandHide() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  emit({ shown: false, payload: null });
}

/** 未读归零（useNoticeNotify 调）：胶囊收回（「都看完了它还在那里」）。 */
export function islandAllRead() {
  islandHide();
}

export function islandSnapshot(): IslandState {
  return state;
}

export function subscribeIsland(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
