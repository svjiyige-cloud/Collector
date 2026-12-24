// ─── 发给我的 · 交给 Agent 处理（2026-11-07 collector_89b1565d）───
// 用户定案：收到的共享消息不再「转存为自己的一条」（那条复制路径已整体
// 移除），改成**直接交给 Agent 处理**——点一下，可以附一句说明（也可以不
// 写），确认即派活；处理完后 Agent 给**用户和消息发送者各发一条通知**。
//
// 链路：卡片/预览的 Bot 钮 → openSharedAgent 事件 → Main 挂的
// SharedAgentHost 弹窗（弹窗单显规矩：预览先关自身再开）→ 确认 →
// ①派活（自己的私有 Agent 优先，未配置的 owner 走公共通道——与 @agent
//   同一条 gw 通道）②派活成功才建任务条目（不在库里留孤魂副本），任务
//   条目承接 resolve/已领取/徽标这套现有跟踪面。
// 完成回写写在任务书里（2026-11-08 用户定案改单一信息源）：用户的报告 =
// 任务条目 ai_note 进待阅**一份**（不另发通知——重复打扰）；发送者那条
// add_items notice 带 share_to + replyOf 挂回原消息线程，source 的
// agent: 前缀让收件端亮「Agent 自动回复」标识（绝不伪装成手写）。
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { tCurrent as t } from "@/i18n";
import { isPrimarySubmit, PRIMARY_SUBMIT_KEY } from "@/lib/primary-submit";
import { prettyKey } from "@/lib/quick-keys";
import { Kbd } from "@unified-service/ui/components/kbd";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { MD_IMG_PROPS, collapsePendingImages } from "@/components/md-image";
import { useImageViewer } from "@/components/editor-image-view";
import { MD_CLS } from "./original-body";
import { registerFabViewer } from "@/lib/fab-viewer";
import { useImeAwareDialog } from "@/lib/ime-aware-dialog";
import { isDesktop, isAndroidApp, isMobileUX } from "@/lib/platform";
import { ExecutionFields, useExecution } from "@/components/agent-execution";
import { DEFAULT_EXECUTION, type AgentExecution } from "@/lib/agent-execution";
import { postAgentDispatch } from "@/lib/agent-dispatch";
import { fetchPvConfigCached, pvAgentOp } from "@/lib/pv-agent";
import { isAdmin, myUid } from "@/lib/platform-auth";
import { cardTitle } from "@/lib/cards";
import { db, newItemId, type Item } from "@/lib/realtime";
import { agentShareValue } from "./share";
import { DEFAULT_AGENT_CWD, PV_AGENT_CWD } from "./mention-targets";
import { sharedDisplayOf, sharedSenderOf } from "./shared-in";
import { markSharedProc } from "./share-proc";

/** 附加说明输入框高度上限（px）：超过后内部滚动，弹窗高度不失控 */
const NOTE_MAX_H = 160;

/** 正文 markdown 渲染：lazy 独立 chunk 不进主 bundle（弹窗族同款配方） */
const Markdown = lazy(() =>
	import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** 事件通道（卡片钮与预览钮共用一个宿主弹窗——预览场景先关自身再开，
 *  不叠第二层 Dialog）。 */
const OPEN_EVENT = "collector-shared-agent";

export function openSharedAgent(item: Pick<Item, "id">) {
	window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { id: item.id } }));
}

/** 卡片动作钮（主列表 extraActions——回复/隐藏同槽同形态）。 */
export function SharedAgentButton({ item }: { item: Item }) {
	return (
		<button
			type="button"
			aria-label={t("ed.share.agentAction")}
			title={t("ed.share.agentAction")}
			onClick={(e) => {
				e.stopPropagation();
				openSharedAgent(item);
			}}
			className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted/60 hover:text-foreground"
		>
			{/* size-4（2026-11-07 collector_71810a8f「agent 图标稍微小了点，对齐
			    一下」）：与同行回复/隐藏钮同为 size-3.5，但 Bot 字形在 viewBox
			    内占比偏小（机器人头留白多），视觉显小一档——提一档到 16px 与
			    MessageSquareReply（3.5 但字形满）视觉等重 */}
			<Bot className="size-4" />
		</button>
	);
}

