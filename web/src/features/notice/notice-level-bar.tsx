// ─── 通知中心级别筛选条（2026-12-22 collector_c6d7c49c「给 collector 的系统
//     通知增加筛选，能快速筛出不同层级的通知」）───
// 钉在通知中心标题行下（ViewerDialog 的 toolbar 槽，不随列表滚动——已读回看
// 累计数百张卡时滚到多深都一抬手就能换级别）。仅显示未读数大于零的等宽分段：全部 / 紧急 /
// 异常 / 警告 / 提示，各带未读数（口径 = 面板未读 ∪ 排队新到，与标题
// 「N 条未读」同源，四个级别之和恒等于「全部」）。
//
// 只做展示：筛选值、计数、切档逻辑都在 NoticeCenterHost（判定与目标集的
// 纯函数在 lib/notice-level.ts）。样式在 css/notices.css 的 .notice-level*。
//
// 进出场（CLAUDE.md「UI 一律动画化」）：未读数为零时整条不占位；
// 面板开着期间从无到有（空面板合流了新到通知）播 row-expand-in 展开，最后
// 一条未读消失时，等 grid-rows 收拢后再摘——纵向留白挂在裁剪层**内部**
// 的过渡 padding 上（展开态 pt / 收拢态 0），不顶住 0fr 收拢。面板打开的
// 首帧随弹窗自身进场，不叠这一层（useEnterPulse 以挂载时的值为基准）。
//
import { useT } from "@/i18n";
import { Inbox } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useEnterPulse, useExitKeep } from "@/lib/enter-exit";
import { NOTICE_LEVEL_FILTERS, NOTICE_LEVEL_FILTER_LABEL as LABEL, type NoticeLevelFilter } from "@/lib/notice-level";
import { TONE } from "@/features/notice/notice-tone";

export function NoticeLevelBar({
	hasAny,
	value,
	counts,
	onChange,
}: {
	/** 面板里有没有任何通知（未读快照或已读回看任一非空）——全空时整条不渲染。 */
	hasAny: boolean;
	value: NoticeLevelFilter;
	/** 各档位未读数（countUnreadByLevel）。 */
	counts: Record<NoticeLevelFilter, number>;
	onChange: (next: NoticeLevelFilter) => void;
}) {
	const { t } = useT();
	const levels = NOTICE_LEVEL_FILTERS.filter((level) => counts[level] > 0);
	const show = hasAny && levels.length > 0;
	const { visible, leaving } = useExitKeep(show);
	const pulse = useEnterPulse(show, 260);
	if (!visible) return null;
	const active = Math.max(0, levels.indexOf(value));
	return (
		<div
			data-level-bar={leaving ? "leaving" : pulse ? "entering" : undefined}
			className={cn(
				"grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
				leaving ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]",
				pulse && "row-expand-in"
			)}
		>
			<div className="min-h-0 overflow-hidden">
				<div
					className={cn(
						"transition-[padding] duration-200 ease-out motion-reduce:transition-none",
						leaving ? "pt-0" : "pt-2.5"
					)}
				>
					<div role="group" aria-label={t("notice.filter")} className="notice-level" aria-hidden={!show}>
						{/* 选中滑块：只动 transform（合成器友好；WebView 逐帧改布局属性会撕裂） */}
						<span
							aria-hidden
							className="notice-level-thumb"
							style={{ width: `calc((100% - 4px) / ${levels.length || 1})`, transform: `translateX(${active * 100}%)` }}
						/>
						{levels.map((key) => {
							const on = key === value;
							const n = counts[key];
							// 「全部」无语义色（取 muted），四个级别沿用卡片的语义色图标
							const tone = key === "all" ? "text-muted-foreground" : TONE[key].text;
							const Icon = key === "all" ? Inbox : TONE[key].icon;
							return (
								<button
									key={key}
									type="button"
									data-level={key}
									data-digits={n > 99 ? 3 : n > 9 ? 2 : 1}
									aria-pressed={on}
									title={t("notice.levelCount", { level: t(LABEL[key]), n })}
									onClick={() => onChange(key)}
								>
									<Icon className={tone} />
									<span>{t(LABEL[key])}</span>
									<span className="notice-level-n">
										{n > 99 ? "99+" : n}
									</span>
								</button>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
}
