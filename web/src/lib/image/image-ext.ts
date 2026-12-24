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
import Image from "@tiptap/extension-image";
import type { Editor } from "@tiptap/react";
import type { Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { noteMarkerBack, noteMarkerGone, pendingObjectUrl } from "@/lib/image-outbox";
import { lookupBackfill } from "@/lib/image-backfill";
import { cachedImgSize, rememberImgSize } from "@/lib/image-size-cache";
import { relayUrl } from "@/lib/relay";
import { subscribeUpload, uploadPercent, type UploadState } from "@/lib/upload-progress";
import { mirrorFileUrl } from "@/lib/file-mirror";
import { tCurrent } from "@/i18n";

/** 上传进度条（nodeView DOM 版，2026-11-15 collector_9ba4020f「大文件上传
 *  要能看到进度」）：图片底部细进度条 + 右下角百分比角标——编辑器里的图
 *  in-flight 上传（key = blob: src）与 outbox 重传（key = marker id）共用。
 *  inline style（动态类名 Tailwind 编译不出，同 image-menu z 参数先例）；
 *  进度结束（emit null）/失败自动隐藏。返回退订+移除 DOM。导出给组件级
 *  实测（.cmp-test）直接断言 DOM 行为。 */
export function attachProgressBar(wrap: HTMLElement, key: string): () => void {
	const track = document.createElement("div");
	track.style.cssText =
		"position:absolute;left:0;right:0;bottom:0;height:3px;background:color-mix(in oklab, var(--primary) 15%, transparent);overflow:hidden;opacity:0;transition:opacity .25s;";
	const fill = document.createElement("div");
	fill.style.cssText =
		"height:100%;width:0;background:var(--primary);transition:width .15s;";
	const pct = document.createElement("span");
	pct.style.cssText =
		"position:absolute;right:6px;bottom:8px;font-size:11px;line-height:1.4;padding:2px 7px;border-radius:9999px;background:color-mix(in oklab, var(--primary) 78%, transparent);color:var(--primary-foreground);opacity:0;transition:opacity .25s;";
	const apply = (s: UploadState | null) => {
		const p = uploadPercent(s);
		if (p == null) {
			track.style.opacity = "0";
			pct.style.opacity = "0";
			return;
		}
		track.style.opacity = "1";
		pct.style.opacity = "1";
		fill.style.width = `${p}%`;
		pct.textContent = tCurrent("media.uploading", { p });
	};
	track.appendChild(fill);
	wrap.appendChild(track);
	wrap.appendChild(pct);
	const un = subscribeUpload(key, apply);
	return () => {
		un();
		track.remove();
		pct.remove();
	};
}

/** 图片节点右上角的删除叉：触屏设备常显（无 Delete 键，插错的图只能点按
 *  删）；桌面指针设备默认隐藏、hover 图片时浮现（2026-10-09 用户需求「桌面
 *  quick 插入的图片右上角也放叉号方便移除」——选中+退格之外给个鼠标路径）。
 *  显隐由 CSS 的 .img-del-btn + .img-wrap 控制。 */

/** 图片节点右上角的删除叉（样式见 index.css 的 .img-del-btn）。posAtDOM 定位
 *  当前位置（不用 node view 工厂给的初始 pos——文档此后可能已变）。 */
function makeDeleteButton(view: EditorView, wrap: HTMLElement): HTMLElement {
	const del = document.createElement("button");
	del.type = "button";
	// 不进 Tab 焦点序（2026-12-15 collector_fb151fdf「quick 窗有图片时 tab 会
	// 先定位到图片」根因）：桌面端该按钮 opacity:0 隐藏但仍可聚焦——浏览器
	// 默认 Tab 走查会停在它上面（:focus-visible 还会显形），编辑器
	// 「Tab→『交给路由 Agent』开关」键位流被图片半路截胡即此。tabIndex=-1
	// 移出 Tab 序；点击路径零影响（pointerdown/mousedown 本就 preventDefault
	// 不落焦点），键盘删图走「光标贴图 + 退格」不受影响。
	del.tabIndex = -1;
	del.className = "img-del-btn";
	del.setAttribute("aria-label", tCurrent("media.delete"));
	del.textContent = "✕";
	del.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		e.stopPropagation();
		const pos = view.posAtDOM(wrap, 0);
		const node = pos != null ? view.state.doc.nodeAt(pos) : null;
		if (node) view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
		// 删除后同链（pointerdown 手势链内）把焦点钉回编辑器（2026-10-25
		// collector_5d723c9e「浮层 sheet 点图片叉号还是收软键盘」）：pointerdown
		// 的 preventDefault 只对触屏 pointer 阻焦点转移，WebView 在节点删除重排
		// 后仍可能判失焦收 IME——手势链内的 view.focus() 保得住（Android 纪律：
		// 非手势链 focus 才拉不起 IME）；已聚焦时幂等无害
		view.focus();
	});
	// mousedown preventDefault 兜底（quick-sheet-header chip 终修同款配方）：
	// 鼠标 pointer 的 pointerdown preventDefault 不吞 mousedown（Pointer Events
	// 规范只对触屏取消兼容鼠标事件），焦点仍会转移——显式拦掉；触屏路径此
	// 事件多半已被上面的 preventDefault 吞掉，挂上无害
	del.addEventListener("mousedown", (e) => e.preventDefault());
	// 节点已在 pointerdown 删除，click 到达时 button 已 detach——冒泡到
	// 浮层容器的「空白点击半收」可能误判（detached target 的 closest 虽仍
	// 可用，但保险起见显式阻断），避免点叉触发 blur 收键盘（2026-09-27
	// 真机反馈）
	del.addEventListener("click", (e) => {
		e.preventDefault();
		e.stopPropagation();
	});
	return del;
}

