// ─── 「稍后到…」定时取消弹窗（2026-11-26 collector_a14db82e「稍后现在不是能
//     设置定时取消嘛，这个怎么在 ui 上没有体现？现在我还不能实现这样的交互」）───
// 入口：卡片「稍后」徽标点击（2026-11-26 collector_9d2d63dc「点击稍后徽标，
// 能自定义到期时间，移除稍后等」）与卡片菜单（右键 / 触屏长按）的「稍后到…」/
// 「设置 / 调整取消时间」。已标稍后时弹窗页脚多一枚「取消稍后」——徽标点击
// 这一下既能改期也能移除（移除走 actions.releaseDefer，toast 带撤销；
// 之后再放回走右键菜单「稍后」）。形态 = ViewerDialog 三段式查看壳：
// - 快捷档位 chips（1 / 4 小时后、今天 24:00、明天、3 天后）点即生效；
// - 日期 + 时刻走原生输入——移动端弹系统选择器、不拉软键盘（刻意不设口语
//   输入框：键盘避让那一整类问题不进这个弹窗，口语时间留给 quick 输入）；
// - 输入下方实时回显绝对时刻，确认前看得见「到底什么时候取消」。
// 宿主：DeferTimeHost 常驻 Main（NoticeCenterHost 模式——模块级 openRequest；
// 菜单是手写 DOM 回调，拿不到 React 上下文，只能命令式开）。apply 由调用方
// 注入（actions.markDefer），本模块不 import actions——菜单侧对这里用动态
// import 也不成环。
import { useEffect, useMemo, useState } from "react";
import { Hourglass } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { Input } from "@unified-service/ui/components/input";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { deferPicks, deferUntilOf, type DeferPickKind } from "@/lib/defer";
import { formatWhen } from "@/lib/when-parse";
import { localDatetimeValue, msOfLocalDatetime } from "@/lib/schedule";
import { ViewerDialog } from "@/components/viewer-dialog";
import type { Item } from "@/lib/realtime";

type DeferItem = Pick<Item, "id" | "metadata"> & Partial<Pick<Item, "title" | "body">>;

interface DeferTimeRequest {
	item: DeferItem;
	/** 确认：写入自动取消时刻（调用方 = actions.markDefer，toast 由它出）。 */
	apply: (until: number) => void;
	/** 「取消稍后」（调用方 = actions.releaseDefer，toast 带撤销）——只在
	 *  条目已标稍后时由调用方注入（菜单从「未标」入口进来时没有）。 */
	release?: () => void;
}

let openRequest: ((req: DeferTimeRequest) => void) | null = null;
let nextSeq = 1;

/** 打开「稍后到…」弹窗。宿主未挂载时走 fallback（永久稍后）——入口只有
 *  Main 的卡片菜单，宿主常驻 Main，正常不会走到；真走到也不让动作静默失效。 */
export function openDeferTimeDialog(
	item: DeferItem,
	apply: (until: number) => void,
	fallback: () => void,
	release?: () => void
): void {
	if (!openRequest) fallback();
	else openRequest({ item, apply, release });
}

const pad = (n: number) => String(n).padStart(2, "0");

export function DeferTimeHost() {
	// seq：同一弹窗连开两条（关掉立刻点另一张卡）时给表单换 key，初值重置
	const [pending, setPending] = useState<(DeferTimeRequest & { seq: number }) | null>(null);
	const [open, setOpen] = useState(false);
	useEffect(() => {
		openRequest = (req) => {
			setPending({ ...req, seq: nextSeq++ });
			setOpen(true);
		};
		return () => {
			openRequest = null;
		};
	}, []);
	const close = () => {
		setOpen(false);
		// 收尾动画结束后清内容；期间来了新请求则保留新的（同 ConfirmDialogHost）
		const settled = pending?.seq;
		window.setTimeout(() => setPending((prev) => (prev?.seq === settled ? null : prev)), 250);
	};
	if (!pending) return null;
	return <DeferTimeDialog key={pending.seq} req={pending} open={open} onClose={close} />;
}

