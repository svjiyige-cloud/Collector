import { useCallback, useRef } from "react";

// ─── 查看弹窗正文滚动手势接管（v2：带惯性，2026-11-14 collector_020f78b8
//     「能滚了但一点都不丝滑」；v4：wheel 分支按引擎分流，见 WHEEL_TAKEOVER）───
// 背景：Chromium 合成器对 fixed 弹窗内滚动区的 hit-test 失效（真机 trace
// did_overscroll_root 全额 unused，见 viewer-dialog 头注释），wheel/touchmove
// 手势派不到弹窗 scroller——只能在 DOM 层手动 scrollTop。v1 的 touchmove 是
// 逐帧位移跟随、**抬手即停**（无惯性），用户实锤「生硬、不丝滑」：原生滚动的
// 手感一半来自抬手后的动量衰减，这里补上。
//
// 口径：
// - move 阶段仍是一比一跟手（不引入延迟/缓动，跟手是第一位）；
// - 用最近几帧的位移/时间算速度（指数平滑，防末帧抖动放大），抬手后按
//   ~0.996^ms 衰减滑行，触到边界（scrollTop 不再变化）立即收手；
// - 再次 touchstart / 弹窗卸载 / prefers-reduced-motion 一律不滑行；
// - 全程 passive 监听（不 preventDefault——root 无溢出时默认动作本就是
//   空操作，键盘滚动与被虚拟滚动的原生滚动条不受影响）。
// 滑行尾段参数（2026-11-16 collector_bc522b4b「滚动停下来感觉内容还在
// 动」）：首版 0.998^ms + STOP_VEL 0.01 的组合让低速尾段拖 1-2 秒——低于
// 1px/帧的亚像素赋值经渲染取整呈「隔帧跳 1px」= 停止后仍在漂的浮抖感。
// 修正对齐原生 fling 量级：衰减调陡到 0.996（中速甩动 ~0.6s 收住），停止
// 阈值提到 0.06 px/ms（≈60px/s，Android 原生同量级）砍掉亚像素尾段；另把
// 每帧位移累积取整（carry 残差），低速段不再交替跳像素。
// ── v3 松手感两刀（2026-11-19 collector_c2173f95「停住的时候不够稳定，
//    停下来后会自动再走一小段距离」）──
// ①停顿判定：v2 的 vel 是「最后一次 touchmove 的平滑速度」，手指按住
//   不动再抬手时它原样残留——停顿前是中速，抬手后照样滑行半屏，正是
//   「已经停了却自己再走一段」。原生滚动（Android OverScroller /
//   Chrome Blink）对「停顿超过 ~100ms 的抬手」一律不 fling：touchend
//   时距最后一次 move 超 HOLD_MS 即清零。
// ②低速不滑行：MIN_FLING 0.05 px/ms 是 50px/s，只有原生阈值的一半多
//   （Android ViewConfiguration MIN_FLING_VELOCITY = 50dp/s，2.75x 屏
//   ≈ 137px/s）——慢速拖动松手也启动滑行，用户感知为「慢慢滚停下后
//   还要走一下」。提到 0.12 px/ms 对齐原生量级：慢滚松手即停，真甩动
//   才滑。
const FRAME_DECAY_PER_MS = 0.996;
const MIN_FLING = 0.12; // px/ms，低于此不算甩动（对齐原生 50dp/s ≈ 0.13px/ms@2.75x）
const STOP_VEL = 0.06;
const HOLD_MS = 120; // 抬手距最后一次 move 超此值 = 停稳了，不 fling（原生同款停顿判定）
const MAX_VEL = 3; // px/ms 上限——末帧抖动/极速甩动不至于甩飞半屏

// ⚠️ wheel 接管仅挂 Chromium 系引擎（2026-11-23 collector_64e6b47f 桌面端
// 弹窗滚动重影根治）：接管本是给 Chromium 合成器 hit-test 失效兜底的（
// tBVHFRFT 真机 trace：手势被派给 root，弹窗 scroller 收不到）——但 WebKit
// （macOS WKWebView / Safari）原生 wheel 滚动本来就通，passive 监听再写
// scrollTop＝**双驱动叠加**：异步滚动线程与主线程抢写同一滚动位置（Playwright
// WebKit 实测每发 deltaY 位移 2×，连发竞态乱序），画面即「重影/来回抖」。
// WebKit 上不挂 wheel，交还原生异步滚动；touch 路径全平台保留（移动端
// hit-test 失效的兜底主路径，Web 上无损）。
const WHEEL_TAKEOVER = /chrome|chromium|edg|android/i.test(navigator.userAgent);

