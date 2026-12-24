// ─── 通知级别语义色/图标单点（横幅与通知中心卡片共用；2026-12-22
//     collector_c6d7c49c 级别筛选条起从 components/notice.tsx 拆出——筛选条
//     要与卡片同色同图标，放回 components/notice 会让它与筛选条组件循环
//     import，notice.tsx↔notice-popup.tsx 循环曾致 NoticePopup 运行时
//     undefined，同一个坑不再踩）───
// error 玫红 / warn 琥珀 / info 天蓝——与提醒横幅的 amber 撞色时靠图标与
// 标头区分。rank = 横幅取色序（error 压过 warn 压过 info）。
import { Siren, AlertTriangle, Bell, Info, type LucideIcon } from "lucide-react";
import type { NoticeLevel } from "@/lib/notice";

export const TONE: Record<
	NoticeLevel,
	{ icon: LucideIcon; text: string; rank: number }
> = {
	urgent: { icon: Siren, text: "text-red-600 dark:text-red-400", rank: 3 },
	error: {
		icon: AlertTriangle,
		text: "text-rose-600 dark:text-rose-400",
		rank: 2,
	},
	warn: {
		icon: Bell,
		text: "text-amber-600 dark:text-amber-400",
		rank: 1,
	},
	info: {
		icon: Info,
		text: "text-sky-600 dark:text-sky-400",
		rank: 0,
	},
};
