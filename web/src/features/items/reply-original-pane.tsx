// ─── 回复左栏·被回复原文预览（ReplySharedButton 拆分，2026-11-28 行数守卫；
//     逻辑零变化——同 reply-send.ts 拆分先例）───
// 弹窗左栏整体随迁：译文态（revTr/trState）、showOriginal 折叠态、
// ensureSharedTranslation 兜底触发、collector:share-tr 事件刷新——这些状态
// 与 effect 只服务左栏，搬出后与 ReplySharedDialog 解耦。撤回/删除时宿主
// 随数据关弹窗的口径仍在 ReplySharedButton（行级权限把行拿走 → 宿主
// targetId 置空），本组件只管展示，item 由弹窗 live 现查后传入。
// 2026-11-30 collector_20b37b39 短消息上下分列：新增 stacked 形态参 +
// onMainHeight 高度上报——宿主按主显内容实测高度决定上下分列/左右双栏，
// 本组件只报数不定型。
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { useMdLinkGuard } from "@/components/md-link-guard";
import type { Item } from "@/lib/realtime";
import { currentLang, translationDiffers } from "./share";
import {
	ensureSharedTranslation,
	sharedTranslationOf,
	translationStateOf,
} from "./share-translate";
import { langMatchesContent } from "./share-lang";
import { contentOf } from "./trivial-edit";
import { OriginalBody, MD_CLS } from "./original-body";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import { MD_IMG_PROPS, collapsePendingImages, resolvePendingFromBody } from "@/components/md-image";

// 译文 markdown 渲染（SharedPreview 同款 lazy chunk——回复左栏只在有译文
// 时才拉；原文块 OriginalBody 本体同款 lazy，无额外成本）
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** 回复弹窗左栏：被回复条目只读预览（muted 底色区分「被回复的」）——
 *  **译文主显 + 原文折叠**（2026-11-09 collector_3ec3309f「回复的时候要用
 *  译文啊！不然我怎么看得懂」：外文消息看不懂原文，回复语境主显我的语言
 *  译文；同语言消息译文分支天然不进——translationDiffers 假译文拦截，
 *  原文照旧直显）；合并口径/事件刷新/兜底触发全套与 SharedPreview 同款，
 *  翻译在弹窗打开期间完成也即时切换。
 *  stacked（2026-11-30 collector_20b37b39）：sm+ 仍走上下分列（短消息，
 *  宿主判定）——下侧分隔线 + 限高内滚兜底；缺省 false = sm+ 左右双栏
 *  （右分隔线 + grid 行钳制）。窄屏（<sm）恒上下堆叠，不受此参影响。
 *  onMainHeight：主显内容（译文/原文，**不含**折叠原文区）实测高度持续
 *  上报——ResizeObserver 观察，图片 late-load、译文到达后的高度变化也
 *  如实上报，宿主拿它定形态。 */
