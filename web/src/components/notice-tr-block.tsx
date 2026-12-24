// ─── 通知外文块的译文行（2026-12-24 collector_7dbeeac2「英文我咋看？还是要翻
//     译成中文啊！」）───
// md 正文里 `![](notice-tr:…)` 载体的渲染件（MdImg 分流过来；插入与查表在
// features/notice/notice-lang.ts）。译文是纯文本（不过 markdown——模型回执里
// 即使带链接 / 代码标记也只当文字显示），前缀语言图标 + 无障碍名称点明这是
// 机器译文。pending = 翻译中占位：原文照常可读，下方一行「正在翻译…」。
import { Languages, Loader2 } from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";

export function NoticeTrBlock({ text, pending = false }: { text?: string; pending?: boolean }) {
	const { t } = useT();
	return (
		<span
			className={cn("notice-tr animate-section-in", pending && "notice-tr-pending")}
			data-notice-tr={pending ? "pending" : "ok"}
			role="note"
			aria-label={t("main.noticeTr.label")}
		>
			{pending ? (
				<Loader2 className="notice-tr-icon animate-spin" aria-hidden />
			) : (
				<Languages className="notice-tr-icon" aria-hidden />
			)}
			{pending ? t("main.preview.translating") : text}
		</span>
	);
}
