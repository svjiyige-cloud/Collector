/**
 * 导入图片后台转存（2026-09-27，用户定案）：开启「转存到自己图床」后，导入
 * 条目里的外链图床图片（COS/图床 URL）下载转存到 realtime 文件存储（/v1/files
 * 公开读 R2），回填条目 body。
 *
 * 语义（用户四条要求）：
 * - **默认不转**：设置开关（settings `importRelocate`，云端偏好）开启才转；
 * - **完全后台**：导入本身先秒完成（原链接入库，内容不阻塞），转存器串行
 *   逐张下载→上传，fire-and-forget，不阻塞用户任何操作；
 * - **回填不闪视图**：逐条目攒批（该条目全部图转完才 update 一次 body，
 *   不是每张一次）；NetworkImage 对 src 切换做无缝预载（旧图保持显示、新图
 *   加载完才切）——转存的是同一张图，视觉零变化；
 * - **失败无损**：单张失败保留原链接（图还在原图床，内容不丢）；离线不
 *   启动（toast 说明，下次导入新内容可再触发）。
 *
 * 同 URL 跨条目复用（全局映射）：一图多引只下载上传一次。串行不并发——
 * 个人图床别打太快，也避免同时多条 update 造成的回填窗口重叠。
 */
import { toast } from "sonner";
import { db } from "@/lib/realtime";
import { uploadImage } from "@/lib/image-upload";
import { extractImageUrls } from "@/lib/import-parse";
import { logDiag } from "@/lib/diag";
import { relayUrl } from "@/lib/relay";
import { tCurrent } from "@/i18n";

/** 旧 URL → 新 URL（本会话缓存：跨条目、跨多次导入复用，同图不重复转存）。 */
const urlMap = new Map<string, string>();

async function relocateUrl(url: string): Promise<string> {
  const hit = urlMap.get(url);
  if (hit) return hit;
  // 中转：转存原图下载不走直连；no-referrer：腾讯 COS 等防盗链图床按
  // Referer 拒绝跨站拉图（默认发本站 origin 必 403），空 Referer 多数放行
  const res = await fetch(relayUrl(url), { referrerPolicy: "no-referrer" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.type.startsWith("image/")) throw new Error(`非图片(${blob.type || "?"})`);
  const next = await uploadImage(blob);
  urlMap.set(url, next);
  return next;
}

/** 后台转存（fire-and-forget：调用方不 await，错误自吞 + toast 汇总）。 */
export async function relocateImages(
  entries: { id: string; body: string }[]
): Promise<void> {
  const pending = entries.filter((e) => extractImageUrls(e.body).length > 0);
  if (pending.length === 0) return;
  const total = pending.reduce((n, e) => n + extractImageUrls(e.body).length, 0);
  if (!navigator.onLine || db.getStatus() !== "open") {
    toast.info(tCurrent("reloc.offlineToast", { n: total }));
    return;
  }
  toast.info(tCurrent("reloc.startToast", { n: total }));
  let done = 0;
  let failed = 0;
  for (const e of pending) {
    let body = e.body;
    let touched = false;
    for (const url of extractImageUrls(e.body)) {
      try {
        const next = await relocateUrl(url);
        body = body.split(url).join(next); // 全部出现处替换（同 URL 多引同换）
        touched = true;
        done++;
      } catch (err) {
        failed++;
        logDiag(
          "img-relocate",
          `失败保留原链接 ${url.slice(0, 80)}：${err instanceof Error ? err.message : String(err)}`,
          "warn"
        );
      }
    }
    // 该条目一次回填（攒批：不是每张图一次 update）——单事务 update 走 SDK
    // 离线队列，网络波动也不丢
    if (touched) void db.transact(db.tx.items[e.id].update({ body })).catch(() => {});
  }
  if (failed === 0) toast.success(tCurrent("reloc.doneToast", { n: done }));
  else if (done === 0) toast.info(tCurrent("reloc.allFail", { n: failed }));
  else toast.warning(tCurrent("reloc.partial", { n: done, m: failed }));
}
