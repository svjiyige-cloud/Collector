import { tCurrent } from "@unified-service/i18n";
/**
 * 非图片附件（2026-10-25 collector_3f7a574b 用户需求「quick 窗支持拖入图片
 * 或文件，编辑 sheet 快捷操作栏也要能传文件，团队协作要用」）。
 *
 * 与图片链路同一套离线优先语义（见 lib/image/image-insert.ts）：
 * 插入 = `[文件名](img-pending:<id>)` 的链接（marker 作为 href），blob 立刻
 * 入 image-outbox（IndexedDB + 队列）——保存后哪怕页面刷新/换 WebView，
 * 主窗 outbox 也能按 marker 全量回填 body 成真实 URL（沿用它的重传/40 轮
 * 耐心/跨窗收养机制，不另造一套队列）。
 *
 * 在线直传成功时把文档里该链接 href 就地换成真实 URL（`markPendingUploaded`
 * 记下 url 防 outbox 重传；doc 已销毁/条目已落库则交给 outbox 回填）。
 *
 * 存储选路（2026-11-16 修正）：≤CF 单请求上限（99MB，zone 计划决定）仍走
 * realtime 文件存储（R2，中转 relayUrl 同域反代，不跟随 COS 图床开关）；
 * **超过上限的大文件强制走 COS 预签名 PUT 直传**——R2 通道要过 CF 边缘，
 * 超限必 413（响应无 CORS，前端只看到「Failed to fetch」），不绕开则大视频/
 * 大压缩包永远传不上去。两条路最终 URL 形态不同（/files/ vs COS 公域），
 * 附件展示口径两域都认（见 lib/card-attachments）。
 */
import type { Editor } from "@tiptap/react";
import { db } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import { uploadBlob, EXT_BY_TYPE } from "@/lib/image-upload";
import {
  applyPendingUrl,
  claimPendingUpload,
  enqueuePendingImage,
  getBlob,
  markPendingUploaded,
  pendingExt,
  releasePendingUpload,
  touchPendingUpload,
  whenPendingBlobReady,
} from "@/lib/image-outbox";
import { finishUpload, setUploadProgress } from "@/lib/upload-progress";
import { readSnapshot } from "@/lib/snapshot";

const MARKER_PREFIX = "img-pending:";
const NAME_MAX = 80;

/** 扩展名：优先原文件名后缀，其次 MIME 映射，再次 octet-stream → bin。 */
export function attachmentExt(file: Blob): string {
  const name = file instanceof File ? file.name : "";
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name ?? "");
  if (m?.[1]) return m[1].toLowerCase();
  const byType = EXT_BY_TYPE[file.type];
  if (byType) return byType;
  const sub = file.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "").toLowerCase();
  // 长 MIME 子类（vnd.openxmlformats…）不是可用后缀——宁用 bin
  return sub && sub.length <= 10 && sub !== "octetstream" ? sub : "bin";
}

/** 链接文本 = 文件名（保留原名便于团队识别；剥掉会破坏 markdown 链接语法的
 *  字符与换行，超长截断）。 */
export function attachmentLabel(file: Blob): string {
  const raw = file instanceof File ? file.name : "";
  const base = (raw || tCurrent("media.attachment")).split(/[\\/]/).pop() ?? tCurrent("media.attachment");
  const cleaned = base
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[[\]()<>]/g, "")
    .trim();
  return cleaned.slice(0, NAME_MAX) || tCurrent("media.attachment");
}

/** 上传一个附件，返回公开 URL（失败抛错，调用方保留 marker 交给 outbox）。
 *  2026-11-15 起走带进度的 XHR 直传（collector_9ba4020f 大文件进度可见）；
 *  2026-11-16 起统一走 uploadBlob 单点——按大小选路（≤99MB 走 R2，
 *  更大的强制 COS 直传绕开 CF 单请求上限）。 */
export async function uploadAttachment(
  file: Blob,
  onProgress?: (loaded: number, total: number) => void
): Promise<string> {
  const path = `${crypto.randomUUID()}.${attachmentExt(file)}`;
  return uploadBlob(path, file, onProgress);
}

/** 把文档里 href === from 的链接 mark 换成 to（上传完成回填）。返回是否命中。 */
function replaceHref(editor: Editor, from: string, to: string): boolean {
  if (editor.isDestroyed) return false;
  const { state } = editor;
  let found = false;
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    if (!node.isText || node.marks.length === 0) return;
    const mark = node.marks.find((m) => m.type.name === "link" && m.attrs.href === from);
    if (!mark) return;
    found = true;
    tr.removeMark(pos, pos + node.nodeSize, mark.type);
    tr.addMark(pos, pos + node.nodeSize, mark.type.create({ ...mark.attrs, href: to }));
  });
  if (found) editor.view.dispatch(tr);
  return found;
}

