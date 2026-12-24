// ─── 已发送·消息卡（2026-10-28 collector_1b50cca5「我发送的条目应该定制化
//     显示，至少我要知道当时是发给谁的」；同日 collector_d4dcb084 分组化）───
// 发件侧消息卡——与收件侧 SharedCard 对称的消息流形态；2026-10-28 起按
// 收件人分组渲染（sentGroupsOf，组头 = 头像 + 展示名 + 计数）：**身份信息
// （发给谁）由组头表达**，卡片只留消息本体。2026-10-30 collector_1868b343
// 曾定「点卡片本体进编辑」（预览降为动作行「查看」）；**2026-11-07
// collector_18e7b75b 推翻**——「发送和收到的条目，点击默认是预览吧，要编辑
// 的话，显式点击编辑图标。另外，预览图标也不需要了」：点卡片＝SentPreview
// （收件人/时间/译文核对），编辑＝动作行 Pencil，「查看」预览钮退役。
// 2026-10-29 collector_e5c3080b：①标题/摘要复用一般条目体系（CardSummary
// ——列表/引用/键帽分段不再裸符号）；②卡片可查看元数据（MetaInfoSpot，
// 一般条目同款）与复制当前条目（copyItem）。根节点从 button 换 div：
// 动作钮都是 button，button 嵌 button 是无效 HTML（浏览器重排 DOM 破坏
// 结构）——div + role=button 保留键盘可达（SharedCard 动作行同款形态）。
// 2026-10-29 collector_1986aefd 质感打磨：「还是少了点质感，感觉有点粗糙」
// ①卡壳对齐一般条目卡片语言（vendor Card：bg-card 浮面 + shadow + 细
// ring + 大圆角，hover 上浮 −2px 加深阴影），弃 border 描边平面盒；
// ②元信息下沉——时间戳贴正文底部（消息气泡语义：正文是主角，时间/
// 译文标退居脚下），tabular-nums 等宽数字；③元数据图标常显在时间右侧
// （用户插话定案），复制 + 译文标收右侧动作组——桌面 hover 浮现 +
// focus-within 保键盘可达、触屏常显弱化 60%（item-card 多选 checkbox
// 同款 isTouch 分支），静态观感只剩正文 + 时间 + 元数据，降噪。
// 同日用户插话曾增补删除图标 + 多选删除；2026-10-30 collector_20476c75
// 用户定案推翻「**只需要撤回，不需要删除，撤回即是删除**」：删除钮退役，
// 原位换撤回（Undo2，recallShare 内置 confirmDialog 确认——「撤回时需要
// 确认」同条定案）；多选工具条同批从批量删除换批量撤回（SelectToolbar
// recallOnly，见 Main.tsx viewSent）。撤回 = 条目离开已发送回收集箱
// （对方看不到），不是删数据——hover 不用 destructive 红误导。
// ⚠️ 2026-11-08 collector_c1d7e4db 曾把撤回一并退役，collector_80f3b47d
// 纠正恢复撤回；同日 collector_6f769457 最终定案「删除功能是要的」——
// 条目侧删除全线恢复（卡片/编辑弹窗/多选批量，见 Main/Editor/item-card），
// 已发送侧保持撤回 + 隐藏。
import { memo } from "react";
import { CheckCheck, CornerUpLeft, Eye, EyeOff, History, Languages, Pencil, Send, Trash2, Undo2 } from "lucide-react";
import { Badge } from "@unified-service/ui/components/badge";
import { Checkbox } from "@unified-service/ui/components/checkbox";
import { AgentBadge } from "@/components/agent-badge";
import { CopyButton, hueStyle } from "@/components/card-blocks";
import { CardSummary } from "@/components/card-summary";
import { MetaInfoSpot } from "@/components/meta-spot";
import { isAgentSource } from "@/lib/cards";
import { isTouch, modPrefix } from "@/lib/platform";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";
import { copyItem } from "./copy";
import { SentBadge } from "./SentBadge";
import { currentLang } from "./share";
import { readCountOf, shareReadStateOf, useTeamReadMembers } from "./share-read";
import { shareProcOf, shareProcPhaseOf } from "./share-proc";
import { ProcBadge } from "./ProcBadge";
import { sharedTranslationOf } from "./share-translate";
import { translationDiffers } from "./share";
import { ReadRosterSpot } from "./read-roster";
import { sentUpdatedOf } from "./share-update";
import { sentAtOf, sentTranslationOf, messageStampOf } from "./sent";
import { ReactionChips } from "./reaction-button";
import type { ReactionSummary } from "./reactions";
import { replyRefOf, replyTargetLabelOf } from "./share-thread";
import { myUid } from "@/lib/platform-auth";
import type { Item } from "@/lib/realtime";

