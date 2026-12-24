import { tCurrent } from "@unified-service/i18n";
/**
 * 图片保存到本地（2026-11-07 collector_2248b651「条目中的图片要支持保存到
 * 本地」）：右键/长按图片菜单「保存到本地」的落盘实现，三端分流——
 * - 桌面（Tauri）：写入系统「下载」目录（重名自动加序号），toast 带
 *   「在 Finder/文件夹 中显示」（opener revealItemInDir）
 * - Android：JS 桥 `__collectorSave.saveImage(base64, name)`（MainActivity
 *   的 SaveImageBridge）→ MediaStore 插入相册 Pictures/Collector，零权限
 *   （API 29+；更老版本 legacy 直写公共 Pictures，失败如实报错）
 * - Web / 其他：`<a download>` + objectURL 标准下载
 *
 * 取图复用 fetchImageBlob 三级链路（内存缓存 → fetch → 污染缓存 reload 兜底
 * ——同图同会话再保存零请求）。本模块只被 image-menu.ts（lazy chunk）引用，
 * 静态依赖不进主包。
 */
import { toast } from "sonner";
import { isAndroidApp, isDesktop, isMacDesktop } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { fetchImageBlob } from "./crop";

/** 保存文件名：URL 尾段（uuid.ext）可直接用；占位（blob:/img-pending:）或
 *  无扩展名时按 MIME 映射兜底 `collector-<月日-时分>.<ext>`。 */
function fileNameOf(src: string, blob: Blob): string {
  const tail = (src.split("?")[0].split("/").pop() ?? "").trim();
  if (/^[A-Za-z0-9._-]{3,80}$/.test(tail) && /\.[A-Za-z0-9]{2,5}$/.test(tail)) {
    return tail;
  }
  const ext =
    blob.type === "image/jpeg"
      ? "jpg"
      : blob.type === "image/webp"
        ? "webp"
        : blob.type === "image/gif"
          ? "gif"
          : "png";
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `collector-${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`;
}

/** blob → 裸 base64（Android 桥传输用；FileReader 无截断，几 MB 图片 OK）。 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] ?? "");
    r.onerror = () => rej(new Error(tCurrent("media.encode")));
    r.readAsDataURL(blob);
  });
}

/** 桌面：写「下载」目录（重名加「 (2)」序号），toast 带定位动作。 */
async function saveDesktop(blob: Blob, name: string): Promise<void> {
  const { downloadDir, join } = await import("@tauri-apps/api/path");
  const { writeFile, exists } = await import("@tauri-apps/plugin-fs");
  const dir = await downloadDir();
  // 重名加序号（Chrome 下载同款行为）：a.png → a (2).png
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let file = name;
  let i = 2;
  let dest = await join(dir, file);
  while (await exists(dest)) {
    file = `${stem} (${i++})${ext}`;
    dest = await join(dir, file);
  }
  await writeFile(dest, new Uint8Array(await blob.arrayBuffer()));
  logDiag("img-save", `已保存 ${dest}（${Math.round(blob.size / 1024)}KB）`);
  toast.success(tCurrent("media.downloads", { file }), {
    action: {
      label: isMacDesktop ? tCurrent("media.finder") : tCurrent("media.folder"),
      onClick: () => {
        // invoke 直调（同 export-data.ts 惯例——前端无 plugin-opener 包）
        void import("@tauri-apps/api/core").then(({ invoke }) =>
          invoke("plugin:opener|reveal_item_in_dir", { path: dest })
        );
      },
    },
  });
}

/** Android：经 SaveImageBridge 存相册（MediaStore，Pictures/Collector）。
 *  桥同步返回 "ok" 或错误消息。 */
async function saveAndroid(blob: Blob, name: string): Promise<void> {
  const bridge = (
    globalThis as {
      __collectorSave?: { saveImage(b64: string, name: string): string };
    }
  ).__collectorSave;
  if (!bridge) throw new Error(tCurrent("media.saveUpdate"));
  const b64 = await blobToBase64(blob);
  const r = bridge.saveImage(b64, name);
  if (r !== "ok") throw new Error(r || tCurrent("vf.unknownErr"));
  logDiag("img-save", `已存相册 ${name}（${Math.round(blob.size / 1024)}KB）`);
  toast.success(tCurrent("media.album"));
}

/** Web：`<a download>` 标准下载。 */
function saveWeb(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // objectURL 延迟释放（下载启动需要它活着，立即 revoke 会截断）
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  logDiag("img-save", `已触发浏览器下载 ${name}（${Math.round(blob.size / 1024)}KB）`);
  toast.success(tCurrent("media.downloading", { name }));
}

/** 保存图片到本地（菜单入口）：取图 → 分端落盘，失败 toast + 诊断日志。 */
export async function saveImageToLocal(src: string): Promise<void> {
  let blob: Blob;
  try {
    const r = await fetchImageBlob(src);
    blob = r.blob;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logDiag("img-save", `取图失败 ${src.slice(0, 80)}：${msg}`, "error");
    toast.error(tCurrent("media.saveFail", { msg }));
    return;
  }
  const name = fileNameOf(src, blob);
  try {
    if (isDesktop) await saveDesktop(blob, name);
    else if (isAndroidApp) await saveAndroid(blob, name);
    else saveWeb(blob, name);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logDiag("img-save", `保存失败 ${name}：${msg}`, "error");
    toast.error(tCurrent("media.saveFail", { msg }));
  }
}
