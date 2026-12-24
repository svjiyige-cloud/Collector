// ─── 快捷反应 UI：chip 行 + 表情入口（2026-11-14 collector_386a283d）───
// 原生反应（见 reactions.ts）：chip = 消息上的反应聚合。
//
// 2026-11-14 collector_77536a72 交互定案：
// - 卡片上点 chip **不是直接取消**，而是弹出选择器（此前点自己的反应就
//   直接消失，用户实锤「怎么还直接消失了？应该弹 pop 选择才是啊」）。
// - 2026-11-15 collector_e5ed3349 / collector_400c946b 曾改为 QuickReaction
//   Button 一键直加（不弹选择器）；2026-11-16 collector_0853b8f8 推翻——
//   「不应该从零开始吗？我要点选啊」：入口钮未反应态不显示任何具体
//   emoji，点击一律弹选择器点选（详见 QuickReactionButton 注释）。
//   反应 chip 不放进消息体（挪到动作栏上方，见各预览）；chip 选择器
//   （ReactionChips 的 onToggle 分支）保留给外部展示卡片。
//
// 只出现在**收件视图卡片 / 收件预览 / 已发送预览**；对话记录/线程里刻意
// 不渲染（用户原话：反应不进回复、不进对话）。
import { useEffect, useState } from "react";
import { SmilePlus } from "lucide-react";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@unified-service/ui/components/popover";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import type { Item } from "@/lib/realtime";
import { QUICK_REACTIONS, type ReactionSummary } from "./reactions";
export type { ReactionSummary } from "./reactions";
import { sharedSenderOf } from "./shared-in";

/** 表情选择器内容（两处入口共用）：点一枚 = 应用并关闭。 */
function ReactionChooser({
	mine,
	onPick,
	label,
}: {
	mine: string | null;
	onPick: (emoji: string) => void;
	label: string;
}) {
	return (
		<div className="flex items-center gap-0.5" aria-label={label} role="group">
			{QUICK_REACTIONS.map((emoji) => (
				<button
					key={emoji}
					type="button"
					aria-pressed={mine === emoji}
					aria-label={emoji}
					className={cn(
						"rounded-md px-1.5 py-1 text-base leading-none transition-colors hover:bg-muted",
						mine === emoji && "bg-primary/10"
					)}
					onClick={() => onPick(emoji)}
				>
					{emoji}
				</button>
			))}
		</div>
	);
}

/** 反应 chip 行（无反应返回 null——不影响卡片既有排版/行高估算）。
 *  可交互时（传 onToggle）整行即选择器触发器：点任一枚 chip 弹表情列表
 *  （选中即应用/替换，选同一枚 = 取消）。 */
