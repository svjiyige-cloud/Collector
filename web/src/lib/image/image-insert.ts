/**
 * 编辑器图片支持（2026-09-25）：三个 TipTap 编辑器（MdEditor / quick-capture /
 * quick-sheet）共用的上传与插入逻辑。2026-11-02 自动粘贴族拆至 auto-paste.ts
 * （行数守卫），对外符号经 editor-images.ts 门面不变。
 *
 * 流程：粘贴/拖拽/选择图片 → 先以本地 blob URL 插入（立即可见，体验不阻塞）
 * → 异步传 realtime 文件存储（/v1/files，ticket 鉴权）→ 完成后把该 image 节点
 * 的 src 替换为远程 URL（tiptap-markdown 序列化为 ![alt](url)）；失败删节点 + toast。
 *
 * 仅图片（image/*）——视频暂不支持（明确要求）。文件存储公开读、path 唯一
 *（uuid 命名）；条目删除不级联删文件（孤儿文件可接受，后续清理）。
 */
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { db } from "@/lib/realtime";
import { isDesktop } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import {
	bindPendingItem,
	claimPendingUpload,
	enqueuePendingImage,
	getBlob,
	markPendingUploaded,
	releasePendingUpload,
	removePendingImages,
	touchPendingUpload,
	warmPendingUrl,
} from "@/lib/image-outbox";
import { EXT_BY_TYPE, uploadImage } from "@/lib/image-upload";
import { finishUpload, setUploadProgress } from "@/lib/upload-progress";
import { relayUrl } from "@/lib/relay";
import { withImageNodes, isImageFile } from "./image-ext";
import { resolveImageBlob } from "./image-sniff";


/** 延迟上传登记（悬浮球截图等场景）：blob URL → { blob, timer }。
 *  deferUploadMs 到点才真正上传——窗口内被叉掉 / 被 materialize 则不上。 */
type DeferredUpload = { blob: Blob; timer: number };
const deferredUploads = new Map<string, DeferredUpload>();

/** 立即上传 in-flight 登记（2026-11-14 collector_5d8e5f4d「图片/附件占位
 *  永远不物化」根因修复）：blob URL → { blob, markerId? }。
 *  桌面 WKWebView 里 materialize 的 fetch(blob:tauri://…) 兜底并不可靠
 *  （保存先于上传完成 200ms 的窗口里拿不回 blob → 死 blob: URL 落库，
 *  设备日志实锤），而 uploadAndReplace 的闭包里 blob 明明还在手上——
 *  上传全程登记到此表，materialize 优先从内存拿引用，零 fetch。
 *  markerId：materialize 把文档 blob: 换成 marker 时回写——上传完成后
 *  withImageNodes 按 oldSrc 替换必然 miss（文档已变），此时凭 markerId
 *  把已上传的 URL 挂给队列项（markPendingUploaded），上传成果不丢、
 *  outbox 直接回填不重传。
 *  ⚠️ markerId 是「上传成果交接」的凭据（2026-12-01 collector_834fa798）：
 *  回复弹窗「贴图 → 立刻发送」时上传还在飞，发送即关窗销毁编辑器——旧实现
 *  在编辑器已销毁时直接 return，**传好的 URL 被丢掉**（队列项没有 url，只能
 *  等 outbox 从 IndexedDB 重传）。现只要 markerId 在手，文档在不在都交接。 */
const inflightUploads = new Map<string, { blob: Blob; markerId?: string }>();

/** 失败/离线降级：占位 src 换 img-pending marker（灰块），blob 入队等重传。 */
function degradeToPending(editor: Editor, oldSrc: string, blob: Blob): void {
  if (editor.isDestroyed) {
    URL.revokeObjectURL(oldSrc);
    return;
  }
  const marker = enqueuePendingImage(blob, EXT_BY_TYPE[blob.type] ?? "png");
  // 换 marker 前预热会话缓存（2026-10-25 PGfA5q4n「编辑框闪一下」）：
  // marker nodeView 渲染走 pendingObjectUrl，缓存已热 = 同步命中，灰块
  // DOM 建了但从未绘制——blob 图→marker 无视觉跳变（IDB 异步取才有灰块闪烁窗）
  warmPendingUrl(marker.slice("img-pending:".length), blob);
  withImageNodes(editor, oldSrc, (tr, pos) =>
    tr.setNodeMarkup(pos, undefined, { src: marker, alt: "" })
  );
  URL.revokeObjectURL(oldSrc);
}

