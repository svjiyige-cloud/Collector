import { tCurrent } from "@unified-service/i18n";
/**
 * 图片裁剪——lightbox 裁剪模式的取图与切图（2026-11-02 collector_6a9220ee
 * 用户需求「传图后，再次点击图片，可放大，也要能裁剪」）。
 *
 * 取图复用 copyImageBody 的三级链路（blob: 直接 fetch / 远程走内存缓存 →
 * fetch → 污染缓存 reload 兜底，见 image-menu.ts 的 2026-10-31 collector_
 * 14GkSjqa 注释）——fetch 拿 Blob 后经 objectURL 画 canvas，天然无 CORS
 * taint（比 crossOrigin="anonymous" 稳：COS 响应可能无 ACAO 头，crossOrigin
 * img 直接加载失败）。
 */
import { getBlob } from "@/lib/image-outbox";
import { logDiag } from "@/lib/diag";
import { relayUrl } from "@/lib/relay";
import { cachedImageBlob, cacheImageBlob } from "./blob-cache";

/** 按原始 URL 取图片 blob（复制图片 / 裁剪共用）。via = 取图路径（诊断
 *  日志标注：内存缓存 / 网络 / 网络绕污染缓存）。失败抛错（调用方降级）。 */
export async function fetchImageBlob(src: string): Promise<{ blob: Blob; via: string }> {
  if (src.startsWith("blob:")) return { blob: await fetch(src).then((r) => r.blob()), via: "本地" };
  if (src.startsWith("img-pending:")) {
    const b = await getBlob(src.slice("img-pending:".length));
    if (!b) throw new Error(tCurrent("media.unavailable"));
    return { blob: b, via: "待同步队列" };
  }
  const hit = cachedImageBlob(src);
  if (hit) return { blob: hit, via: "内存缓存" };
  /* 缓存污染兜底同 copyImageBody：卡片 <img>（no-cors）先加载同 URL 会把
     无 ACAO 的响应写进 HTTP cache，fetch（cors）命中被拒——reject 才 reload
     绕过重取一次；!ok（404 等）不降级直接报。
     远程取图过 relayUrl（2026-11-07 collector_ebf41c6a 同族）：中转环境下
     直连 CF 域 fetch 不可达（裁剪/复制图片在移动端必挂）；中转端点带
     ACAO:*，CORS 无阻；缓存键仍是原始 src（调用方口径不变）。 */
  const target = relayUrl(src);
  let res = await fetch(target).catch(() => null);
  let via = "网络";
  if (!res) {
    res = await fetch(target, { cache: "reload" });
    via = "网络（绕污染缓存）";
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  cacheImageBlob(src, blob);
  return { blob, via };
}

/** 裁剪输出格式：跟随源 blob 类型；gif 裁剪取首帧静帧化输出 png（动图区域
 *  裁剪语义本就是静态的）；未知类型兜底 png。 */
function outTypeOf(blob: Blob): string {
  if (blob.type === "image/jpeg" || blob.type === "image/webp" || blob.type === "image/png")
    return blob.type;
  return "image/png";
}

/** 把 blob 解码成 HTMLImageElement（objectURL 同源加载，无 taint）。 */
async function imageOfBlob(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(tCurrent("media.decode")));
      i.src = url;
    });
  } finally {
    // img 已解码完成，URL 可以释放（画布只依赖已解码位图）
    URL.revokeObjectURL(url);
  }
}

/** 裁剪参数：源图自然坐标（px，左上原点）。 */
export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** object-contain 显示几何：容器 (cw,ch) 内图片实际显示区（w,h + 居中偏移
 *  x,y——相对容器左上）。lightbox 布局与裁剪 overlay 共用同一份公式。 */
export function containArea(
  img: HTMLImageElement | null,
  el: HTMLElement | null
): { x: number; y: number; w: number; h: number } {
  const cw = el?.clientWidth ?? 0;
  const ch = el?.clientHeight ?? 0;
  const iw = img?.naturalWidth ?? 0;
  const ih = img?.naturalHeight ?? 0;
  if (!iw || !ih || !cw || !ch) return { x: 0, y: 0, w: cw, h: ch };
  const r = Math.min(cw / iw, ch / ih);
  const w = iw * r;
  const h = ih * r;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

/** 取图 → canvas 切片 → 新 blob。失败抛错（调用方 toast/日志）。 */
export async function cropImageBlob(src: string, r: CropRect): Promise<Blob> {
  const { blob } = await fetchImageBlob(src);
  const img = await imageOfBlob(blob);
  const nx = img.naturalWidth;
  const ny = img.naturalHeight;
  if (!nx || !ny) throw new Error(tCurrent("media.dimensions"));
  // 裁剪框 clamp 进自然尺寸（浮点换算可能溢出 0.5px）
  const sx = Math.max(0, Math.min(Math.round(r.sx), nx - 1));
  const sy = Math.max(0, Math.min(Math.round(r.sy), ny - 1));
  const sw = Math.max(1, Math.min(Math.round(r.sw), nx - sx));
  const sh = Math.max(1, Math.min(Math.round(r.sh), ny - sy));
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(tCurrent("media.canvas"));
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const type = outTypeOf(blob);
  const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.92));
  if (!out) throw new Error(tCurrent("media.crop"));
  logDiag("img-crop", `裁剪 ${nx}x${ny} → ${sw}x${sh}（${type} ${Math.round(out.size / 1024)}KB）`);
  return out;
}
