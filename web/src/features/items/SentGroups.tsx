// ─── 已发送·按收件人分组列表（2026-10-28 collector_d4dcb084 分组化；
//     2026-10-29 collector_4e75ae96「已发送这边的分组要允许折叠，折叠状态
//     本地记忆」）───
// 组头即开关：头像 + 展示名 + 计数 + chevron，点击收拢/展开本组。收拢态
// 落 localStorage（**键带当前团队 app id**——组键是成员 uid / `__team__`，
// 切团队互不串味），默认全展开（分组是为了看清各收件人的发送量，折叠是
// 用户的主动收纳动作）。收拢用 grid-rows 0fr↔1fr 可插值高度动画
// （ReviewZone 同款，UI 一律动画化纪律）；内容保留挂载只做视觉收拢——
// 展开零重排、多选态勾选不受影响。
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, EyeOff, Users } from "lucide-react";
import { MemberAvatar } from "@/components/member-avatar";
import { Masonry } from "@/components/masonry";
import { firstScreen, threadIds } from "@/components/viewport-card";
import { isTouch } from "@/lib/platform";
import { useT } from "@/i18n";
import { currentAppId } from "@/lib/app-scope";
import { cn } from "@unified-service/ui/lib/utils";
import { SentCard } from "./SentCard";
import { ThreadCard } from "./ThreadCard";
import {
	isSentItem,
	sentGroupsOf,
	sentHasReplyRow,
	estimateSentCardHeight,
	estimateThreadCardHeight,
} from "./sent";
import { threadGroupsOf, type ThreadBundle } from "./share-thread";
import type { ReactionMap } from "./reactions";
import type { Item } from "@/lib/realtime";

/** 收拢组键存储键：数组 = 收拢中的组键。按团队 app 分域（组键是成员 uid，
 *  换团队后同名 `__team__` 不该继承别的团队的折叠记忆）。 */
function storageKey(): string {
	return `collector:sentCollapsed:${currentAppId()}`;
}

function readCollapsed(): Set<string> {
	try {
		const raw: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? "[]");
		if (!Array.isArray(raw)) return new Set();
		return new Set(raw.filter((k): k is string => typeof k === "string"));
	} catch {
		// 坏值/隐私模式：当作全展开，不阻断视图渲染
		return new Set();
	}
}

