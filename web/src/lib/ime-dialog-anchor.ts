/**
 * 弹窗键盘避让：盒体钉住 + 底栏随键盘上滑（2026-11-22 collector_5cdb9be2
 * 「待阅弹窗点输入框，整个弹窗都在抖」前端侧）。
 *
 * Android 主窗的软键盘 = MainActivity 给 content 根打 ime padding（单次
 * resize，见 android-ime-insets-animation-strategy）：键盘弹出，布局视口
 * 787→479 一次到位。居中弹窗若照常参与重排，`max-h: 85svh` 随视口缩短、
 * `top: 50%` 随视口上移——盒体一帧内矮一截（669→407）、上下缘同时大跳，
 * 键盘却还要 ~285ms 才升到位：视觉即「弹窗闪一下」。高度是布局属性，
 * 不能逐帧动画（ColorOS WebView 呈现层撕裂铁律），上一版用 transform
 * 硬拉 23px 的 top 位移治标不治本（高度骤缩原样在）。
 *
 * 换个思路——盒体根本不重排：
 * - **钉住**：输入面被按下时把弹窗的 top / max-height 写成当前计算值的
 *   px。视口缩短后弹窗位置、高度分毫不动，下半截被升起来的键盘自然盖住。
 * - **底栏上滑**：底栏是一块自带同色底板的层（壳里 pb-[80vh] 负 margin
 *   抵消占位，原位时底板在弹窗外被裁掉），视口缩短后用 transform 把它
 *   平滑抬到键盘顶——输入框跟着键盘走，底板盖住被顶替的正文下缘。只有
 *   这一个合成器动画，时长/曲线对齐系统 IME 动画。
 * - **收起**：视口回到基线即解钉（钉住的值与 CSS 值相同，零跳变），底栏
 *   同步滑回。
 *
 * 时机：按在输入面上就钉（pointerdown），不等 focusin——键盘收起后焦点
 * 仍在输入框，再点一次不会有 focusin。只做 Android（桌面窗口 resize 不是
 * 键盘，钉住反而让弹窗不跟随窗口）。
 */
import { isAndroid } from "@/lib/platform";

/** 对齐系统 IME 动画：Android 12+ InsetsController 的 IME 动画 285ms
 *  （真机原生日志 animation.durationMillis 同值），曲线 linear-out-slow-in。 */
const FOLLOW_MS = 285;
const FOLLOW_EASE = "cubic-bezier(0, 0, 0.2, 1)";

const isField = (t: EventTarget | null): t is HTMLElement =>
	t instanceof HTMLInputElement ||
	t instanceof HTMLTextAreaElement ||
	(t instanceof HTMLElement && t.isContentEditable);

type Held = { innerH: number; bodyPb: number };