export function ReplyOriginalPane({
	item,
	stacked,
	onMainHeight,
}: {
	item: Item;
	stacked?: boolean;
	onMainHeight?: (px: number) => void;
}) {
	const { t } = useT();
	const mdLink = useMdLinkGuard();
	const [revTr, setRevTr] = useState(() => sharedTranslationOf(item));
	const [trState, setTrState] = useState(() => translationStateOf(item));
	const [showOriginal, setShowOriginal] = useState(false);
	const itemRef = useRef(item);
	itemRef.current = item;
	useEffect(() => {
		setRevTr(sharedTranslationOf(item));
		setTrState(translationStateOf(item));
		// retryFail 同 SharedPreview（打开 = 显式消费时刻，失败类 skip 的盲区
		// 当场重试——collector_d62555bc）
		void ensureSharedTranslation(item, { retryFail: true });
	}, [item.id]);
	useEffect(() => {
		const h = (e: Event) => {
			const d = (e as CustomEvent<{ id?: string }>).detail;
			if (d?.id !== item.id) return;
			const cur = itemRef.current;
			setRevTr(sharedTranslationOf(cur));
			setTrState(translationStateOf(cur));
		};
		window.addEventListener("collector:share-tr", h);
		return () => window.removeEventListener("collector:share-tr", h);
	}, [item.id]);
	// 主显内容高度上报（collector_20b37b39 宿主定形态用）：ResizeObserver
	// 持续观察 + 挂载即报一次（Markdown chunk 空闲预取在位时首报即真高，
	// 首回调先于首帧绘制——宿主 paint 前定型无感）。onMainHeight 宿主
	// useCallback 稳定引用，effect 只挂一次
	const mainRef = useRef<HTMLDivElement | null>(null);
	useEffect(() => {
		const el = mainRef.current;
		if (!el || !onMainHeight) return;
		onMainHeight(el.scrollHeight);
		const ro = new ResizeObserver(() => onMainHeight(el.scrollHeight));
		ro.observe(el);
		return () => ro.disconnect();
	}, [onMainHeight]);
	const trMain = !!revTr && translationDiffers(item, revTr);
	return (
		<div
			onClick={mdLink}
			className={cn(
				"thin-sb max-h-[32svh] shrink-0 overflow-y-auto overflow-x-clip border-b border-border/60 bg-muted/30 px-4 py-3",
				stacked
					? // 上下分列（sm+ 短消息 / 窄屏基线）：下侧分隔线保留 + 限高兜底
						"sm:max-h-[40svh]"
					: // 左右双栏（sm+ 长消息）：右分隔线，高度交宿主 grid 行钳制
						"sm:max-h-none sm:min-h-0 sm:border-b-0 sm:border-r"
			)}
		>
			{/* 主显内容（上报高度口径）：译文或原文二选一，**不含**下方折叠
			    原文区——展开原文是用户主动行为，不该反过来翻转弹窗形态。
			    内容直接显示（2026-11-07 collector_42fe00f4「『他发来的这条』
			    头部就不要显示了……然后发来的内容直接显示」——发送者与
			    时间已在标题行，这里不再重复一层头部） */}
			<div ref={mainRef}>
				{trMain ? (
					<Suspense fallback={<MdBodySkeleton />}>
						<div className="animate-section-in">
							{/* 译文快照 marker 桥接（2026-12-05 collector_9b8ed218「回复弹窗
							    图片一直在 shimmer」）：翻译在发送时快照正文，发送方图上传回填
							    只改 body 字段——译文 text 里的 img-pending: 永无人认领，回复
							    左栏此前直渲 marker = 走「探测云端」链路（预览弹窗刚加载过的图
							    又要再等一轮探测，网络差时占位/骨架无限挂）。与 SharedPreview/
							    SentPreview 同款：原 body 里有同 uuid URL 就地替换，纯渲染不
							    写库；替换出的 URL 与预览弹窗同串，immutable 缓存直接命中。 */}
							<Markdown className={MD_CLS} {...MD_IMG_PROPS}>{collapsePendingImages(resolvePendingFromBody(revTr!.text, item.body))}</Markdown>
						</div>
					</Suspense>
				) : (
					<>
						<OriginalBody item={item} />
						{!langMatchesContent(currentLang(), contentOf(item)) &&
							(trState === "pending" || trState === "none") && (
								<div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
									<Loader2 className="size-3.5 animate-spin" />
									{t("main.preview.translating")}
								</div>
							)}
					</>
				)}
			</div>
			{/* 原文折叠区（SharedPreview 同款形态，仅译文主显时存在）：默认
			    收起、grid-rows 0fr↔1fr 高度过渡 + 常挂载（lazy chunk 弹窗
			    打开即预热，首次展开无二跳）、不带分隔线 */}
			{trMain && (
				<div className="mt-3">
					<button
						type="button"
						onClick={() => setShowOriginal((v) => !v)}
						className="flex w-full items-center justify-center gap-1.5 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
					>
						{showOriginal
							? t("main.preview.hideOriginal")
							: t("main.preview.showOriginal")}
						<ChevronDown
							className={cn(
								"size-3.5 transition-transform",
								showOriginal && "rotate-180"
							)}
						/>
					</button>
					<div
						className={cn(
							"grid transition-[grid-template-rows,opacity] duration-300 ease-out",
							showOriginal
								? "[grid-template-rows:1fr] opacity-100"
								: "opacity-0 [grid-template-rows:0fr]"
						)}
					>
						<div className="min-h-0 overflow-hidden">
							<div className="pb-2">
								<OriginalBody item={item} muted />
							</div>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
