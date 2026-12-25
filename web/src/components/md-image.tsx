// ─── md 正文图片渲染件（2026-11-07 collector_d0a09e4f「发送给我的消息里
//     边的图片怎么没在预览弹窗显示？」）───
// vendor Markdown 默认裸 <img src>（原始 URL 直连）：预览弹窗族（SharedPreview
// 译文/原文、SentPreview、回复弹窗左栏、线程弹窗）里正文图片在「设置即端点
// ＝中转」的环境下直连 CF 域不可达 → 0 高不可见；img-pending: 标记（发送方
// 本地上传队列）在收件端更无从解析。本组件注入 Markdown 的 img 覆盖：
// - 远程 URL 过 relayUrl（中转免梯，与卡片首图/编辑器/lightbox 同口径）；
//   blob:/data: 本地形态原样。
// - data-src = 原始 URL（数据层真相）：点图放大（useImageViewer 委托）、右键
//   菜单取图都按原始 src 走——中转 IP 地址不外流（card-image 同款注释）。
// - img-pending: 优先使用已回填地址或本地原图，均未找到时才显示待同步占位。
//
// ⚠️ 加载零跳动（2026-11-08 collector_33d4316d「移动端看发给我的消息，有时候
// 抖一下，好像有什么东西在渲染」）：裸 <img> 未加载时高度 0，图片到位瞬间
// 正文撑高——预览弹窗是垂直居中的自适应高度，高度一变整个弹窗上跳半个增量
// （实测 477KB 图在 Fast 3G 下弹窗 top 直跳 84px）。改法两层：
// - 有尺寸缓存（image-size-cache，卡片首图/上次预览已量过）→ 占位盒按真实
//   比例 + min(100%, 自然宽) 撑住，加载完成**零位移**（与 NetworkImage 同源
//   口径；预览前先看过卡片的场景全部命中）。
// - 无缓存 → 按常见截图比例 16:9 估一个占位（大多数消息图是横版截图），
//   残余位移从「整张图高度」降到「估计误差」；加载完成把真实尺寸写进缓存，
//   同设备之后同图零跳动。
// 加载期灰底扫光骨架 + 200ms 淡入（不逐步显现，同 NetworkImage 纪律）。
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@unified-service/ui/lib/utils";
import { cachedImgSize, rememberImgSize } from "@/lib/image-size-cache";
import { relayUrl } from "@/lib/relay";
import { mirrorFileUrl } from "@/lib/file-mirror";
import { uploadPercent, useUploadProgress } from "@/lib/upload-progress";
import { isPendingQueued, pendingDeadReason, pendingObjectUrl, wakeImageOutbox } from "@/lib/image-outbox";
import {
	autoProbePending,
	probeSkipReason,
	retryPendingImage,
	toastRetryOutcome,
} from "@/lib/image/pending-retry";
import { lookupBackfill } from "@/lib/image-backfill";
import { useT } from "@/i18n";
import { LightboxImage } from "@/components/editor-image-view";
import { MdLink } from "@/components/md-link";
import { NoticeTrBlock } from "@/components/notice-tr-block";
import { trCarrierOf } from "@/features/notice/notice-lang";

/** 远程 URL 走中转（blob:/data: 是本地一次性地址，原样）。缓存 key 与卡片
 *  首图同口径（image-size-cache 记的是渲染 src）。 */
function displayUrlOf(src: string): string {
	return src.startsWith("blob:") || src.startsWith("data:") ? src : relayUrl(src);
}

/** markdown 图片渲染件（挂 vendor Markdown 的 img prop；props 形状 =
 *  react-markdown img）。`notice-tr:` 载体不是图片——通知外文块的译文 /
 *  翻译中占位（2026-12-24 collector_7dbeeac2），分流到 NoticeTrBlock。包装层
 *  不挂 hook：图片本体的 hook 一个不多跑。 */
export function MdImg(props: { src?: string; alt?: string; title?: string }) {
	const tr = trCarrierOf(props.src);
	if (tr) return <NoticeTrBlock text={tr.text} pending={tr.pending} />;
	const key = props.src?.startsWith("img-pending:") ? props.src : undefined;
	return <MdImgInner key={key} {...props} />;
}