/** 上传并回填：成功换远程 src（预加载完再换，避免切换闪裂）；失败/离线
 *  降级 marker。立即上传与延迟到点共用同一条路。
 *  2026-11-02 起导出（collector_6a9220ee 图片裁剪）：oldSrc 传**文档里的
 *  原始 src**（blob: 占位 / 已回填的远程 URL 均可）——按 src 定位替换，
 *  裁剪产物 blob 走同一条「上传→预载→换节点 / 失败入队」链路。 */
export async function uploadAndReplace(
  editor: Editor,
  oldSrc: string,
  blob: Blob
): Promise<void> {
  inflightUploads.set(oldSrc, { blob });
  // 上传进度登记（key = blob URL，nodeView 就按它订阅）：编辑器里这张图
  // 正在传多少（collector_9ba4020f 大文件进度可见）
  const onProgress = (loaded: number, total: number) => {
    setUploadProgress(oldSrc, loaded, total);
    // 保存先于上传完成（已物化成 marker）：进度顺带给队列项的在途登记续期
    const mid = inflightUploads.get(oldSrc)?.markerId;
    if (mid) touchPendingUpload(mid);
  };
  try {
    const remoteUrl = await uploadImage(blob, onProgress);
    finishUpload(oldSrc, true);
    // 已物化成 marker（文档/库里的占位归 outbox 队列管）：把 URL 交接给队列项
    // ——outbox 直接回填，不从 IndexedDB 重传；文档已被销毁也一样交接
    const markerId = inflightUploads.get(oldSrc)?.markerId;
    if (markerId) {
      markPendingUploaded(markerId, remoteUrl);
    } else {
      // 预加载完成再替换 src——否则 blob→远程切换时新图未就绪会闪/裂一下。
      // ⚠️ 预载 URL 必须过 relayUrl（与 nodeView 显示同一缓存键）：中转开着时
      // 直连预载 ≠ 中转显示，缓存不命中 = 白预载，替换照样等网络
      await new Promise<void>((res) => {
        // document.createElement 而非 new Image()——模块顶部的 Image 是
        // tiptap 扩展，遮蔽了全局构造器
        const im = document.createElement("img");
        im.onload = () => res();
        im.onerror = () => res(); // 预载异常也不卡（替换后 <img> 自行重试）
        im.referrerPolicy = "no-referrer"; // 与显示同属性（防盗链图床空 Referer 放行）
        im.src = relayUrl(remoteUrl);
      });
      if (editor.isDestroyed) return;
      logDiag("img-upload", `成功 → ${remoteUrl.slice(0, 90)}`);
      withImageNodes(editor, oldSrc, (tr, pos) =>
        tr.setNodeMarkup(pos, undefined, { src: remoteUrl })
      );
    }
  } catch (e) {
    // 上传失败：进度表记 error（pending 占位可渲染「失败将重试」）——降级
    // marker 后由 outbox 重传，重传进度改挂 marker id
    finishUpload(oldSrc, false);
    // 离线优先：失败不删图——占位 src 换 img-pending 标记（灰块），
    // blob 入 IndexedDB 队列等恢复重传（成功后回填条目 body，见 image-outbox）
    logDiag(
      "img-upload",
      `失败入队（离线优先，恢复后自动重传）：${e instanceof Error ? e.message : String(e)}`
    );
    // 不 toast：上传是后台的事，用户只看图（本地 blob 照常渲染）
    const markerId = inflightUploads.get(oldSrc)?.markerId;
    if (markerId) {
      // 保存路径物化已把该图入队（marker 在文档/库里、blob 已进 IDB）——首传
      // 失败交给 outbox 按退避重传，别再 degrade 出第二个无人引用的 marker
      //（会重传成功后回填恒 miss，40 轮空转 + 孤儿文件）
      releasePendingUpload(markerId);
    } else if (editor.isDestroyed) URL.revokeObjectURL(oldSrc);
    else degradeToPending(editor, oldSrc, blob);
  } finally {
    inflightUploads.delete(oldSrc);
    URL.revokeObjectURL(oldSrc);
  }
}

