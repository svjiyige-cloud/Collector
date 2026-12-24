// ─── 条目复制（2026-10-22 行数守卫拆出——actions.ts 598 超限；调用方经
//     actions.ts 的 re-export 保持 import 路径不变，同 dismiss-due 模式）───
import { toast } from "sonner";
import { tCurrent as t } from "@/i18n";
import type { Item } from "@/lib/realtime";
import { relayUrl } from "@/lib/relay";
import { pendingObjectUrl } from "@/lib/image-outbox";
import { copyableBody } from "@/lib/cards";
import { tagsInBody } from "@/lib/quick-parse";
import { modPrefix } from "@/lib/platform";

/** 快速复制（卡片左下角按钮组）：markdown 组装（同编辑器 compose 语义）。
 *  body 经 copyableBody 反转义（2026-09-28 用户需求：copy 下来不要
 *  `\` 转义反斜杠——存储层是 tiptap-markdown 防御性序列化，不是内容）。
 *  2026-10-17 用户定案：普通点击**不带 tags**（只复制正文，body 原文里自带
 *  的 `#tag` 属于原文不动）；⌘/Ctrl 点击才把 body 缺失的 tags 补回（只补
 *  缺失的——无条件拼回与原文 tag 重复）；toast 提示修饰键语义（同链接复制）。 */
export function composeCopyText(item: Item, withTags: boolean): string {
  const parts: string[] = [];
  if (item.title) parts.push(`# ${item.title}`);
  const body = item.body ? copyableBody(item.body) : "";
  if (body) parts.push(body);
  if (withTags) {
    const inBody = tagsInBody(body);
    const missing = (item.tags ?? []).filter((t) => !inBody.has(t));
    if (missing.length) parts.push(missing.map((t) => `#${t}`).join(" "));
  }
  return parts.join("\n\n");
}

export function copyItem(item: Item, withTags = false) {
  navigator.clipboard
    ?.writeText(composeCopyText(item, withTags))
    .then(() =>
      toast.success(
        withTags ? t("actions.copyWithTags") : t("actions.copyPlain", { mod: modPrefix })
      )
    )
    .catch(() => toast.error(t("actions.copyFail")));
}

/** 多选批量复制（2026-11-14 用户需求「多选复制」；同日追加分隔符改 `--`
 *  + 「复制并完成」形态）：所选逐条按单条口径（composeCopyText 不带
 *  tags——勾什么复制什么，含搜索全局池混入的已发送条目，只读无损不滤）
 *  以 `--` 分隔拼一段进剪贴板，toast 报条数。纯复制形态不退出多选
 *  （可能还要接着删除/归类）；「复制并完成」由调用方在复制后叠批量
 *  resolve + 退出多选。 */
export function copyItemsBatch(items: Item[]) {
  const text = items
    .map((it) => composeCopyText(it, false))
    .filter(Boolean)
    .join("\n\n--\n\n");
  navigator.clipboard
    ?.writeText(text)
    .then(() => toast.success(t("actions.copyBatchDone", { n: items.length })))
    .catch(() => toast.error(t("actions.copyFail")));
}

// ─── 长按复制图文（2026-10-22 用户需求 collector_0071e967「移动端长按复制
//     按钮，直接 copy 图文——图片不是链接那种，是文件，可以发到微信」）───
//     文本 + 条目图片以 image/png 进剪贴板（navigator.clipboard.write +
//     ClipboardItem）：聊天工具粘贴时图片是文件可直接发出。图片 URL 从 body
//     提取原始值（不是 relayUrl 改写过的展示地址）；防盗链图床空 Referer
//     多数放行（CLAUDE.md 三出口同款）。失败回退纯文本 + toast 说明（勿静默）。

/** body 内全部图片源（markdown 原始 URL / img-pending marker——数据层真相）。 */
function bodyImageSrcs(body: string): string[] {
  return [...body.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)]
    .map((m) => m[1] ?? "")
    .filter(Boolean);
}

/** 取图并转 png（剪贴板只稳收 image/png——jpeg/webp 经 canvas 重编码）。
 *  img-pending 走本地 IndexedDB blob（未上传的图也复制得出来）。 */
async function fetchPng(src: string): Promise<Blob | null> {
  try {
    const url = src.startsWith("img-pending:")
      ? await pendingObjectUrl(src.slice("img-pending:".length))
      : relayUrl(src);
    if (!url) return null;
    const res = await fetch(url, { referrerPolicy: "no-referrer" });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return null;
    if (blob.type === "image/png") return blob;
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext("2d")?.drawImage(bmp, 0, 0);
    return await new Promise<Blob | null>((r) => canvas.toBlob((b) => r(b), "image/png"));
  } catch {
    return null;
  }
}

/** 回退纯文本（带原因说明——勿静默）。 */
function copyTextWithNote(text: string, why: string) {
  navigator.clipboard
    ?.writeText(text)
    .then(() => toast.info(t("actions.copyFallbackNote", { why })))
    .catch(() => toast.error(t("actions.copyFail")));
}

/** 长按复制图文：text/plain + image/png 同发（文本场景粘文本、聊天工具粘图）；
 *  组合写不被环境接受时退一步只写图；多图取首个取回成功的（ClipboardItem
 *  按 MIME 类型装一图，多张塞不进同一次 write——「支持多类型尽量全放」
 *  落在这里：先试组合、再试单图）。 */
export async function copyItemRich(item: Item): Promise<void> {
  const text = composeCopyText(item, false);
  const srcs = bodyImageSrcs(item.body ?? "");
  const clip = navigator.clipboard;
  if (typeof ClipboardItem === "undefined" || !clip?.write) {
    copyTextWithNote(text, t("actions.copyRichUnsupported"));
    return;
  }
  if (!srcs.length) {
    copyTextWithNote(text, t("actions.copyRichNoImages"));
    return;
  }
  // 图以 Promise 形态交给 ClipboardItem（Safari/WKWebView 的 delayed
  // rendering：手势窗口内先构造、图到位后结算——长按 500ms 计时器回调里
  // 直接 await fetch 会吃光激活窗口）
  const png = (async () => {
    for (const s of srcs) {
      const b = await fetchPng(s);
      if (b) return b;
    }
    throw new Error("no-image");
  })();
  try {
    await clip.write([
      new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "image/png": png,
      }),
    ]);
    toast.success(t("actions.copyRichDone"));
  } catch {
    try {
      await clip.write([new ClipboardItem({ "image/png": await png })]);
      toast.success(t("actions.copyImageOnly"));
    } catch {
      copyTextWithNote(text, t("actions.copyRichFail"));
    }
  }
}
