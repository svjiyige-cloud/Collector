/**
 * 图片尺寸缓存（url → 宽高）——网络图 shimmer 占位的高度撑托：
 * 有尺寸的图占位区与最终图同比例（加载完成零跳动），没有的退化为
 * 固定高度条。首载 onLoad 时记录，之后同设备所有渲染稳定。
 *
 * 存储：内存 Map（会话内同步命中）+ localStorage 持久（跨会话；截最近
 * 500 条防膨胀）。不上云端——丢了大不了首载再量一次。
 */
import {localRows} from "./local-rows";
const KEY = "collector:imgSizes";

const sizes = localRows<[string,[number,number]]>(KEY, r=>r[0]);
const dirty = new Set<string>();
let mem: Map<string, [number, number]> | null = null;

function load(): Map<string, [number, number]> {
  if (mem) return mem;
  try {
    mem = new Map(sizes.all().values());
  } catch {
    mem = new Map();
  }
  return mem;
}

let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function cachedImgSize(url: string): [number, number] | undefined {
  return load().get(url);
}

export function rememberImgSize(url: string, w: number, h: number): void {
  if (!url.startsWith("http") || !w || !h) return; // blob:/img-pending 是一次性键，不持久
  const m = load();
  const prev = m.get(url);
  if (prev && prev[0] === w && prev[1] === h) return;
  m.set(url, [w, h]);
  dirty.add(url);
  // 广播尺寸就绪（2026-10-06）：图片（懒）加载完成后卡片真实高度才定——
  // Masonry 听这个事件重测列底（spread 自愈轮依赖一次渲染，图片加载本身
  // 不触发 React 渲染，不广播则歪布局挂到下一次无关渲染）
  window.dispatchEvent(new Event("collector:imgsize"));
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      for (const key of dirty) sizes.put([key,m.get(key)!]);
      dirty.clear();
      for (const key of m.keys()) {
        if (m.size<=500) break;
        sizes.remove(key);
        m.delete(key);
      }
    } catch {
      // 满/私有模式：内存缓存照用，跳过持久
    }
  }, 800);
}