/** 图片扩展（三编辑器同款）：img-pending:<id> 标记的占位用 node view 从
 *  IndexedDB 取本地 blob 渲染（离线/待重传的图照样可见），右上角「待同步」
 *  角标；重传成功后条目 body 被回填为远程 URL，重新打开即普通图。
 *  触屏端两类图（远程/blob 占位/pending）统一包 relative 容器挂删除叉。 */
const ImageWithPendingView = Image.extend({
	addNodeView() {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return ({ node, view }: { node: any; view: any }) => {
			const src = String(node.attrs.src ?? "");
			if (!src.startsWith("img-pending:")) {
				const img = document.createElement("img");
				img.src = relayUrl(src); // 国内中转：不挂梯图片也加载（存储/序列化仍是原始 URL）
				/* data-src = 原始 attrs.src（未改写）：lightbox 的 useImageViewer
				   优先读它——放大/裁剪/右键复制链接都拿数据层真相（中转地址
				   复制出去没用；裁剪替换节点也按原始 src 匹配，2026-11-02
				   collector_6a9220ee 裁剪链路）。update 换图原位同步。 */
				img.dataset.src = src;
				img.loading = "lazy";
				img.referrerPolicy = "no-referrer"; // 防盗链图床（腾讯 COS 等）多数允许空 Referer
				if (node.attrs.alt) img.alt = String(node.attrs.alt);
				// shimmer 加载骨架（网络图不逐步显现）：加载中灰底扫光 +
				// 缓存尺寸 aspect-ratio 撑高（满宽占位，完成回自然尺寸），
				// onLoad 记录尺寸供下次零跳动
				/** 当前渲染的原始 src（update 原位换图时追踪）。 */
				let curSrc = src;
				/** 曾显示过帧（onLoad 一次即真）——后续换 src 走旧帧保留，不回骨架。 */
				let shown = false;
				/** 加载完成收尾：记尺寸 + 淡入 + 摘骨架。key 用原始 src（缓存键域）。 */
				const markShown = (key: string) => {
					shown = true;
					if (img.naturalWidth)
						rememberImgSize(key, img.naturalWidth, img.naturalHeight);
					img.style.opacity = "1";
					img.classList.remove("img-shimmer", "w-full", "h-24");
					img.style.aspectRatio = "";
					img.style.transition = "";
				};
				const size = cachedImgSize(src);
				img.style.opacity = "0";
				img.style.transition = "opacity .2s";
				img.onload = () => markShown(curSrc);
				// 双区回退（2026-11-15 阶段 B）：主 URL 失败换镜像再试一次；
				// 镜像也失败保持裂图（现状语义）。换 src（update）重置重试权
				let triedMirror = false;
				img.onerror = () => {
					if (triedMirror) return;
					const mirror = mirrorFileUrl(curSrc);
					if (!mirror) return;
					triedMirror = true;
					img.src = relayUrl(mirror);
					if (!shown) {
						const sz = cachedImgSize(mirror);
						img.className = sz ? "img-shimmer w-full" : "img-shimmer h-24 w-full";
						if (sz) img.style.aspectRatio = `${sz[0]} / ${sz[1]}`;
					}
				};
				if (img.complete && img.naturalWidth > 0) markShown(src); // 缓存命中不再触发 onload
				img.className = size ? "img-shimmer w-full" : "img-shimmer h-24 w-full";
				if (size) img.style.aspectRatio = `${size[0]} / ${size[1]}`;
				const attach = (w: HTMLElement) => {
					w.appendChild(img);
					w.appendChild(makeDeleteButton(view, w));
				};
				const nodeView = {
					ignoreMutation: () => true,
					// src 原位替换（上传回填 blob:→https:// 等）：**不重建 DOM**——
					// 浏览器换 src 保留旧帧直到新图解码完成，曾显示过的图零闪烁零
					// 骨架（CardImage 2026-09-27 同款语义；此前无 update 方法，
					// ProseMirror 整个重建 node view，新 img 从 opacity:0 + 灰底
					// 骨架起步——「上传替换瞬间暗一下再亮」的根因）。换到
					// img-pending: 标记走另一套 DOM，返回 false 重建。
					update(updatedNode: { attrs?: { src?: unknown } }) {
						const next = String(updatedNode.attrs?.src ?? "");
						if (next === curSrc) return true;
						if (next.startsWith("img-pending:")) return false;
						curSrc = next;
						triedMirror = false; // 新 URL 重新拥有镜像回退权
						img.src = relayUrl(next);
						img.dataset.src = next;
						if (!shown) {
							// 首帧未出（仍在骨架期）：按新 URL 重查缓存尺寸继续骨架
							const sz = cachedImgSize(next);
							img.className = sz ? "img-shimmer w-full" : "img-shimmer h-24 w-full";
							if (sz) img.style.aspectRatio = `${sz[0]} / ${sz[1]}`;
						}
						img.onload = () => markShown(next);
						if (img.complete && img.naturalWidth > 0) markShown(next);
						return true;
					},
				};
				// 统一容器（触屏/桌面同构）：块级 + fit-content 贴合图片宽（删除
				// 叉落在图片右上角而非整行最右）；position:relative 供叉号定位
				//（桌面 hover 浮现，见 CSS .img-wrap）
				// will-change 层化（2026-11-21 collector_9199f402「编辑 sheet
				// 加图后输入闪烁碎裂」）：Android WebView 上编辑器文本输入每键
				// reflow 会把图片位图卷进重排热区——ColorOS 呈现层对 fixed 满
				// 高面板的逐帧重排会整屏撕裂（截图拍不出，肉眼才见）。图片自成
				// 合成层后 reflow 只挪层（合成器路径，不碎铁律），大纹理不再
				// 逐帧重绘。编辑器内图片数量级 1-3 张，层成本可控。
				const wrap = document.createElement("span");
				wrap.className = "img-wrap";
				wrap.style.display = "block";
				wrap.style.width = "fit-content";
				wrap.style.position = "relative";
				wrap.style.willChange = "transform";
				attach(wrap);
				// in-flight 上传的 blob 占位：底部进度条（上传完成 src 换远程
				// URL 走 update；失败 degrade 重建为 pending 分支——两种收尾都
				// 经 destroy/重建退订，不会留悬挂条）
				const detachProgress =
					src.startsWith("blob:") ? attachProgressBar(wrap, src) : null;
				return {
					dom: wrap,
					...nodeView,
					destroy: () => detachProgress?.(),
				};
			}
			// 占位标记：本地 blob 直接渲染（上传状态是后台的事，不给用户看）
			const pid = src.slice("img-pending:".length);
			noteMarkerBack(pid); // （重）创建 = 还在用：清 gone 标记（Cmd+Z 撤销/重开条目）
			/* 就地修复（2026-12-03 collector_988a0e58「提示已在云端了也还是
			   占位」）：把节点 attrs.src 从 marker 换成远程 URL——nodeView 随
			   之重建走普通分支（骨架起步正常加载），文档序列化也直接是 URL
			   （本弹窗再保存不把 marker 翻回去，服务端 body 由 sweep 收敛）。
			   pos 用 posAtDOM 现取（makeDeleteButton 同款配方）。 */
			const healNode = (url: string) => {
				try {
					const pos = view.posAtDOM(wrap, 0);
					const cur = pos != null ? view.state.doc.nodeAt(pos) : null;
					if (cur && String(cur.attrs.src ?? "") === src) {
						view.dispatch(
							view.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, src: url })
						);
					}
				} catch {
					/* 文档已换/已销毁：不修，回填链路兜底 */
				}
			};
			const wrap = document.createElement("span");
			wrap.className = "img-wrap";
			wrap.style.position = "relative";
			wrap.style.display = "inline-block";
			wrap.style.willChange = "transform"; // 层化同上（普通分支注释）
			const img = document.createElement("img");
			img.alt = String(node.attrs.alt ?? "");
			img.style.display = "block";
			/* data-src = marker 本体（节点 attrs.src）：lightbox 放大/裁剪拿
			   数据层真相——渲染 src 是队列 blob URL，裁剪替换按 marker 匹配
			   节点才命中（collector_6a9220ee；pending 图取图走 image-outbox
			   队列，cropImageBlob 原生支持 marker） */
			img.dataset.src = src;
			wrap.appendChild(img);
			wrap.appendChild(makeDeleteButton(view, wrap));
			// 手动重试（2026-11-19 collector_b49c6573「没传成功一点指示都没有？
			// 也不支持手动重传？」）：占位即入口——本机队列唤醒立即重传；非本机
			// marker（blob 在原设备）探对象存储，文件已在云端就地修复。blob 不在
			// 本机时灰块零内容，补一行可读状态（点击行为同一入口）。
			const hint = document.createElement("span");
			hint.textContent = tCurrent("main.preview.imgPendingLocal");
			hint.title = tCurrent("main.preview.imgRetryTap");
			hint.style.cssText =
				"position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:11px;opacity:.75;pointer-events:none;padding:0 1rem;text-align:center";
			let probing = false;
			wrap.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (probing) return;
				probing = true;
				hint.textContent = tCurrent("main.preview.imgProbing");
				void import("@/lib/image/pending-retry")
					.then(async ({ retryPendingImage, toastRetryOutcome }) => {
						const r = await retryPendingImage(pid);
						toastRetryOutcome(tCurrent, r);
						// healed 当场换图（collector_988a0e58）：toast 说「链接已修复」
						// 的同一拍，眼里的占位就该变图——setNodeMarkup 重建走普通
						// 分支，不等 body 回填 + live 推送（弹窗编辑器不会自刷新）
						if (r.outcome === "healed" && r.url) {
							healNode(r.url);
							return;
						}
						hint.textContent =
							r.outcome === "dead"
								? tCurrent("main.preview.imgDeadLocal")
								: tCurrent("main.preview.imgPendingLocal");
					})
					.catch(() => {})
					.finally(() => {
						probing = false;
					});
			});
			wrap.style.cursor = "pointer";
			void pendingObjectUrl(pid).then((u) => {
				if (u) {
					img.src = u;
				} else {
					// 回填映射已知（别端探测过 / 竞态窗内被翻回的 marker）：直接
					// 换成远程 URL 正常加载，不走占位盒（collector_988a0e58）
					const known = lookupBackfill(pid);
					if (known) {
						healNode(known);
						return;
					}
					// 本机无 blob（原设备持有 / 已出队孤儿）：img 无 src、CSS 的
					// img[src^=…] 选择器不命中——灰块会塌成 2px 细条（用户实锤
					// 「一点指示都没有」的编辑器面）。wrap 本体顶上占位盒样式，
					// 中央给「待同步·点击重试」。
					wrap.classList.add("img-pending-box");
					wrap.appendChild(hint);
				}
			});
			// outbox 重传进度（key = marker id）：恢复网络重传时这张占位图
			// 也能看到进度；重传完成 marker 被回填换成 URL → 重建走普通分支
			const detachProgress = attachProgressBar(wrap, pid);
			return {
				dom: wrap,
				ignoreMutation: () => true,
				// 节点移除（删图/关闭编辑器/换文档）打 gone 标记——只打标不删，
				// 判死由 flush 联合「条目列表无引用 + 安全窗」决定（image-outbox）
				destroy: () => {
					detachProgress();
					noteMarkerGone(pid);
				},
			};
		};
	},
});