/** 回复条目的 source（人写渠道白名单内——按端取，Bot 徽标不误伤；与
 *  ReplySharedButton 同口径）。 */
const humanSource = () => (isAndroidApp ? "quick-droid" : isDesktop ? "desktop" : "web");

/** 派活：自己的私有 Agent 优先（配置在身 = 自己的服务器是唯一合法落点），
 *  未配置的 owner 走 gw 公共通道（cchive 本地优先：Mac 在线投 Mac、离线落
 *  hong1）；成员未配置直接拦（同 @agent 口径，防占 owner 资源）。私有通道
 *  cwd = PV_AGENT_CWD（~ 展开通用落点——owner 视角绝对路径在成员服务器上
 *  不存在，2026-11-07 collector_dce3716c「Mac 离线」实锤）。 */
async function postBrief(brief: string, execution?: AgentExecution): Promise<{
	key: string;
	where: string;
	alias: string;
	pv: boolean;
	/** 排队受理（云端 agent 已收下、等 Mac 上线投递——此刻无 key）。 */
	queued?: boolean;
}> {
	if (execution?.agent === "codex" && !isAdmin()) throw new Error(t("ed.execution.macOnly"));
	const cfg = execution?.agent === "codex" ? null : await fetchPvConfigCached().catch(() => null);
	if (cfg?.configured) {
		const alias = cfg.name || "agent";
		const j = await pvAgentOp("dispatch", {
			execution,
			cwd: PV_AGENT_CWD,
			text: brief,
			device: alias,
		});
		const key = j?.data?.key;
		if (!key) throw new Error(t("ed.share.channelDown"));
		return { key, where: j.data?.where ?? "", alias, pv: true };
	}
	if (!isAdmin()) throw new Error(t("ed.share.pvNotConfigured"));
	const r = await postAgentDispatch({ execution, cwd: DEFAULT_AGENT_CWD, text: brief });
	return { key: r.key, where: r.where, alias: "agent", pv: false, ...(r.queued ? { queued: true } : {}) };
}

/** 任务书：消息原文 + 用户说明 + 完成回写（用户看备注、发送者收回复）。
 *  ⚠️ 通知是用户明确要求的必做项，写在任务书里而不是靠 Agent 自觉。 */
function briefOf(opts: {
	taskId: string;
	sharedId: string;
	senderName: string;
	senderUid: string | null;
	content: string;
	note: string;
}): string {
	return [
		opts.content,
		"---",
		`【任务来源】Collector 共享消息 ${opts.sharedId}，来自「${opts.senderName || "团队成员"}」。`,
		opts.note.trim() && `用户说明：${opts.note.trim()}`,
		`用 update_items 给任务 ${opts.taskId} 写简短结果 ai_note，再 resolve_items ids:["${opts.taskId}"]，不另通知用户。仅剩用户真机确认时，构建通过即可。`,
		opts.senderUid
			? `用 add_items 回复发送者一次，标题「你发来的消息已处理」，正文简述结果。传 notice:{level:"info",kind:"shared-agent"}、share_to:"${opts.senderUid}"、metadata:{replyOf:"${opts.sharedId}"}、source:"shared-agent"。`
			: "发送者未知，不发回复。",
		"正文用 Markdown 列表，时间用带时区的 ISO-8601，tags 用字符串数组。",
		"缺必要决定或输入时只用 add_items notice:true 说明卡点，保持已领取。",
	].filter(Boolean).join("\n");
}

