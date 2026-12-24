import { tCurrent } from "@unified-service/i18n";
/**
 * 编辑器图片支持（2026-09-25）：三个 TipTap 编辑器（MdEditor / quick-capture /
 * quick-sheet）共用的上传与插入逻辑。
 *
 * 流程：粘贴/拖拽/选择图片 → 先以本地 blob URL 插入（立即可见，体验不阻塞）
 * → 异步传 realtime 文件存储（/v1/files，ticket 鉴权）→ 完成后把该 image 节点
 * 的 src 替换为远程 URL（tiptap-markdown 序列化为 ![alt](url)）；失败删节点 + toast。
 *
 * 仅图片（image/*）——视频暂不支持（明确要求）。文件存储公开读、path 唯一
 *（uuid 命名）；条目删除不级联删文件（孤儿文件可接受，后续清理）。
 */
import type { Editor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import { toast } from "sonner";
import { isDesktop } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { fetchImageBlob } from "./crop";
import { saveImageToLocal } from "./image-save";
import { insertAttachments, clipboardFiles } from "@/lib/attachment";
import { insertImages, clipboardImages, pasteNativeImage, rememberClipboardImg } from "./image-insert";
import { rememberAutoUrl } from "./auto-paste";


// ---------- 右键图片菜单（2026-09-27 用户需求：copy 链接（含未上传场景）/移除） ----------

/** 当前唯一实例：新开先关旧（同一时刻至多一个菜单）。 */
let imgMenuEl: HTMLElement | null = null;

function closeImageMenu() {
  imgMenuEl?.remove();
  imgMenuEl = null;
  window.removeEventListener("pointerdown", onDocDownClose, true);
  window.removeEventListener("blur", closeImageMenu);
}
function onDocDownClose(e: PointerEvent) {
  if (imgMenuEl && !imgMenuEl.contains(e.target as Node)) closeImageMenu();
}

/** blob → PNG blob：非 png 经 canvas 重绘静帧化——Tauri writeImage 走
 *  tauri::image 的 PNG 解码、WebKit 的 ClipboardItem 也只稳吃 image/png
 *  （webp/gif 直写会被类型拒绝）；解码不了原样返回让写层报具体错。 */
async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(tCurrent("media.decode")));
      i.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx || !canvas.width || !canvas.height) return blob;
    ctx.drawImage(img, 0, 0);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return out ?? blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 复制图片本体进剪贴板（未上传场景也可用——把图带走，到哪都能粘）。
 *  远程 URL fetch 成 blob；本地占位（blob:/img-pending:）直接取队列 blob。
 *  2026-10-31 collector_86f4deeb 修复（用户实锤「copy 失败且日志无记录」）：
 *  ① 根因＝缓存污染——卡片 <img>（no-cors）先加载同 URL，COS 响应无
 *  ACAO 且不回 Vary: Origin，此处 fetch（cors）命中同一条目被浏览器拒收
 *  （curl 直连验证 CORS 是通的、浏览器必挂——见取图分支注释）。② 桌面写
 *  剪贴板走 Tauri 插件 writeImage 加固：WKWebView 的 navigator.clipboard.write
 *  要求 user gesture，await fetch 网络往返后 transient activation 可能已过窗
 *  （与 clipboardText 读文本走插件同族坑——读图/读文本早已插件链，写图片此前
 *  漏网）。③ 两阶段失败都落诊断日志（img-copy，成功也记——用户排查时日志里
 *  啥都没有）。
 *  同日续做（用户实锤「有缓存为什么还要去取新的？每取一次就多耗一次钱」）：
 *  no-store 每次复制都全量重下、图床流量按次计费——取图改三级：内存 blob
 *  缓存（blob-cache.ts，上传回填/上次复制都在手）→ 默认 fetch（HTTP cache
 *  里的干净 cors 条目可零流量命中）→ 污染拒收才 reload 绕过重取一次并
 *  顺手把干净条目写回 HTTP cache；成功回填内存缓存，同图再复制零请求。 */
export async function copyImageBody(src: string): Promise<void> {
  let blob: Blob;
  let via = "网络";
  try {
    /* 取图三级链路（内存缓存 → fetch → 污染缓存 reload 兜底，2026-10-31
     * collector_86f4deeb）已抽 fetchImageBlob（crop.ts，裁剪共用）——缓存
     * 污染根因注释见彼处与本文件 git 历史。 */
    const r = await fetchImageBlob(src);
    blob = r.blob;
    via = r.via;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logDiag("img-copy", `取图失败 ${src.slice(0, 80)}：${msg}`, "error");
    toast.error(tCurrent("media.copyFail", { msg }));
    return;
  }
  const kb = Math.round(blob.size / 1024);
  try {
    if (isDesktop) {
      const png = await toPngBlob(blob);
      const { writeImage } = await import("@tauri-apps/plugin-clipboard-manager");
      const { Image } = await import("@tauri-apps/api/image");
      await writeImage(await Image.fromBytes(new Uint8Array(await png.arrayBuffer())));
      logDiag("img-copy", `已复制 ${kb}KB（tauri writeImage · ${via}）`);
    } else {
      const png = await toPngBlob(blob);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      logDiag("img-copy", `已复制 ${kb}KB（clipboard.write · ${via}）`);
    }
    toast.success(tCurrent("media.copied"));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logDiag("img-copy", `写剪贴板失败：${msg}`, "error");
    toast.error(tCurrent("media.copyFail", { msg }));
  }
}

