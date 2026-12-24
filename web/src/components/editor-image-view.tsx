"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Crop, X } from "lucide-react";
import { toast } from "sonner";
import { isTouch } from "@/lib/platform";
import { usePendingDisplayUrl } from "@/lib/image/pending-retry";
import { CropOverlay } from "@/components/image-crop";
import { cropImageBlob, type CropRect } from "@/lib/image/crop";
import {
	clampZoom,
	containSize,
	distOf,
	GHOST_CLICK_MS,
	LONG_PRESS_MS,
	LONG_PRESS_SLOP,
	midOf,
	MAX_SCALE,
	TAP_SCALE,
	TAP_WAIT_MS,
	zoomAt,
	ZOOM_FIT,
	type ZoomState,
} from "@/lib/image/zoom";
import { useT } from "@/i18n";

/**
 * 编辑器图片大图查看（三编辑器共用）：容器 onClick 委托——点到 <img> 即
 * 全屏预览（img-pending 待同步占位不响应）。
 *
 * Lightbox 自绘而非复用 vendor：① 必须 createPortal 到 body——quick-sheet
 * 的 SheetContent 带入场动画 transform，会成为 fixed 祖先 containing block，
 * 不 portal 就被困在弹窗内被裁（真机反馈「局限在弹窗里」）；② 遮罩层语义
 * （半透明 + 毛玻璃，隐约透出底层内容）而非纯黑盖死；③ 图片视口内最大化
 * 但不拉伸（object-contain 只约束不放大——小图拉到视口会糊）。
 *
 * 双指缩放/平移（2026-10-30 collector_974ac7d6「有时候还是看不太清楚」）：
 * 手势面 = Pointer Events + touch-action:none——React 17+ 对 root 的
 * touchstart/touchmove 是 passive 注册，preventDefault 无效，靠 CSS 断
 * 浏览器默认手势而非事件阻默认。位移全走 transform（translate3d+scale，
 * 合成层——ColorOS WebView 逐帧改布局属性会撕裂）。缩放锚点 = 两指中点/
 * 滚轮光标/双击触点，锚点下的图片内容视觉不动。移动端单击关闭带 300ms
 * 延迟（窗口内第二击判双击缩放档位）；桌面单击立即关（mouse click 上
 * 双击缩放与单击关闭天然互斥——舍双击保单击关闭零回归，缩放走滚轮）。
 */

/* 缩放手势纯函数（ZoomState / zoomAt / clampZoom / containSize 等 + 长按
   常量）拆到 @/lib/image/zoom（2026-11-07 行数守卫）——语义注释随函数
   在新文件原处。 */

/* ---------- lightbox 主体（含手势） ---------- */

/** md 图片全局查看宿主（md-image.tsx MdImageViewerHost）复用——只读场景
 *  （cropMode 恒 false / onCrop 不传）。2026-11-09 collector_a09eb85b 起
 *  导出。 */