/** 光标处插入一个附件链接 + 换行（每个附件独占一行，光标落下一行）。
 *  view 竞态（lazy chunk 首渲染/setContent）按图片链路同款 try-catch 吞，
 *  插入失败最多是这一个附件没进文档（marker 已入队，条目里没有引用 →
 *  outbox 20 分钟后自行放弃，不产生坏数据）。 */
function insertAttachmentLink(editor: Editor, label: string, marker: string): boolean {
  try {
    editor
      .chain()
      .focus()
      .insertContent({
        type: "text",
        text: label,
        marks: [{ type: "link", attrs: { href: marker } }],
      })
      .run();
    editor.commands.splitBlock();
    return true;
  } catch {
    return false;
  }
}

/** 插入非图片附件（图片走 insertImages，调用方分流；这里再防御一次）。
 *  离线/上传失败都保留 marker——保存后由主窗 outbox 恢复重传回填。 */
export async function insertAttachments(editor: Editor, files: File[]): Promise<void> {
  const list = files.filter((f) => !f.type.startsWith("image/"));
  if (list.length === 0 || editor.isDestroyed) return;
  for (const file of list) {
    const label = attachmentLabel(file);
    const marker = enqueuePendingImage(file, attachmentExt(file));
    const id = marker.slice(MARKER_PREFIX.length);
    const inserted = insertAttachmentLink(editor, label, marker);
    logDiag(
      "file-insert",
      `${label}（${file.type || "未知类型"}，${Math.round(file.size / 1024)}KB）→ ${
        inserted ? "占位已插入" : "插入失败（未进文档）"
      }`
    );
    if (!inserted) continue;
    // 全局在线感知（与图片一致）：离线不白跑上传，直接留给 outbox
    if (!navigator.onLine || db.getStatus() !== "open") continue;
    // 登记「首传在途」（2026-12-01）：入队即叫醒 outbox，不登记的话 outbox
    // 会和这里的直传并发传同一个文件
    claimPendingUpload(id);
    void (async () => {
      try {
        // 先等 blob 落盘再开始长传（2026-11-16）：enqueue 的 IndexedDB 写是
        // 异步的，大文件要写数秒——应用在这个窗口被关掉 = 队列项（localStorage
        // 同步写，必存）在、blob 却不在，后续每轮重传都只能「blob 不在」判死。
        // 先把数据落稳，再承担动辄几十秒的上传窗口。
        await whenPendingBlobReady(id);
        const url = await uploadAttachment(file, (loaded, total) => {
          setUploadProgress(id, loaded, total);
          touchPendingUpload(id);
        });
        finishUpload(id, true);
        logDiag("file-upload", `成功 → ${url.slice(0, 90)}`);
        // 先记 url（outbox 不重传），再替换文档 href；doc 已销毁/已保存的
        // 条目由 outbox 按 marker 回填（它的 url 字段会直接复用）
        markPendingUploaded(id, url);
        replaceHref(editor, marker, url);
        // 已经保存落库的条目（body 里带 marker）立刻回填一次，别等下一次
        // online/连接事件——只处理这一项（快照里通常已有刚保存的条目；
        // 没有则什么都不做，后续事件照旧兜底）
        applyPendingUrl(id, url, readSnapshot());
      } catch (e) {
        finishUpload(id, false);
        releasePendingUpload(id); // 首传收场：outbox 接手按退避重传
        logDiag(
          "file-upload",
          `失败入队（离线优先，恢复后自动重传）：${e instanceof Error ? e.message : String(e)}`
        );
      }
    })();
  }
}

/** 从 DataTransfer 收全部文件（files 优先，部分 WebView 只暴露 items）。 */
export function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const fromFiles = Array.from(data.files ?? []);
  if (fromFiles.length > 0) return fromFiles;
  return Array.from(data.items ?? [])
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null);
}

/** 收集文档里全部待传 blob 引用（图片节点 src + 附件链接 href 的 marker）——
 *  浮层跨窗移交用（独立 origin 的 IndexedDB 带不过去，见 image-outbox 的
 *  adoptPendingImage / use-cross-save）。ext 取队列里的原值（普通文件类型
 *  无法从 MIME 反推可靠后缀）。 */
export async function collectPendingAttachments(
  editor: Editor
): Promise<{ id: string; blob: Blob; type: string; ext: string }[]> {
  if (editor.isDestroyed) return [];
  const ids = new Set<string>();
  const take = (s: string) => {
    if (s.startsWith(MARKER_PREFIX)) ids.add(s.slice(MARKER_PREFIX.length));
  };
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image") take(String(node.attrs.src ?? ""));
    if (node.isText) {
      for (const m of node.marks) {
        if (m.type.name === "link" && typeof m.attrs.href === "string") take(m.attrs.href);
      }
    }
  });
  const out: { id: string; blob: Blob; type: string; ext: string }[] = [];
  for (const id of ids) {
    const blob = await getBlob(id);
    if (!blob) continue;
    out.push({
      id,
      blob,
      type: blob.type || "application/octet-stream",
      ext: pendingExt(id) ?? attachmentExt(blob),
    });
  }
  return out;
}
