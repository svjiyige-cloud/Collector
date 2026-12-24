/**
 * 图片 blob 内存缓存（2026-10-31 collector_86f4deeb 用户实锤「有缓存为什么
 * 还要去取新的？每取一次，就多耗一次钱！」）：图床流量按次计费，复制图片
 * 不该每次重新下载——凡是到手过的图片数据（复制取回 / 上传时本地就有）按
 * 原始 URL 记住，同一会话内再复制零请求零流量。
 *
 * 独立零依赖轻文件：image-upload.ts（主包）与 image-menu.ts（lazy chunk）
 * 两侧共用——放任何一侧都会被另一侧的 import 拉错 chunk。
 *
 * LRU 字节预算制（默认 24MB）：图片 blob 几百 KB~几 MB，够缓存最近用的
 * 十几张；单张超预算的不缓存（别让一张大图把整池清空）。
 */

const MAX_BYTES = 24 * 1024 * 1024;

/** 插入序 = 最近使用序（Map 保序，命中时重插刷新）。key = 原始 body URL。 */
const cache = new Map<string, Blob>();
let bytes = 0;

/** 取缓存（LRU touch：命中重插到最新端）。 */
export function cachedImageBlob(src: string): Blob | undefined {
  const b = cache.get(src);
  if (b) {
    cache.delete(src);
    cache.set(src, b);
  }
  return b;
}

/** 存入缓存并按预算淘汰最旧条目。 */
export function cacheImageBlob(src: string, blob: Blob): void {
  if (blob.size > MAX_BYTES) return;
  const prev = cache.get(src);
  if (prev) {
    bytes -= prev.size;
    cache.delete(src);
  }
  cache.set(src, blob);
  bytes += blob.size;
  while (bytes > MAX_BYTES && cache.size > 1) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    const b = cache.get(oldest);
    cache.delete(oldest);
    if (b) bytes -= b.size;
  }
}