export function LightboxImage({
	src,
	loaded,
	onLoad,
	close,
	cropMode,
	setCropMode,
	onCrop,
}: {
	src: string;
	loaded: boolean;
	onLoad: () => void;
	close: () => void;
	/** 裁剪模式开态（提升到 useImageViewer：Esc 先退裁剪再关弹层）。 */
	cropMode: boolean;
	setCropMode: (v: boolean) => void;
	/** 裁剪产物回调（不传不显示裁剪入口——卡片图/收件预览等只读场景）。 */
	onCrop?: (blob: Blob, src: string) => void;
}) {
	const { t } = useT();
	const [cropBusy, setCropBusy] = useState(false);
	/** 裁剪中标记（wheel native listener 的 gate——effect deps []，经 ref 现读） */
	const cropRef = useRef(false);
	cropRef.current = cropMode;
	/** img-pending:<id> 显示源（队列 blob 优先，miss 回退回填映射——双 miss
	 *  置 noSource；marker 首帧 onerror 忽略，见 onError）：2026-12-04
	 *  collector_939c70d5「点击放大又显示加载失败」收件端根治 */
	const { displayUrl, noSource } = usePendingDisplayUrl(src);
	const [z, setZ] = useState<ZoomState>(ZOOM_FIT);
	/** 加载失败（死链/断网/直连不可达，2026-11-07 collector_ebf41c6a「一直
	 *  在 shimmer，也不显示」）：停掉无限扫光换可读结论——shimmer 是 1.3s
	 *  infinite 动画，失败常驻既误导（像还在加载）又耗电（card-image onError
	 *  同款纪律）。组件按 src key 重挂，状态随开图自然重置 */
	const [failed, setFailed] = useState(false);
	/** 渲染失败态 = 真 URL 加载失败(failed)或双 miss(noSource) */
	const failedNow = failed || noSource;
	const zRef = useRef(z);
	zRef.current = z;
	/** 仅档位切换/收界回弹期间开（手势跟手时不过渡） */
	const [animating, setAnimating] = useState(false);
	const wrapRef = useRef<HTMLDivElement>(null);
	const imgRef = useRef<HTMLImageElement>(null);
	/** 活动触点表（pinch 判定）；gesture = 手势起始快照（跟手计算全走快照，无 stale） */
	const ptrs = useRef(new Map<number, { x: number; y: number }>());
	const gesture = useRef<{
		startDist: number;
		startZoom: ZoomState;
		startMid: { x: number; y: number };
		moved: boolean;
	} | null>(null);
	const lastPointerType = useRef("");
	const lastTapAt = useRef(0);
	const closeTimer = useRef<number | undefined>(undefined);
	/** 这一时刻之前到达的 click 一律当手势误触吞掉 */
	const ghostUntil = useRef(0);
	/** 触屏长按计时（collector_d644013e）：单指按下起表，第二指落下（pinch）/
	 *  位移超阈/抬起/裁剪模式即取消；触发时弹图片动作菜单并吞随后 tap
	 *  （ghostUntil + gesture.moved——松手不走单击关闭/复位）。 */
	const lpTimer = useRef<number | undefined>(undefined);
	const lpXY = useRef<[number, number]>([0, 0]);
	const clearLp = () => {
		window.clearTimeout(lpTimer.current);
		lpTimer.current = undefined;
	};
	useEffect(() => () => clearLp(), []); // 开图期间卸载兜底

	/* 单击关闭 timer 绝不跨开闭周期泄漏 */
	useEffect(() => () => clearTimeout(closeTimer.current), []);

	/* 缓存命中兜底：img 同步 complete（data URL / HTTP cache 直出）时
	   onLoad 事件不派发——mount 后一拍检查，loaded 修复（shimmer 不常驻、
	   裁剪入口的 loaded gate 可解锁；image-ext 的 nodeView 同款配方） */
	useEffect(() => {
		const t = window.setTimeout(() => {
			const el = imgRef.current;
			if (el?.complete && el.naturalWidth > 0) onLoad();
		}, 80);
		return () => window.clearTimeout(t);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const sizeNow = () => {
		const el = wrapRef.current;
		return el ? containSize(imgRef.current, el) : { cw: 0, ch: 0, w: 0, h: 0 };
	};
	const centerNow = () => {
		const r = wrapRef.current?.getBoundingClientRect();
		return { cx: (r?.left ?? 0) + (r?.width ?? 0) / 2, cy: (r?.top ?? 0) + (r?.height ?? 0) / 2 };
	};

	const animateTo = (next: ZoomState) => {
		setAnimating(true);
		setZ(next);
	};

	/** 双击档位切换（锚点 = 触点）；放大态双击/单击都先复位 */
	const toggleZoomAt = (ax: number, ay: number) => {
		const cur = zRef.current;
		if (cur.s > 1.001) {
			animateTo(ZOOM_FIT);
			return;
		}
		const { cx, cy } = centerNow();
		animateTo(clampZoom(zoomAt(cur, TAP_SCALE, ax, ay, cx, cy), sizeNow()));
	};

	/* 桌面滚轮缩放：native non-passive 注册（React onWheel 在 root 是 passive，
	   阻不了默认滚动/页面缩放） */
	useEffect(() => {
		const el = wrapRef.current;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			if (cropRef.current) return; // 裁剪中禁缩放（overlay 接管交互）
			const factor = Math.exp(-e.deltaY * 0.0022);
			const s1 = Math.min(Math.max(zRef.current.s * factor, 1), MAX_SCALE);
			const { cx, cy } = centerNow();
			setAnimating(false);
			setZ((prev) => clampZoom(zoomAt(prev, s1, e.clientX, e.clientY, cx, cy), sizeNow()));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, []);

	const onPointerDown = (e: React.PointerEvent) => {
		/* 落点在交互控件（✕ 按钮）上不进手势：setPointerCapture 会把后续
		   click 的 target 抢到蒙层——放大态点 ✕ 会变成「先复位」而不是关闭 */
		if ((e.target as HTMLElement).closest("button")) return;
		/* 非主键（右键弹菜单/中键）不进手势——ptrs 残留会污染 pinch 判定 */
		if (e.button !== 0) return;
		lastPointerType.current = e.pointerType;
		clearTimeout(closeTimer.current); // 新手势落下取消 pending 的单击关闭
		setAnimating(false); // 跟手优先，掐断进行中的动画
		try {
			/* capture：拖出窗口/元素也能收到 up（残留触点会让 pinch 误判）；
			   非 trusted 事件（自动化模拟派发）无 active pointer 会 throw——跳过 */
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		} catch {
			/* noop */
		}
		ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (ptrs.current.size === 1) {
			gesture.current = { startDist: 0, startZoom: zRef.current, startMid: { x: e.clientX, y: e.clientY }, moved: false };
		} else {
			const [a, b] = [...ptrs.current.values()];
			gesture.current = { startDist: distOf(a, b), startZoom: zRef.current, startMid: midOf(a, b), moved: true };
			ghostUntil.current = Date.now() + GHOST_CLICK_MS; // 双指落下即吞后续 click
		}
		/* 触屏长按起表（collector_d644013e）：仅单指；双指（pinch）直接取消。
		   菜单 z 抬过 lightbox（10010，与桌面右键菜单同款）；src 是数据层
		   真相（原始 URL / img-pending marker——data-src 口径，见 useImageViewer） */
		if (e.pointerType === "touch") {
			if (ptrs.current.size === 1) {
				lpXY.current = [e.clientX, e.clientY];
				clearLp();
				lpTimer.current = window.setTimeout(() => {
					if (ptrs.current.size !== 1 || cropRef.current || !src) return; // 期间变了指/进裁剪：静默不弹
					ghostUntil.current = Date.now() + GHOST_CLICK_MS;
					if (gesture.current) gesture.current.moved = true; // 抬指不判 tap（不关灯箱/不复位）
					try {
						navigator.vibrate?.(12); // 触觉确认（best-effort）
					} catch {}
					const [mx, my] = lpXY.current;
					void import("@/lib/editor-images").then(({ showImageActionMenu }) =>
						showImageActionMenu({ src, x: mx, y: my, z: 10010 }),
					);
				}, LONG_PRESS_MS);
			} else {
				clearLp();
			}
		}
	};

	const onPointerMove = (e: React.PointerEvent) => {
		if (!ptrs.current.has(e.pointerId)) return;
		ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		/* 长按等待中位移超阈（滚动让位——含放大态平移起点）：取消计时 */
		if (lpTimer.current !== undefined && ptrs.current.size === 1) {
			const [sx, sy] = lpXY.current;
			if (Math.hypot(e.clientX - sx, e.clientY - sy) > LONG_PRESS_SLOP) clearLp();
		}
		const g = gesture.current;
		if (!g) return;
		if (ptrs.current.size >= 2) {
			const [a, b] = [...ptrs.current.values()];
			const d = distOf(a, b);
			if (g.startDist > 0 && d > 0) {
				const s1 = g.startZoom.s * (d / g.startDist); // 不夹下限：捏小跟手，释放回弹
				const m = midOf(a, b);
				const { cx, cy } = centerNow();
				setZ(zoomAt(g.startZoom, s1, m.x, m.y, cx, cy));
			}
			ghostUntil.current = Date.now() + GHOST_CLICK_MS;
		} else if (g.startZoom.s > 1.001) {
			// 放大态单指平移（快照式：起始 zoom + 位移，边界内跟手）
			setZ(
				clampZoom(
					{ s: g.startZoom.s, tx: g.startZoom.tx + (e.clientX - g.startMid.x), ty: g.startZoom.ty + (e.clientY - g.startMid.y) },
					sizeNow(),
				),
			);
			ghostUntil.current = Date.now() + GHOST_CLICK_MS;
			g.moved = true;
		} else if (distOf({ x: e.clientX, y: e.clientY }, g.startMid) > 10) {
			g.moved = true; // 未放大时的拖动不算 tap（不该触发关闭）
		}
	};

	const onPointerUp = (e: React.PointerEvent) => {
		clearLp(); // 抬指即取消长按（已触发过也无妨——timer 已出队）
		const wasMulti = ptrs.current.size >= 2;
		ptrs.current.delete(e.pointerId);
		if (wasMulti || gesture.current?.moved) ghostUntil.current = Date.now() + GHOST_CLICK_MS;
		if (ptrs.current.size === 0) {
			const g = gesture.current;
			gesture.current = null;
			if (!g) return;
			if (wasMulti || g.moved) {
				// 释放收界/回弹（pinch 捏小、拖出界的平移都动画归位）
				animateTo(clampZoom(zRef.current, sizeNow()));
				return;
			}
			// 纯 tap（单触点按下-抬起且未移动）
			if (e.pointerType === "touch") {
				if (zRef.current.s > 1.001) {
					animateTo(ZOOM_FIT); // 放大态单 tap：先复位不关闭（防误触）
					return;
				}
				const now = Date.now();
				if (now - lastTapAt.current < TAP_WAIT_MS) {
					lastTapAt.current = 0;
					toggleZoomAt(e.clientX, e.clientY); // 第二击：双击缩放
				} else {
					lastTapAt.current = now;
					closeTimer.current = window.setTimeout(close, TAP_WAIT_MS); // 第一击：延迟关闭等第二击
				}
			}
			// mouse 的关闭走 onOverlayClick（立即，与旧行为一致）
		} else if (ptrs.current.size === 1) {
			// pinch 转单指：以剩余指为新的平移起点
			const [p] = [...ptrs.current.values()];
			gesture.current = { startDist: 0, startZoom: zRef.current, startMid: p, moved: true };
		}
	};

	/** 蒙层点击：touch 的关闭/缩放全在 pointerup 的 tap 判定里（等双击窗），
	    这里只管鼠标——立即关闭零回归；放大态单击先复位。 */
	const onOverlayClick = () => {
		if (cropMode) return; // 裁剪中 overlay 已拦点击，双保险
		if (Date.now() < ghostUntil.current) return;
		if (lastPointerType.current === "touch") return;
		if (zRef.current.s > 1.001) {
			animateTo(ZOOM_FIT);
			return;
		}
		close();
	};

	/** 进入裁剪：图片复位 fit（裁剪框以未缩放显示区为基准） */
	const enterCrop = () => {
		animateTo(ZOOM_FIT);
		setCropMode(true);
	};

	/** 切图 → 产物交编辑器替换 → 关闭；失败退回裁剪态可重试 */
	const runCrop = async (r: CropRect) => {
		setCropBusy(true);
		try {
			const blob = await cropImageBlob(src, r);
			onCrop?.(blob, src);
			setCropMode(false);
			close();
		} catch {
			toast.error(t("ed.crop.fail"));
			setCropBusy(false); // 留在裁剪态（框还在，可调整后重试）
		}
	};

	return (
		<div
			ref={wrapRef}
			role="dialog"
			aria-modal="true"
			/* 四周留边（移动 16px / 桌面 24px）：图片不顶满屏幕——两侧空出的
			   遮罩区是将来「多图左右点击切换」的落点 */
			className="fixed inset-0 z-[10000] flex touch-none items-center justify-center bg-black/60 p-4 backdrop-blur-sm sm:p-6"
			onClick={onOverlayClick}
			/* 右键（2026-10-31 collector_86f4deeb 用户需求「图片点击放大后，也要
			   允许右键菜单」）：桌面 img 上弹复制图片/复制链接动作菜单（复用
			   image-menu 外壳，动态 import 不把 TipTap chunk 拉进主包；z 抬过
			   lightbox 否则菜单被盖住）；触屏 contextmenu 是 Android 长按的系统
			   副作用、空白处右键——都继续吞掉（防系统菜单/误触）。 */
			onContextMenu={(e) => {
				e.preventDefault();
				if (isTouch) return;
				const img = (e.target as HTMLElement).closest?.("img");
				if (!img || !src) return;
				void import("@/lib/editor-images").then(({ showImageActionMenu }) =>
					showImageActionMenu({ src, x: e.clientX, y: e.clientY, z: 10010 }),
				);
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
		>
			{/* z-10：img 带 transform 后建立 stacking context（定位类层级，
			    DOM 顺序压过按钮）——✕ 必须显式抬高，否则放大态被图盖住；
			    裁剪模式 overlay (z-20) 之上再抬一级 */}
			<div
				className={`absolute top-[calc(1rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] ${cropMode ? "z-30" : "z-10"} flex items-center gap-2`}
			>
				{!cropMode && !!onCrop && loaded && (
					<button
						aria-label={t("ed.crop.enter")}
						type="button"
						className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition-colors hover:bg-white/30"
						onClick={(e) => {
							e.stopPropagation();
							enterCrop();
						}}
					>
						<Crop className="size-5" />
					</button>
				)}
				<button
					aria-label={t("common.close")}
					type="button"
					className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition-colors hover:bg-white/30"
					onClick={(e) => {
						e.stopPropagation();
						close();
					}}
				>
					<X className="size-5" />
				</button>
			</div>
			{/* 裁剪 overlay（z-20，盖过图片与手势层）：框选/确认/取消 */}
			{cropMode && (
				<CropOverlay
					imgRef={imgRef}
					wrapRef={wrapRef}
					busy={cropBusy}
					onConfirm={(r) => void runCrop(r)}
					onCancel={() => setCropMode(false)}
				/>
			)}
			{/* biome-ignore lint/correctness/useImageSize: 盒撑满（含内边距后的）
			    内容区 + object-contain——尽可能放大到边界，比例恒定不变形。
			    加载中 shimmer 骨架（网络大图不逐步显现），onLoad fade-in；
			    未加载的 img 脱离布局（absolute）不与骨架争位 */}
			{/* 骨架改 absolute 居中覆盖（2026-09-29 移动端实锤「图片先超尺寸
			    再缩回」：img 加载完成瞬间从 absolute（脱离布局）切回 h-full
			    w-full，切换间隙有一帧按自然尺寸渲染超尺寸——img 改为常驻
			    布局（透明渐显占位），骨架浮在其上，零布局切换零跳变） */}
			{!loaded && !failedNow && (
				/* position 必须 !important（2026-11-07 collector_ebf41c6a「放到
				   底部居中」实锤）：.img-shimmer 裸写在 index.css（未分层），
				   其 position:relative 压过 Tailwind v4 分层 utilities 的
				   .absolute——骨架漏进 flex 流被 shrink 成宽条 + left/top 偏移
				   打到底部。absolute! （important）跨层级压制。 */
				<div className="img-shimmer absolute! left-1/2 top-1/2 size-40 -translate-x-1/2 -translate-y-1/2 rounded-lg" />
			)}
			{failedNow && (
				<div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-sm text-white/80">
					{t("ed.img.loadFail")}
				</div>
			)}
			<img
				ref={imgRef}
				alt={t("ui.preview")}
				className="h-full w-full touch-none select-none object-contain"
				style={{
					/* 缩放/平移全走 transform（合成层）；inline transition 会覆盖
					   class 的 transition-opacity——两段一起写进 inline */
					transform: `translate3d(${z.tx}px, ${z.ty}px, 0) scale(${z.s})`,
					transition: animating
						? "transform 240ms cubic-bezier(0.22,1,0.36,1), opacity 200ms linear"
						: "opacity 200ms linear",
					opacity: loaded ? 1 : 0,
					WebkitTouchCallout: "none",
				}}
				onLoad={onLoad}
				/* marker 首帧的 onerror 忽略（displayUrl 解析在途——失败由解析
				   结果定夺，见上 effect）；真 URL/blob 加载失败才计 */
				onError={() => {
					if (!displayUrl.startsWith("img-pending:")) setFailed(true);
				}}
				onTransitionEnd={(e) => {
					if (e.propertyName === "transform") setAnimating(false);
				}}
				/* 不 stopPropagation：object-contain 的 img 盒撑满全屏、可见图
				   居中——视觉上的「蒙层空白」其实落在 img 的透明盒区，曾把点击
				   拦下导致只有 ✕ 能关（2026-09-27 真机反馈）。现在点击任意处
				   都冒泡到蒙层关闭，与 ✕ 等价；手势期的误触由 ghost 吞 */
				draggable={false}
				src={displayUrl}
			/>
		</div>
	);
}

/* ---------- hook（三编辑器 + 卡片图 + SharedPreview 共用入口） ---------- */

export function useImageViewer(opts?: {
	/** 裁剪产物回调（传了才显示 lightbox 裁剪入口——编辑器场景；卡片图/
	 *  收件预览等只读场景不传，零回归）。src = 打开 lightbox 时的图源
	 *  （blob/远程原始 URL——编辑器按它定位文档节点替换）。 */
	onCrop?: (blob: Blob, src: string) => void;
}): {
	onContainerClick: (e: React.MouseEvent) => void;
	viewer: React.ReactNode;
} {
	const [src, setSrc] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	/** 裁剪模式（提升到本层：Esc 先退裁剪、再关 lightbox） */
	const [cropMode, setCropMode] = useState(false);
	/** cropMode 的现读镜像（Esc listener 闭包读最新值——effect deps 只放
	 *  src，cropMode 若进 deps 会在每次切换时重跑重置 effect 把刚开的
	 *  裁剪模式打回 false + loaded 洗掉） */
	const cropRef = useRef(false);
	cropRef.current = cropMode;
	// useCallback 固定引用（2026-11-06 collector_e1808196 分类页保存卡顿）：
	// 此函数进 Main 的 cardActions useMemo deps——裸声明每渲染新引用会让
	// cardActions 每渲染重建，全列表卡片 memo 浅比较失效（保存一次 → 35 次
	// 连环 commit × 每次全卡重渲）。体只依赖 useState setters（恒稳定），
	// deps 空数组安全。
	const onContainerClick = useCallback((e: React.MouseEvent) => {
		const t = e.target as HTMLElement;
		if (t.tagName !== "IMG") return;
		/* data-src 优先（数据层真相：卡片首图/编辑器图片节点带原始 body
		   URL；渲染 src 可能被 relayUrl 改写成中转地址——放大后右键「复制
		   链接」复制改写地址出去没用，同 actions.ts 卡片菜单口径；裁剪
		   替换节点也按原始 src 匹配——含 img-pending marker，marker 图放大/
		   裁剪/取图全链路走 image-outbox 队列）。无 data-src 回落 src。 */
		const img = t as HTMLImageElement;
		const s = img.dataset.src || img.src;
		if (s) {
			setCropMode(false);
			setSrc(s);
		}
	}, []);

	useEffect(() => {
		if (!src) return;
		setLoaded(false);
		setCropMode(false);
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				// capture + stopPropagation（2026-10-30 collector_f04c7763 图片
				// 放大进 SharedPreview 时发现）：lightbox 常开在 Dialog 之上
				// （编辑弹窗/收件预览），Esc 冒泡会连坐关掉底下弹窗——capture
				// 阶段拦在 React 合成事件（root 容器）之前，Esc 只关 lightbox
				e.stopPropagation();
				// 裁剪中：Esc 先退裁剪模式（图片/弹窗都保留）
				if (cropRef.current) {
					setCropMode(false);
					return;
				}
				setSrc(null);
			}
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [src]);

	const viewer =
		src === null || typeof document === "undefined" ? null : (
			createPortal(
				<LightboxImage
					key={src}
					src={src}
					loaded={loaded}
					onLoad={() => setLoaded(true)}
					close={() => setSrc(null)}
					cropMode={cropMode}
					setCropMode={setCropMode}
					onCrop={opts?.onCrop}
				/>,
				document.body,
			)
		);

	return { onContainerClick, viewer };
}