/** 插入图片：本地 blob URL 先行（立即可见），上传完回填远程 URL，失败清理。
 *  opts.deferUploadMs > 0 时延迟上传（悬浮球截图：给「叉掉反悔」留窗口，
 *  到点节点还在才真正上传；窗口内保存则由 materializeBlobImages 物化）。 */
export async function insertImages(
  editor: Editor,
  blobs: Blob[],
  opts?: { deferUploadMs?: number }
): Promise<void> {
  // 全局在线感知：离线（系统层或 realtime 连接断开）不白跑上传——直接入队，
  // node view 从 IndexedDB 取 blob 本地渲染（立即可见），恢复后重传回填
  const offline = !navigator.onLine || db.getStatus() !== "open";
  /** 图 + 空段落手动插入，光标显式落到图后段落（2026-09-27 用户定案「图片
   *  插进去后光标放到图片下边」）——insertContent 的默认落点在 blur 态/部分
   *  环境不可靠（真机实测留在原位/图节点上）；手动 insert + TextSelection
   *  确定性落点。单插 image 会留选区在 image 节点=蓝色选中态，故必带空段。 */
  const insertAtCursor = (src: string) => {
    editor
      .chain()
      .focus()
      .command(({ tr, state, dispatch }) => {
        if (!dispatch) return true
        const { image, paragraph } = state.schema.nodes
        const img = image.create({ src, alt: "" })
        const { $from } = state.selection
        // 光标在空段（quick 唤起空文档/文末空行/多图连插）：整段替换成
        // 图+空段——原 insert 会把空段留在图上方（2026-10-03 用户报「粘贴
        // 图上边留了空行」），图应顶替空行、只留下方空段落光标
        if ($from.parent.type === paragraph && $from.parent.content.size === 0) {
          const start = $from.before()
          tr.replaceWith(start, $from.after(), [img, paragraph.create()])
          // near 自动吸附最近 inline 可落点：start + img.nodeSize 是新段落
          // 的 open 位置（非内容内部），create 会 warn 并依赖降级
          tr.setSelection(TextSelection.near(tr.doc.resolve(start + img.nodeSize)))
        } else {
          const pos = state.selection.from
          tr.insert(pos, [img, paragraph.create()])
          // 块图会拆开段落，pos + 1 可能仍在上段。按实际插入的图定位下方首行。
          tr.mapping.maps.at(-1)?.forEach((_a, _b, from, to) => {
            tr.doc.nodesBetween(from, to, (node, at) => {
              if (node === img) tr.setSelection(TextSelection.near(tr.doc.resolve(at + node.nodeSize)))
            })
          })
        }
        // 滚动跟随插入点（quick-sheet 插图在文末 = 滚到底看到图——FAB/浮层/
        // 主编辑器粘贴三路共用此函数，2026-09-27 用户定案与浮层行为对齐）
        tr.scrollIntoView()
        return true
      })
      .run()
  }
  /** 图片 load 出真实高度后把选区滚回可视区（2026-11-22 collector_58f2f13f
   *  「quick 窗贴图后光标不显示」）：插入事务的 tr.scrollIntoView() 跑在图片
   *  load 之前——首见图片无尺寸缓存，骨架期只有 h-24（96px）占位，load 后
   *  长到自然高度（封顶 max-h-96=384px），光标被顶出编辑器滚动容器（quick
   *  的 max-h-72=288px 内滚，数学上必然出界）——用户首键输入 WebKit 才自动
   *  滚到选区，「输入后才能看到光标」。这里在 img load 落定后补发空事务 +
   *  scrollIntoView：PM 的 scrollRectIntoView 是最小滚动（选区已在可视区时
   *  零动作、多级滚动祖先逐层处理），三编辑器（quick/MdEditor/quick-sheet）
   *  的插入路共用此单点；data-src 对普通图/pending 标记都等于节点 attrs.src。 */
  const rescrollAfterImgLoad = (dataSrc: string): void => {
    const img = editor.view.dom.querySelector<HTMLImageElement>(
      `img[data-src="${CSS.escape(dataSrc)}"]`
    );
    if (!img) return;
    const settle = () => {
      if (editor.isDestroyed) return;
      // 双 rAF 让骨架类摘除后的新布局先落定再取滚动坐标；350ms 再补一发
      // 兜 quick 窗 setSize 步进缓动期（7×30ms）的渲染冻结竞态——最小滚动
      // 幂等，选区可见时零动作
      for (const delay of [0, 350]) {
        window.setTimeout(() => {
          if (editor.isDestroyed) return;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              if (editor.isDestroyed) return;
              try {
                editor.view.dispatch(editor.state.tr.scrollIntoView());
              } catch {
                /* 布局竞态——退化旧行为（首键滚入），不致命 */
              }
            })
          );
        }, delay);
      }
    };
    if (img.complete && img.naturalWidth > 0) settle();
    else {
      img.addEventListener("load", settle, { once: true });
      img.addEventListener("error", settle, { once: true });
    }
  };
  for (const raw of blobs) {
    // type 守卫 + 魔数嗅探兜底（2026-11-02 collector_123f441d「图库选图
    // 未插入编辑框」）：Android 选择器个别来源（微信保存图等第三方 provider）
    // 折算出的 File.type 为空——静默 continue = 用户点了没反应且零日志。
    // 现缺失 type 先嗅探魔数认图（认出重打 MIME），真非图片才丢且必留痕。
    let blob = raw;
    if (!blob.type.startsWith("image/")) {
      const fixed = await resolveImageBlob(blob);
      if (!fixed) {
        const label = raw instanceof File ? raw.name : "blob";
        logDiag("img-insert", `跳过非图片：${label} type=${raw.type || "(空)"} size=${raw.size}`);
        continue; // 非图片（含视频）跳过
      }
      blob = fixed;
      logDiag("img-insert", `MIME 缺失经魔数嗅探认图（${fixed.type}），按图片插入`);
    }
    if (offline) {
      const marker = enqueuePendingImage(blob, EXT_BY_TYPE[blob.type] ?? "png");
      warmPendingUrl(marker.slice("img-pending:".length), blob);
      insertAtCursor(marker)
      rescrollAfterImgLoad(marker); // pending 图 blob URL 异步挂上后同样长高
      continue;
    }
    const oldSrc = URL.createObjectURL(blob);
    insertAtCursor(oldSrc);
    rescrollAfterImgLoad(oldSrc);
    logDiag("img-insert", `占位已插入 ${oldSrc.slice(0, 40)}`);
    if (opts?.deferUploadMs && opts.deferUploadMs > 0) {
      const timer = window.setTimeout(() => {
        deferredUploads.delete(oldSrc);
        // 到点再查离线：离线直接入队 marker，不白跑上传
        if (!navigator.onLine || db.getStatus() !== "open") {
          degradeToPending(editor, oldSrc, blob);
          return;
        }
        void uploadAndReplace(editor, oldSrc, blob);
      }, opts.deferUploadMs);
      deferredUploads.set(oldSrc, { blob, timer });
      continue; // 延迟路径不等上传（insert 即返回，10s 后台走）
    }
    await uploadAndReplace(editor, oldSrc, blob);
  }
}

