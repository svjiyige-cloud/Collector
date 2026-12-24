// ─── 会话内条目切换器（2026-11-11 collector_bbd8103d「如果有多个回复的话，
//     某个条目的预览弹窗底部中间就可以显示左右切换按钮，方便切换到其他
//     回复条目」）───
// 发给我的（SharedPreview）/已发送（SentPreview）两个只读预览共用：同一段
// 对话里本侧可见的多条消息间 ‹ n/N › 逐条切换。Main 从可见池算好本侧 id
// 序列（时间升序）喂入，切换回调换预览条目 id——弹窗内容 live 跟随（已读
// 回执/译文态按 item.id 各自重置）。单条（无可切换）或当前条不在序列内
// （本侧视角之外）不渲染。
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { useT } from "@/i18n";

export function ThreadNav({
	ids,
	currentId,
	onNav,
}: {
	/** 本侧可见的同线程条目 id（时间升序，Main 算好喂入）。 */
	ids: string[];
	/** 当前预览条目 id。 */
	currentId: string;
	/** 切换到指定条目（换预览 id，弹窗不关）。 */
	onNav: (id: string) => void;
}) {
	const { t } = useT();
	const idx = ids.indexOf(currentId);
	if (ids.length < 2 || idx < 0) return null;
	const prev = idx > 0 ? ids[idx - 1] : undefined;
	const next = idx < ids.length - 1 ? ids[idx + 1] : undefined;
	return (
		<div className="flex items-center gap-0.5">
			<Button
				variant="ghost"
				size="icon-sm"
				disabled={!prev}
				aria-label={t("main.thread.prev")}
				title={t("main.thread.prev")}
				onClick={() => prev && onNav(prev)}
				className="text-muted-foreground"
			>
				<ChevronLeft className="size-4" />
			</Button>
			{/* n/N 位置指示（tabular 对齐防数字跳动） */}
			<span className="min-w-8 text-center text-[11px] tabular-nums text-muted-foreground/80">
				{idx + 1}/{ids.length}
			</span>
			<Button
				variant="ghost"
				size="icon-sm"
				disabled={!next}
				aria-label={t("main.thread.next")}
				title={t("main.thread.next")}
				onClick={() => next && onNav(next)}
				className="text-muted-foreground"
			>
				<ChevronRight className="size-4" />
			</Button>
		</div>
	);
}
