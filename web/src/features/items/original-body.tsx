// ─── 共享条目原文渲染（2026-11-06 从 SharedPreview.tsx 抽出独立单点）───
// SharedPreview（收件预览）/ SentPreview（发件预览）/ ReplySharedButton
// （回复弹窗左栏，2026-11-06 collector_8c679943 单壳双栏改版）三处同源
// ——此前两壳经 SharedPreview export 复用，回复弹窗也要用时与既有
// SharedPreview → openReplyShared 反向依赖成环，抽独立文件归一（旧引用
// 方经 SharedPreview 的 re-export 零改动）。
import { Suspense, lazy } from "react";
import { cn } from "@unified-service/ui/lib/utils";
import { useImageViewer } from "@/components/editor-image-view";
import { MD_IMG_PROPS, collapsePendingImages } from "@/components/md-image";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import type { Item } from "@/lib/realtime";

// 正文 markdown 渲染：lazy 独立 chunk 不进主 bundle（同 ai-note-block 配方；
// fallback 纯文本，chunk 到位后换排版）
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** markdown 排版壳（译文/原文共用；横向代码块允许内滚不出滚动条，同
 *  ai-note-block 的 NoteBody 配方）。SharedCard 的就地展开原文块同用
 *  （2026-10-28 collector_98e32ff0）。SentPreview 复用（export，2026-11-04
 *  collector_5fc4ed32 起两壳同源——此前两份重复定义，改一处漏一处）。
 *  防撑宽三件（2026-11-04 collector_5fc4ed32「预览弹窗不该出现横向滚动条」）：
 *  - break-words（容器级）：无空格长串（裸贴的 URL 等）放不下就断——
 *    overflow-wrap: break-word 只在整词放不进时才硬拆，正常文本不受影响；
 *  - [&_code]:break-all + [&_pre_code]:break-normal：行内 code 任意字符断
 *    （长命令/哈希串），fence code 恢复 normal 保持 whitespace-pre 横向内滚；
 *  - [&_img]:max-w-full：图片不超容器宽。 */
export const MD_CLS =
	"text-[15px] leading-relaxed break-words [&_pre]:overflow-x-auto [&_pre]:whitespace-pre [&_pre]:[scrollbar-width:none] [&_pre::-webkit-scrollbar]:hidden [&_code]:break-all [&_pre_code]:break-normal [&_img]:max-w-full";

/** 原文块（译文下方折叠区/无译文时的主内容）：标题 + 正文。SharedCard 的
 *  原文就地展开区复用（muted 明暗区分同款）；发件侧 SentPreview 也复用
 *  （发送者看自己写的东西——原文即主显内容）；回复弹窗左栏（2026-11-06
 *  collector_8c679943）同源——回复时对照着看「他之前发了什么」。
 *  图片点击放大（2026-10-30 collector_f04c7763「有图片，应该允许点击放大
 *  查看」）：容器委托 useImageViewer（同编辑器三编辑器配方）——收件预览
 *  的译文/原文两条路径、发件侧 SentPreview 与回复弹窗左栏的复用都经过本
 *  组件，一处挂全体受益（img-pending 待同步占位不响应，lightbox 自带）。 */
export function OriginalBody({ item, muted }: { item: Item; muted?: boolean }) {
	const { onContainerClick: onImgClick, viewer } = useImageViewer();
	return (
		<div className={cn(muted && "text-muted-foreground")} onClick={onImgClick}>
			{item.title && <h2 className="mb-3 text-lg leading-snug font-semibold">{item.title}</h2>}
			<Suspense fallback={<MdBodySkeleton />}>
				{/* 内容淡入（UI 一律动画化）：chunk 就绪 mount 即轻落淡入——
				    fallback 骨架→真文的切换不再瞬时替换 */}
				<div className="animate-section-in">
					<Markdown className={MD_CLS} {...MD_IMG_PROPS}>{collapsePendingImages(item.body ?? "")}</Markdown>
				</div>
			</Suspense>
			{viewer}
		</div>
	);
}