/**
 * 图片动作菜单外壳（2026-09-28 抽出共用）：复制图片 / 复制链接（已上传）/
 * 移除图片。编辑器节点（onRemove = ProseMirror dispatch 删节点）与卡片首图
 * （onRemove = 改条目 body 删 markdown 引用）共用同一份渲染与关闭逻辑。
 */
export function showImageActionMenu(opts: {
  src: string;
  x: number;
  y: number;
  /** 移除图片（不传则不渲染该菜单项）。 */
  onRemove?: () => void;
  /** 菜单 z-index（默认 999；叠在 lightbox z-[10000] 之上时传更高值——
   *  inline style 而非 class，动态类名 Tailwind 编译不出）。 */
  z?: number;
}) {
  closeImageMenu();
  const { src, x, y } = opts;
  const isRemote = /^https?:\/\//.test(src);
  const menu = document.createElement("div");
  // data-overlay：手写弹层标记（main.tsx 的清 toast 监听识别用，2026-10-23）
  menu.setAttribute("data-overlay", "menu");
  menu.className =
    "fixed min-w-36 overflow-hidden rounded-lg border border-border bg-popover py-1 text-sm shadow-lg";
  menu.style.zIndex = String(opts.z ?? 999);
  const item = (label: string, fn: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "block w-full px-3 py-1.5 text-left text-foreground transition-colors hover:bg-muted";
    b.textContent = label;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      closeImageMenu();
      fn();
    });
    return b;
  };
  menu.appendChild(item(tCurrent("media.copy"), () => void copyImageBody(src)));
  // 保存到本地（2026-11-07 collector_2248b651）：桌面=下载目录 / Android=相册 /
  // web=浏览器下载；未上传（blob:/img-pending:）也可用——队列里有数据
  menu.appendChild(item(tCurrent("media.save"), () => void saveImageToLocal(src)));
  if (isRemote)
    menu.appendChild(
      item(tCurrent("media.copyLink"), () => {
        void navigator.clipboard.writeText(src).then(
          () => toast.success(tCurrent("main.linkCopiedTouch")),
          () => toast.error(tCurrent("actions.copyFail"))
        );
      })
    );
  if (opts.onRemove) menu.appendChild(item(tCurrent("media.remove"), opts.onRemove));
  // 视口边缘防溢出（菜单宽 ~144；项数随场景 2-4 行，高 ~64-160）
  const left = Math.min(x, window.innerWidth - 160);
  const top = Math.min(y, window.innerHeight - 170);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  document.body.appendChild(menu);
  imgMenuEl = menu;
  // 捕获阶段全局 pointerdown：点到菜单外即关；窗口失焦也关
  window.addEventListener("pointerdown", onDocDownClose, true);
  window.addEventListener("blur", closeImageMenu);
}

/** 编辑器图片节点右键菜单：移除 = dispatch 删 ProseMirror 节点。 */
function showImageMenu(view: EditorView, img: HTMLElement, x: number, y: number) {
  showImageActionMenu({
    src: img.getAttribute("src") ?? "",
    x,
    y,
    onRemove: () => {
      // posAtDOM 对 img 直定位；不在 image 节点上（node view wrap 层级差异）
      // 再向上一层 span 找——两跳足够覆盖 block/inline 两种 wrap
      const posAt = (el: Element): number | null => {
        try {
          return view.posAtDOM(el, 0);
        } catch {
          return null;
        }
      };
      let pos = posAt(img);
      let node = pos != null ? view.state.doc.nodeAt(pos) : null;
      if (!node || node.type.name !== "image") {
        const wrap = img.closest("span");
        if (wrap) {
          pos = posAt(wrap);
          node = pos != null ? view.state.doc.nodeAt(pos) : null;
        }
      }
      if (node && pos != null) view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
      // 移除后键盘不收（2026-10-25 collector_c41318fd「移除图片不要隐藏软
      // 键盘」）：长按菜单流程（长按抢焦 + 菜单点按）可能已把焦点从编辑框
      // 挪走——删完就地 view.focus() 收回；本调用在菜单按钮 click 手势链内，
      // Android WebView 手势链内 focus 可拉 IME（非手势链拉不动的经典坑）
      view.focus();
    },
  });
}

