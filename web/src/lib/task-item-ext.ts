import { tCurrent } from "@unified-service/i18n";
/** 待办项复制按钮（2026-10-18 用户需求「编辑弹窗待办条目右侧也加上复制
 *  按钮」）：包装 TaskItem 默认 NodeView 往 li 末尾追加按钮——勾选/update
 *  等逻辑全走默认实现（升级 tiptap 不漂移），这里只加按钮。命令式 DOM
 *  （React 组件进不了 NodeView），交互对齐 CopyButton/卡片单条复制：
 *  Copy⇄绿 Check 1.2s 就地反馈。样式在 task-editor.css（hover 浮现/触屏
 *  常显）。取文本读 contentDOM（闭包 node 是创建时的快照，编辑后是旧的）。 */
import { TaskItem } from "@tiptap/extension-list";
import type { ViewMutationRecord } from "@tiptap/pm/view";
import { isTouch } from "@/lib/platform";
import { toast } from "sonner";

// lucide Copy/Check 的 path（描边跟随 currentColor，颜色/尺寸由 CSS 出）
const COPY_ICON =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK_ICON =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

export const TaskItemCopy = TaskItem.extend({
	// hover 显示门控（2026-10-18 用户需求「输入过程中不要显示，只有开始
	// 移动鼠标的时候才启动 hover 显示」）：CSS :hover 在鼠标静止悬停时也
	// 常亮——打字位置恰在行上会一直亮着干扰。编辑器根挂 mouselive class
	// 做开关：mousemove 加（动才触发）、键盘输入删（输入优先）；CSS 的
	// hover 规则以 .ProseMirror.mouse-live 前缀门控（task-editor.css）。
	// 每编辑器实例挂一次；DOM 销毁监听随收，不手工拆
	onCreate() {
		const dom = this.editor.view.dom;
		dom.addEventListener("mousemove", () => dom.classList.add("mouse-live"));
		// keydown + input 双路：IME 合成输入不总走 keydown 的可打印分支
		const stop = () => dom.classList.remove("mouse-live");
		dom.addEventListener("keydown", stop);
		dom.addEventListener("input", stop);
	},
	addNodeView() {
		// 直接链式调用保住 this（解构后调用 TS 判 this=void）；parent 返回
		// 的 renderer 是 (props) => NodeView 工厂
		// 双 !：parent 非空（有默认实现）且其返回 renderer 非空
		const factory = this.parent!()!;
		return (props) => {
			const view = factory(props);
			const btn = document.createElement("button");
			let timer: number | undefined;
			btn.type = "button";
			btn.className = "task-copy";
			btn.title = tCurrent("ui.copyTask");
			btn.contentEditable = "false";
			btn.innerHTML = COPY_ICON;
			// 同默认 checkbox 的处理：mousedown 阻止编辑器抢焦点/选区
			btn.addEventListener("mousedown", (e) => e.preventDefault());
			btn.addEventListener("click", () => {
				const text = view.contentDOM?.textContent ?? "";
				if (!text.trim()) return;
				navigator.clipboard
					?.writeText(text)
					.then(() => {
						btn.innerHTML = CHECK_ICON;
						btn.classList.add("copied");
						window.clearTimeout(timer);
						timer = window.setTimeout(() => {
							btn.innerHTML = COPY_ICON;
							btn.classList.remove("copied");
						}, 1200);
					})
					.catch(() => toast.error(tCurrent("actions.copyFail")));
			});
			// 移动端编辑器不要复制按钮（2026-10-18 用户定案）——触屏不挂载
			//（卡片的单条复制照常，那条路径有触屏常显逻辑，这里仅指针端）；
			// 未挂载时 ignoreMutation 的 btn.contains 恒 false，安全
			if (!isTouch) view.dom.append(btn);
			// 空待办不出按钮（2026-10-18 用户实锤「往下新增一行空待办，下边还
			// 是出现了复制按钮」）：按可见字符判定，初始与每次 update 同步——
			// 空行 Enter 拆项即建（初始隐藏），输入首字符显示、删空再隐藏
			const syncBtn = (n: typeof props.node) => {
				btn.style.display = n.textContent.trim() ? "" : "none";
			};
			syncBtn(props.node);
			return {
				...view,
				update: (updatedNode, decorations, innerDecorations) => {
					const ok = view.update?.(updatedNode, decorations, innerDecorations) ?? false;
					if (ok) syncBtn(updatedNode);
					return ok;
				},
				// 按钮自身的 DOM 变更（图标替换）不进 ProseMirror 的变更处理
				ignoreMutation: (m: ViewMutationRecord) =>
					btn.contains(m.target as Node) || view.ignoreMutation?.(m) || false,
				destroy: () => {
					window.clearTimeout(timer);
					view.destroy?.();
				},
			};
		};
	},
});
