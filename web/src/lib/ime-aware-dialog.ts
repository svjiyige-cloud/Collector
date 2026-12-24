import { useEffect, useRef } from "react";

/**
 * 弹窗键盘感知（2026-10-28 collector_b6789420「成员编辑框软键盘遮挡」）。
 *
 * DialogContent 是 fixed top-1/2 -translate-y-1/2 居中 + max-h 基于 svh
 * ——svh 不随 ime padding 缩（归类浮窗 2026-10-06 实锤同源），键盘弹出时
 * 弹窗仍按全屏高占位，下半截伸进键盘后面，内部滚动怎么滚都在遮挡区
 * （成员管理编辑行「看不到输入框」即此）。visualViewport.height 是唯一
 * 可信可视高（iOS/web 浏览器 overlay 键盘下 innerHeight 不缩、只有 vv 缩；
 * Android ime padding 下两者一致——category-popover 同款口径）。
 *
 * 收缩较基线 >80px = 键盘弹出：inline 覆盖宿主 DialogContent 的 top
 * （可视区中心，两种键盘形态都对齐）与 max-height（可视高 - 余量），
 * 弹窗整体落进键盘上方空间；恢复（距基线 <60px）= 清 inline 回 class
 * 基态并刷新基线（窗口缩放/旋转跟随）。挂在弹窗内容组件内部，closest
 * 找所属 [data-slot="dialog-content"]，卸载还原——作用域只在宿主视图
 * 存活期间，其他弹窗不受影响。
 *
 * onKeyboard 随判定边沿回调（true/false），宿主可做滚动跟随（如把正在
 * 编辑的行滚进安全区）；回调经 ref 转发，可传内联函数。
 */
export function useImeAwareDialog(
	anchorRef: React.RefObject<HTMLElement | null>,
	onKeyboard?: (kb: boolean) => void
): void {
	// 回调经 ref 转发：effect 只挂一次，调用方传内联函数也不丢最新闭包
	const cbRef = useRef(onKeyboard);
	cbRef.current = onKeyboard;

	useEffect(() => {
		const el = anchorRef.current?.closest<HTMLElement>("[data-slot='dialog-content']");
		const vv = window.visualViewport;
		if (!el || !vv) return;
		let fullH = Math.round(vv.height);
		let kb = false;
		const onResize = () => {
			const vh = Math.round(vv.height);
			const now = fullH - vh > 80;
			if (now) {
				// 键盘在：弹窗中心挪到可视区中心（vv.offsetTop = 可视顶在
				// layout 视口的 y；resize 型恒 0，overlay 型页面未滚时也是 0）
				el.style.top = `${Math.round(vv.offsetTop + vh / 2)}px`;
				el.style.maxHeight = `${Math.max(200, vh - 16)}px`;
			} else {
				el.style.top = "";
				el.style.maxHeight = "";
				// 恢复到接近基线 = 键盘收起；基线取历史最大（窗口放大跟随）
				if (vh >= fullH - 60) fullH = Math.max(fullH, vh);
			}
			if (now !== kb) {
				kb = now;
				cbRef.current?.(now);
			}
		};
		// 挂载时键盘可能已在（视图切换输入焦点保持）——先判一次
		onResize();
		vv.addEventListener("resize", onResize);
		return () => {
			vv.removeEventListener("resize", onResize);
			el.style.top = "";
			el.style.maxHeight = "";
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [anchorRef]);
}