/** 保存前物化：文档里仍是 blob: URL 的图片（延迟上传窗口内 / 立即上传
 *  in-flight）全部换成 img-pending marker——否则死 blob: URL 落库（blob URL
 *  页面刷新即失效）。取 blob 优先级（2026-11-14 collector_5d8e5f4d 根因
 *  修复）：deferredUploads（延迟上传）→ inflightUploads（立即上传，blob
 *  在闭包内存里）→ fetch 兜底（web 端跨会话残留场景）。桌面 WKWebView 的
 *  fetch(blob:tauri://…) 不可靠（曾致保存抢在上传完成前 200ms 的窗口里
 *  拿不回 blob → 死链落库，设备日志实锤），内存表命中后 fetch 仅剩理论
 *  路径——失败必须留痕（旧版静默吞 = 观测盲区）。
 *  opts.itemId：本次保存的目标条目 id（进队列项）——outbox 回填从「可见
 *  池扫描」升级为「按 id 服务端直查」，条目已归类/订阅滞后不再影响回填。
 *  替换 miss（collect 与替换之间文档已变——大概率上传恰好完成换成了
 *  https）则撤销入队，防造孤儿 marker。
 *  文档里原有的待同步标记（离线插入/上传失败降级的图、附件链接）是插入时
 *  入队的、入队项没有条目 id——保存时一次性绑到 opts.itemId（2026-12-01
 *  collector_834fa798），回填按 id 直查，不再只能靠池扫描。 */