export function ReactionChips({
	summary,
	onToggle,
	className,
}: {
	summary?: ReactionSummary | null;
	/** 选表情后应用（emoji: 选择器里点的那枚；mine: 我当前的反应）。 */
	onToggle?: (emoji: string, mine: string | null) => void;
	className?: string;
}) {
	const { t } = useT();
	const [open, setOpen] = useState(false);
	if (!summary || summary.groups.length === 0) return null;
	const mine = summary.mine;
	const row = (props?: React.HTMLAttributes<HTMLDivElement>) => (
		<div
			{...props}
			className={cn("flex flex-wrap items-center gap-1", onToggle && "cursor-pointer", className)}
			// chip 点击不冒泡到卡片（卡片点击 = 打开预览/编辑）
			onClick={
				onToggle
					? (e) => {
							e.stopPropagation();
							props?.onClick?.(e);
						}
					: undefined
			}
		>
			{summary.groups.map((g) => {
				const names = g.uids.map((uid) => sharedSenderOf(uid).name.trim()).filter(Boolean);
				const title = names.length ? `${g.emoji} ${names.join("、")}` : g.emoji;
				return (
					<span
						key={g.emoji}
						title={title}
						aria-pressed={onToggle ? g.mine : undefined}
						className={cn(
							"inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs leading-none transition-colors",
							g.mine
								? "border-primary/40 bg-primary/10 text-primary"
								: "border-border bg-muted/40 text-muted-foreground",
							onToggle && "hover:bg-muted"
						)}
					>
						<span className="text-[13px] leading-none">{g.emoji}</span>
						{g.count > 1 && (
							<span className="tabular-nums text-[11px] leading-none">{g.count}</span>
						)}
					</span>
				);
			})}
		</div>
	);
	if (!onToggle) return row();
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={(props) => (
					<button
						type="button"
						{...props}
						aria-label={t("ed.share.react")}
						className="outline-hidden text-left"
					>
						{row()}
					</button>
				)}
			/>
			<PopoverContent align="start" className="w-auto p-1.5">
				<ReactionChooser
					mine={mine}
					label={t("ed.share.react")}
					onPick={(emoji) => {
						onToggle(emoji, mine);
						setOpen(false);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}

/** 快捷反应入口（收件卡动作行 + 收件/发件预览底部共用）。
 *  交互演进三段：
 *  - 2026-11-15 collector_e5ed3349 + collector_400c946b：一键直加（点一下
 *    直接把默认 👍 加为反应，再点取消），图标恒显 emoji（无反应显示
 *    QUICK_REACTION）。
 *  - 2026-11-16 collector_85a9a583：emoji 彩字不吃 CSS text 色，未反应态
 *    改灰度 emoji + 加号角标。
 *  - 2026-11-16 collector_0853b8f8 定案**推翻一键直加**（用户原话「添加表情
 *    怎么还残留着之前的👍？！我以前又没在这个条目上设置过表情！不应该
 *    从零开始吗？！我要点选啊」）：未反应的条目上**不渲染任何具体 emoji**
 *    （灰度 👍 也被读成「残留」），改显中立的 SmilePlus 图标；点击**弹选择
 *    器点选**（与卡片 chip 行的选择器同语义：选一枚 = 添加/替换，选当前
 *    枚 = 取消）。已反应态回显我的 emoji，点击同弹选择器（换/取消）。
 *
 *  ⚠️ 点选后必须立即有视觉反馈（同日审计实锤）：reactions 订阅未建立的
 *  窗口（刚重启 25s 内点的写乐观合并 opt-nokey 落空）里一键直加时代点击
 *  后按钮纹丝不动，用户连点 6 轮 create/delete 交替、净效果归零。现在
 *  pick 当场记组件级乐观 mine（见 opt），服务端帧追上即接管。 */
export function QuickReactionButton({
	item,
	summary,
	onToggle,
	className,
}: {
	item: Item;
	summary?: ReactionSummary | null;
	onToggle: (item: Item, emoji: string, mine: string | null) => void;
	className?: string;
}) {
	const { t } = useT();
	const [open, setOpen] = useState(false);
	// 乐观反馈：pick 后本端立即反映（null = 明确取消，也占位压住旧帧）；
	// summary 帧的 mine 追上乐观值即清除；5s 兜底过期（防陈旧乐观值压
	// 别端改动我的反应后的新帧）
	const [opt, setOpt] = useState<{ emoji: string | null; at: number } | null>(null);
	useEffect(() => {
		if (opt && summary?.mine === opt.emoji) setOpt(null);
	}, [summary, opt]);
	useEffect(() => {
		if (!opt) return;
		const tm = window.setTimeout(() => setOpt(null), 5_000);
		return () => window.clearTimeout(tm);
	}, [opt]);
	const mine = opt ? opt.emoji : summary?.mine ?? null;
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={(props) => (
					<button
						type="button"
						{...props}
						aria-label={mine ? t("ed.share.reacted", { emoji: mine }) : t("ed.share.react")}
						title={mine ? t("ed.share.reacted", { emoji: mine }) : t("ed.share.react")}
						aria-pressed={mine != null}
						// 不冒泡到卡片（卡片点击 = 打开预览/编辑），开合交给注入的 onClick
						onClick={(e) => {
							e.stopPropagation();
							e.preventDefault();
							props.onClick?.(e);
						}}
						className={cn(
							"relative outline-hidden rounded-md p-1 transition-colors hover:bg-muted/60",
							mine ? "text-foreground" : "text-muted-foreground/60 hover:text-foreground",
							className
						)}
					>
						{/* 图标/emoji 交叉淡入：grid 同格叠放、常驻 DOM 不 mount/unmount
						    （动画纪律）；容器定 size-6 保证两态尺寸一致不跳版 */}
						<span className="grid size-6 place-items-center">
							<span
								className={cn(
									"col-start-1 row-start-1 text-base leading-none transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
									mine ? "opacity-100" : "opacity-0"
								)}
							>
								{mine ?? ""}
							</span>
							<SmilePlus
								aria-hidden
								className={cn(
									"col-start-1 row-start-1 size-4 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
									mine ? "opacity-0" : "opacity-100"
								)}
							/>
						</span>
					</button>
				)}
			/>
			<PopoverContent align="start" className="w-auto p-1.5">
				<ReactionChooser
					mine={mine}
					label={t("ed.share.react")}
					onPick={(emoji) => {
						// 乐观先行（视觉立即反馈），再走写路径；选当前枚 = 取消
						setOpt({ emoji: emoji === mine ? null : emoji, at: Date.now() });
						onToggle(item, emoji, mine);
						setOpen(false);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}
