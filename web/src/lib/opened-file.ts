/**
 * macOS「打开方式」传入文件（2026-11-02 collector_4ebe140a 用户需求「用
 * Collector 打开一个文件，应该打开编辑 sheet 然后插入此文件」）——前端
 * 读取侧，与 Android 分享/打开方式链路（lib/shared-in + use-pending-share）
 * 同族。
 *
 * 原生链路：Finder 右键「打开方式 → Collector」→ tauri RunEvent::Opened
 * （macOS 专属事件）→ Rust 把 file:// 的常规文件收进内存 pending 队列
 * （只存路径不预读字节，read 即消费移除）并唤起 quick 小窗 + 广播
 * quick-open-file。前端两路消费（双触发由 take 的 delivered 幂等闸防重插）：
 * - quick-open-file 事件（warm 常驻窗监听器秒收）；
 * - quick-capture onCreate 时主动 take（冷建窄窗监听器未挂，Rust 那次
 *   emit 丢了——挂载后拉回，同自动粘贴冷建即贴的模式）。
 */
import { isDesktop } from "@/lib/platform";

export interface OpenedFileMeta {
  id: number;
  name: string;
  size: number;
}

/** 取走待插入文件元信息（空数组 = 无）。仅桌面环境（Tauri invoke）。 */
export async function takeOpenedFiles(): Promise<OpenedFileMeta[]> {
  if (!isDesktop) return [];
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const list = await invoke<OpenedFileMeta[]>("take_opened_files");
    return Array.isArray(list) ? list.filter((f) => f && typeof f.id === "number") : [];
  } catch {
    return [];
  }
}

/** 按 id 读一个传入文件的字节（读即消费；null = 已读走/读取失败）。 */
export async function readOpenedFileBytes(id: number): Promise<ArrayBuffer | null> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const buf = await invoke<ArrayBuffer | Uint8Array>("read_opened_file", { id });
    // invoke 的二进制返回可能是 Uint8Array 非 ArrayBuffer（Android
    // readPendingScreenshot 同款坑，归一化同源）
    return buf instanceof Uint8Array
      ? (buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
      : buf;
  } catch {
    return null;
  }
}

/** 扩展名 → MIME（Rust 侧只传文件名；图片分流判定靠它，其余给
 *  application/octet-stream 走附件链路——上传后缀由 attachmentExt 兜底）。 */
const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  avif: "image/avif",
  ico: "image/x-icon",
};

export function mimeFromName(name: string): string {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  return (m && MIME_BY_EXT[m[1].toLowerCase()]) || "application/octet-stream";
}
