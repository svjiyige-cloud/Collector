import { tCurrent } from "@unified-service/i18n";
/**
 * 附件展示纯函数（2026-10-25 collector_3f7a574b，从 cards.ts 拆出——行数守卫）：
 * 编辑器传的非图片文件以 `[文件名](https://…/files/…)` 落在 body 里，卡片要
 * 按「文件名 + 纸夹」呈现（而不是把存储 URL 当普通链接行铺出来），标题也
 * 不该重复文件名。只认 realtime 文件存储路径（/files/）与 COS 公域对象
 * （>CF 单请求上限的大附件直传 COS，见下方 ATTACH_LINK_SRC），网页链接与
 * 图片 markdown（![..](..)）都不算。
 */
import { maskInlineCode, maskQuoted, stripFenceLines } from "@/lib/quick-parse";

/** 附件链接语法（firstAttachment 与标题剥除共用一处口径）。2026-11-14
 *  collector_5d8e5f4d 起 href 另认 img-pending: 形态（附件上传中/发送方
 *  队列标记）——卡片要按「待同步」附件行呈现，点击给提示不崩。
 *  2026-11-16 起再认 COS 公域对象：超过 CF 单请求上限的附件改 COS 预签名
 *  PUT 直传（见 image-upload.uploadBlob），大视频/大压缩包的 href 落在
 *  COS 域名。域名与 lib/cos.ts 的 COS_PUBLIC 同值；为避免卡片渲染链路静态
 *  拉进上传栈（cos.ts → upload-transport → realtime），这里刻意重复常量，
 *  改桶域名必须两处同步。 */
const COS_ORIGIN_SRC = "https?:\\/\\/image-bed-1315938829\\.cos\\.ap-nanjing\\.myqcloud\\.com";
const ATTACH_LINK_SRC =
	`\\[[^\\]\\n]{1,120}\\]\\((?:https?:\\/\\/[^\\s)]+\\/files\\/[^\\s)]+|${COS_ORIGIN_SRC}\\/[^\\s)]+|img-pending:[^)\\s]+)\\)`;

/** 视频文件后缀（2026-11-14 collector_5d8e5f4d「视频文件应该单独渲染」）：
 *  附件存储只走 R2 /files/，但历史/网页链接顺带认——渲染面口径宽一点
 *  无害：视频后缀的链接内嵌缩略播放比文字链体验好。 */
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|avi|mkv)(\?|#|$)/i;

export function isVideoUrl(url: string): boolean {
	return /^https?:\/\//.test(url) && VIDEO_EXT.test(url);
}

/** 首个附件链接：{ 文件名, url, pending?, video? }；引号内/行内 code 内的
 *  不算（引用原文与代码示例，与 tags/URL 提取同口径）。pending = href 是
 *  img-pending 标记（blob 在发送方设备）；video = 视频后缀（卡片给缩略
 *  画面渲染位）。 */
export const firstAttachment = (
  body: string | null | undefined
): { name: string; url: string; pending?: boolean; video?: boolean } | undefined => {
  const b = maskInlineCode(maskQuoted(stripFenceLines(body ?? "")))
    // 图片 markdown 先剥（![alt](url) 里的 [alt](url) 会被下面的链接正则命中）
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  const m = new RegExp(ATTACH_LINK_SRC).exec(b);
  if (!m) return undefined;
  const inner = /^\[([^\]\n]{1,120})\]\((.+)\)$/.exec(m[0]!);
  if (!inner?.[1] || !inner[2]) return undefined;
  const url = inner[2];
  return {
    name: inner[1].trim() || tCurrent("media.attachment"),
    url,
    ...(url.startsWith("img-pending:") ? { pending: true } : {}),
    ...(isVideoUrl(url) ? { video: true } : {}),
  };
};

/** 标题源预处理：剥掉附件链接（文件名归附件行，标题里不重复）。 */
export const stripAttachmentLinks = (body: string | null | undefined): string =>
  (body ?? "").replace(new RegExp(ATTACH_LINK_SRC, "g"), " ");

/** 全部附件链接 href 集合（firstUrl 的排除集，2026-11-14 collector_56721fae）：
 *  附件有专门的纸夹行展示位，markdown 链接壳里的存储 URL 不再当普通链接
 *  被提进链接行/书签头。掩蔽口径与 firstAttachment 一致（引号内/行内 code
 *  内/图片 markdown 后的不算）。 */
export const attachmentUrlsOf = (body: string | null | undefined): Set<string> => {
  const b = maskInlineCode(maskQuoted(stripFenceLines(body ?? "")))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  return new Set(
    [...b.matchAll(new RegExp(ATTACH_LINK_SRC, "g"))]
      .map((m) => /^\[([^\]\n]{1,120})\]\((.+)\)$/.exec(m[0] ?? "")?.[2])
      .filter((u): u is string => !!u)
  );
};

/** 卡片标题源：先剥附件链接再提取；剥空（纯附件条目——文件名是唯一标题
 *  素材）回退原文提取。fallbackTitle = cards.ts 的标题提取实现（展示口径
 *  单一真相，这里只负责附件语义）。 */
export const titleSource = (
  body: string | null | undefined,
  fallbackTitle: (b: string | null | undefined) => string
): string => {
  const raw = body ?? "";
  return fallbackTitle(stripAttachmentLinks(raw)) || fallbackTitle(raw);
};
