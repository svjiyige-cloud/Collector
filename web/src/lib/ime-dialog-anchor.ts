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

type Held = { height: number; bodyPb: number };

export function attachImeDialogAnchor(anchor: HTMLElement | null): () => void {
	const el = anchor?.closest<HTMLElement>("[data-slot='dialog-content']") ?? null;
	// 用独有属性名而不用 data-slot：vendor 的 DialogFooter 也占 dialog-footer
	const footer = el?.querySelector<HTMLElement>("[data-ime-footer]") ?? null;
	const body = el?.querySelector<HTMLElement>("[data-ime-body]") ?? null;
	if (!el || !isAndroid) return () => {};

	const vv = window.visualViewport;
	// WebView 缩布局视口，覆盖式键盘可能只缩可视视口。同一次弹出只扣一次。
	const visibleHeight = () => Math.min(window.innerHeight, vv?.height ?? Infinity);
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
		footer.style.transition = window.matchMedia("(prefers-reduced-motion: reduce)").matches
			? "none" : `transform ${FOLLOW_MS}ms ${FOLLOW_EASE}`;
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
		const height = visibleHeight();
		if (!held || height >= held.height - 1) return;
		const rect = el.getBoundingClientRect();
		const top = vv?.offsetTop ?? 0;
		const covered = rect.bottom - Math.min(window.innerHeight, top + height);
		const head = el.firstElementChild as HTMLElement | null;
		const px = footer && head ? Math.min(covered, footer.offsetTop - head.offsetHeight) : covered;
		const liftTo = Math.max(0, Math.ceil(px));
		// 短通知的实际高度小于 max-height。先限制在当前高度，否则新增的
		// padding 会把弹窗和底栏一起撑到键盘后面，正文仍然没有滚动空间。
		if (liftTo && body) el.style.maxHeight = `${rect.height}px`;
		slideTo(liftTo);
		// 被底栏盖住的正文区段补等量内边距，尾部内容仍可滚到底栏之上
		if (body) body.style.paddingBottom = `${held.bodyPb + liftTo}px`;
		// 焦点输入面落在正文滚动区里（通知中心「下一步指令」这类不在底栏的
		// 输入）：底栏抬起后盖住正文下部、下面又是键盘——把它滚到抬起的
		// 底栏之上。一步到位（与键盘升起同一帧），不走平滑滚动：程序化平滑
		// 滚动是主线程逐帧驱动的，恰好撞上这一拍的重排卡顿。
		const fld = document.activeElement;
		if (body && isField(fld) && body.contains(fld)) {
			// 正文下沿减去底栏最终位移，避开过渡中的 transform。优先露出
			// 整个输入区（含发送按钮），双输入框或小屏放不下时优先当前框。
			const pane = body.getBoundingClientRect();
			const row = composer?.getBoundingClientRect();
			const start = Math.max(pane.top, top) + 8;
			const end = pane.bottom - liftTo - (row ? 8 : 20);
			const target = row && row.height <= end - start ? row : fld.getBoundingClientRect();
			if (target.bottom > end) body.scrollTop += Math.ceil(target.bottom - end);
			else if (target.top < start && target.height <= end - start)
				body.scrollTop -= Math.ceil(start - target.top);
		}
	};

	/** 钉住盒体：top / max-height 写成当前计算值的 px（translateY(-50%) 按钉住
	 *  后的高度算，恒定）——视觉零变化，只是不再响应视口缩短。 */
	const hold = () => {
		if (held) return;
		const cs = getComputedStyle(el);
		held = {
			height: visibleHeight(),
			bodyPb: body ? parseFloat(getComputedStyle(body).paddingBottom) || 0 : 0,
		};
		el.style.top = cs.top;
		el.style.maxHeight = cs.maxHeight === "none" ? `${el.offsetHeight}px` : cs.maxHeight;
	};

	// 只跟踪底栏和当前输入区。换行增高时跟随，键盘收起后焦点可能仍留在原处。
	const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(follow) : null;
	if (footer) ro?.observe(footer);
	let composer: Element | null = null;
	const onPointerDown = (e: PointerEvent) => {
		// 键盘收起后焦点仍留在输入框，再点不会有 focusin——按下即钉
		if (isField(e.target)) {
			hold();
			if (e.target === document.activeElement) follow();
		}
	};
	const onFocusIn = (e: FocusEvent) => {
		// 键盘已经打开时切换输入框，不一定再有 resize。
		if (!isField(e.target)) return;
		hold();
		if (composer) ro?.unobserve(composer);
		composer = e.target.closest(".notice-composer");
		if (composer) ro?.observe(composer);
		follow();
	};
	const onResize = () => {
		if (!held) return;
		if (visibleHeight() >= held.height - 1) {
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

	el.addEventListener("pointerdown", onPointerDown, true);
	el.addEventListener("focusin", onFocusIn);
	window.addEventListener("resize", onResize);
	vv?.addEventListener("resize", onResize);
	vv?.addEventListener("scroll", follow);
	return () => {
		el.removeEventListener("pointerdown", onPointerDown, true);
		el.removeEventListener("focusin", onFocusIn);
		window.removeEventListener("resize", onResize);
		vv?.removeEventListener("resize", onResize);
		vv?.removeEventListener("scroll", follow);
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
