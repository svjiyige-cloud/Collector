// ─── 已发送视图底部折叠分组：「已撤回」+「已隐藏」（2026-11-02
//     collector_f606093c「我发送的消息如果撤回了，要放到已撤回折叠分组，
//     不要放到收集箱！」+ collector_c2a125f2「要支持隐藏，而不是删除」）───
// 与收件侧 SharedHiddenSection（collector_jvgkrkik）同形态的收容区：
// 组头即开关 + grid-rows 0fr↔1fr 收拢动画 + 裁剪层呼吸位（-mx-2 px-2，
// collector_62480efb 配方——outset ring/阴影不切边）；默认折叠、展开态
// 本地记忆（键带团队 app id，切团队不串味）。卡片仍是 SentCard 消息形态，
// 动作行按分组语义换钮：
// - 已撤回 = 「重新发送」（restoreShare：shareToUid 恢复原收件人，对方
//   重新可见）——撤回的条目不再回收集箱（isRecalledSentItem 排除），这里
//   是它们的家；
// - 已隐藏 = 「恢复显示」（Eye——回原收件人分组；纯视线收纳，对方那边
//   从未受影响）。
import { useExitKeep } from "@/lib/enter-exit";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, EyeOff, Undo2 } from "lucide-react";
import { MemberAvatar } from "@/components/member-avatar";
import { Masonry } from "@/components/masonry";
import { useT } from "@/i18n";
import { currentAppId } from "@/lib/app-scope";
import { cn } from "@unified-service/ui/lib/utils";
import { sentGroupsOf } from "./sent";
import type { Item } from "@/lib/realtime";

/** 展开态存储键（按团队 app 分域——SharedHiddenSection/SentGroups 同款语义）。 */
function storageKey(which: "recalled" | "hidden"): string {
	return `collector:sent${which === "recalled" ? "Recalled" : "Hidden"}Open:${currentAppId()}`;
}

/** 默认折叠：「收起来」的本意就是别占视线，想看才点开。 */
function readOpen(which: "recalled" | "hidden"): boolean {
	try {
		return localStorage.getItem(storageKey(which)) === "1";
	} catch {
		return false;
	}
}