function MdImgInner({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
	const { t } = useT();
	// 批量占位（collapsePendingImages 折叠产物）：N 张未上传图合成一行提示
	const batch = src ? /^img-pending-batch:(\d+)$/.exec(src) : null;
	const pending = !!src && (src.startsWith("img-pending:") || !!batch);
	// 本端上传队列正在传这张图（outbox 重传；收件端 marker 无进度——key
	// 不在进度表自然回落到静态「待同步」文案）：占位块直接给进度/失败态
	// （collector_9ba4020f 上传进度可见）
	const pid = pending && !batch && src ? src.slice("img-pending:".length) : null;
	const up = useUploadProgress(pid);
	const upPct = uploadPercent(up);
	const [retryBusy, setRetryBusy] = useState(false);
	// 回填映射已知的 URL（2026-12-03 collector_988a0e58「提示已在云端了也
	// 还是占位」）：初值查 backfill-map（别端探测过 / 竞态翻回的存量），手动
	// 重试 healed 时 set——**当场按正常图渲染**，不等 body 回填 + live 推送
	// （那是异步链，秒级时序差里用户看到的就是「已修复却仍占位」）
	const [healed, setHealed] = useState<string | null>(() =>
		pid ? lookupBackfill(pid) : null
	);
	// 与卡片共用本地原图。临时地址仅用于显示，不能当作已上传的地址回填。
	// 按 marker 分开实例，切换图片时旧的异步结果不能落到下一张图上。
	const [local, setLocal] = useState<string | null>();
	const [autoProbing, setAutoProbing] = useState(false);
	useEffect(() => {
		if (!pid || healed) return;
		let alive = true;
		void pendingObjectUrl(pid).catch(() => null).then(async (url) => {
			if (!alive) return;
			setLocal(url);
			if (url) {
				if (!isPendingQueued(pid)) wakeImageOutbox();
				return;
			}
			if (probeSkipReason(pid)) return;
			setAutoProbing(true);
			const remote = await autoProbePending(pid);
			if (alive) {
				if (remote) setHealed(remote);
				setAutoProbing(false);
			}
		});
		return () => { alive = false; };
	}, [pid, healed]);
	const pend = pending && !healed && !local;
	const effSrc = healed || local || src;
	// 死链兜底（2026-11-14 collector_5d8e5f4d）：blob: 是本地一次性地址，
	// 重开/召回必失效（保存物化漏网的存量形态）——渲染成「已失效」占位，
	// 不进 lightbox（点开放大只会看到裂图报错）
	const dead = !!src && src.startsWith("blob:");
	// 双区回退（2026-11-15 阶段 B）：主 URL 失败换镜像再试一次（display
	// 变化触发现有换图重置 effect——loaded/failed 归零重走占位，零额外状态）
	const mirror = effSrc ? mirrorFileUrl(effSrc) : null;
	const [mirrorTried, setMirrorTried] = useState(false);
	useEffect(() => {
		setMirrorTried(false);
	}, [effSrc]);
	const display =
		effSrc && !pend && !dead
			? displayUrlOf(mirrorTried && mirror ? mirror : effSrc)
			: "";
	const [loaded, setLoaded] = useState(false);
	const [failed, setFailed] = useState(false);
	// WebKit 懒加载停摆保险（2026-12-05 collector_9b8ed218「回复弹窗图片一直在
	// shimmer，加载不出来」）：loading=lazy 的求值在「嵌套滚动容器 + 弹窗开场
	// 动画/形态翻转重排」的组合下，WebKit 可能一次不中后就不再重估（无 scroll/
	// resize 触发不重算 intersection）——img 永不开始加载，shimmer 无限挂。idle
	// 停留 4s 即换 key 强制重挂为 eager（重挂用户不可见：加载完成前 img 本就
	// opacity-0 铺在占位盒里；正常路径加载先到、定时器随 loaded 卸掉零扰动）。
	const [forceEager, setForceEager] = useState(false);
	useEffect(() => {
		if (forceEager || loaded || failed || !display) return;
		const t = window.setTimeout(() => setForceEager(true), 4_000);
		return () => window.clearTimeout(t);
	}, [forceEager, loaded, failed, display]);
	// 尺寸缓存同步读（首帧就撑住占位；无缓存 = null 走 16:9 估计）
	const [size, setSize] = useState<[number, number] | null>(() =>
		display ? (cachedImgSize(display) ?? null) : null
	);
	// 同实例换图（共享条目 live 更新、md 重渲染复用 img 节点）：状态归零重走
	// 占位流程——否则 loaded 仍为 true 时新图直接裸加载，撑高正文又抖一次
	const prevDisplay = useRef(display);
	useEffect(() => {
		if (prevDisplay.current === display) return;
		prevDisplay.current = display;
		setLoaded(false);
		setFailed(false);
		setSize(display ? (cachedImgSize(display) ?? null) : null);
	}, [display]);
	if (!src) return null;
	if (batch) {
		return (
			<div className="my-1.5 flex h-11 w-full items-center justify-center rounded-md border border-dashed border-muted-foreground/40 bg-muted/60 text-xs text-muted-foreground">
				{t("main.preview.imgPendingN", { n: Number(batch[1]) })}
			</div>
		);
	}
	if (pend && local === undefined) {
		return <span className="img-shimmer my-1.5 block aspect-video max-h-96 w-full rounded-md" />;
	}
	if (pend) {
		// 手动重试（2026-11-19 collector_b49c6573「没传成功一点指示都没有？也
		// 不支持手动重传？」）：占位块本身即重试入口——本机队列在传/失败 →
		// 唤醒立即重传；非本机 marker（blob 在原设备）→ 探对象存储，文件已在
		// 云端（上传成功但回填卡壳的存量形态）就地修复 body，不在就给诚实
		// 文案。探测期间置 busy 防连点（最长 ~10s 候选×超时）。healed 当场
		// setHealed 换正常图渲染（collector_988a0e58——body 回填是异步链，
		// 眼前的占位不能等它）。
		const deadReason = pid ? pendingDeadReason(pid) : undefined;
		return (
			<button
				type="button"
				disabled={retryBusy}
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					if (!pid) return;
					setRetryBusy(true);
					void retryPendingImage(pid)
						.then((r) => {
							if (r.outcome === "healed" && r.url) setHealed(r.url);
							toastRetryOutcome(t, r);
						})
						.finally(() => setRetryBusy(false));
				}}
				title={t("main.preview.imgRetryTap")}
				className={cn(
					"my-1.5 flex h-20 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-muted-foreground/40 bg-muted/60 text-xs text-muted-foreground transition-colors",
					"hover:bg-muted active:scale-[0.99]"
				)}
			>
				{up?.phase === "error" ? (
					t("main.preview.imgRetrySoon")
				) : upPct != null ? (
					<span className="flex w-full max-w-56 flex-col items-center gap-1.5 px-4">
						<span>{t("main.preview.imgUploading", { p: upPct })}</span>
						<span className="h-1 w-full overflow-hidden rounded-full bg-muted-foreground/20">
							<span
								className="block h-full rounded-full bg-primary transition-[width] duration-150"
								style={{ width: `${upPct}%` }}
							/>
						</span>
					</span>
				) : deadReason ? (
					t("main.preview.imgDeadLocal")
				) : (
					t("main.preview.imgPending")
				)}
				<span className="text-[10px] opacity-70">
					{retryBusy || autoProbing
						? t("main.preview.imgProbing")
						: t("main.preview.imgRetryTap")}
				</span>
			</button>
		);
	}
	if (dead) {
		return (
			<div
				className="my-1.5 flex h-14 w-full items-center justify-center rounded-md border border-dashed border-muted-foreground/30 bg-muted/40 text-xs text-muted-foreground/80"
				title={src}
			>
				{t("main.attach.deadImg")}
			</div>
		);
	}
	const idle = !loaded && !failed;
	return (
		// 占位盒（inline 语义的 span 显式 block：md 图片本就是块级摆放；不引入
		// div 以降低「块级元素进 p」的判别噪声）。加载完成即撤掉尺寸约束，交给
		// img 自然尺寸 + max-h/max-w 约束。
		<span
			className={cn(
				"relative my-1.5 block max-w-full overflow-hidden rounded-md",
				idle && "img-shimmer"
			)}
			style={
				idle
					? {
							width: size ? `min(100%, ${size[0]}px)` : "100%",
							aspectRatio: size ? `${size[0]} / ${size[1]}` : "16 / 9",
							maxHeight: "24rem",
						}
					: undefined
			}
		>
			{local && upPct != null && (
				<span className="absolute right-2 bottom-2 z-10 rounded-md bg-black/60 px-2 py-1 text-xs text-white">
					{t("main.preview.imgUploading", { p: upPct })}
				</span>
			)}
			{local && up?.phase === "error" && (
				<button type="button" onClick={wakeImageOutbox}
					className="absolute right-2 bottom-2 z-10 rounded-md bg-black/60 px-2 py-1 text-xs text-white hover:bg-black/80">
					{t("main.preview.imgPendingLocal")}
				</button>
			)}
			{!failed && (
				<img
					// key 随 forceEager 翻转 → 强制重挂（懒加载停摆保险，见上）：
					// 换 loading 属性不重触发已插入的 img，重挂才会真开载
					key={forceEager ? "eager" : "lazy"}
					loading={forceEager ? "eager" : "lazy"}
					src={display}
					data-src={src}
					alt={alt ?? ""}
					title={title}
					referrerPolicy="no-referrer"
					draggable={false}
					// 点图放大（2026-11-09 collector_a09eb85b「所有有图片的地方点击
					// 后都要能放大查看」）：组件级接线——不再依赖每个消费容器包
					// useImageViewer 委托（译文分支/通知正文等漏包 = 点不开放大的
					// 事故形态）。stopPropagation：已包容器委托的面（OriginalBody 等）
					// 不双开（统一走全局宿主，lightbox 同款）。
					// ⚠️ 发 effSrc 不发原始 src（2026-12-04 collector_939c70d5「点击
					// 放大又显示加载失败」）：healed 形态下 props.src 仍是 marker——
					// Lightbox 对 marker 走本机 outbox 队列取 blob，收件端没有发送
					// 端的 blob → 空 URL 必失败；effSrc 此刻已是探测到的真 URL。
					onClick={(e) => {
						e.stopPropagation();
						window.dispatchEvent(
							new CustomEvent(MD_IMG_VIEW_EVENT, { detail: { src: effSrc } }),
						);
					}}
					// 编辑器 md 图片同款观感（image-ext EDITOR_IMG_CLASS 口径）；
					// 未加载时脱离布局铺在占位盒里（不可见），加载完成回文档流、
					// 200ms 淡入——不再「逐步显现」也不再撑高正文；cursor-zoom-in
					// = 可点放大暗示（collector_a09eb85b）
					className={cn(
						"cursor-zoom-in",
						"max-h-96 w-auto max-w-full rounded-md border border-border transition-opacity duration-200 motion-reduce:transition-none",
						loaded || failed
							? "opacity-100"
							: "absolute inset-0 h-full w-full object-cover opacity-0"
					)}
					onLoad={(e) => {
						const s: [number, number] = [
							e.currentTarget.naturalWidth,
							e.currentTarget.naturalHeight,
						];
						rememberImgSize(display, s[0], s[1]);
						setSize(s);
						setLoaded(true);
					}}
					onError={() => {
						if (local && pid) {
							setLocal(null);
							return;
						}
						if (!mirrorTried && mirror) {
							setMirrorTried(true);
							return;
						}
						setFailed(true);
					}}
				/>
			)}
		</span>
	);
}