export async function materializeBlobImages(
  editor: Editor,
  opts?: { itemId?: string }
): Promise<void> {
  if (editor.isDestroyed) return;
  const blobSrcs = new Set<string>();
  editor.state.doc.descendants((node) => {
    const src = String(node.attrs.src ?? "");
    if (node.type.name === "image" && src.startsWith("blob:")) blobSrcs.add(src);
  });
  /** 文档里原有的待同步标记绑到本次保存的条目（见函数头注释末段）。 */
  const bind = () => {
    if (opts?.itemId && !editor.isDestroyed)
      bindPendingItem(pendingIdsInDoc(editor), opts.itemId);
  };
  if (blobSrcs.size === 0) {
    bind();
    return;
  }
  for (const src of blobSrcs) {
    const deferred = deferredUploads.get(src);
    const inflight = inflightUploads.get(src);
    let blob: Blob | null = null;
    if (deferred) {
      clearTimeout(deferred.timer);
      deferredUploads.delete(src);
      blob = deferred.blob;
    } else if (inflight) {
      blob = inflight.blob;
    } else {
      try {
        blob = await fetch(src).then((r) => r.blob());
      } catch {
        blob = null;
        logDiag(
          "img-save",
          `物化取 blob 失败（本地引用已失效，该图将以占位落库）：${src.slice(0, 48)}`
        );
      }
    }
    if (!blob || editor.isDestroyed) continue;
    const marker = enqueuePendingImage(blob, EXT_BY_TYPE[blob.type] ?? "png", opts?.itemId);
    const markerId = marker.slice("img-pending:".length);
    const replaced = withImageNodes(editor, src, (tr, pos) =>
      tr.setNodeMarkup(pos, undefined, { src: marker, alt: "" })
    );
    if (!replaced) {
      // 文档已无该 src（上传恰在此间完成并替换）：撤销入队防孤儿 marker
      removePendingImages([markerId]);
      continue;
    }
    // in-flight 上传仍在飞：回写 markerId，uploadAndReplace 完成时把 URL
    // 挂给队列项（文档替换届时必然 miss），上传成果不丢；队列项登记「首传
    // 在途」——outbox 被叫醒后先不重传这一张，等首传收场（成功交接 url /
    // 失败撤登记再接手）
    if (inflight) {
      inflight.markerId = markerId;
      claimPendingUpload(markerId);
    }
    URL.revokeObjectURL(src);
  }
  bind();
}

/** 文档里全部 img-pending 标记 id（图片节点 src + 附件链接 href）。 */
function pendingIdsInDoc(editor: Editor): string[] {
  const ids = new Set<string>();
  const take = (s: string) => {
    if (s.startsWith("img-pending:")) ids.add(s.slice("img-pending:".length));
  };
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image") take(String(node.attrs.src ?? ""));
    if (node.isText)
      for (const m of node.marks)
        if (m.type.name === "link") take(String(m.attrs.href ?? ""));
  });
  return [...ids];
}

/** 收集当前文档里全部 img-pending 的 {id, blob, type}（跨窗移交用：浮层
 *  IndexedDB 与主窗 origin 隔离，blob 必须显式带过去，见 image-outbox 的
 *  adoptPendingImage）。 */