/** 确认后派活：先派、成功才建任务条目（派不出去 = 库里不留一条无主副本）。 */
async function sendSharedToAgent(item: Item, note: string, execution: AgentExecution = DEFAULT_EXECUTION): Promise<void> {
	const shown = sharedDisplayOf(item);
	const sender = sharedSenderOf(item.ownerUid);
	const senderName = sender.name;
	// 前后空行清理（2026-11-08 collector_416853f1）：共享正文常带首尾空行
	//（发送方正文里就是多行 md），逐段 trim 再拼，任务书/预览都不带空档
	const content = [shown.title?.trim(), (shown.body ?? "").trim()]
		.filter(Boolean)
		.join("\n\n");
	const taskId = newItemId();
	const brief = briefOf({
		taskId,
		sharedId: item.id,
		senderName,
		senderUid: item.ownerUid ?? null,
		content,
		note,
	});
	const r = await postBrief(brief, execution);
	const summary = cardTitle(shown).trim() || t("ed.share.agentUntitled");
	const taskTitle = t("ed.share.agentTaskTitle", { title: summary });
	const taskBody = [
		content,
		"",
		"---",
		t("ed.share.agentTaskFrom", { name: senderName || t("main.sharedSenderFallback") }),
		note.trim() ? `**${t("ed.share.agentTaskNote")}**：${note.trim()}` : "",
	]
		.filter((x) => x !== "")
		.join("\n");
	// 任务条目 = 派活的跟踪面（已领取/徽标/resolve 都沿用现有体系）；shareToUid
	// 走 agent: 标记（任务流量口径，不进「已发送」）
	db.transact([
		{
			op: "create" as const,
			entity: "items" as const,
			id: taskId,
			data: {
				title: taskTitle,
				body: taskBody,
				tags: null,
				source: humanSource(),
				createdAt: Date.now(),
				archived: false,
				resolved: false,
				...(myUid() ? { ownerUid: myUid()! } : {}),
				shareToUid: agentShareValue(r.alias),
				metadata: {
					agentExecution: execution,
					sharedAgent: {
						sourceId: item.id,
						senderUid: item.ownerUid ?? null,
						senderName: senderName || null,
						at: Date.now(),
					},
					agentDispatch: {
						execution,
						alias: r.alias,
						key: r.key,
						where: r.where,
						at: Date.now(),
						pv: r.pv,
						// 排队受理也落档（此刻无 key——记档仍要算「已派过」）
						...(r.queued ? { queued: true } : {}),
					},
				},
			},
		},
	]);
	// 认领回执（2026-11-08 collector_5ebc340d 处理状态机）：交给 Agent = 认领
	// 动作本身——把 metadata.shareProc={status:"claimed"} 写回**发送者的原
	// 件**（gw 旁路，收件人无直写权），发送方「已发送」视图 live 变「处理中」
	// （未读→已读→处理中→已处理）。fire-and-forget：失败只影响对方晚些看到
	// 中间态，不阻塞派活链路
	void markSharedProc(item, "claimed");
}

/** 确认弹窗（宿主渲染，target 非空即开）。initialNote = 失败重开时恢复的
 *  说明（乐观更新关窗后派活失败，弹窗带原说明重开——写了一半的说明不白写）。 */