/** 消息时间（本地时区，SharedCard 同款）：今只显钟点，更早 M月D日——
 *  单点在 sent.ts 的 messageStampOf（会话卡 ThreadCard 同口径）。 */
const sentWhen = messageStampOf;

// ⚠️ memo 协议（2026-11-08 collector_fe804c0c 已发送视图 FAB 保存卡顿/黑块）：
// 本卡随已发送视图成组渲染（主列表分组 + 已撤回/已隐藏），61 卡量级下
// 「无 memo + per-item 闭包 props」= 每次 Main 渲染（FAB 开/关 sheet、
// transact 乐观更新、保存收尾）全量重渲 61 张消息卡，真机实测保存一次
// ~1.15s long task（+341ms 帧洞 = 黑块本体）。回调全部参数化（收 item/id
// 而非闭包捕获），调用方传稳定引用 + memo 浅比较——ItemCardSelectable
// 2026-10-14 同款配方迟到补课。
function SentCardImpl({
	item,
	onOpen,
	onEdit,
	showSentBadge,
	selected,
	selecting,
	onToggle,
	onRecall,
	onHide,
	onDelete,
	onUnhide,
	onResend,
	onThread,
	replyCount,
	procDone,
	onImageClick,
	onImageLongPress,
	onUrlClick,
	reactions,
	onReact,
}: {
	item: Item;
	onOpen: (item: Item) => void;
	/** 本条消息的原生反应聚合（2026-11-14 collector_386a283d）：发件侧也要
	 *  看得见对方/团队的反应——反应是消息属性，不是回复条目。 */
	reactions?: ReactionSummary | null;
	/** 点 chip 切换我的反应（发送者自己也能在群发消息上加一枚）。 */
	onReact?: (item: Item, emoji: string, mine: string | null) => void;
	/** 显式「编辑」：打开编辑弹窗（2026-11-07 collector_18e7b75b「发送和
	 *  收到的条目，点击默认是预览吧，要编辑的话，显式点击编辑图标。另外，
	 *  预览图标也不需要了」——点卡片本体改为预览，编辑降为显式图标）。
	 *  「已撤回」分组的卡不传（撤回条目点开就是编辑，无预览形态）。 */
	onEdit?: (item: Item) => void;
	/** 挂「发给 X」发送徽标（2026-11-02 collector_0ee50335「已隐藏条目那边
	 *  要挂已发送 Badge」）：主列表有收件人组头（身份在组头不重复），
	 *  「已隐藏」折叠分组无组头、跨收件人混排——徽标是唯一身份来源
	 *  （收件侧已隐藏分组 arrow 变体同逻辑）。 */
	showSentBadge?: boolean;
	/** 多选态（一般条目 checkbox 同款协议）：勾选即进选择模式。 */
	selected?: boolean;
	selecting?: boolean;
	onToggle?: (id: string) => void;
	/** 单卡撤回（动作组末段的 Undo2；recallShare 内置确认——2026-10-30
	 *  collector_20476c75 删除钮退役，撤回一家承担「从已发送移除」）。
	 *  2026-11-02 collector_f606093c 起撤回落位＝「已撤回」折叠分组
	 *  （不回收集箱），主列表卡仍走这里。2026-11-08 collector_80f3b47d
	 *  纠正误退役：撤回恢复。 */
	onRecall?: (item: Item) => void;
	/** 隐藏（2026-11-02 collector_c2a125f2「要支持隐藏，而不是删除」）：
	 *  主列表卡的 EyeOff——收进视图底部「已隐藏」折叠分组（不撤回、
	 *  对方不受影响、可恢复；与收件侧隐藏对称的视线收纳）。 */
	onHide?: (id: string) => void;
	/** 直接删除（2026-11-14 collector_9f9491f4「像这条我发送的消息，允许
	 *  直接删除」）：动作组末位，confirmAndDelete 内置确认；行删除 = 我的
	 *  行从库里消失（收件侧随行级权限同步不可见），与「撤回」互补——
	 *  撤回是留档可重发，删除是彻底清掉。 */
	onDelete?: (item: Item) => void;
	/** 恢复显示（「已隐藏」分组的卡）：Eye——卡片回原收件人分组。 */
	onUnhide?: (id: string) => void;
	/** 重新发送（「已撤回」分组的卡，2026-11-02 collector_f606093c）：
	 *  Send——shareToUid 恢复原收件人 + 清撤回留档，对方重新可见。 */
	onResend?: (item: Item) => void;
	/** 查看整段对话（2026-10-30 collector_10904915）：只在回复消息上有——
	 *  「回复自 X」行点击即开线程弹窗（share-thread.ts 的链聚合）。 */
	onThread?: (item: Item) => void;
	/** 被回复的条数（2026-10-30 collector_10904915 另一方向）：>0 时显示
	 *  「N 条回复」行——原始消息上也能进整段对话，找回复不用先翻到回复那条。 */
	replyCount?: number;
	/** 已处理（2026-11-08 collector_5ebc340d 处理状态机）：线程上出现过别人
	 *  的回复——Main 的 sentProcDone 推导喂布尔；「处理中」中间态卡片直读
	 *  metadata.shareProc（live 推送跟随），不经此参数。 */
	procDone?: boolean;
	/** 点首图放大（2026-11-02 collector_219f7ab5「里边有一张图片，但我在
	 *  条目上看不出来……直接就显示图片啊」）：消息卡直显首图后的放大
	 *  通道——一般条目卡同款 useImageViewer 委托（Main 注入），经
	 *  CardSummary → CardImage，点图不触发卡片点开编辑。 */
	onImageClick?: (e: React.MouseEvent) => void;
	/** 点链接行（2026-11-04 collector_a8a797e7「链接怎么没在卡片上渲染？
	 *  要向一般的卡片靠齐」）：一般条目卡 onUrlClick 同语义（点复制 /
	 *  ⌘修饰键跳转，Main 注入 handleUrlClick），经 CardSummary 渲染的
	 *  裸链接行消费。 */
	onUrlClick?: (url: string, mod?: boolean) => void;
	/** 触屏长按首图（2026-11-07 collector_d644013e「长按图片就要弹出操作
	 *  菜单」）：经 CardSummary 首图手势触发——Main 注入只读图片菜单
	 *  （复制图片/保存/复制链接，无移除）。 */
	onImageLongPress?: (x: number, y: number, src: string) => void;
}) {
	const { t } = useT();
	const translated = sentTranslationOf(item) != null;
	// 已更新小标（2026-11-02 collector_a656f14d「卡片上也要能看到有更新的
	// 指示」）：发送方视角 = 改过就有（shareHistory 非空；多端场景另一端改
	// 的这边也亮）；History 图标归左组展示类标志（译文标/已读标同槽，
	// collector_16f399f6 口径——展示类不与操作按钮混排）
	const upd = sentUpdatedOf(item);
	// 已读三态（2026-11-02 collector_e77a534f「我发给整个团队的消息，要知道
	// 谁看过了谁没看过」）：全部已读 = 绿双勾、部分已读 = 灰双勾、没人读过
	// 不渲染；title 是 hover tooltip 名单——已读谁/未读谁逐行可辨（原生
	// title \n 换行）。分母 = 当前团队成员（排除自己），成员表缺失时降级
	// 「N 人已读」灰标（算不出全/部分）。单发 = 读者一人（读了即全读绿、
	// title 显已读时刻——collector_16f399f6 旧口径保留）
	const members = useTeamReadMembers();
	const readState = shareReadStateOf(item, members, myUid());
	const nameSep = currentLang() === "en" ? ", " : "、";
	const readTitle =
		readState.status === "none"
			? null
			: item.shareToUid !== "__team__"
				? readState.readers[0]
					? t("main.sent.readAt", { time: sentWhen(readState.readers[0].at) })
					: null
				: readState.status === "unknown"
					? t("main.sent.readN", { n: readCountOf(item) })
					: readState.status === "all"
						? t("main.sent.readStateAll", {
								n: readState.total,
								names: readState.readers.map((r) => r.name).join(nameSep),
							})
						: [
								t("main.sent.readStatePart", {
									read: readState.readers.length,
									total: readState.total,
								}),
								t("main.sent.readList", {
									names: readState.readers.map((r) => r.name).join(nameSep),
								}),
								t("main.sent.unreadList", {
									names: readState.pending.map((p) => p.name).join(nameSep),
								}),
							].join("\n");
	// 回复指针（2026-10-30 collector_10904915「在已发送条目那边，至少要能
	// 看到我是针对哪个条目做的回复」）：目标摘要 = 发送时存的快照（原条目
	// 撤回/删除也不丢），无快照的旧数据不出行
	const replyTo = replyRefOf(item) ? replyTargetLabelOf(item) : null;
	// 处理状态（2026-11-08 collector_5ebc340d「认领状态和进度显示」）：done =
	// Main 线程推导（别人的回复到达）；claimed = metadata.shareProc（「交给
	// Agent 处理」时 gw 旁路写回，live 推送跟随）。两者皆无 → 只看已读三态
	const proc = shareProcPhaseOf(item, procDone ?? false);
	const procClaimedAt = shareProcOf(item)?.at ?? 0;
	// Agent 代发（2026-11-08 collector_e3ec8d50「像这条消息是 Agent 代发的，
	// 怎么没有特别样式或明确标识？！看着跟我发的一样！」）：发件侧此前只有
	// 小圆标/无任何标记，和用户手写发出的消息卡完全同形——labeled 文字胶囊
	// 明示「Agent 代发」（收件侧 item-card 已同款，见 AgentBadge 头注释）
	const agentSent = isAgentSource(item.source);
	// Agent 代发行「观看者译文」主显（2026-11-09 collector_f2658dd8「Agent
	// 回复对我这边的显示咋还是英文」）：agent 替我写给对方的内容常为对方
	// 语言，对话记录弹窗（collector_34ef273c）已有译文主显——已发送卡片是
	// 我回看的高频面，同口径：有我的语言译文时卡片正文主显译文（译文生成
	// 中/无译文原样，watcher 补完 live 翻转）。原件原文进预览对照。
	const agentTr = agentSent ? sharedTranslationOf(item) : null;
	const agentTrOk = agentTr && translationDiffers(item, agentTr) ? agentTr : null;
	return (
		<div
			role="button"
			tabIndex={0}
			onClick={() => onOpen(item)}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onOpen(item);
				}
			}}
			// 定位锚（item-card 同款）：发送后 jumpToItem(id,·,sent) 跳进本视图
			// 滚动高亮靠 [data-item-id] 找卡片
			data-item-id={item.id}
			// 触屏不挂 focus ring（2026-11-09 collector_8b49a054 同根因，会话卡
			// 行同款修法）：Android 返回键关预览后焦点归还卡片 → :focus-visible
			// 灰框残留；触摸设备无键盘焦点语义，桌面键盘导航照常保留
			className={cn(
				"group/card relative flex w-full cursor-pointer flex-col rounded-2xl border bg-card p-4 text-left shadow-sm ring-1 ring-foreground/5 card-hover dark:ring-foreground/10",
				!isTouch && "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
			)}
		>
			{/* 多选 checkbox：贴纸式浮出卡片左上角（item-card 同款形态——
			    selecting/selected 常显、触屏半透明、桌面 hover 浮现）；勾选只
			    归 checkbox，多选态点卡片仍进编辑（一般条目同语义） */}
			{onToggle && (
				<div
					className={cn(
						"absolute -top-1.5 -left-1.5 z-10 transition-opacity motion-reduce:transition-none",
						selecting || selected
							? "opacity-100"
							: isTouch
								? "scale-90 opacity-50"
								: "opacity-0 group-hover/card:opacity-100 focus-within:opacity-100"
					)}
					onClick={(e) => e.stopPropagation()}
				>
					<Checkbox
						checked={selected}
						onCheckedChange={() => onToggle(item.id)}
						className="size-5 rounded-[0.4rem] border border-foreground/25 bg-background/70 shadow-sm backdrop-blur-sm dark:bg-card/70"
					/>
				</div>
			)}
			<CardSummary
				/* agent 代发行译文主显（collector_f2658dd8）：伪 item 只换正文，
				    标题置空让 CardSummary 走正文首行口径（译文即内容） */
				src={agentTrOk ? { ...item, title: "", body: agentTrOk.text } : item}
				onImageClick={onImageClick}
				onImageLongPress={onImageLongPress}
				onUrlClick={onUrlClick}
			/>
			{/* 回复自 X（2026-10-30 collector_10904915）：发件侧至少要能看出
			    这条是针对哪条回复的——点击看整段对话（已发送视图里点卡片本体
			    是编辑，按钮 stopPropagation 不误触）；max-w-full 防长摘要
			    撑宽布局视口（WebView ICB 坑）。
			    反方向（被回复的原始消息）显「N 条回复」，同样点进整段对话 */}
			{(replyTo || (replyCount ?? 0) > 0) && onThread && (
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						onThread(item);
					}}
					className="mt-2 flex w-fit max-w-full items-center gap-1 rounded-lg bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
				>
					<CornerUpLeft className="size-3 shrink-0" />
					<span className="min-w-0 truncate">
						{replyTo ? (
							<>
								{t("main.thread.replyTo")}
								<span className="ml-1 text-foreground/75">{replyTo}</span>
							</>
						) : (
							t("main.thread.replies", { n: replyCount })
						)}
					</span>
				</button>
			)}
			{/* 徽标/标签行（2026-11-02 collector_008e1336「发给 xxx 的 Badge
			    不要挤到元信息那行！要独立成行，和 tags 一行」）：与一般条目卡
			    的标签行同形——独立一行 flex wrap，SentBadge 领首（「已隐藏」
			    分组无组头、徽标是唯一身份来源），tags chips 同排跟随（item-card
			    同款 Badge secondary + hueStyle）。主列表身份由组头表达不挂
			    徽标，但条目带的 tags 照常进本行（信息不丢）。
			    2026-11-08 collector_81f6e81f 用户定案：处理状态徽章也从元信息
			    行（时间/信息图标之间）挪到本行——「时间和信息图标那边不要再放
			    其他东西了，那个已处理徽标放到 tag 行的位置」 */}
			{(showSentBadge || agentSent || proc || (item.tags?.length ?? 0) > 0) && (
				<div className="mt-2 flex flex-wrap items-center gap-1.5">
					{showSentBadge && <SentBadge item={item} />}
					{/* Agent 代发胶囊（collector_e3ec8d50）：发件侧身份明示——
					    「我发的」与「Agent 代我发的」一眼可辨 */}
					{agentSent && <AgentBadge source={item.source} labeled />}
					{/* 处理状态徽章（2026-11-08 collector_5ebc340d 处理状态机；
					    2026-11-09 collector_7388d950 抽公共件 ProcBadge——发给我
					    的卡与会话卡同款） */}
					{proc && <ProcBadge phase={proc} claimedAt={procClaimedAt || undefined} />}
					{(item.tags ?? []).map((tag, i, arr) => (
						<Badge key={tag} variant="secondary" style={hueStyle(arr, i)} className="tag-tone text-[11px]">
							{tag}
						</Badge>
					))}
				</div>
			)}
			{/* 原生反应 chip 行（2026-11-14 collector_386a283d）：发件侧也看得见
			    对方/团队的反应；点 chip = 切换我的反应（群发消息自己也能加一枚）。
			    无反应时组件返回 null，不占位 */}
			<ReactionChips
				summary={reactions}
				onToggle={
					onReact
						? (emoji, mine) => onReact(item, emoji, mine)
						: undefined
				}
				className="mt-2"
			/>
			{/* 元信息行贴底（消息气泡时间戳语义，collector_1986aefd）：时间 +
			    元数据图标常显在左（用户定案「元数据图标放时间右侧」），动作
			    钮收右侧动作组（复制贴编辑侧、隐藏收尾最右——2026-11-08
			    collector_d2077127 隐藏与复制对调；
			    2026-10-30 collector_20476c75 删除钮换撤回钮；桌面 hover 浮现、
			    触屏常显弱化）——动作钮自带 stopPropagation 不触发卡片点开。
			    「编辑」（Pencil，2026-11-07 collector_18e7b75b）＝编辑弹窗的
			    显式入口——点卡片本体改为预览（SentPreview：收件人/时间/译文
			    核对），预览钮不另设。
			    2026-11-02 collector_16f399f6：译文标/已读标这类**展示类标志**
			    归左组（元信息图标右侧，常显）——不与操作按钮混排；已读指示
			    「确实已读才显示，未读不占位」（推翻 2026-10-30 collector_8fc7075b
			    的全移除——那版已读/未读都在卡片上常驻，噪音来源正是未读态；
			    现在未读静默，回执 live 推送到达时才亮）；同日 collector_e77a534f
			    升级三态：全读绿 / 部分读灰 / 没人读不渲染，title 带
			    已读·未读名单；同日 collector_008e1336 发送徽标移出本行、
			    进上方独立的徽标/标签行（不再与时间/动作钮挤排）。
			    2026-11-08 collector_81f6e81f：**本行只留时间 + 元信息图标 +
			    展示类标志**——处理状态徽章已按用户定案移到上方徽标/标签行，
			    别再往时间与信息图标之间塞任何东西 */}
			<div className="mt-2.5 flex items-center gap-2 text-[11px] text-muted-foreground/80">
				<span className="shrink-0 tabular-nums">{sentWhen(sentAtOf(item))}</span>
				<MetaInfoSpot item={item} />
				{translated && (
					<Languages
						className="size-3.5 shrink-0 text-muted-foreground/70"
						aria-label={t("main.sent.translated")}
					/>
				)}
				{upd && (
					<span
						title={t("card.editedBadge.titleAt", { time: sentWhen(upd.at) })}
						className="inline-flex shrink-0"
					>
						<History
							className="size-3.5 text-sky-600 dark:text-sky-400"
							aria-label={t("card.editedBadge.titleAt", { time: sentWhen(upd.at) })}
						/>
					</span>
				)}
				{readTitle && (
					// 已读名单弹层（2026-11-05 collector_63cf87f2「点双勾 tooltip
					// 显示哪些成员读了哪些没读」）：原生 title 触屏端不显示——
					// 移动端点双勾弹逐行名单（已读带时刻/未读降透明），桌面 hover
					// Tooltip 同内容；全读绿/部分灰三态不变（collector_e77a534f）
					<ReadRosterSpot state={readState} fallbackCount={readCountOf(item)}>
						<CheckCheck
							className={cn(
								"size-3.5",
								readState.status === "all"
									? "text-emerald-600 dark:text-emerald-400"
									: "text-muted-foreground/70"
							)}
							aria-label={readTitle}
						/>
					</ReadRosterSpot>
				)}
				<span
					className={cn(
						"ml-auto flex shrink-0 items-center transition-opacity motion-reduce:transition-none",
						isTouch
							? "opacity-60"
							: "opacity-0 focus-within:opacity-100 group-hover/card:opacity-100"
					)}
				>
					{/* 编辑动作（2026-11-08 collector_4157c11b「Agent 写的条目
					    不需要编辑」）：agent 代发条目不渲染 Pencil——它走
					    openItem 也是进 Agent 预览（非编辑器），标签与行为不符 */}
					{onEdit && !isAgentSource(item.source) && (
						<button
							type="button"
							aria-label={t("common.edit")}
							title={t("common.edit")}
							onClick={(e) => {
								e.stopPropagation();
								onEdit(item);
							}}
							className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
						>
							{/* 2026-11-07 collector_18e7b75b：点卡片 = 预览（原
							    Maximize2「查看」钮退役——它和点卡片重复），编辑
							    改成这枚显式 Pencil */}
							<Pencil className="size-3.5" />
						</button>
					)}
					{/* 复制（2026-11-08 collector_d2077127 与隐藏钮对调——隐藏收尾
					    最右，复制移编辑侧原隐藏位） */}
					<CopyButton
						onCopy={(m) => copyItem(item, m)}
						label={t("common.copy")}
						title={t("card.copy.title", { mod: modPrefix })}
						iconClass="size-3.5"
						className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
					/>
					{onUnhide && (
						<button
							type="button"
							aria-label={t("main.sentUnhide")}
							title={t("main.sentUnhide")}
							onClick={(e) => {
								e.stopPropagation();
								onUnhide(item.id);
							}}
							className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
						>
							<Eye className="size-3.5" />
						</button>
					)}
					{onResend && (
						<button
							type="button"
							aria-label={t("main.sentResend")}
							title={t("main.sentResend")}
							onClick={(e) => {
								e.stopPropagation();
								onResend(item);
							}}
							className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
						>
							<Send className="size-3.5" />
						</button>
					)}
					{onRecall && (
						<button
							type="button"
							aria-label={t("ed.share.recall")}
							title={t("ed.share.recall")}
							onClick={(e) => {
								e.stopPropagation();
								onRecall(item);
							}}
							className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
						>
							<Undo2 className="size-3.5" />
						</button>
					)}
					{/* 隐藏（2026-11-08 collector_d2077127「隐藏按钮放最右侧，
					    和复制按钮对调」——EyeOff 收尾动作组末位） */}
					{onHide && (
						<button
							type="button"
							aria-label={t("main.sentHide")}
							title={t("main.sentHide")}
							onClick={(e) => {
								e.stopPropagation();
								onHide(item.id);
							}}
							className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
						>
							<EyeOff className="size-3.5" />
						</button>
					)}
					{onDelete && (
						<button
							type="button"
							aria-label={t("common.delete")}
							title={t("common.delete")}
							onClick={(e) => {
								e.stopPropagation();
								onDelete(item);
							}}
							className="rounded-lg p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-destructive"
						>
							<Trash2 className="size-3.5" />
						</button>
					)}
				</span>
			</div>
		</div>
	);
}

export const SentCard = memo(SentCardImpl);