export async function collectPendingImages(
  editor: Editor
): Promise<{ id: string; blob: Blob; type: string }[]> {
  if (editor.isDestroyed) return [];
  const ids = new Set<string>();
  editor.state.doc.descendants((node) => {
    const src = String(node.attrs.src ?? "");
    if (node.type.name === "image" && src.startsWith("img-pending:"))
      ids.add(src.slice("img-pending:".length));
  });
  const out: { id: string; blob: Blob; type: string }[] = [];
  for (const id of ids) {
    const blob = await getBlob(id);
    if (blob) out.push({ id, blob, type: blob.type || "image/png" });
  }
  return out;
}

/** Blob → 纯 base64（跨窗桥通道编码，接收端 base64ToArrayBuffer 对解）。 */
export function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/** 从剪贴板事件收图片文件：files + items（kind=file）双通道——部分 WebView
 *  只暴露 items。 */
export function clipboardImages(data: DataTransfer | null): File[] {
  if (!data) return [];
  const fromFiles = Array.from(data.files).filter(isImageFile);
  const fromItems = Array.from(data.items ?? [])
    .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null && isImageFile(f));
  return fromFiles.length > 0 ? fromFiles : fromItems;
}

/** 手动贴图记账（2026-11-12 collector_8125e78e「上一条记录里手动粘贴过的图，
 *  下一条又自动粘贴了」）：新版 WKWebView 已会把剪贴板图片放进 paste 事件的
 *  clipboardData（设备日志实锤 files=1 imgs=1——旧注释「files/items 全空」
 *  过时），手动贴走 imageEditorProps.handlePaste 的直接插入路，此前不记账
 *  → 同一张图下一条记录唤起时自动贴照贴。本函数与 autoPasteScreenshot 用
 *  **同一把尺**：读 Rust 快路 PNG 字节（编码参数固定，重复读取确定）记入
 *  collector:autoImgSeen 台账；null（无图）/ undefined（快路不可用——自动贴
 *  同样跑不了，无账可对）静默跳过，记账失败不影响粘贴本身。 */
export async function rememberClipboardImg(): Promise<void> {
  try {
    const png = await readClipboardPng();
    if (!png) return;
    rememberImgHash(sampledHash(new Uint8Array(png)));
  } catch {
    /* 记账失败不影响手动粘贴本身 */
  }
}

/** WKWebView 兜底：paste 事件 clipboardData 无文件且无文本（旧版 WKWebView
 *  剪贴板图片不进 clipboardData）时，经 Tauri clipboard-manager 读原生剪贴板
 *  兜底（读到图才插入，否则静默）。新版 WKWebView 已会带图走主路径——两路
 *  都经 rememberClipboardImg 记账。 */
export async function pasteNativeImage(ed: Editor): Promise<void> {
  const blob = await readClipboardImageBlob("img-paste-native");
  if (!blob) return;
  // 手动贴过的图不再自动贴（2026-11-02 collector_6f73b74b）：与自动贴同一把
  // 尺（Rust 快路字节）记账——快路不可用时无账可记，但那时自动贴也跑不了。
  await rememberClipboardImg();
  void insertImages(ed, [blob]);
}

/** 桌面快路：Rust `read_clipboard_png` 直出剪贴板 PNG 字节（二进制
 *  ipc::Response）。插件 readImage 的 rgba() 是 JSON 数组 IPC——Retina 大
 *  截图几十 MB 原始字节的序列化+解析是读取慢的主因；此路 Rust 线程池 PNG
 *  编码，压缩后几百 KB~几 MB 二进制直达。返回三态：buf = 图；null =
 *  剪贴板无图；undefined = 快路不可用（调用方回退插件链）。 */
export async function readClipboardPng(): Promise<ArrayBuffer | null | undefined> {
  if (!isDesktop) return null; // web 端无命令也无插件——视为无图
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const buf = await invoke<ArrayBuffer>("read_clipboard_png");
    if (buf.byteLength === 0) return null;
    return buf;
  } catch {
    return undefined;
  }
}