/** editorProps 片段（粘贴/拖拽接管图片 + 右键图片菜单；getEditor 规避配置期实例未建）。 */
export function imageEditorProps(getEditor: () => Editor | null): {
  handlePaste: (view: EditorView, event: ClipboardEvent) => boolean;
  handleDrop: (view: EditorView, event: DragEvent, slice: unknown, moved: boolean) => boolean;
  handleDOMEvents: {
    contextmenu: (view: EditorView, event: Event) => boolean;
  };
} {
  return {
    handleDOMEvents: {
      // 图片右键菜单（复制图片/复制链接/移除——桌面指针场景；触屏有删除叉）
      contextmenu: (view, event) => {
        const target = event.target as HTMLElement | null;
        const img = target?.closest?.("img") as HTMLImageElement | null;
        if (!img) return false;
        event.preventDefault();
        const { clientX, clientY } = event as MouseEvent;
        showImageMenu(view, img, clientX, clientY);
        return true;
      },
    },
    handlePaste: (_view, event) => {
      const ed = getEditor();
      if (!ed) return false;
      const imgs = clipboardImages(event.clipboardData);
      // 非图片附件（2026-10-25 collector_3f7a574b）：Finder 复制文件/文件夹
      // 文件粘贴进来——图片走 insertImages（有预览），其余走附件链接
      const atts = clipboardFiles(event.clipboardData).filter(
        (f) => !f.type.startsWith("image/")
      );
      logDiag(
        "img-paste",
        `files=${event.clipboardData?.files.length ?? 0} items=${event.clipboardData?.items?.length ?? 0} imgs=${imgs.length} atts=${atts.length} text=${(event.clipboardData?.getData("text") || "").length}字`
      );
      if (imgs.length > 0 || atts.length > 0) {
        event.preventDefault();
        if (imgs.length > 0) {
          void insertImages(ed, imgs);
          // 手动贴图记账（2026-11-12 collector_8125e78e）：clipboardData 带图
          // 的主路径（新版 WKWebView/Chrome）此前不记台账——同一张图下一条
          // 记录唤起时自动贴照贴。与自动贴同一把尺（Rust 快路字节）记账，
          // 仅桌面生效（web/Android 无此命令自然跳过）。
          void rememberClipboardImg();
        }
        if (atts.length > 0) void insertAttachments(ed, atts);
        return true;
      }
      // 手动贴纯链接记账（collector_e34ad230「上一个记录并保存的条目里有了
      // 那个链接，下次唤起 quick 窗又自动粘进去」）：quick 开着时复制、回窗
      // ⌘V 手动粘贴是高频路径（自动贴只在打开沿触发管不着），此前不记账 →
      // 保存后再唤起时链接去重单槽里没有它、又自动贴。与图片手动贴同款记账
      // （rememberClipboardImg 同位置）；口径与自动贴一致——整串恰是 http(s)
      // URL 才记（混合文本不是「复制了链接」的明确意图），只记账不拦截
      // （return false 走默认粘贴，手动粘贴行为零变化）。
      const pastedText = (event.clipboardData?.getData("text") || "").trim();
      if (/^https?:\/\/\S+$/i.test(pastedText)) rememberAutoUrl(pastedText);
      // WKWebView 兜底：clipboardData 无文件且无文本 = 疑似纯图粘贴，
      // 异步读原生剪贴板（不拦截默认行为——读到图才插入）
      if (
        isDesktop &&
        !(event.clipboardData?.getData("text") || "").trim()
      ) {
        logDiag("img-paste", "clipboardData 无图无文 → 原生剪贴板兜底");
        void pasteNativeImage(ed);
      }
      return false;
    },
    handleDrop: (_view, event, _slice, moved) => {
      if (moved) return false; // 编辑器内部节点拖动不接管
      const ed = getEditor();
      if (!ed) return false;
      const imgs = clipboardImages(event.dataTransfer);
      const atts = clipboardFiles(event.dataTransfer).filter(
        (f) => !f.type.startsWith("image/")
      );
      logDiag(
        "img-drop",
        `files=${event.dataTransfer?.files.length ?? 0} imgs=${imgs.length} atts=${atts.length} moved=${moved}`
      );
      if (imgs.length === 0 && atts.length === 0) return false;
      event.preventDefault();
      const pos = ed.view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (pos) ed.commands.setTextSelection(pos.pos);
      if (imgs.length > 0) void insertImages(ed, imgs);
      if (atts.length > 0) void insertAttachments(ed, atts);
      return true;
    },
  };
}