export const ImageExt = ImageWithPendingView.configure({
	inline: false,
	allowBase64: false, // 只允许远程 URL / 上传期 blob URL（base64 会把 body 撑爆）
	HTMLAttributes: { loading: "lazy" },
});

export const isImageFile = (f: File) => f.type.startsWith("image/");

/** 编辑器内图片的通用样式（并进各编辑器的 EDITOR_CLASS）。 */
export const EDITOR_IMG_CLASS =
  "[&_img[src^='img-pending:']]:my-1.5 [&_img[src^='img-pending:']]:flex [&_img[src^='img-pending:']]:h-20 [&_img[src^='img-pending:']]:w-full [&_img[src^='img-pending:']]:items-center [&_img[src^='img-pending:']]:justify-center [&_img[src^='img-pending:']]:rounded-md [&_img[src^='img-pending:']]:border [&_img[src^='img-pending:']]:border-dashed [&_img[src^='img-pending:']]:border-muted-foreground/40 [&_img[src^='img-pending:']]:bg-muted/60 [&_img[src^='img-pending:']]:object-none [&_img]:my-1.5 [&_img]:max-h-96 [&_img]:w-auto [&_img]:max-w-full [&_img]:rounded-md [&_img]:border [&_img]:border-border";

/** 按旧 src 定位 image 节点执行 tr（替换/删除共用遍历）。返回是否命中——
 *  调用方据此判定「文档已变」（2026-11-14：materialize 撤销孤儿入队 /
 *  uploadAndReplace 把 URL 转挂队列项都看它）。 */
export function withImageNodes(
  editor: Editor,
  src: string,
  fn: (tr: Transaction, pos: number) => void
): boolean {
  const tr = editor.state.tr;
  let changed = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "image" && node.attrs.src === src) {
      fn(tr, pos);
      changed = true;
    }
  });
  if (changed) editor.view.dispatch(tr);
  return changed;
}
