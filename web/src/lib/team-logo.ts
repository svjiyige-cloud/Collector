// ─── 团队 logo 上传（2026-10-29 collector_4278a0d5「允许自定义团队的 logo」）───
//
// 选图 → canvas 压到最长边 LOGO_MAX（展示尺寸 size-5 的 10 倍+，任何端都够
// 清晰）→ 复用 lib/image-upload 的 uploadImage（COS/R2 双目的地同编辑器图）
// → 拿公开 URL 交 platform-teams 的 setTeamLogo 写平台 app 元数据。
//
// 选原图就传原图的问题：手机相册随手选的照片几 MB，logo 展示位只有 20px
// ——白占存储与流量，所以这里就地压缩。svg（矢量）/gif（动图）不经 canvas
// 光栅化，原样上传。
import { uploadImage } from "@/lib/image-upload";

/** logo 最长边像素（缩放目标）。 */
const LOGO_MAX = 256;

/** 图片文件 → 压缩 blob（最长边 ≤ LOGO_MAX；小图不放大）。 */
export async function shrinkImageFile(file: File): Promise<Blob> {
	if (file.type === "image/svg+xml" || file.type === "image/gif") return file;
	const bitmap = await createImageBitmap(file).catch(() => null);
	if (!bitmap) throw new Error("not-an-image");
	const scale = Math.min(1, LOGO_MAX / Math.max(bitmap.width, bitmap.height));
	const w = Math.max(1, Math.round(bitmap.width * scale));
	const h = Math.max(1, Math.round(bitmap.height * scale));
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext("2d");
	if (!ctx) return file; // 环境异常：原样上传播放端兜底
	ctx.drawImage(bitmap, 0, 0, w, h);
	bitmap.close();
	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, "image/png")
	);
	return blob ?? file;
}

/** 上传团队 logo，返回公开 URL（调用方再 setTeamLogo 落库）。 */
export async function uploadTeamLogo(file: File): Promise<string> {
	return uploadImage(await shrinkImageFile(file));
}
