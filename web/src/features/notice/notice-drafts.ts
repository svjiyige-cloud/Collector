// ─── 通知卡划选标注·暂存区（2026-12-05 collector_8833a99b 用户需求「通知
//     弹窗允许划选添注，然后单个或批量发送到原会话继续执行；可以即时标注
//     后发送，也可以仅标注，后边批量发（默认）」）───
// 标注 = 「通知正文里选中的片段 quote + 用户批注 note」，默认只存不发
// （暂存态，可跨多张卡连续标），之后在通知中心 footer「发送标注（N）」
// 批量派回各通知的原会话（continueSession 通道），或单条立即发送。
//
// 存储定位：localStorage（`collector:notice-drafts`）——「正在起草的批注」
// 是本机的进行中动作，不是需要跨端同步的偏好；也避免 settings 胖行全量
// 重写的 churn 环路（notice-seen 胖行教训）。刷新/重开面板不丢，发送成功
// 或显式移除才消失。通知条目被删除时由调用方 removeDraftsOfItem 连带清。
import { useSyncExternalStore } from "react";

export interface NoticeDraft {
  /** 暂存标注短 id（d_ 前缀） */
  id: string;
  /** 来源通知条目 id（collector_ 前缀） */
  itemId: string;
  /** 引用的通知正文片段（划选捕获，≤1500） */
  quote: string;
  /** 用户批注（发到原会话的追问指令） */
  note: string;
  at: number;
}

const KEY = "collector:notice-drafts";
const EV = "collector:notice-drafts-change";
/** 上限（防无限涨；现实中一个阅读会话标不了几条，超出的最老丢弃）。 */
const CAP = 200;
const QUOTE_MAX = 1500;
const NOTE_MAX = 1500;

let cache: NoticeDraft[] | null = null;

function load(): NoticeDraft[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    cache = Array.isArray(arr)
      ? arr.filter(
          (x): x is NoticeDraft =>
            !!x &&
            typeof x === "object" &&
            typeof (x as NoticeDraft).id === "string" &&
            typeof (x as NoticeDraft).itemId === "string" &&
            typeof (x as NoticeDraft).quote === "string" &&
            typeof (x as NoticeDraft).note === "string",
        )
      : [];
  } catch {
    cache = [];
  }
  return cache;
}

function persist(next: NoticeDraft[]): void {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 存储满等异常：内存态照常工作，本会话内不受影响
  }
  window.dispatchEvent(new CustomEvent(EV));
}

function subscribe(fn: () => void): () => void {
  window.addEventListener(EV, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EV, fn);
    window.removeEventListener("storage", fn);
  };
}

const getSnapshot = () => load();

/** 全量暂存标注（useSyncExternalStore 快照——引用在无变化时稳定）。 */
export function useNoticeDrafts(): NoticeDraft[] {
  return useSyncExternalStore(subscribe, getSnapshot);
}

/** 新增一条暂存标注（返回落库的行）。 */
export function addDraft(itemId: string, quote: string, note: string): NoticeDraft {
  const d: NoticeDraft = {
    id: `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    itemId,
    quote: quote.slice(0, QUOTE_MAX),
    note: note.trim().slice(0, NOTE_MAX),
    at: Date.now(),
  };
  persist([d, ...load()].slice(0, CAP));
  return d;
}

/** 移除一条（发送成功 / 用户点 ✕）。 */
export function removeDraft(id: string): void {
  persist(load().filter((x) => x.id !== id));
}

/** 清某通知的全部暂存标注（通知条目被删除时连带清——标注无所指）。 */
export function removeDraftsOfItem(itemId: string): void {
  if (!load().some((x) => x.itemId === itemId)) return;
  persist(load().filter((x) => x.itemId !== itemId));
}

/** 清空全部暂存标注（走 persist——内存 cache 与 localStorage 同步落，
 *  外部直接 localStorage.removeItem 会留下 stale cache）。 */
export function clearDrafts(): void {
  if (load().length === 0) return;
  persist([]);
}

/** 放回一条（发送失败回滚，2026-12-09 collector_e093193b 乐观发送配套）：
 *  乐观移除后派发失败，原对象原位放回头部（同 id 幂等——放回期间重复调用
 *  不产生双条；新出现的 id 对 NoticeDraftBlock 是新行，进场动画照播）。 */
export function restoreDraft(d: NoticeDraft): void {
  if (load().some((x) => x.id === d.id)) return;
  persist([d, ...load()].slice(0, CAP));
}