export function takeOverScroll(el: HTMLElement | null, canScroll: () => boolean) {
	if (!el) return () => {};
	const reduce =
		typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
	let lastY: number | null = null;
	let lastT = 0;
	/** 速度（px/ms，正值 = scrollTop 增大方向）。 */
	let vel = 0;
	let raf = 0;
	let prevT = 0;
	// 低速段的亚像素残差（累积取整用）：scrollTop 赋浮点浏览器读回即取整，
	// 0.x px/帧会「这帧动 1px 下帧不动」交替跳——carry 把零头攒到下一帧，
	// 每帧都有整数像素实效位移，尾段视觉连续（collector_bc522b4b）
	let carry = 0;

	const cancelGlide = () => {
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
		prevT = 0;
		carry = 0;
	};

	const glide = (t: number) => {
		raf = 0;
		if (!canScroll()) {
			vel = 0;
			prevT = 0;
			return;
		}
		const dt = prevT ? Math.min(32, t - prevT) : 16;
		prevT = t;
		const before = el.scrollTop;
		const want = vel * dt + carry;
		const step = Math.trunc(want);
		carry = want - step;
		el.scrollTop = before + step;
		// 到边界（设置无效）= 收手，否则会顶着边缘空转
		if (el.scrollTop === before) {
			vel = 0;
			prevT = 0;
			return;
		}
		vel *= Math.pow(FRAME_DECAY_PER_MS, dt);
		if (Math.abs(vel) > STOP_VEL) raf = requestAnimationFrame(glide);
		else prevT = 0;
	};

	const onWheel = (e: WheelEvent) => {
		if (!canScroll()) return;
		cancelGlide();
		el.scrollTop += e.deltaY;
	};

	const onTouchStart = (e: TouchEvent) => {
		cancelGlide();
		vel = 0;
		lastY = e.touches[0]?.clientY ?? null;
		lastT = performance.now();
	};

	const onTouchMove = (e: TouchEvent) => {
		if (lastY == null || !canScroll()) return;
		const y = e.touches[0]?.clientY;
		if (y == null) return;
		const t = performance.now();
		const dt = t - lastT;
		const dy = y - lastY;
		el.scrollTop -= dy;
		// 速度按滚动方向记（手指上滑 = scrollTop 增大），单位 px/ms——末帧
		// 噪声用 0.8/0.2 指数平滑压掉（单帧抖动能瞬间放大成「甩飞」）
		const inst = -dy / Math.max(1, dt);
		// 停顿后恢复移动（触点间隔 > HOLD_MS，中间没有 move 事件）：旧速度
		// 已经过期，直接以本帧速度起算——再按 0.2 平滑会把停顿前的速度
		// 带回来，松手照样滑（collector_c2173f95 的另一半）
		vel =
			dt > HOLD_MS
				? Math.max(-MAX_VEL, Math.min(MAX_VEL, inst))
				: Math.max(-MAX_VEL, Math.min(MAX_VEL, inst * 0.8 + vel * 0.2));
		lastY = y;
		lastT = t;
	};

	const onTouchEnd = () => {
		lastY = null;
		// 停顿判定（collector_c2173f95）：手指停住 ≥HOLD_MS 再抬手 = 停稳了，
		// vel 里残留的是停顿前的旧速度，照常滑行就是「停下来后自动再走一小
		// 段」——清零不 fling（原生滚动同款行为）
		if (performance.now() - lastT > HOLD_MS) vel = 0;
		if (reduce || !canScroll() || Math.abs(vel) < MIN_FLING) {
			vel = 0;
			return;
		}
		prevT = 0;
		raf = requestAnimationFrame(glide);
	};

	if (WHEEL_TAKEOVER) el.addEventListener("wheel", onWheel, { passive: true });
	el.addEventListener("touchstart", onTouchStart, { passive: true });
	el.addEventListener("touchmove", onTouchMove, { passive: true });
	el.addEventListener("touchend", onTouchEnd, { passive: true });
	el.addEventListener("touchcancel", onTouchEnd, { passive: true });
	return () => {
		cancelGlide();
		if (WHEEL_TAKEOVER) el.removeEventListener("wheel", onWheel);
		el.removeEventListener("touchstart", onTouchStart);
		el.removeEventListener("touchmove", onTouchMove);
		el.removeEventListener("touchend", onTouchEnd);
		el.removeEventListener("touchcancel", onTouchEnd);
	};
}

// ── 自建壳弹窗正文滚动的共享 callback ref（2026-11-25 行数守卫触发抽取）──
// SharedPreview / SentPreview 的 bodyRef 此前逐字同款复制（配方源头
// viewer-dialog——它因同 ref 复合 IME 锚定 attachImeDialogAnchor 保持自持
// 版本）。useCallback 定身份：元素 attach 即挂监听 / 卸载即拆，ref 回调跟
// DOM 生命周期走（RFR/StrictMode 双挂载零缝隙），长文弹窗父级 live 重渲
// 不再每遍拆/挂监听。
export function useTakeOverBodyScroll() {
	const teardownRef = useRef<(() => void) | null>(null);
	return useCallback((el: HTMLDivElement | null) => {
		teardownRef.current?.();
		teardownRef.current = null;
		if (el) teardownRef.current = takeOverScroll(el, () => el.scrollHeight > el.clientHeight + 1);
	}, []);
}
