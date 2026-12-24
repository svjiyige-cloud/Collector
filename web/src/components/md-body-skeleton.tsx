/** md 正文加载态（2026-11-01 collector_0b029a86「首次打开弹窗加载 md 有
 *  漂移感，加一个加载态」）：此前各 md 查看面的 Suspense fallback 直接渲染
 *  **纯文本正文**，lazy 的 Markdown chunk 到位后切 md 排版——颜色/间距/
 *  链接观感全变 + 弹窗高度（适应内容形态）跳变，正是「漂移感」的来源。
 *  换成骨架行（MdEditorSkeleton 缩小版：灰条 animate-pulse），「灰条变真文」
 *  是明确的加载完成心智；配合内容侧 animate-section-in 淡入把切换摊成浮现。
 *  chunk 已在 use-main-boot 空闲预取——多数情况首开弹窗即时渲染，本骨架
 *  一闪而过甚至不出现（冷启动极早点击才可见）。消费面：SharedPreview 的
 *  OriginalBody / SentPreview 译文 / viewer-dialog 的 ViewerBody（通知类）
 *  / ai-note-block（AI 备注）——全部 md 弹窗族共用。 */
export function MdBodySkeleton() {
	return (
		<div className="flex flex-col gap-2 py-1" aria-busy="true">
			<div className="h-3.5 w-full animate-pulse rounded bg-muted" />
			<div className="h-3.5 w-5/6 animate-pulse rounded bg-muted" />
			<div className="h-3.5 w-3/5 animate-pulse rounded bg-muted" />
		</div>
	);
}
