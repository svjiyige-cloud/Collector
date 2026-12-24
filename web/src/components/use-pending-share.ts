// ─── Android「分享/打开方式」传入文件插入（2026-10-27 collector_626b6070）───
// 与 use-pending-shot（系统截图）同族，但意图更强——分享是用户刚点的显式
// 动作，无条件自动插入（不设时间窗/新图判定）。浮层（overlay）消费分支已
// 退役（2026-10-28 collector_26989af6 用户定案「永远不要在 Collector 应用内
// 打开浮层 sheet」——冷启动竞态插入静默丢 + 无限重弹，恒走主窗），只剩主窗
// 快录 sheet 一条链路。触发两路：
// - 打开面板（start，setContent 之后调——先插的文件会被回填抹掉，同截图
//   纪律）；主窗链路 = relay 唤起 Main 自动开 sheet 后的首次读取；
// - collector-shared-file 事件（MainActivity onNewIntent 广播）。
// 双触发竞态用 in-flight 互斥挡（同拍两路只放一个进来；meta 是一次性槽，
// 消费即删，错拍的第二路自然读到 null）。
// 插入分流沿用快捷栏选择器口径（quick-sheet 的 onAttachmentFiles）：图片走
// insertImages（预览/回填链路）、其余走 insertAttachments（img-pending
// marker + outbox 离线优先——浮层保存时 blob 随条目跨窗移交，链路既有）。
import { useCallback, useEffect, useRef } from "react";
import type { Editor } from "@tiptap/react";
import { consumeShared, readSharedBytes, readSharedMeta } from "@/lib/shared-in";
import { insertImages } from "@/lib/editor-images";
import { insertAttachments } from "@/lib/attachment";
import { logDiag } from "@/lib/diag";
import { scrollEditorToBottom } from "./quick-sheet-utils";

export function useSharedFile(editorRef: React.RefObject<Editor | null>) {
  /** in-flight 互斥：check 进行中的并发触发直接让位（不排队——meta 一次性，
   *  错拍的那路本来就无槽可读）。 */
  const busyRef = useRef(false);

  const check = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true; // 进即持锁（await meta 的窗口里并发路会双插）
    try {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      const meta = await readSharedMeta();
      // 无槽不动（消费权在主窗快录 sheet；旧 target=overlay 残留槽一并消化
      // ——浮层链路退役后不再有消费方，留着只会一直躺在 cache 里）
      if (!meta) return;
      const imgs: File[] = [];
      const atts: File[] = [];
      for (const f of meta.files) {
        const buf = await readSharedBytes(f.file);
        if (!buf) continue;
        const file = new File([buf], f.name, {
          type: f.mime || "application/octet-stream",
        });
        (file.type.startsWith("image/") ? imgs : atts).push(file);
      }
      logDiag(
        "shared-in",
        `分享传入：${meta.files.length} 个文件（${imgs.length} 图 / ${atts.length} 附件${meta.text ? " + 文本" : ""}，target=${meta.target}）`
      );
      try {
        if (imgs.length > 0) await insertImages(ed, imgs, { deferUploadMs: 10_000 });
        if (atts.length > 0) await insertAttachments(ed, atts);
        // 纯文本分享（SEND EXTRA_TEXT 兜底）：作为独立段落插入光标处
        if (meta.text)
          ed.chain().focus().insertContent(`${meta.text}\n`).run();
        // await 消费完才放锁：并发的第二路若在槽删除落盘前重触发会重读同
        // 一 meta 双插——持锁盖住删除窗
        await consumeShared();
      } catch {
        // 插入异常不 consume——槽留着下次触发重试（meta 一次性）
      }
      scrollEditorToBottom(ed, [150, 400, 800]);
    } finally {
      busyRef.current = false;
    }
  }, [editorRef]);

  /** 打开面板时启动（QuickSheet 的 setContent effect 内、startPolling 旁）。
   *  延迟一拍读：与本 effect 同拍的 setContent 整块替换文档，先插会被抹。 */
  const start = useCallback(() => {
    setTimeout(() => void check(), 80);
  }, [check]);

  // 事件广播（MainActivity onNewIntent 派发）：常驻监听
  useEffect(() => {
    const h = () => void check();
    window.addEventListener("collector-shared-file", h);
    return () => window.removeEventListener("collector-shared-file", h);
  }, [check]);

  return start;
}
