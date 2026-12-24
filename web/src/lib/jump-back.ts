// ─── 定位跳转的「跳回原位」（2026-10-24 collector_2d9452ea）───
// 新增条目定位 / 到期横幅跳转（scrollToItemFlash）会把用户从当前浏览位置
// （可能在别的分类深处、搜索态、已处理分组里）拽走——跳转前把「视图状态 +
// 滚动位置」快照进单槽 store，右下角浮出轻量「跳回原位」按钮
// （components/jump-back-pill.tsx，几秒不点自然消），点击由 Main 按快照
// 还原视图与滚动。单槽：多次连跳只保留最近一次的跳回目标（旧的让位）。
export interface JumpBackSnap {
  viewArchive: boolean;
  /** 「发给我的」/「已发送」视图（2026-10-30 collector_cb7340cd 补缺）：
   *  快照此前只记归档/分类——从这两个视图跳走后跳回只会落到收集箱
   *  （gotoView(null)），回不去原视图。四个视图态互斥，全部入档。 */
  viewShared: boolean;
  viewSent: boolean;
  viewCategory: string | null;
  /** 搜索词（queryInput/query 同值恢复——不等 250ms 防抖窗）。 */
  query: string;
  activeTags: string[];
  todoOnly: boolean;
  /** 已处理分组展开态（滚在已处理深处时属于「浏览位置」的一部分）。 */
  resolvedOpen: boolean;
  /** 滚动位置（容器化后 = 主窗内滚容器的 scrollTop，见 restoreScrollTop）。 */
  scrollY: number;
  /** 浮钮停留时长 ms，缺省 6s 自然消——新建保存定位的跳回停 1 分钟
   *  （2026-11-04 collector_3a9c764f「待久一些（1m）」）：刚存完条目常要
   *  继续看新内容，回程口留久些；到期横幅/转存查看等跳转维持短停。 */
  ttlMs?: number;
}

let snap: JumpBackSnap | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** 跳转前记录快照（新的覆盖旧的）。 */
export function offerJumpBack(s: JumpBackSnap): void {
  snap = s;
  emit();
}
/** 点击跳回：取走并清空快照（浮钮随之卸载）。 */
export function takeJumpBack(): JumpBackSnap | null {
  const s = snap;
  snap = null;
  emit();
  return s;
}
/** 超时自然消（浮钮卸载，快照丢弃）。 */
export function clearJumpBack(): void {
  if (!snap) return;
  snap = null;
  emit();
}
export function subscribeJumpBack(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}
export function getJumpBack(): JumpBackSnap | null {
  return snap;
}

/** 滚动位置恢复：切视图是新一轮渲染，文档高度逐拍才稳定（懒图逐个加载、
 *  已处理分组数据异步到）——50ms 一拍反复 scrollTo（浏览器自动 clamp 到
 *  最大可滚），连续两拍「位置与文档高都不动」即收敛，1.5s 上限兜底。
 *  scroller：滚动体（2026-10-25 collector_768a7ac4 容器化后主窗滚动在
 *  header 下方的内滚容器，快照/恢复由 Main 传同一 ref；缺省回落文档滚动）。 */
export function restoreScrollTop(y: number, scroller?: HTMLElement | null): void {
  const el = scroller ?? document.documentElement;
  let tries = 0;
  let lastY = -1;
  let lastH = -1;
  const t = setInterval(() => {
    el.scrollTo(0, y);
    const h = el.scrollHeight;
    if (Math.abs(el.scrollTop - lastY) <= 2 && h === lastH) {
      clearInterval(t);
      return;
    }
    lastY = el.scrollTop;
    lastH = h;
    if (++tries > 30) clearInterval(t);
  }, 50);
}