/** 折叠分组壳（两组共用骨架）：组头 = 图标 + 标题 + 计数 + chevron。 */
function SentFoldSection({
	which,
	icon,
	title,
	count,
	children,
}: {
	which: "recalled" | "hidden";
	icon: ReactNode;
	title: string;
	count: number;
	children: ReactNode;
}) {
	const { t } = useT();
	const [open, setOpen] = useState(() => readOpen(which));
	const { visible } = useExitKeep(open, 300);
	// 持久化跟随 state（首帧同值写入幂等；写失败只丢记忆）
	useEffect(() => {
		try {
			localStorage.setItem(storageKey(which), open ? "1" : "0");
		} catch {
			/* 配额/隐私模式：本次会话内照常可用 */
		}
	}, [open, which]);
	const toggle = useCallback(() => setOpen((v) => !v), []);
	// 没有收容条目 = 分组整体退场（不占位、不留空标题）
	if (count === 0) return null;
	return (
		<div className="animate-section-in mt-9 border-t pt-5">
			<button
				type="button"
				aria-expanded={open}
				onClick={toggle}
				title={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
				className="mb-3 flex w-full items-center gap-2.5 text-left transition-colors"
			>
				<span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground/60">
					{icon}
				</span>
				<span className="min-w-0 truncate text-sm font-medium text-muted-foreground">
					{title}
				</span>
				<span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
					{count}
				</span>
				<ChevronDown
					className={cn(
						"ml-auto size-4 shrink-0 text-muted-foreground/60 transition-transform duration-300",
						open && "rotate-180"
					)}
				/>
			</button>
			{/* 收拢动画与裁剪层呼吸位：SharedHiddenSection / SentGroups 同配方 */}
			<div
				className={cn(
					"grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
					open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 -mb-3"
				)}
			>
				<div
					className={cn(
						"min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
						open ? "py-1.5" : "py-0"
					)}
				>
					{(open || visible) && children}
				</div>
			</div>
		</div>
	);
}

/** 「已撤回」分组：撤回的成员/团队消息（isRecalledSentItem 口径）——
 *  不回收集箱（收集箱 pool 同谓词排除），展开可一键重新发送。 */
export function SentRecalledSection({
	items,
	children,
}: {
	/** 已撤回条目（Main 组装，已过搜索/标签过滤、未归档）。 */
	items: number;
	/** 卡片渲染（Main 组装：SentCard + 重新发送钮）。 */
	children: ReactNode;
}) {
	const { t } = useT();
	return (
		<SentFoldSection
			which="recalled"
			icon={<Undo2 className="size-4" />}
			title={t("main.sentRecalledTitle")}
			count={items}
		>
			{children}
		</SentFoldSection>
	);
}

/** 「已隐藏」分组：主动隐藏的已发送消息（sentHidden 集合）——视线收纳，
 *  对方不受影响，展开可一键恢复显示。2026-11-06 collector_15d27bc7 用户
 *  需求「已隐藏的部分，也按用户分组吧」：组内再按收件人分组（sentGroupsOf
 *  与主列表同口径——群发恒前、成员组按最新发送时刻倒序），组头 = 头像 +
 *  展示名 + 计数 + chevron（可折叠，收拢态本地记忆）——身份信息进组头后
 *  卡片的发送徽标退役（与主列表「组头已表达身份，卡不重复」同口径）。
 *  卡片渲染与瀑布流估算由 Main 经 children/estimate 组装（SentCard 消息
 *  形态 + 恢复显示钮）。 */
export function SentHiddenSection({
	items,
	teamProfile,
	children,
	estimate,
}: {
	/** 已隐藏条目（Main 组装，已过搜索/标签过滤、未归档）。 */
	items: Item[];
	/** 团队档案（群发组的组头头像/名，Main 的 teamProfile）。 */
	teamProfile: { name: string; logo: string | null } | null;
	/** 单卡渲染（Main 组装：SentCard + 恢复显示钮/撤回/对话）。 */
	children: (item: Item) => ReactNode;
	/** 组内瀑布流高度估算（回复行是活数据，Main 按 replyCounts 现算传入）。 */
	estimate: (item: Item) => number;
}) {
	const { t } = useT();
	return (
		<SentFoldSection
			which="hidden"
			icon={<EyeOff className="size-4" />}
			title={t("main.sentHiddenTitle")}
			count={items.length}
		>
			<SentHiddenGroups items={items} teamProfile={teamProfile} estimate={estimate}>
				{children}
			</SentHiddenGroups>
		</SentFoldSection>
	);
}

/** 已隐藏分组的收件人组收拢态存储键（数组 = 收拢中的组键；按团队 app 分域
 *  ——与主列表 SentGroups 的收拢记忆**分开存**：同一收件人在主列表展开、
 *  在已隐藏里收拢是两个独立动作，共用一键会互相打架）。 */
function hiddenCollapsedKey(): string {
	return `collector:sentHiddenCollapsed:${currentAppId()}`;
}

function readHiddenCollapsed(): Set<string> {
	try {
		const raw: unknown = JSON.parse(localStorage.getItem(hiddenCollapsedKey()) ?? "[]");
		if (!Array.isArray(raw)) return new Set();
		return new Set(raw.filter((k): k is string => typeof k === "string"));
	} catch {
		// 坏值/隐私模式：当作全展开，不阻断视图渲染
		return new Set();
	}
}

/** 已隐藏组内按收件人分组渲染（组头形态/收拢动画/呼吸位与 SentGroups 同款，
 *  尺寸整体收小一号——这里是收容区不是身份区，组头不与主列表抢视觉层级）。 */
function SentHiddenGroups({
	items,
	teamProfile,
	children,
	estimate,
}: {
	items: Item[];
	teamProfile: { name: string; logo: string | null } | null;
	children: (item: Item) => ReactNode;
	estimate: (item: Item) => number;
}) {
	const { t } = useT();
	const [collapsed, setCollapsed] = useState<Set<string>>(readHiddenCollapsed);
	// 持久化跟随 state（首帧同值写入幂等；写失败只丢记忆）
	useEffect(() => {
		try {
			localStorage.setItem(hiddenCollapsedKey(), JSON.stringify([...collapsed]));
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
	const groups = sentGroupsOf(items);
	return (
		<>
			{groups.map((g) => {
				const open = !collapsed.has(g.key);
				const name = g.team
					? teamProfile?.name || t("ed.share.team")
					: g.name || t("main.sharedSenderFallback");
				return (
					<div key={g.key} className="mb-5 last:mb-0">
						{/* 组头即折叠开关（SentGroups 同形态；无组级隐藏钮——这里的卡
						    本就在「已隐藏」收容区里） */}
						<button
							type="button"
							aria-expanded={open}
							onClick={() => toggleGroup(g.key)}
							title={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
							className="mb-2.5 flex w-full items-center gap-2.5 text-left transition-colors"
						>
							{g.team ? (
								// 团队组头像：档案未拉到回落灰 Users 由 MemberAvatar
								// 兜底（teamProfile 为 null 时不渲染头像占位）
								teamProfile ? (
									<MemberAvatar
										name={teamProfile.name}
										avatarUrl={teamProfile.logo}
										className="size-6 text-[11px]"
									/>
								) : null
							) : (
								<MemberAvatar
									name={g.name || t("main.sharedSenderFallback")}
									avatarUrl={g.avatarUrl}
									className="size-6 text-[11px]"
								/>
							)}
							<span className="min-w-0 truncate text-[13px] font-medium text-muted-foreground">
								{name}
							</span>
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
						{/* 收拢动画 + 裁剪层呼吸位：SentGroups 同配方（-mx-2 px-2 打在
						    裁剪层本身——outset ring/阴影不切边；纵向 padding 仅展开态
						    挂、随高度一起过渡） */}
						<div
							className={cn(
								"grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
								open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 -mb-2.5"
							)}
						>
							<div
								className={cn(
									"min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
									open ? "pt-2 pb-1.5" : "py-0"
								)}
							>
								{/* 组内瀑布流（与主列表同 Masonry；身份由组头表达，
								    组内只排消息本体） */}
								<Masonry items={g.items} estimate={estimate} keyOf={(it) => it.id}>
									{children}
								</Masonry>
							</div>
						</div>
					</div>
				);
			})}
		</>
	);
}