/** 单个 pending 图片引用（![alt](img-pending:id)；写入路径 alt 恒空、id 是
 *  uuid，但正则按宽松口径写——不依赖写入侧约定）。 */
const PENDING_IMG_SRC = "!\\[[^\\]]*\\]\\(img-pending:[^)\\s]+\\)";

/** 渲染层折叠（2026-11-12 collector_f607d33c「只有一张图搞这么多占位？」）：
 *  marker 的 blob 在**发送方**设备（本地上传队列），收件端每个 marker 渲染
 *  一个 h-20 大占位块 = 纯视觉噪音且永远无法在本端兑现。把**连续**（仅空白
 *  相隔）的 pending 引用合并为一个 `![](img-pending-batch:N)`，MdImg 渲染
 *  成一行「N 张图片待同步」。
 *  ⚠️ 只动传给 Markdown 的渲染输入，**绝不写库**（卡片渲染与原始输入解耦
 *  红线）：发送方回填 marker→URL 后 live 重渲，run 递减自然收敛至消失。
 *  单个（N=1）保留原样——维持既有单占位形态零回归。 */
export function collapsePendingImages(body: string): string {
	if (!body.includes("img-pending:")) return body;
	const one = PENDING_IMG_SRC;
	const runRe = new RegExp(`(?:${one})(?:\\s*(?:${one}))*`, "g");
	return body.replace(runRe, (run) => {
		// 本机待传的多张图片仍应逐张显示。
		const ids = [...run.matchAll(/\(img-pending:([^)]+)\)/g)];
		if (ids.length <= 1 || ids.some(([, id]) => isPendingQueued(id) || lookupBackfill(id))) return run;
		return `![](img-pending-batch:${ids.length})`;
	});
}

