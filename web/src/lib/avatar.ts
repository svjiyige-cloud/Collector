// ─── 头像上传（2026-10-28 collector_ed5191da「完善资料弹窗要支持自定义
//     头像」抽出共用）───
// 设置·个人资料（profile-settings.tsx）与首登完善资料弹窗（ProfileSetup.tsx）
// 同一条链路的前半段：选图 → 压缩 ~256px PNG → COS 直传，返回成品 URL；
// 后半段 updateProfile({avatarUrl})（TopBar 账户行/@提及头像/成员名单全端
// 跟随）由调用方按自己的事务接线。失败抛错（failMsg = 压缩失败的文案，
// 调用方按自己的 i18n 分片传；上传/网络错误原样抛，api 错误体走 errText
// 常规解析）。
import { cosUpload } from "@/lib/cos";

/** 头像 CDN 域（COS 桶公有读，桶域即成品 URL 前缀）。 */
export const AVATAR_CDN = "https://image-bed-1315938829.cos.ap-nanjing.myqcloud.com";

/** 压缩并上传头像，返回新的 avatarUrl（失败抛错）。 */
export async function uploadAvatar(uid: string, file: File, failMsg: string): Promise<string> {
	// 压缩到 ~256px——圆头像显示尺寸最大 size-24，源图可能几 MB
	const bmp = await createImageBitmap(file);
	const scale = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(bmp.width * scale);
	canvas.height = Math.round(bmp.height * scale);
	canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
	const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
	if (!blob) throw new Error(failMsg);
	// ⚠️ key 必须扁平两级（app前缀/文件名——worker cos-sign 白名单正则不收
	// avatars/ 子目录路径，collector_16e3a268 实锤「400 invalid key」）；同名
	// 覆盖 = 换头像天然幂等（无孤儿堆积，旧 URL 缓存几秒后自然过期）
	const key = `unified-collector/avatar-${uid}.png`;
	await cosUpload(blob, key);
	return `${AVATAR_CDN}/${key}`;
}
