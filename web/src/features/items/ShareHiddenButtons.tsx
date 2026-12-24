// ─── 隐藏 / 恢复 / 删除动作钮（2026-10-30 collector_jvgkrkik「别人发来的，不能
//     删除，改成隐藏吧……隐藏起来的默认折叠，之后展开还能恢复」）───
// 收件条目一般卡片的动作区按钮（经 ItemCardSelectable 的 extraActions 槽挂进）：
// - HideSharedButton = 「发给我的」主列表卡上的隐藏钮——把这条消息收进视图
//   底部的「已隐藏」分组（跟账号跨端集合，share-hidden.ts），发送者那边不动；
// - UnhideSharedButton = 「已隐藏」分组卡上的恢复钮——条目立即回原发送者分组；
// - DeleteSharedButton = 「已隐藏」分组卡上的直接删除钮（2026-11-07
//   collector_aa1d0bfc「已隐藏消息那边应该要允许直接删除」）——比恢复再删
//   少一步；走 shareRemoved 集合（与主区预览的删除同一条链路，从一切收件面
//   消失、无恢复入口），destructive 走确认弹窗（SharedPreview 同款）。
// 2026-10-29 collector_1a33666e 的删除钮（Trash2/红警示）随软删除→隐藏语义
// 升级退役：收件侧从来没有删除权，隐藏才是准确动作。
import { memo } from "react";
import { Eye, EyeOff, Trash2 } from "lucide-react";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { useT } from "@/i18n";
import { useHideShared, useRemoveShared, useUnhideShared } from "./share-hidden";

/** 动作钮公共形态（与回复/发给 Agent 钮同槽同形态，静止低调、hover 提亮）。 */
const BTN_CLS =
	"outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground";

function HideSharedButtonImpl({ item }: { item: { id: string } }) {
	const { t } = useT();
	const hide = useHideShared();
	return (
		<button
			type="button"
			aria-label={t("main.sharedHide")}
			title={t("main.sharedHide")}
			onClick={(e) => {
				e.stopPropagation();
				hide(item.id);
			}}
			className={BTN_CLS}
		>
			<EyeOff className="size-3.5" />
		</button>
	);
}

function UnhideSharedButtonImpl({ item }: { item: { id: string } }) {
	const { t } = useT();
	const unhide = useUnhideShared();
	return (
		<button
			type="button"
			aria-label={t("main.sharedUnhide")}
			title={t("main.sharedUnhide")}
			onClick={(e) => {
				e.stopPropagation();
				unhide(item.id);
			}}
			className={BTN_CLS}
		>
			<Eye className="size-3.5" />
		</button>
	);
}

function DeleteSharedButtonImpl({ item }: { item: { id: string } }) {
	const { t } = useT();
	const removeShared = useRemoveShared();
	return (
		<button
			type="button"
			aria-label={t("main.sharedRemove")}
			title={t("main.sharedRemove")}
			onClick={(e) => {
				e.stopPropagation();
				// destructive 走确认弹窗（SharedPreview 删除钮同款文案与口径）
				void confirmDialog({
					title: t("main.sharedRemoveConfirmTitle"),
					description: t("main.sharedRemoveConfirmDesc"),
					confirmText: t("main.sharedRemoveConfirmYes"),
					destructive: true,
				}).then((ok) => {
					if (ok) removeShared(item.id);
				});
			}}
			className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-destructive"
		>
			<Trash2 className="size-3.5" />
		</button>
	);
}

export const HideSharedButton = memo(HideSharedButtonImpl);
export const UnhideSharedButton = memo(UnhideSharedButtonImpl);
export const DeleteSharedButton = memo(DeleteSharedButtonImpl);
