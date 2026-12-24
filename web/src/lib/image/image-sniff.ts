/**
 * 图片魔数嗅探（2026-11-02 collector_123f441d「图库选图未插入编辑框」）。
 *
 * 背景：Android 系统图片选择器（图集/最近项目）返回的 content:// URI 由
 * WebView 层折算成 File——个别来源（微信等第三方 provider/命名无扩展名）
 * 拿到的 File.type 是**空串**，插入链路的 `type.startsWith("image/")` 守卫
 * 把它静默丢弃（无日志无 toast，用户只看到「点了没反应」）。选图入口本就
 * accept="image/*"，type 缺失不该等于非图片——魔数嗅探兜底认图。
 *
 * 纯函数、无 TipTap 依赖（主包可用）；只在前 32 字节上判断，不读全文件。
 */

/** 各格式魔数（字节序列或带偏移的组合判定）。 */
const ascii = (buf: Uint8Array, from: number, len: number) =>
	String.fromCharCode(...buf.subarray(from, from + len));

/** ftyp brand → MIME（HEIC 系与 AVIF 同为 ISO BMFF 容器，按 brand 区分）。 */
const FTYP_BRAND: Record<string, string> = {
	heic: "image/heic",
	heix: "image/heic",
	hevc: "image/heic",
	heim: "image/heic",
	heis: "image/heic",
	mif1: "image/heic",
	msf1: "image/heic",
	avif: "image/avif",
	avis: "image/avif",
};

/** 嗅探 Blob 是否图片：是则返回规范 MIME，不是返回 null。 */
export async function sniffImageType(blob: Blob): Promise<string | null> {
	if (blob.size < 12) return null;
	let head: Uint8Array;
	try {
		head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
	} catch {
		return null;
	}
	// JPEG：FF D8 FF
	if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
	// PNG：89 50 4E 47 0D 0A 1A 0A
	if (head[0] === 0x89 && ascii(head, 1, 3) === "PNG") return "image/png";
	// GIF87a / GIF89a
	if (ascii(head, 0, 3) === "GIF") return "image/gif";
	// WebP：RIFF…WEBP（brand 在 8..12）
	if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") return "image/webp";
	// BMP：BM
	if (head[0] === 0x42 && head[1] === 0x4d) return "image/bmp";
	// ISO BMFF（HEIC/AVIF）：4..8 == "ftyp"，brand 在 8..12
	if (ascii(head, 4, 4) === "ftyp") return FTYP_BRAND[ascii(head, 8, 4)] ?? null;
	return null;
}

/**
 * 把「type 缺失/非 image/*」的 Blob 修成可插入形态：
 * - type 已是 image/* → 原样返回；
 * - type 缺失但魔数认出是图 → `slice` 重打正确 MIME 返回（新 Blob）；
 * - 都不是 → null（真非图片，调用方丢弃并留痕）。
 */
export async function resolveImageBlob(blob: Blob): Promise<Blob | null> {
	if (blob.type.startsWith("image/")) return blob;
	const sniffed = await sniffImageType(blob);
	if (!sniffed) return null;
	return blob.slice(0, blob.size, sniffed);
}
