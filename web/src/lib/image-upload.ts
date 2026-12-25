/**
 * 上传单点——编辑器插图（editor-images）、附件（attachment）、离线重传
 * （image-outbox）共用的唯一上传通道。
 *
 * 独立成轻文件（2026-09-27）：editor-images 顶部 import TipTap（lazy chunk
 * 专属），import-relocate 被主包静态引用——不能经它传递 TipTap 进主包。
 *
 * 2026-10-05 起双目的地：云端偏好 `cosImage` 开 → 腾讯 COS 直传（国内快，
 * 见 lib/cos.ts）；关（默认）→ realtime 文件存储（/v1/files，公开读 R2）。
 * 两条路径错误语义一致（失败抛错），调用方的重试/入队逻辑不用区分。
 *
 * 2026-11-15 起统一为 uploadBlob 单点并带上传进度（collector_9ba4020f
 * 「大文件上传要能看到进度」）：两条目的地都换 XHR 传输（upload.onprogress
 * 各端 WebView 全数支持）；outbox 重传与首传走同一条选路——此前重传恒走
 * R2，cosImage 开的用户离线保存的图重传后会落到与首传不同的后端。
 */
import { cosImageEnabled, cosUpload } from "@/lib/cos";
import { r2Upload, WORKER_UPLOAD_MAX, type ProgressFn } from "@/lib/upload-transport";
import { cacheImageBlob } from "@/lib/image/blob-cache";
import { replicateFile } from "@/lib/file-mirror";
import { logDiag } from "@/lib/diag";

const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  // 嗅探兜底认出的形态（image-sniff.ts）——扩展名跟真身，别落成 .png
  "image/heic": "heic",
  "image/bmp": "bmp",
};

export { EXT_BY_TYPE };

/** 上传一个文件，返回公开 URL（带进度）。path = `<uuid>.<ext>`（无 app
 *  前缀）：R2 侧服务端自动叠 `<appId>/` 前缀，COS 侧 key = `unified-
 *  collector/<path>`——两后端最终对象 path 完全同形（B 阶段双区镜像互推
 *  的根基：URL 只换域名前缀）。
 *
 *  选路：云端偏好 cosImage 开 → COS；关 → R2。**但超过 CF 单请求上限
 *  （zone 计划决定，realtimedb.pro Free = 100MB）一律强制 COS**——R2 的
 *  /v1/files 要过 CF 边缘，超限直接 413 且无 CORS（浏览器只看到 Failed to
 *  fetch），323MB 视频/大压缩包在 R2 通道上永远传不上去（2026-11-16 Edz
 *  成员实锤：断言「重开也不补传」的真身就是每轮重试都撞这堵墙）。COS 单
 *  PUT 上限 5GB，国内直连还更快。 */
export async function uploadBlob(
  path: string,
  blob: Blob,
  onProgress?: ProgressFn
): Promise<string> {
  const oversize = blob.size > WORKER_UPLOAD_MAX;
  if (oversize && !cosImageEnabled())
    logDiag(
      "file-upload",
      `超过单请求上限（${Math.round(blob.size / 1048576)}MB）→ 改走 COS 直传`
    );
  const url =
    cosImageEnabled() || oversize
      ? await cosUpload(blob, `unified-collector/${path}`, onProgress)
      : await r2Upload(path, blob, onProgress);
  // 双区互备（2026-11-15 阶段 B）：首选后端成功后异步镜像到另一后端——
  // fire-and-forget，失败入队列重试，绝不阻塞保存/回填（见 file-mirror）。
  // 镜像 Worker 侧有 48MB 内存上限，超限文件本地直接跳过（确定性失败）。
  replicateFile(url, blob.size);
  return url;
}

/** 上传一张图，返回公开 URL（uploadBlob 的图片包装：补复制缓存——数据
 *  就在手（刚上传），按最终 URL 预填，之后右键复制零请求零流量，
 *  2026-10-31 collector_86f4deeb 用户实锤「每取一次就多耗一次钱」）。 */
export async function uploadImage(blob: Blob, onProgress?: ProgressFn, id: string = crypto.randomUUID()): Promise<string> {
  const ext = EXT_BY_TYPE[blob.type] ?? "png";
  const url = await uploadBlob(`${id}.${ext}`, blob, onProgress);
  cacheImageBlob(url, blob);
  return url;
}
