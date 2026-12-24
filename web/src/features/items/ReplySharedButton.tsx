// ─── 一次性回复（2026-10-30 collector_224a60c1「成员发来的条目，要允许
//     设置一次性回复消息（允许图文）」）───
// 「发给我的」收件消息的轻量回复通道：主列表卡片动作区的 Reply 钮与
// SharedPreview 底部的「回复」钮（先关预览再开——弹窗单显规矩）都经
// openReplyShared 事件到 Main 挂载的 ReplySharedHost 弹窗——文本 + 图片
// （选图/粘贴上传图床，markdown 嵌入正文），发送 = **单笔 create 原子带
// shareToUid**（对方「发给我的」出现、自己进「已发送」视图；两笔
// create+update 在桥接路径有到达乱序面——见 sendReply 注释）。「一次性」=
// 快捷回一条的通道，不是持续会话——回复条目就是普通条目，撤回/再回复都
// 走既有体系；群发（__team__）条目的回复发给发起人（ownerUid）。
// metadata.replyOf 记原条目 id（线程链指针，share-thread.ts 消费）。
//
// 2026-11-06 collector_8c679943 单壳双栏改版：「回复时能看到他之前发了
// 什么」——弹窗壳内左右双栏（弹窗单显规矩允许的壳内布局形态，不叠第二层
// Dialog）：左栏 = 被回复条目只读预览（发送者 + 时间 + 原文 md，muted 底
// 色区分「被回复的」），右栏 = 回复编辑；窄屏回落上下布局（原文在上限高
// 内滚、编辑在下）。数据按 id live 现查（SharedPreview 同款口径——被撤回/
// 删除时行级权限把条目从可见池拿走，弹窗随数据关闭）。
// 2026-11-07 collector_affdbd75 双栏加宽（sm 起 64rem）+ 右栏换 MdEditor
// （md 所见即所得编辑与渲染，主编辑弹窗同内核；图片走编辑器内链路：粘贴/
// 拖拽直传 + 选图钮 insertImages + 发送前 materializeBlobImages 物化防死链，
// 独立缩略条/独立上传态退役——图就是文档内容）。
// 2026-12-01 collector_834fa798「成员回复的图总是没传过来」：回复是「贴图 →
// 立刻发送 → 关窗」的节奏，海外成员上传慢，发送时图必是 in-flight——物化成
// marker 进 outbox。outbox 入队即被叫醒 + 条目 id 先定绑进队列项 + 关窗后首传
// 成果照样交接（见 lib/image/image-insert.ts），图才会在发送后几秒内补上。
// 2026-11-25 collector_186c7974 乐观发送：点「回复」即刻关弹窗出反馈，不等
// 网络往返（旧序 await sendReply 等 ack/桥接往返才 onClose/toast，中转链路
// 上是肉眼可见的转圈延迟）——transact 先行发射（入队即 resolve，SDK 乐观
// 补丁同拍把行投进本地池，已发送/线程视图立现），健康判定/送达确认全部
// 后台收尾。草稿清除仍以「写已落袋」为准（入队保留、healthy/送达确认
// 才清，Z17VtmqX 纪律不变）。
// 2026-11-28 collector_94a97f76「回复已保存待发这个 toast 不要显示，失败
// 的时候提示就成！当然，发送完也要有一个 toast」：排队 toast（replyQueued）
// 全面退役——已知离线/途中掉线一律静默排队不打扰（不报假「已回复」，诚实
// 语义不降），送达确认后补成功 toast；真失败（异常/落库被拒）才 error。
// 成功反馈恰好一条：当场在网即出，排队场景送达才出（sentToastShown 防重）。
// 2026-11-30 collector_20b37b39 短消息上下分列：「如果对方消息高度不长，
// 你就换成上下分列吧，我在下边回复，而不是右侧」——主显原文实测高度
// ≤176px（短消息）弹窗收窄 36rem 上下分列（原文在上、编辑在下）；越线
// 维持双栏 64rem。实测由 reply-original-pane 的 ResizeObserver 上报，单向
// 锁存防形态振荡（细节见 REPLY_STACK_TALL_PX 与 tall 状态注释）。
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { AppWindow, ImagePlus, Loader2, MessageSquareReply, Send, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@unified-service/ui/lib/utils";
import {
	Dialog,
	DialogContent,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { translate, resolveLocale, LANG_LS_KEY, useT } from "@/i18n";
import { loadAuth } from "@/lib/platform-auth";
import { MemberAvatar } from "@/components/member-avatar";
import { WindowPinButton } from "@/components/window-pin-button";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { localStampMin } from "@/lib/local-time";
import { db, isDesktop, newItemId, type Item } from "@/lib/realtime";
import { sharedSenderOf } from "./shared-in";
import { isAgentSource } from "@/lib/cards";
import { sendReply, watchReplyDelivery } from "./reply-send";
import { ReplyOriginalPane } from "./reply-original-pane";

/** 事件通道（卡片钮与预览钮共用一个宿主弹窗——预览场景先关自身再开，
 *  不叠第二层 Dialog）。 */
const REPLY_EVENT = "collector-reply-shared";

/** 上下分列的原文高度线（2026-11-30 collector_20b37b39「如果对方消息高度
 *  不长，你就换成上下分列吧，我在下边回复，而不是右侧」）：主显内容
 *  （译文/原文，不含折叠原文区）实测高度不超过它 → 弹窗收窄为上下分列
 *  （原文在上、编辑在下，36rem）；越线维持左右双栏加宽（64rem）。
 *  176px ≈ 36rem 窄弹窗内容宽下 7 行正文——一两句话的短消息稳稳落线内，
 *  带图/长文天然回双栏。 */
const REPLY_STACK_TALL_PX = 176;

// MdEditor lazy（TipTap 520KB chunk 主包静态依赖禁入——import-dialog 同款
// 门控；主窗空闲预取在位时 import() 数十毫秒 resolve 秒开）
const MdEditor = lazy(() =>
	import("@/components/md-editor").then((m) => ({ default: m.MdEditor }))
);

/** 发送键（2026-11-06 collector_0c2cb30d ⌘/Ctrl+Enter 语义延续）：macOS
 *  串行化 "mod+Enter"（⌘），其余平台 "ctrl+Enter"——serializeKey 的 mod
 *  （=metaKey）与 ctrl 分立单键匹配，按平台挑最贴近原 textarea 的
 *  metaKey||ctrlKey 双收。 */
const sendKey = /macintosh|mac os x/i.test(navigator.userAgent)
	? "mod+Enter"
	: "ctrl+Enter";

export function openReplyShared(item: Item) {
	window.dispatchEvent(new CustomEvent(REPLY_EVENT, { detail: item }));
}

/** 事件回调里的 toast 文案（同 share.ts 的 tr——i18n 模块级形态）。 */
function tr(key: string, params?: Record<string, unknown>): string {
	const lang = resolveLocale(loadAuth()?.lang ?? null, localStorage.getItem(LANG_LS_KEY));
	return translate(lang, key, params);
}

/** 回复弹窗（宿主渲染，item 非空即开）。单壳双栏（2026-11-06
 *  collector_8c679943）：左栏被回复原文只读对照 + 右栏回复编辑；2026-11-07
 *  collector_affdbd75 起右栏为 MdEditor 所见即所得 md 编辑。 */
function ReplySharedDialog({ item, onClose }: { item: Item; onClose: () => void }) {
	const { t } = useT();
	const sender = sharedSenderOf(item.ownerUid);
	const name = sender.name || t("main.sharedSenderFallback");
	const when = item.createdAt ? localStampMin(new Date(item.createdAt)) : "";
	// ── 短消息上下分列（2026-11-30 collector_20b37b39「回复弹窗太长了，
	//    尤其是对方消息本身比较短」）──
	// 初始按上下分列窄弹窗渲染；ReplyOriginalPane 实测主显内容高度上报
	// （ResizeObserver 首回调先于首帧绘制——Markdown chunk 空闲预取在位时
	// 定型于 paint 前，切换无感）越线即切双栏宽弹窗。**单向锁存**：双栏下
	// 原文栏更宽、重排后高度更矮，若允许回切会在两形态间振荡，且打字/
	// 译文到达中途突变形态都很突兀——一旦判「长」就定格。item 换对象
	// （弹窗实例复用）重置重判。
	const [tall, setTall] = useState(false);
	const tallRef = useRef(false);
	useEffect(() => {
		tallRef.current = false;
		setTall(false);
	}, [item.id]);
	const onMainHeight = useCallback((px: number) => {
		if (!tallRef.current && px > REPLY_STACK_TALL_PX) {
			tallRef.current = true;
			setTall(true);
		}
	}, []);
	// 文本草稿持久化（2026-11-06 collector_fef30948「自动重启把我正在回复的
	// 消息整没了」第二半）：按被回复条目 id 键控落 localStorage——重启/误关
	// 弹窗/对方编辑触发重渲都不丢；发送成功清除。图片草稿不持久化（base64
	// 体积大，文本是主体）。
	const draftKey = `collector:reply-draft:${item.id}`;
	const readDraft = (): string => {
		try {
			return localStorage.getItem(draftKey) ?? "";
		} catch {
			return "";
		}
	};
	const [text, setText] = useState(readDraft);
	// 编辑器实例（onReady 落位——选图插入/发送前物化都经它；type-only 引
	// Editor 不拉 TipTap chunk）
	const edRef = useRef<Editor | null>(null);
	const fileRef = useRef<HTMLInputElement | null>(null);
	// 草稿落盘（防抖 300ms——键入高频写 localStorage 不必要；MdEditor 的
	// onChange 就是 md 字符串，草稿口径与 textarea 时代完全同构，旧纯文本
	// 草稿回填 tiptap-markdown 直接解析，无缝衔接）
	useEffect(() => {
		const t = setTimeout(() => {
			try {
				if (text.trim()) localStorage.setItem(draftKey, text);
				else localStorage.removeItem(draftKey);
			} catch {
				/* 隐私模式写失败——会话内 state 仍在 */
			}
		}, 300);
		return () => clearTimeout(t);
	}, [text, draftKey]);

	const canSend = text.trim().length > 0; // 图在文内（md 序列化自带 ![](url)）
	// 发送中（防双击 + 钮 loading——乐观发送后只剩物化图的窗口会有转圈，
	// 纯文本一帧穿过）
	const [sending, setSending] = useState(false);
	// ── 乐观发送（2026-11-25 collector_186c7974「点击后就要马上反应，不要有
	//    延迟，乐观更新，快速反应」）──
	// 旧序：await sendReply（等 ack/桥接往返）→ 才 onClose/toast——中转链路上
	// 点「回复」后按钮转圈、弹窗悬着半秒到数秒。新序：构造完正文先把
	// transact 发射出去（入队即 resolve；web SDK 乐观补丁同拍把行投进本地
	// 池，已发送/线程视图立现——这就是「乐观更新」），随后**同拍**关弹窗 +
	// 出反馈；健康判定/排队告知/送达确认全部挪到后台闭包收尾。
	const send = async () => {
		if (!canSend || !item.ownerUid || sending) return;
		setSending(true);
		try {
			// 唯一的合法等待：物化 blob: 占位图（有图才慢——上传是构造最终正文
			// 的硬前提，quick-sheet 保存同款：离线兜底 img-pending 入队 + outbox
			// 恢复回填）；纯文本回复无图即同步穿过（动态 import 命中已加载
			// chunk，微任务级），spinner 只盖这段
			let body = text;
			const replyId = newItemId();
			const ed = edRef.current;
			if (ed && !ed.isDestroyed) {
				const { materializeBlobImages } = await import("@/lib/editor-images");
				const { getMd } = await import("@/components/quick-sheet-utils");
				// 回复条目 id 先定，物化/入队的图绑上它（2026-12-01
				// collector_834fa798：回复路径此前不带 itemId，回填只能靠池扫描）
				await materializeBlobImages(ed, { itemId: replyId });
				body = getMd(ed); // 物化改了 image src，从文档现取最新 md
			}
			// 先发射后关窗：sendReply 的 transact 入队即 resolve（离线优先），
			// 乐观补丁先把行落进本地池，再 onClose——「弹窗关」和「回复已在」
			// 合并成同一拍渲染
			const replyP = sendReply(
				item,
				body,
				[],
				item.ownerUid,
				sender.member?.lang,
				replyId
			);
			const online = db.getStatus() === "open";
			onClose();
			// mmK6AGOD：当场只在已知网上出「已回复」；已知离线静默排队（不报
			// 假「已回复」——YZSs5L6M 诚实语义不降，只是不再用「已保存待发」
			// 打扰，送达确认后由后台补成功 toast）。sentToastShown 防重：成功
			// 反馈全程恰好一条
			let sentToastShown = false;
			if (online) {
				toast.success(tr("ed.share.replySent", { name }));
				sentToastShown = true;
			}
			// ── 后台收尾（弹窗已关，本闭包续跑；tr/toast/localStorage 均不依赖
			//    组件存活）──
			void (async () => {
				try {
					const out = await replyP;
					if (out.healthy) {
						// 已上网送达：清草稿收场（Z17VtmqX 纪律——落袋才清）。当场
						// 离线、transact 途中网恢复的罕见窗口没报过成功，这里补上
						// ——「发送完有一个 toast」不重不漏
						if (!sentToastShown)
							toast.success(tr("ed.share.replySent", { name }), { duration: 6_000 });
						try {
							localStorage.removeItem(draftKey);
						} catch {
							/* 忽略 */
						}
						return;
					}
					// 入本地待发队列（WAL 持久、联网自动补发、重启不丢）：保留
					// 草稿防蒸发（2026-11-23 collector_b1e57fcf：一律「已发送」+
					// 即清草稿 = 内容只剩内存乐观层）。排队静默不出声（mmK6AGOD：
					// 「已保存待发」toast 退役——点击时在线已报过成功的，途中掉
					// 线也不改口打扰）
					// 送达确认闭环（2026-11-24 collector_b82a5923）：队列 drain 后权
					// 威确认行已落服务端，补「已回复」——mmK6AGOD 后这是排队场景
					// 唯一一条成功反馈（当场静默，送达才出声；已报过则不重复）。
					// 确认失败（被拒/丢失）不补假成功；送达才清草稿
					watchReplyDelivery(out.id, () => {
						if (!sentToastShown)
							toast.success(tr("ed.share.replySent", { name }), { duration: 6_000 });
						try {
							localStorage.removeItem(draftKey);
						} catch {
							/* 忽略 */
						}
					});
				} catch (e) {
					// 落库被拒/异常：草稿未清原样保留，如实报错可重开重发
					console.warn("[reply] 发送失败：", e);
					toast.error(tr("ed.share.replyFailed", { name }));
				}
			})();
		} catch (e) {
			// 物化/取文阶段异常（弹窗还开着）：如实报错，草稿仍在
			console.warn("[reply] 发送失败：", e);
			toast.error(tr("ed.share.replyFailed", { name }));
		} finally {
			setSending(false);
		}
	};

	return (
		<Dialog
			open
			onOpenChange={(v) => {
				if (!v) {
					// 关闭吞幽灵点击（三层防线②，SharedPreview 同款）
					swallowGhostClick();
					onClose();
				}
			}}
			// 禁外点关闭（同 SharedPreview）：编辑器内拖选的 pointerdown 落
			// dialog 外不误关——关闭走 ✕ / Esc / 按钮
			disablePointerDismissal
		>
			{/* 宽度：**形态随内容高度**（collector_20b37b39）——短消息上下
			    分列收窄 36rem（原文在上编辑在下，不再「一条短消息配一大片
			    双栏」）；长消息维持双栏放宽（2026-11-07 collector_affdbd75
			    「回复双栏视图加宽」+ collector_614e91q9「太窄了！宽一些！」
			    64rem），窄屏维持 28rem 单列。transition-[width]：形态翻转时
			    平滑收放（UI 一律动画化；常态宽度不变零触发）。⚠️ max-w-none
			    必带：vendor DialogContent 基类有 max-w-md（448px）封顶，只写
			    w-/sm:w 会被它压死——623e4f8 首版加宽就是这么失效的（实弹
			    448px 实测）。 */}
			{/* showCloseButton={false}：**必须**——头部右侧已自带 ✕，vendor
			    DialogContent 缺省还会绝对定位渲染一个关闭钮（top-4 right-4，
			    bg-secondary），两枚 ✕ 叠在右上角，hover 底衬一露就是「重影」
			    （2026-11-07 collector_7d338cd0 用户实锤）。 */}
			<DialogContent
				showCloseButton={false}
				className={cn(
					"flex max-h-[calc(100svh-4rem)] w-[min(92vw,28rem)] max-w-none flex-col gap-0 overflow-hidden rounded-3xl border p-0 transition-[width] duration-200 ease-out",
					tall ? "sm:w-[min(94vw,64rem)]" : "sm:w-[min(94vw,36rem)]"
				)}
			>
				{/* 头部（全宽）：回复对象（头像回落链同收件视图） */}
				<div className="flex shrink-0 items-center gap-2.5 border-b border-border/60 px-5 pt-4 pb-3">
					<MemberAvatar name={name} avatarUrl={sender.avatarUrl} className="size-8 shrink-0 text-sm" />
					{/* 标题+时间成组靠左（2026-11-07 collector_4d88e894「时间
					    离标题不要太远，靠近一些」）：原 DialogTitle flex-1 占满
					    整行把时间顶到行尾 ✕ 旁——改组内标题按内容收缩、时间紧跟
					    其后（gap-2 留一点间距），✕ 仍靠外层最右。时间挂标题右侧
					    的语义见 collector_42fe00f4，不再重复出现在原文区 */}
					<div className="flex min-w-0 flex-1 items-baseline gap-2">
						<DialogTitle className="min-w-0 truncate text-base font-semibold">
							{t("ed.share.replyTitle", { name })}
						</DialogTitle>
						{when && (
							<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when}</span>
						)}
					</div>
					<WindowPinButton />
					{/* 新窗口打开收集箱（2026-11-07 collector_c35eac1d「允许在回复
					    窗口那边点个图标按钮直接唤起新窗口」）：写回复时想看收集箱
					    不必关本弹窗——另起主界面窗口（Rust spawn_extra_main_win，
					    与托盘菜单同一条链路），本窗回复上下文原样保留。仅桌面 */}
					{isDesktop && (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t("ed.share.openNewWin")}
							title={t("ed.share.openNewWin")}
							onClick={() => {
								import("@tauri-apps/api/core")
									.then(({ invoke }) => invoke("spawn_extra_main_win"))
									.catch(() => {});
							}}
							className="shrink-0"
						>
							<AppWindow className="size-4" />
						</Button>
					)}
					<Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={onClose} className="shrink-0">
						<X className="size-4" />
					</Button>
				</div>
				{/* 主体：**形态随内容高度**（collector_20b37b39）——短消息
				    （主显原文高度 ≤ REPLY_STACK_TALL_PX）上下分列：原文在上
				    限高内滚、编辑在下，弹窗收窄不空旷；长消息维持左右双栏
				    grid（左原文对照右编辑，弹窗单显规矩允许的壳内布局形态）。
				    窄屏（<sm）恒上下堆叠。grid-rows-1（minmax(0,1fr)）把行高
				    钳在容器内，长原文由左栏自身 overflow 内滚，不顶破弹窗 */}
				<div
					className={cn(
						"flex min-h-0 flex-1 flex-col",
						tall && "sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:grid-rows-1"
					)}
				>
					{/* 左/上栏：被回复条目只读预览——译文主显 + 原文折叠
					    （collector_3ec3309f）、翻译兜底触发与 collector:share-tr
					    事件刷新已拆至 reply-original-pane.tsx（2026-11-28 行数守卫，
					    逻辑零变化——同 reply-send.ts 拆分先例）；撤回/删除时宿主随
					    数据关弹窗（行级权限把行拿走）。stacked/onMainHeight =
					    collector_20b37b39 短消息上下分列判定的形态参与高度上报 */}
					<ReplyOriginalPane item={item} stacked={!tall} onMainHeight={onMainHeight} />

					{/* 右栏：回复编辑（md 所见即所得——2026-11-07 collector_affdbd75
					    「右侧栏的回复要支持 md 所见即所得的编辑和渲染」：textarea 换
					    MdEditor（tiptap + tiptap-markdown，与主编辑弹窗同内核），value/
					    onChange 都是 md 字符串，`# `/`- `/`**粗体**` 等语法即时渲染；
					    粘贴/拖拽图片由编辑器内建链路直传文档内（不再走独立缩略条），
					    选图钮 insertImages 同一条链路（光标处插入、光标落图后）。
					    Enter 换行 / ⌘·Ctrl+Enter 发送语义由 MdEditor 的 enterSubmit 承接
					    （IME 组合态回车是选词不是提交，编辑器键位纪律同款）。 */}
					<div className="flex min-h-0 flex-1 flex-col">
						{/* data-quick-scroll-root：编辑器贴底滚动的限界根（md-editor
						    多轮贴底不限界会爬出弹窗滚首页列表，Editor 弹窗同款标记） */}
						<div data-quick-scroll-root="" className="thin-sb min-h-0 flex-1 overflow-y-auto">
							<Suspense
								fallback={
									// 骨架高度贴最终编辑器（min-h-24 + m-4）：弹窗是 fit-content
									// 高度，骨架比编辑器高会在 lazy chunk 换装瞬间让整弹窗塌落
									// 一截（移动端快闪实锤 collector_865042b5——旧 h-44 是
									// min-h-40 时代的残留，c44d0a3d 降 min-h-24 后跳变 208→96px）
									<div className="m-4 h-24 animate-pulse rounded-md border border-input bg-muted/40" />
								}
							>
								<MdEditor
									value={text}
									onChange={setText}
									// 紧凑下限（2026-11-20 collector_e4ba3898「回复两栏窗口
									// 太长了，应该适应内容」）：默认 min-h-40 会把 fit-content
									// 弹窗顶出一截空白（短消息场景输入区 160px 只有占位符一
									// 行，左栏原文还被等高拉出大片空）——回复多为短文本，
									// min-h-24 给 2-3 行输入空间；内容长高时弹窗自然跟长
									// （fit-content），max-h 封顶后编辑区内滚
									minHClass="min-h-24"
									focusEnd
										// 进来不贴底滚动（2026-11-07 collector_67ee007a「进来的时候
										// 不要上滑！」）：移动端键盘弹起布局收缩后，挂载贴底循环会把
										// 编辑器容器滚出 scrollTop>0，placeholder 顶部被裁出可视区；
										// 回复场景进来多为空/短草稿，滚到底没有意义（续写贴底是主编辑
										// 弹窗/import-dialog 长文场景的需求，那边保持默认 true）
										scrollEndOnMount={false}
									placeholder={t("ed.share.replyPlaceholder")}
									enterSubmit={sendKey}
									onEnterSubmit={() => void send()}
									onReady={(ed) => {
										edRef.current = ed;
									}}
								/>
							</Suspense>
						</div>
						{/* 底部动作条（弹窗按钮行惯例：mt-5 纯间距，默认**无分隔线**——
						    2026-11-07 collector_6062b81d「下边不要加下划线！默认不加」） */}
						<div className="mx-5 mt-5 flex shrink-0 items-center justify-end gap-2 pb-1">
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={t("ed.share.replyAddImg")}
								title={t("ed.share.replyAddImg")}
								onClick={() => fileRef.current?.click()}
							>
								<ImagePlus className="size-4" />
							</Button>
							<input
								ref={fileRef}
								type="file"
								accept="image/*"
								multiple
								hidden
								onChange={(e) => {
									// 选图直接进文档（insertImages：上传 + 光标处插入 +
									// 光标落图后；失败/离线自动降 img-pending 入队恢复重传，
									// 比旧版「失败 toast 跳过」强）。动态 import：editor-images
									// 在 TipTap chunk（主包静态依赖禁入——MdEditor 已渲染则
									// 该 chunk 已在，命中缓存零成本）
									const files = Array.from(e.target.files ?? []).filter((f) =>
										f.type.startsWith("image/")
									);
									const ed = edRef.current;
									if (files.length && ed && !ed.isDestroyed) {
										void import("@/lib/editor-images").then(({ insertImages }) =>
											insertImages(ed, files)
										);
									}
									e.target.value = "";
								}}
							/>
							<Button variant="ghost" onClick={onClose}>
								{t("common.cancel")}
							</Button>
							<Button disabled={!canSend || sending} onClick={() => void send()}>
								{sending ? (
									<Loader2 className="size-4 animate-spin" />
								) : (
									<Send className="size-4" />
								)}
								{t("ed.share.replySend")}
							</Button>
						</div>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** 宿主（挂 Main）：事件只带 id，弹窗数据按 id 从可见池 live 现查
 *  （SharedPreview 同款口径——被回复条目被撤回/删除时行级权限把它从
 *  池里拿走，弹窗随数据自动关闭；对方编辑原消息则左栏 live 跟新，且
 *  弹窗组件实例不换、写到一半的回复不丢）。 */
export function ReplySharedHost({ pool }: { pool: Item[] }) {
	const [targetId, setTargetId] = useState<string | null>(null);
	useEffect(() => {
		const onEvt = (e: Event) => {
			const it = (e as CustomEvent<Item>).detail;
			if (it?.id) setTargetId(it.id);
		};
		window.addEventListener(REPLY_EVENT, onEvt);
		return () => window.removeEventListener(REPLY_EVENT, onEvt);
	}, []);
	const item = useMemo(
		() => (targetId != null ? pool.find((x) => x.id === targetId) ?? null : null),
		[targetId, pool]
	);
	// 撤回/删除随数据消失（关闭弹窗——回复目标没了，续写无意义）
	useEffect(() => {
		if (targetId != null && !item) setTargetId(null);
	}, [targetId, item]);
	if (!item) return null;
	return <ReplySharedDialog item={item} onClose={() => setTargetId(null)} />;
}

/** 卡片动作钮（主列表 extraActions——与转存/隐藏同槽同形态）。Agent 自动
 *  回复不渲染（2026-11-08 collector_003c773b「不需要回复」——回执性质，
 *  回复 agent 的自动消息没有对象；单点收口在按钮本体，所有挂点自动生效）。 */
function ReplySharedButtonImpl({ item }: { item: Item }) {
	const { t } = useT();
	if (isAgentSource(item.source)) return null;
	return (
		<button
			type="button"
			aria-label={t("ed.share.reply")}
			title={t("ed.share.reply")}
			onClick={(e) => {
				e.stopPropagation();
				openReplyShared(item);
			}}
			className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground"
		>
			<MessageSquareReply className="size-3.5" />
		</button>
	);
}

export const ReplySharedButton = memo(ReplySharedButtonImpl);