function DeferTimeDialog({
	req,
	open,
	onClose,
}: {
	req: DeferTimeRequest;
	open: boolean;
	onClose: () => void;
}) {
	const { t, locale } = useT();
	// 初值：已有取消时刻（调整入口）→ 回填；没有 → 一小时后
	const [date, setDate] = useState(() => {
		const cur = deferUntilOf(req.item.metadata);
		return localDatetimeValue(cur ?? Date.now() + 3_600_000).slice(0, 10);
	});
	const [time, setTime] = useState(() => {
		const cur = deferUntilOf(req.item.metadata);
		return localDatetimeValue(cur ?? Date.now() + 3_600_000).slice(11);
	});
	// 档位按开窗时刻算一次（相对延时不该随弹窗停留漂移）
	const picks = useMemo(() => deferPicks(), []);
	const target = msOfLocalDatetime(`${date}T${time}`);
	const valid = target != null && target > Date.now();

	const submit = (ms: number) => {
		if (!(ms > Date.now())) {
			toast.error(t("actions.deferInvalid"));
			return;
		}
		req.apply(ms);
		onClose();
	};
	const pickLabel = (kind: DeferPickKind, ms: number) => {
		if (kind !== "tomorrow") return t(`card.defer.pick.${kind}`);
		const d = new Date(ms);
		return t("card.defer.pick.tomorrow", { hm: `${pad(d.getHours())}:${pad(d.getMinutes())}` });
	};
	const chip =
		"outline-hidden inline-flex items-center rounded-full border border-orange-600/30 bg-orange-500/10 px-2.5 py-1 text-xs text-orange-600 transition-colors hover:bg-orange-500/20 dark:text-orange-400";
	return (
		<ViewerDialog
			open={open}
			icon={Hourglass}
			iconCls="text-orange-600 dark:text-orange-400"
			title={t("card.defer.dialogTitle")}
			onClose={onClose}
			footer={
				<>
					{req.release && (
						<Button
							variant="ghost"
							className="mr-auto text-orange-600 hover:text-orange-700 dark:text-orange-400"
							onClick={() => {
								req.release?.();
								onClose();
							}}
						>
							{t("card.defer.release")}
						</Button>
					)}
					<Button variant="ghost" onClick={onClose}>
						{t("common.cancel")}
					</Button>
					<Button disabled={!valid} onClick={() => target != null && submit(target)}>
						{t(req.release ? "card.defer.applyUpdate" : "card.defer.apply")}
					</Button>
				</>
			}
		>
			{/* 精简（2026-11-30 collector_4d25726c「弹窗有点长了」）：条目标题行
			    删——从卡片进来操作对象已知；「快捷」标签删——chips 文案自明
			    （1 小时后 / 今天 24:00）。剩 chips / 输入 / 回显三行。 */}
			<div className="flex flex-col gap-2 py-1">
				<div className="flex flex-wrap items-center gap-1.5">
					{picks.map((p) => (
						<button key={p.kind} type="button" className={chip} onClick={() => submit(p.ms)}>
							{pickLabel(p.kind, p.ms)}
						</button>
					))}
				</div>
				{/* 窄屏折行：日期输入有原生最小宽度（年月日 + 日历钮），和时间
				    框同行挤在 92vw 里会被裁 */}
				<div className="flex flex-wrap items-center gap-2">
					<Input
						type="date"
						value={date}
						onChange={(e) => setDate(e.target.value)}
						aria-label={t("card.defer.dialogDate")}
						className="h-9 min-w-36 flex-1"
					/>
					<Input
						type="time"
						value={time}
						onChange={(e) => setTime(e.target.value)}
						aria-label={t("card.defer.dialogTime")}
						className="h-9 w-28 shrink-0"
					/>
				</div>
				{/* 绝对时刻回显：确认前看得见「到底什么时候取消」 */}
				<p className="text-xs leading-relaxed text-muted-foreground">
					{target != null
						? t("card.defer.untilHint", { when: formatWhen(target, new Date(), locale) })
						: t("card.defer.dialogDesc")}
				</p>
			</div>
		</ViewerDialog>
	);
}