function SharedAgentDialog({
	item,
	initialNote,
	initialExecution,
	onClose,
	onFailed,
}: {
	item: Item;
	initialNote: string;
	initialExecution?: AgentExecution;
	onClose: () => void;
	/** 派活失败：Host 重新打开弹窗并预填 note（note 快照随回调带出）。 */
	onFailed: (note: string, execution?: AgentExecution) => void;
}) {
	const execution = useExecution(initialExecution);
	const [note, setNote] = useState(initialNote);
	// 键盘感知（2026-11-08 collector_416853f1「软键盘出来的时候，这个输入框
	// 都溢出到弹窗外了！如果输入多一些的话」）：svh 不随 IME 缩，弹窗按全屏
	// 高居中就会把下半截（说明框/按钮）留在键盘后面——useImeAwareDialog 按
	// visualViewport 把 top/max-height 收进键盘上方可视区。锚点走 state ref：
	// Base UI Portal 延迟挂载，effect 时刻 DOM 还没进来，ref 回调落位后
	// anchorRef 引用变化再跑一次。
	const [rootEl, setRootEl] = useState<HTMLElement | null>(null);
	const imeAnchorRef = useMemo<React.RefObject<HTMLElement | null>>(
		() => ({ current: rootEl }),
		[rootEl]
	);
	useImeAwareDialog(imeAnchorRef);
	// 查看类弹窗 FAB 提层（2026-11-08 collector_416853f1「发给 Agent 处理弹窗
	// 那边，也要显示 fab，方便快速记录一些新东西」）：fab-viewer 注册后 FAB
	// 提到弹窗之上（z-60），点开快录 sheet 叠在最上、本弹窗不关（keep，边看边记）。
	useEffect(() => registerFabViewer("shared-agent", onClose, { keep: true }), [onClose]);
	// 附加说明自适应高度（2026-11-07 collector_6062b81d「附加说明弹窗可以自动
	// 跟随内容扩展高度，但也要注意上限」）：输入即按 scrollHeight 长高，封顶
	// NOTE_MAX_H 后内部滚动；空内容维持两行视觉。直接写 DOM 样式（不逐字
	// setState 高度——中文 IME 组合期重渲染会打断输入法）。上限随可视高收窄
	//（collector_416853f1）：键盘弹起 vv.height 缩到 ~300-400px，仍按 160px
	// 长高会把按钮顶出弹窗——按可视高 30% 动态封顶。
	const taRef = useRef<HTMLTextAreaElement>(null);
	const grow = () => {
		const el = taRef.current;
		if (!el) return;
		const vvH = window.visualViewport?.height ?? window.innerHeight;
		const cap = Math.max(56, Math.min(NOTE_MAX_H, Math.round(vvH * 0.3)));
		el.style.height = "auto";
		el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
		el.style.overflowY = el.scrollHeight > cap ? "auto" : "hidden";
	};
	useEffect(grow, [note]);
	// 键盘开合重算说明框上限（grow 只读 ref，空依赖即可）
	useEffect(() => {
		const onVv = () => grow();
		window.visualViewport?.addEventListener("resize", onVv);
		return () => window.visualViewport?.removeEventListener("resize", onVv);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	// 打开即聚焦说明输入框、拉起软键盘（2026-11-07 collector_784e674b 用户
	// 定案「光标要定位到输入框内，弹起软键盘啊！」——推翻 2026-10-27 的
	// 「先看内容、不拉 IME」旧口径，此弹窗的主动作就是写说明）。⚠️ 时序：
	// Base UI 的 Portal 是**延迟挂载**（二轮渲染——layoutEffect 与 passive
	// effect 时刻 textarea 都还不在 DOM，探针实证 ref.current=null），focus
	// 推迟到宏任务（setTimeout 0，Portal 二轮渲染同帧内完成）；仍在用户
	// 手势激活窗口内（transient activation 秒级），Android WebView 的 IME
	// 照样弹起。别用 rAF——headless/后台页 rAF 节流不触发。initialFocus=
	// {taRef} 保留（Base UI 真正的 open 翻转场景用它，mount-open 不生效）。
	useEffect(() => {
		const t = setTimeout(() => taRef.current?.focus({ preventScroll: true }), 0);
		return () => clearTimeout(t);
	}, []);
	const shown = useMemo(() => sharedDisplayOf(item), [item]);
	// 正文前后空行清理 + markdown 渲染（collector_416853f1）：正文按 md 排版
	//（图片得渲染），首尾空行 trim 掉（发送方正文常以空行开头/结尾）
	const body = (shown.body ?? "").trim();
	const title = shown.title?.trim() ?? "";
	const { onContainerClick: onImgClick, viewer } = useImageViewer();
	const sender = sharedSenderOf(item.ownerUid);
	const senderName = sender.name || t("main.sharedSenderFallback");
	// 乐观更新（2026-11-07 collector_551c6d55 用户定案「收到条目，附加说明后
	// 发给 Agent，ui 要快速反应！！！乐观更新！」）：点击即关窗，不等派活
	// HTTP 往返（gw/pv 通道秒级往返挂着弹窗就是「没反应」的体感）——
	// toast.promise 后台持续反馈（loading → 成功确认 / 失败带原说明重开）。
	// 派活→建任务条目的顺序不变（派不出去不建条目），乐观的只是 UI 关窗。
	const send = () => {
		const snap = note;
		onClose();
		toast.promise(sendSharedToAgent(item, snap, execution.value), {
			loading: t("ed.share.agentSendingToast"),
			success: () => t("ed.share.agentDispatched", { name: senderName }),
			error: (e) => {
				onFailed(snap, execution.value);
				return t("ed.share.agentFailed", {
					msg: e instanceof Error ? e.message : t("ed.share.channelDown"),
				});
			},
		});
	};
	return (
		<Dialog
			open
			onOpenChange={(v) => {
				if (!v) {
					// 关闭吞幽灵点击（弹窗按钮点击冒回卡片的防线，同族弹窗口径）
					swallowGhostClick();
					onClose();
				}
			}}
			// 禁外点关闭：textarea 里拖选的 pointerdown 落弹窗外不误关
			disablePointerDismissal
		>
			<DialogContent
				ref={setRootEl}
				// 键盘态高度收口（2026-11-08 collector_c2f979fc + collector_416853f1
				// 「输入多一些就溢出到弹窗外」）：max-h 由 useImeAwareDialog 按
				// visualViewport 内联收进键盘上方；overflow-y-auto 是最后一道
				// 保险——内容再多（超长说明）也只是弹窗内滚，绝不画出圆角盒外。
				className="thin-sb flex max-h-[80svh] flex-col gap-3 overflow-y-auto overscroll-none sm:max-w-md"
				// 打开即聚焦说明输入框（collector_784e674b，与上方 useLayoutEffect
				// 同源——Base UI 的 mount 聚焦走这里，双保险）
				initialFocus={taRef}
			>
				{/* pb-0：标题区自带 pb-4 与 gap-3 叠加，描述到消息块的空档
				    偏大（collector_c2f979fc），间距只留 gap-3 */}
				<DialogHeader className="shrink-0 pb-0">
					<DialogTitle className="flex items-center gap-1.5 text-sm">
						<Bot className="size-4 text-muted-foreground" />
						{t("ed.share.agentTitle")}
					</DialogTitle>
					<DialogDescription>{t("ed.share.agentDesc", { name: senderName })}</DialogDescription>
				</DialogHeader>
				{/* 被处理消息预览（译文优先——用户看到什么，Agent 就处理什么）。
				    min-h-0 + 不加 shrink-0：键盘弹起时它是唯一可让位的内滚区，
				    内容再多也不把按钮顶出弹窗。正文走 md 渲染（图片/链接/列表
				    排版），图片点击放大（useImageViewer） */}
				<div className="thin-sb max-h-36 min-h-0 shrink overflow-y-auto overscroll-none rounded-lg bg-muted/50 px-3 py-2.5 text-sm leading-relaxed">
					{title ? <div className="mb-1 font-semibold">{title}</div> : null}
					{body ? (
						<Suspense fallback={<div className="whitespace-pre-wrap break-words">{body}</div>}>
							<div className="animate-section-in" onClick={onImgClick}>
								<Markdown className={MD_CLS} {...MD_IMG_PROPS}>
									{collapsePendingImages(body)}
								</Markdown>
							</div>
						</Suspense>
					) : null}
					{viewer}
				</div>
				{/* 附加说明（可不写）——mt-1.5 与上方消息预览拉开间距
				    （2026-11-07 collector_6062b81d「有点近，稍微加点间距」） */}
				<div className="mt-1.5 flex shrink-0 flex-col gap-1.5">
					<ExecutionFields {...execution} />
					<label htmlFor="shared-agent-note" className="text-[11px] leading-4 text-muted-foreground">
						{t("ed.share.agentNoteLabel")}
					</label>
					<textarea
						id="shared-agent-note"
						ref={taRef}
						value={note}
						onChange={(e) => setNote(e.target.value)}
						style={{ maxHeight: NOTE_MAX_H }}
						onKeyDown={(e) => {
							// ⌘/Ctrl+Enter 直接触发「交给 Agent」（2026-11-07
							// collector_4bb3cc56「command+enter 可以直接触发主动作」）：
							// 附加说明是多行输入（Enter 换行），主动作走组合键——
							// 回复框/追问框同一标准映射（lib/primary-submit 单点）；
							// send() 点击即关窗，双击/连按无处落点天然互斥
							if (isPrimarySubmit(e)) {
								e.preventDefault();
								send();
							}
						}}
						placeholder={t("ed.share.agentNoteHint")}
						className="thin-sb min-h-[3.5rem] w-full shrink-0 resize-none overflow-hidden rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring"
					/>
				</div>
				{/* 底部按钮行：默认**无分隔线**（2026-11-07 collector_6062b81d 用户
				    定案「下边不要加下划线啊！……默认不加！记住了」），纯间距 mt-4 */}
				<div className="mt-4 flex shrink-0 justify-end gap-2">
					<Button variant="secondary" onClick={onClose}>
						{t("common.cancel")}
					</Button>
					{/* min-w 定宽保留（collector_20e0037a 残影教训的防护带）——乐观
					    更新后点击即关窗，按钮不再进「发送中…」态、文案恒定，定宽
					    只是习惯性防位移 */}
					<Button className="min-w-42" onClick={send}>
						<Bot className="size-4" />
						{t("ed.share.agentConfirm")}
						{/* 键位标注（Editor 保存按钮同款惯例「用到保存键的地方都要
						    标」，2026-11-07 collector_4bb3cc56）。移动端不显示
						    （collector_c2f979fc：手机上没有物理快捷键说明的意义） */}
						{!isMobileUX && <Kbd>{prettyKey(PRIMARY_SUBMIT_KEY)}</Kbd>}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** 宿主（挂 Main）：事件只带 id，弹窗数据按 id 从可见池 live 现查（被撤回/
 *  删除时随数据关闭，与 ReplySharedHost 同口径）。失败重开：乐观更新关窗后
 *  派活失败，Host 把弹窗带原说明重新打开（2026-11-07 collector_551c6d55）。 */
export function SharedAgentHost({ pool }: { pool: Item[] }) {
	const [targetId, setTargetId] = useState<string | null>(null);
	// 失败重开时要恢复的说明（非空 = 重开态；关窗/成功即清）
	const [restoreExecution, setRestoreExecution] = useState<AgentExecution>();
	const [restoreNote, setRestoreNote] = useState<string | null>(null);
	useEffect(() => {
		const onEvt = (e: Event) => {
			const d = (e as CustomEvent<{ id?: string }>).detail;
			if (d?.id) {
				setTargetId(d.id);
				setRestoreExecution(undefined);
				setRestoreNote(null);
			}
		};
		window.addEventListener(OPEN_EVENT, onEvt);
		return () => window.removeEventListener(OPEN_EVENT, onEvt);
	}, []);
	const item = useMemo(
		() => (targetId != null ? pool.find((x) => x.id === targetId) ?? null : null),
		[targetId, pool]
	);
	useEffect(() => {
		if (targetId != null && !item) setTargetId(null);
	}, [targetId, item]);
	if (!item) return null;
	return (
		<SharedAgentDialog
			item={item}
			initialExecution={restoreExecution}
			initialNote={restoreNote ?? ""}
			onClose={() => {
				setTargetId(null);
				setRestoreExecution(undefined);
				setRestoreNote(null);
			}}
			onFailed={(note, selection) => {
				setRestoreExecution(selection);
				// 派活失败：带说明重开（toast 已报错，弹窗回来可直接改说明重发；
				// 期间条目被撤回/删除则 pool 现查落空、弹窗不开——toast 已交代）
				setTargetId(item.id);
				setRestoreNote(note);
			}}
		/>
	);
}