/** 译文快照 marker → 原 body URL 桥接（2026-12-04 collector_939c70d5「点开
 *  的时候显示图片未加载，点了一下又加载了」）：翻译在发送时快照正文，上传
 *  回填只改 body 字段——译文 text 里的 img-pending: marker 永无人认领，
 *  收件端打开看到的是死占位，而原 body 早已回填成可加载 URL（同一条目，
 *  marker id 与文件路径同源 uuid）。渲染输入侧就地桥接：marker 在原 body
 *  里找得到对应 <uuid>.<ext> URL 就替换成它。纯渲染层不写库（卡片渲染与
 *  原始输入解耦红线）；原 body 也没回填（发送方没传完）时原样返回，占位
 *  照常走重试/自动探测链路。 */
export function resolvePendingFromBody(
	text: string,
	source?: string | null
): string {
	if (!text.includes("img-pending:") || !source) return text;
	return text.replace(/img-pending:[0-9a-f-]{36}/g, (marker) => {
		const id = marker.slice("img-pending:".length);
		const m = new RegExp(`https?://[^\\s)"'\\]]*${id}\\.[a-zA-Z0-9]+`).exec(source);
		return m ? m[0] : marker;
	});
}

/** md 图片增强接线（一次写全，各消费点展开）：img 渲染件 + img-pending
 *  scheme 放行（react-markdown 默认清洗会把自定义协议清成空串——不放大，
 *  MdImg 永远收不到 marker，占位无从渲染；附件链接 href 同受益）。
 *  data/blob 同放行（2026-11-09 collector_d08eb6fd：displayUrlOf 本就支持
 *  这两种本地形态原样渲染，白名单漏了 = md 里的本地图片整张被清洗消失）。
 *  img-pending-batch 同放行（collapsePendingImages 的折叠产物 scheme）。
 *  a 渲染件（2026-11-14 collector_5d8e5f4d）：附件/视频/待同步链接的点击
 *  分流（裸 <a> 点 img-pending:/blob: 必报错、视频只有文字链）。 */
