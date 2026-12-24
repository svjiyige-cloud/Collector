/**
 * 图片 lightbox 缩放/平移手势的纯函数层（2026-11-07 行数守卫，自
 * components/editor-image-view.tsx 拆出——纯计算零 React 依赖，拆出后
 * 该组件回到 550 行内）。语义注释随函数原样搬移，见各函数头。
 */
import { containArea } from "./crop";

export type ZoomState = { s: number; tx: number; ty: number };
export const ZOOM_FIT: ZoomState = { s: 1, tx: 0, ty: 0 };
/** 缩放上限 */
export const MAX_SCALE = 8;
/** 移动端双击放大档位 */
export const TAP_SCALE = 2.5;
/** 移动端单击关闭延迟：窗口内第二击判双击 */
export const TAP_WAIT_MS = 300;
/** 手势结束后吞误触 click 的窗口（release 后浏览器可能补发 click） */
export const GHOST_CLICK_MS = 400;
/** 触屏长按阈值/位移容忍（2026-11-07 collector_d644013e「长按图片就要弹
 *  操作菜单，无论是在卡片上还是在放大视图中」）：按住 500ms 弹图片动作
 *  菜单（复制图片/保存到本地/复制链接——lightbox 无移除语境），与卡片
 *  长按同语义；位移超 10px（跟手平移/滚动）即取消 */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;

export function distOf(a: { x: number; y: number }, b: { x: number; y: number }) {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midOf(a: { x: number; y: number }, b: { x: number; y: number }) {
	return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** 围绕屏幕锚点 (ax,ay) 把缩放从 z0.s 变到 s1：锚点处的图片内容视觉不动。
    transform 模型 = translate(t) scale(s)（origin=center，图片初始居中），
    锚点不动解得 t1 = (1-k)·(A-C) + k·t0（k = s1/s0，C = 容器中心）。 */
export function zoomAt(z0: ZoomState, s1: number, ax: number, ay: number, cx: number, cy: number): ZoomState {
	const k = s1 / z0.s;
	return { s: s1, tx: (1 - k) * (ax - cx) + k * z0.tx, ty: (1 - k) * (ay - cy) + k * z0.ty };
}

/** object-contain 实际显示尺寸（平移边界的基准） */
export function containSize(img: HTMLImageElement | null, el: HTMLElement | null) {
	const a = containArea(img, el);
	return { cw: el?.clientWidth ?? 0, ch: el?.clientHeight ?? 0, w: a.w, h: a.h };
}

/** 收界：图片边缘不拖出它该覆盖的区域；s≤1 归位（pinch 捏小的回弹落点） */
export function clampZoom(z: ZoomState, size: { cw: number; ch: number; w: number; h: number }): ZoomState {
	if (z.s <= 1.001) return ZOOM_FIT;
	const s = Math.min(z.s, MAX_SCALE);
	const maxX = Math.max(0, (s * size.w - size.cw) / 2);
	const maxY = Math.max(0, (s * size.h - size.ch) / 2);
	return {
		s,
		tx: Math.min(Math.max(z.tx, -maxX), maxX),
		ty: Math.min(Math.max(z.ty, -maxY), maxY),
	};
}