export function attachImeDialogAnchor(anchor: HTMLElement | null): () => void {
	const el = anchor?.closest<HTMLElement>("[data-slot='dialog-content']") ?? null;
	// 用独有属性名而不用 data-slot：vendor 的 DialogFooter 也占 dialog-footer
	const footer = el?.querySelector<HTMLElement>("[data-ime-footer]") ?? null;
	const body = el?.querySelector<HTMLElement>("[data-ime-body]") ?? null;
	if (!el || !isAndroid) return () => {};

	let held: Held | null = null;
	let lift = 0; // 底栏当前上滑量（px）
	let settle = 0;

	const slideTo = (px: number) => {
		if (!footer || px === lift) return;
		window.clearTimeout(settle);
		lift = px;
		// 过渡期间显式提升为合成层：键盘收起那一拍 WebView 视口变大、整页
		// 重排，主线程会卡 ~200ms（真机帧探针断档）——位移必须在合成器线程
		// 上走才不受牵连。结束即撤，不留常驻层。
		footer.style.willChange = "transform";
		footer.style.transition = `transform ${FOLLOW_MS}ms ${FOLLOW_EASE}`;
		footer.style.transform = px ? `translateY(${-px}px)` : "";
		// 抬起时内容顶缘压着正文，给一条分隔线；落回原位撤掉
		footer.style.boxShadow = px ? "0 -1px 0 var(--color-border)" : "";
		settle = window.setTimeout(() => {
			footer.style.transition = "";
			footer.style.willChange = "";
		}, FOLLOW_MS + 80);
	};

	/** 视口已变：算底栏该抬多少。上限 = 底栏顶缘不越过头部底缘（不盖标题）。 */
	const follow = () => {
		if (!held) return;
		const bottom = el.getBoundingClientRect().bottom;
		const head = el.firstElementChild as HTMLElement | null;
		const px = footer && head ? Math.min(bottom - window.innerHeight, footer.offsetTop - head.offsetHeight) : bottom - window.innerHeight;
		const liftTo = Math.max(0, Math.round(px));
		slideTo(liftTo);
		// 被底栏盖住的正文区段补等量内边距，尾部内容仍可滚到底栏之上
		if (body) body.style.paddingBottom = `${held.bodyPb + liftTo}px`;
		// 焦点输入面落在正文滚动区里（通知中心「下一步指令」这类不在底栏的
		// 输入）：底栏抬起后盖住正文下部、下面又是键盘——把它滚到抬起的
		// 底栏之上。一步到位（与键盘升起同一帧），不走平滑滚动：程序化平滑
		// 滚动是主线程逐帧驱动的，恰好撞上这一拍的重排卡顿。
		const fld = document.activeElement;
		const footH = (footer?.firstElementChild as HTMLElement | null | undefined)?.offsetHeight ?? 0;
		if (body && fld instanceof HTMLElement && body.contains(fld)) {
			// 余量 20：输入框外层的圆角容器比输入框本身再低几像素，12 时贴着底栏只剩 4px
			const below = fld.getBoundingClientRect().bottom - (Math.min(window.innerHeight, bottom - footH - liftTo) - 20);
			if (below > 0) body.scrollTop += below;
		}
	};

	/** 钉住盒体：top / max-height 写成当前计算值的 px（translateY(-50%) 按钉住
	 *  后的高度算，恒定）——视觉零变化，只是不再响应视口缩短。 */
	const hold = () => {
		if (held) return;
		const cs = getComputedStyle(el);
		held = {
			innerH: window.innerHeight,
			bodyPb: body ? parseFloat(getComputedStyle(body).paddingBottom) || 0 : 0,
		};
		el.style.top = cs.top;
		el.style.maxHeight = cs.maxHeight === "none" ? `${el.offsetHeight}px` : cs.maxHeight;
	};

	const onField = (t: EventTarget | null) => isField(t) && el.contains(t);
	const onPointerDown = (e: PointerEvent) => {
		// 键盘收起后焦点仍留在输入框，再点不会有 focusin——按下即钉
		if (onField(e.target)) hold();
	};
	const onFocusIn = (e: FocusEvent) => {
		// 非手指路径的聚焦（键盘 Tab、程序 focus）兜底
		if (onField(e.target)) hold();
	};
	const onResize = () => {
		if (!held) return;
		if (window.innerHeight >= held.innerH - 1) {
			// 键盘收起：解钉（值与 CSS 一致，零跳变），底栏滑回
			held = null;
			el.style.removeProperty("top");
			el.style.removeProperty("max-height");
			if (body) body.style.removeProperty("padding-bottom");
			slideTo(0);
			return;
		}
		follow();
	};

	// 底栏自身变高（多行输入长行）：盒体钉住不重排，但短弹窗会长高，重算抬量
	const ro = typeof ResizeObserver !== "undefined" && footer ? new ResizeObserver(() => follow()) : null;
	ro?.observe(footer ?? el);

	el.addEventListener("pointerdown", onPointerDown, true);
	el.addEventListener("focusin", onFocusIn);
	window.addEventListener("resize", onResize);
	return () => {
		el.removeEventListener("pointerdown", onPointerDown, true);
		el.removeEventListener("focusin", onFocusIn);
		window.removeEventListener("resize", onResize);
		ro?.disconnect();
		window.clearTimeout(settle);
		el.style.removeProperty("top");
		el.style.removeProperty("max-height");
		if (body) body.style.removeProperty("padding-bottom");
		if (footer) {
			footer.style.transition = "";
			footer.style.willChange = "";
			footer.style.transform = "";
			footer.style.boxShadow = "";
		}
	};
}