export const MD_IMG_PROPS: {
	img: typeof MdImg;
	a: typeof MdLink;
	extraUrlSchemes: string[];
} = {
	img: MdImg,
	a: MdLink,
	extraUrlSchemes: ["img-pending", "img-pending-batch", "data", "blob", "wall-attach", "notice-tr"],
};

/* ─── md 图片点击放大·全局宿主（2026-11-09 collector_a09eb85b「移动端点击
 *    发来消息弹窗中的图片，怎么不会放大查看呢？所有有图片的地方点击后都
 *    要能放大查看啊！」）───
 * 根因：放大此前靠**消费容器**包 useImageViewer 委托——SharedPreview 译文
 * 分支/SentPreview 译文核对区/回复弹窗左栏/通知正文（ViewerBody）等 md 渲染
 * 面漏包 = 点不开放大（同一套 MD_IMG_PROPS，显示没问题放大没接线——
 * RK05WzeG 接图片显示时留下的缺口）。修法反转依赖方向：MdImg 组件级 onClick
 * 派发 window 事件（collector:md-img-view），本宿主（挂 Main）统一开
 * LightboxImage——任何现在/未来的 MdImg 消费面自动获得点击放大，容器委托
 * （OriginalBody 等）保留兜底非 MdImg 裸 img，MdImg 点击已 stopPropagation
 * 不双开。只读场景：无裁剪入口（onCrop 不传，卡片图同款）。 */
export const MD_IMG_VIEW_EVENT = "collector:md-img-view";

export function MdImageViewerHost() {
	const [src, setSrc] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	useEffect(() => {
		const h = (e: Event) => {
			const s = (e as CustomEvent<{ src?: string }>).detail?.src;
			if (!s) return;
			setLoaded(false);
			setSrc(s);
		};
		window.addEventListener(MD_IMG_VIEW_EVENT, h);
		return () => window.removeEventListener(MD_IMG_VIEW_EVENT, h);
	}, []);
	// Esc 只关放大层（capture 拦在 React 合成事件之前——底下弹窗不连坐关，
	// useImageViewer 同款；无裁剪模式，无二段退）
	useEffect(() => {
		if (!src) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				setSrc(null);
			}
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [src]);
	if (src === null || typeof document === "undefined") return null;
	return createPortal(
		<LightboxImage
			key={src}
			src={src}
			loaded={loaded}
			onLoad={() => setLoaded(true)}
			close={() => setSrc(null)}
			cropMode={false}
			setCropMode={() => {}}
		/>,
		document.body,
	);
}