/** 读原生剪贴板图片（桌面 clipboard-manager）→ png Blob；无图/失败返回 null。
 *  macOS 截图（⇧⌘⌃4 等直接进剪贴板）的读取通道，粘贴兜底与唤起自动粘贴共用。
 *  桌面优先走 read_clipboard_png 快路，不可用才落插件链。 */
export async function readClipboardImageBlob(tag = "img-clipboard"): Promise<Blob | null> {
  const png = await readClipboardPng();
  if (png) return new Blob([png], { type: "image/png" });
  if (png === null) return null;
  logDiag(tag, "快路不可用，回退插件链");
  try {
    const { readImage } = await import("@tauri-apps/plugin-clipboard-manager");
    const img = await readImage(); // 剪贴板无图时 reject
    const { width, height } = await img.size();
    logDiag(tag, `readImage 成功 ${width}x${height}`);
    const rgba = await img.rgba();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    return await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  } catch (e) {
    // warn（2026-10-27 collector_bf33d777）：快路/插件链都读不到图多为
    // 剪贴板本就无图——跳过自动插入，手动粘贴不受影响，非致命不闪红点
    logDiag(tag, `无图或失败：${e instanceof Error ? e.message : String(e)}`, "warn");
    return null;
  }
}

/** 图片采样 hash（等距 64 点）：同一张图编码确定 → hash 稳定；不同图字节
 *  序/长度必不同。自动粘贴去重与手动粘贴记账共用一把尺（2026-11-02
 *  collector_6f73b74b「上一个 quick 窗手动粘贴过的图不要再自动粘贴」）。 */
export function sampledHash(bytes: Uint8Array): string {
  let h = bytes.length;
  const step = Math.max(1, Math.floor(bytes.length / 64));
  for (let i = 0; i < bytes.length; i += step) h = (h * 33 + bytes[i]!) | 0;
  return String(h);
}

/** 最近已应用图片 hash 台账（2026-11-02 collector_250a44ae「如果一张图片
 * 已经在上一条记录中应用了，就不要自动粘贴了」）：旧单槽键
 * collector:lastAutoImg 只记得最后一张——A 贴进条目一、B 贴进条目二后再
 * copy A，A 会再次自动贴（它已在条目一里）。改 FIFO 集合：最近应用过的图
 * （自动贴/手动贴都记账，collector_6f73b74b 同一台账）一律不再自动贴；
 * 上限防无限膨胀（hash ~10 字符 × 12 条，占用可忽略）。旧单槽键读取时并入
 * （升级当天不回弹重贴上一张），首次记账后清掉。 */
const IMG_SEEN_KEY = "collector:autoImgSeen";
const IMG_SEEN_LEGACY_KEY = "collector:lastAutoImg";
const IMG_SEEN_CAP = 12;

/** 这张图最近应用过吗（自动粘贴跳过判定）？读侧兼容旧单槽键。 */
export function isImgHashSeen(h: string): boolean {
  try {
    const raw = localStorage.getItem(IMG_SEEN_KEY);
    if (raw) {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v) && v.includes(h)) return true;
    }
    return localStorage.getItem(IMG_SEEN_LEGACY_KEY) === h;
  } catch {
    return false; // 坏值当没见过——宁可不拦截也不永久卡死自动粘贴
  }
}

/** 记一笔「已应用」（自动贴成功 / 手动贴图时）；同一 hash 去重移尾，FIFO 截断。 */
export function rememberImgHash(h: string): void {
  try {
    let list: string[] = [];
    const raw = localStorage.getItem(IMG_SEEN_KEY);
    if (raw) {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v)) list = v.filter((x): x is string => typeof x === "string");
    } else {
      // 旧单槽值并入集合（迁移一次），随后清掉旧键
      const legacy = localStorage.getItem(IMG_SEEN_LEGACY_KEY);
      if (legacy) list.push(legacy);
      localStorage.removeItem(IMG_SEEN_LEGACY_KEY);
    }
    list = list.filter((x) => x !== h);
    list.push(h);
    while (list.length > IMG_SEEN_CAP) list.shift();
    localStorage.setItem(IMG_SEEN_KEY, JSON.stringify(list));
  } catch {
    /* 记账失败不影响粘贴本身 */
  }
}