function SentGroupsImpl({
	items,
	teamProfile,
	selection,
	selecting,
	onOpen,
	onEdit,
	onToggleSelect,
	onRecall,
	onHide,
	onDelete,
	onHideGroup,
	onThread,
	replyCountOf,
	procDoneOf,
	onImageClick,
	onImageLongPress,
	onUrlClick,
	reactionMap,
	onReact,
}: {
	/** 当前视图条目（组件内先滤回 sent 集——搜索全局池混入的别人/普通条目不进分组）。 */
	items: Item[];
	teamProfile: { name: string; logo: string | null } | null;
	selection: Set<string>;
	selecting: boolean;
	/** 点卡片本体＝**预览**（2026-11-07 collector_18e7b75b「发送和收到的
	 *  条目，点击默认是预览吧」——推翻 2026-10-30 的点开即编辑）。 */
	onOpen: (item: Item) => void;
	/** 动作行「编辑」（Pencil）：显式进编辑弹窗（点卡片已是预览）。 */
	onEdit: (item: Item) => void;
	onToggleSelect: (id: string) => void;
	/** 单卡撤回（2026-11-08 collector_80f3b47d：撤回恢复）。
	 *  参数化签名（memo 协议）——Main 直传稳定引用。 */
	onRecall: (item: Item) => void;
	/** 组级一键隐藏（2026-11-03 collector_2d96849a「当前分组下的卡片，可
	 *  支持一键隐藏」）：组头 EyeOff——整组收进「已隐藏」折叠分组。确认
	 *  弹窗与批量执行在 Main 侧组装（组件只上报该组条目）。 */
	onHideGroup?: (items: Item[]) => void;
	/** 单卡隐藏（2026-11-02 collector_c2a125f2：主列表卡收进「已隐藏」分组）。
	 *  参数化签名（memo 协议，2026-11-08 collector_fe804c0c）：Main 直传
	 *  hideSent 稳定引用。 */
	onHide: (id: string) => void;
	/** 直接删除（2026-11-14 collector_9f9491f4）：confirmAndDelete 内置确认。 */
	onDelete?: (item: Item) => void;
	/** 查看整段对话（2026-10-30 collector_10904915）：回复消息卡上的
	 *  「回复自 X」行点击即开 ShareThreadDialog。 */
	onThread?: (item: Item) => void;
	/** 被回复条数（同一需求的另一方向）：原始消息卡显示「N 条回复」入口
	 *  ——找回复不用先翻到回复那条。Main 从可见池统计 replyOf 反查。 */
	replyCountOf?: (id: string) => number;
	/** 处理终态（2026-11-08 collector_5ebc340d 处理状态机）：线程上出现过
	 *  别人的回复 = 已处理——Main 线程推导逐条喂（「处理中」中间态卡片直读
	 *  metadata.shareProc，不经此参数）。参数化签名（memo 协议）。 */
	procDoneOf?: (id: string) => boolean;
	/** 点卡片首图放大（2026-11-02 collector_219f7ab5 消息卡直显首图）：
	 *  useImageViewer 委托（Main 的 onCardImgClick），逐卡透传。 */
	onImageClick?: (e: React.MouseEvent) => void;
	/** 点链接行（2026-11-04 collector_a8a797e7 消息卡链接行对齐一般卡片）：
	 *  Main 的 handleUrlClick（点复制 / ⌘点击跳转），逐卡透传。 */
	onUrlClick?: (url: string, mod?: boolean) => void;
	/** 触屏长按首图（2026-11-07 collector_d644013e「长按图片就要弹出操作
	 *  菜单」）：Main 注入只读图片菜单（复制图片/保存/复制链接），逐卡
	 *  透传经 CardSummary 首图手势消费。 */
	onImageLongPress?: (x: number, y: number, src: string) => void;
	/** 原生反应聚合表（2026-11-14 collector_386a283d）：发件侧消息卡显示
	 *  对方/团队的反应 chip（chat 属性，不是回复条目）。Main 从 reactions
	 *  订阅算一份，Map 引用稳定 → SentGroups/SentCard memo 友好。 */
	reactionMap?: ReactionMap;
	/** 点 chip = 切换我的反应（点已选的 = 取消）。 */
	onReact?: (item: Item, emoji: string, mine: string | null) => void;
}) {
	const { t } = useT();
	const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
	// 持久化跟随 state（含首帧同值写入——幂等，成本可忽略；写失败只丢记忆）
	useEffect(() => {
		try {
			localStorage.setItem(storageKey(), JSON.stringify([...collapsed]));
		} catch {
			/* 配额/隐私模式：本次会话内折叠照常可用 */
		}
	}, [collapsed]);
	const toggleGroup = useCallback((key: string) => {
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}, []);
	// 过滤 + 分组 memo（2026-11-08 collector_fe804c0c）：items 引用未变的
	// 渲染轮（FAB 开 sheet/保存收尾等 Main 级重渲）不再重复 filter+分组
	const sentItems = useMemo(() => items.filter(isSentItem), [items]);
	// 会话分组（2026-11-08 collector_3ae5be5b「同一个会话多个回复的，全部
	// 组合到一起显示，以会话为单位」）：收件人组内再按链根聚合——同段对话
	// 的多条消息合成一张会话卡，单条会话仍走原消息卡（SentCard）
	const groups = useMemo(
		() =>
			sentGroupsOf(sentItems).map((g) => ({
				...g,
				threads: threadGroupsOf(g.items),
			})),
		[sentItems]
	);
	// 组内瀑布流估算（回复行计入高度——replyCountOf 是活数据， useMemo 住
	// 避免每渲染新引用让 Masonry 的实测轮误判项集变化）；会话卡按条数估
	const estimate = useCallback(
		(t: ThreadBundle) =>
			t.items.length > 1
				? estimateThreadCardHeight(t.items)
				: estimateSentCardHeight(
						t.items[0]!,
						sentHasReplyRow(t.items[0]!, onThread ? replyCountOf?.(t.items[0]!.id) ?? 0 : 0)
					),
		[onThread, replyCountOf]
	);
	// 多选：会话卡整卡勾选（逐条对齐目标态——已全选则全取消，否则补齐）
	const toggleThread = useCallback(
		(ids: string[]) => {
			const select = !ids.every((id) => selection.has(id));
			for (const id of ids) {
				if (select !== selection.has(id)) onToggleSelect(id);
			}
		},
		[selection, onToggleSelect]
	);
	const viewport = firstScreen(threadIds);
	return (
		<>
			{groups.map((g) => {
				const open = !collapsed.has(g.key);
				const name = g.team
					? teamProfile?.name || t("ed.share.team")
					: g.name || t("main.sharedSenderFallback");
				return (
					// 组块进场轻落淡入（motions.css 单点）；组间节奏 mb-7
					<div key={g.key} className="mb-7 last:mb-0">
						{/* 组头即折叠开关（collector_1986aefd 质感：头像放大一号、
						    计数 muted 小 chip）；chevron 常驻右侧提示可折叠。
						    2026-11-03 collector_2d96849a：组头行加「隐藏本组」钮
						    （EyeOff，整组收进「已隐藏」）——独立 button 与折叠开关
						    并列（button 嵌 button 无效 HTML，SentCard 根节点同款
						    教训），桌面 hover 组头行浮现/触屏常显弱化（卡片动作钮
						    同款 isTouch 分支）；确认与批量执行在 Main 侧 */}
						<div className="group/head mb-3 flex w-full items-center gap-1.5">
							<button
								type="button"
								aria-expanded={open}
								onClick={() => toggleGroup(g.key)}
								title={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
								className="flex min-w-0 flex-1 items-center gap-2.5 text-left transition-colors"
							>
								{g.team ? (
									// 团队组头像（2026-10-29 collector_2cafd643）：团队档案
									// （logo/名）走 MemberAvatar 同款；未拉到回落灰 Users
									teamProfile ? (
										<MemberAvatar
											name={teamProfile.name}
											avatarUrl={teamProfile.logo}
											className="size-7 text-xs"
										/>
									) : (
										<span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
											<Users className="size-4" />
										</span>
									)
								) : (
									<MemberAvatar
										name={g.name || t("main.sharedSenderFallback")}
										avatarUrl={g.avatarUrl}
										className="size-7 text-xs"
									/>
								)}
								<span className="min-w-0 truncate text-sm font-medium">{name}</span>
								<span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
									{g.items.length}
								</span>
								<ChevronDown
									className={cn(
										"ml-auto size-4 shrink-0 text-muted-foreground/60 transition-transform duration-300",
										open && "rotate-180"
									)}
								/>
							</button>
							{onHideGroup && (
								<button
									type="button"
									aria-label={t("main.sentHideGroup")}
									title={t("main.sentHideGroup")}
									onClick={() => onHideGroup(g.items)}
									className={cn(
										"shrink-0 rounded-lg p-1.5 text-muted-foreground/70 transition-all hover:bg-muted hover:text-foreground",
										isTouch
											? "opacity-60"
											: "opacity-0 focus-visible:opacity-100 group-hover/head:opacity-100"
									)}
								>
									<EyeOff className="size-3.5" />
								</button>
							)}
						</div>
						{/* 组内容收拢（grid-rows 0fr↔1fr + 负 margin 补组头 mb-3；
						    内层 min-h-0 overflow-hidden 是 0fr 生效前提）。
						    呼吸位打在裁剪层本身（2026-10-30 collector_62480efb 修
						    正首版无效写法）：overflow 裁剪边 = 裁剪层自己的 padding
						    box，内层垫 div 推不动裁剪边——卡片壳 outset ring（1px
						    box-shadow）/hover 阴影/贴边多选 checkbox 仍被左右整圈
						    裁掉；-mx-2 px-2 打在裁剪层把裁剪边外推 8px（卡片视觉
						    位置不变）。纵向 padding 顶 0fr 收拢（实测残留 py 高度），
						    仅展开态挂、收拢态归零随高度过渡（outset-ring-clipped
						    /SettingsEntry 滚动层同配方）。
						    ⚠️ 顶部预算 ≥ 10px（2026-11-03 collector_9a7a3793
						    「hover 卡片 checkbox 上边缘被截断」）：首行卡的
						    checkbox 浮出卡顶 6px（-top-1.5），hover 整卡还有
						    -translate-y-0.5 再上浮 2px（absolute 的 checkbox
						    随卡同行）＋ 自身 shadow-sm 顶缘 ~1px——py-1.5 的
						    6px 静态贴边、hover 必越界被裁；pt-3（12px）覆盖
						    浮出＋上浮＋阴影仍有余量，底部只有卡阴影 pb-1.5 维持 */}
						<div
							className={cn(
								"grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
								open
									? "grid-rows-[1fr] opacity-100"
									: "grid-rows-[0fr] opacity-0 -mb-3"
							)}
						>
							<div
								className={cn(
									"min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
									open ? "pt-3 pb-1.5" : "py-0",
								)}
							>
								{/* 组内瀑布流（2026-11-02 collector_613b4da6「改成
								    瀑布流显示，跟首页收集箱的那个卡片排布差不多
								    就成」——推翻 collector_6238820d 的单列限 2xl
								    形态：限宽列表在桌面上卡宽仍 672px 比一般卡片
								    宽一倍；收集箱同款 Masonry（JS 分列 + FLIP +
								    退出幽灵 + 实测自愈，gap-4 与列数断点全同
								    CardGrid）——移动端 1 列全宽消息流形态不变。
								    身份仍由组头表达（发给谁），组内只排消息本体 */}
								<Masonry
									viewport={viewport(g.threads.length, open)}
									items={g.threads}
									estimate={estimate}
									keyOf={(t) => t.rootId}
								>
									{(t) =>
										t.items.length > 1 ? (
											<ThreadCard
												key={t.rootId}
												items={t.items}
												onThread={onThread}
												onOpen={onOpen}
												selected={t.items.every((it) => selection.has(it.id))}
												selecting={selecting}
												onToggle={() => toggleThread(t.items.map((it) => it.id))}
												onImageClick={onImageClick}
												onImageLongPress={onImageLongPress}
												onUrlClick={onUrlClick}
											/>
										) : (
											<SentCard
												key={t.items[0]!.id}
												item={t.items[0]!}
												onImageClick={onImageClick}
												onImageLongPress={onImageLongPress}
												onUrlClick={onUrlClick}
												// 参数化直传（memo 协议，2026-11-08 collector_fe804c0c）：
												// per-item 闭包每渲染新引用会打穿 SentCard memo——61 卡
												// 全量重渲（保存卡顿/黑块元凶）
												onOpen={onOpen}
												onEdit={onEdit}
												selected={selection.has(t.items[0]!.id)}
												selecting={selecting}
												onToggle={onToggleSelect}
												onRecall={onRecall}
												onHide={onHide}
												onDelete={onDelete}
												onThread={onThread}
												replyCount={replyCountOf?.(t.items[0]!.id)}
												procDone={procDoneOf?.(t.items[0]!.id) ?? false}
												reactions={reactionMap?.get(t.items[0]!.id)}
												onReact={onReact}
											/>
										)
									}
								</Masonry>
							</div>
						</div>
					</div>
				);
			})}
		</>
	);
}

// memo（2026-11-08 collector_fe804c0c）：Main 的 FAB 开 sheet / 保存收尾等
// editing 态变化会整树重渲——props 全稳定时已发送分组整体 bailout（61 卡
// 零重渲）；items 变化（transact 乐观更新）照常进来，卡级 memo 接力。
export const SentGroups = memo(SentGroupsImpl);
