/**
 * 待同步附件/链接 chip（md-link 与 item-card 附件行共用的渲染件）：
 * 本端上传队列正在传（或刚失败）时把静态「待同步」升级成进度/失败态
 * （2026-11-15 collector_9ba4020f「大文件上传要能看到进度」），无进度
 * （收件端 marker / 未在传）回落调用方给的默认文案。
 */
import { uploadPercent, useUploadProgress } from "@/lib/upload-progress";
import { pendingDeadReason } from "@/lib/image-outbox";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";

export function UploadChip({
	marker,
	fallbackTag,
	className,
}: {
	/** img-pending:<id> 完整 marker（href/url 原文）。 */
	marker: string;
	/** 无进度时的默认文案（既有「待同步」）。 */
	fallbackTag: string;
	className?: string;
}) {
	const { t } = useT();
	const id = marker.startsWith("img-pending:") ? marker.slice("img-pending:".length) : marker;
	const up = useUploadProgress(id);
	// 重启后进度表为空，但队列里的判死标记还在（渲染层兜底，见 image-outbox）
	const dead = up?.phase === "error" ? up.reason : pendingDeadReason(id);
	const p = uploadPercent(up);
	const text =
		dead === "blob-missing"
			? t("main.attach.lostTag")
			: dead === "too-large"
				? t("main.attach.tooLargeTag")
				: up?.phase === "error"
					? t("main.attach.retryTag")
					: p != null
						? t("main.attach.uploading", { p })
						: fallbackTag;
	return (
		<span className={cn("shrink-0 rounded bg-muted px-1 py-px text-[10px]", className)}>
			{text}
		</span>
	);
}
