// ─── @发送自动翻译·译文块（2026-10-25 collector_fe1550ab 团队多语言）───
// 发给我的条目若带 metadata.translations[myUid]（发送方按我的常用语言后台
// 生成，share.ts translateForRecipient），在 Editor 收件只读态展示双语。
// v1 纯文本渲染（译文保留 markdown 结构，md 化后置——先保证可读）。
import { Languages } from "lucide-react";
import type { Item } from "@/lib/realtime";
import { useT } from "@/i18n";
import { myTranslationOf, translationDiffers } from "@/features/items/share";

const LANG_LABEL: Record<string, string> = { en: "English", zh: "中文" };

export function TranslationBlock({ item }: { item: Item }) {
	const { t } = useT();
	// 读法共用（2026-10-25 collector_572a5f7d 起收口 share.ts 的
	// myTranslationOf——与 SharedPreview 全屏预览同一口径）
	const mine = myTranslationOf(item);
	// 假译文（译文≈原文，语言一致）整块不渲染（collector_02a6f664）——
	// 内容一样还顶着「译文」标签是纯噪音
	if (!mine || !translationDiffers(item, mine)) return null;
	return (
		<div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
			<div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-primary">
				<Languages className="size-3.5" />
				{t("ed.translation.title")}
				{mine.lang ? ` · ${LANG_LABEL[mine.lang] ?? mine.lang}` : ""}
				<span className="font-normal text-muted-foreground">{t("ed.translation.note")}</span>
			</div>
			<p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
				{mine.text}
			</p>
		</div>
	);
}
