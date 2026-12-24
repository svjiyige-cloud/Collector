// ─── quick 窗 @agent 定时意图识别（2026-11-02 用户定案「quick 窗 @agent，输入
//     定时/循环相关的任务，应该要能触发；其他的维持现状」）───
// 纯函数：@agent 派活的正文里出现**将来时间/循环表达** → 转登记定时任务
//（到点由调度体系派发执行），而不是即时派活。
//
// 判定口径：
// - 复用 when-parse 的 parseWhen（首两行时间表达 → dueAt）与 parseRecurring
//   （循环词 → kind/anchor）——与「提醒」体系同一套识别，零新词表。
// - @token 剥除后再识别（mention 是派发指令不是任务内容）。
// - **即时意图负向词**（现在/立即/马上/go/now）：强即时信号不转定时——
//   「现在去查 9 点的日志」里的「9 点」是过去参照不是执行时刻，误转定时
//   会把活押到明天（宁可不转走即时派活，用户看得见结果）。
// - 循环词但无具体时间 → 不转（调度体系 dueAt 必填；当普通派活）。
// - label 用循环原文片段（「每天」「每周三」），与 HTTP /api/schedule 写入
//   侧归一的存储形状 {kind, anchor?, label, tod?} 同构（四处镜像之一——改形状
//   全链同改：worker/schedule.ts、gw-server、router/schedule.mjs、scheduler.mjs）。
// - 没写时刻的循环（2026-12-22 collector_06eca65b「定时任务尽可能放到凌晨
//   3 点到 8 点的空闲时段」）：循环时刻默认落空闲时段（03:10–07:40），槽位按
//   正文哈希确定——同一句话每次登记落同一分钟，不同任务摊开；写明时刻照旧
//   用用户给的。此前缺省 09:00。
import { parseWhen, parseRecurring, nextDueAt, normWhen, type Recurring } from "@/lib/when-parse";
import { firstDelayToken, maskDelayTokens } from "@/lib/delay-token";
import { idleSlotOf, isCalendarKind } from "../../shared/idle-window.mjs";

export interface AgentScheduleIntent {
	dueAt: number;
	/** tod = 循环时刻锚（没写时刻时补的空闲时段槽位；写明时刻的不带，
	 *  滚动沿用 dueAt 的时分）。 */
	recurring?: { kind: Recurring; anchor?: string; label: string; tod?: string };
	/** 没写时刻的循环（「每周执行一次」）：时刻是补的（空闲时段槽位）——提示行
	 *  要标出来让用户知道，可补时刻覆盖。 */
	anchorDefaulted?: boolean;
	/** `~15:30` 定时触发词命中：label 是时刻文案，提示行/登记语义用。 */
	delayLabel?: string;
}

// ── `~HH:MM` 定时任务触发词（2026-11-21 用户定案：原 `>` 行首指令与公共
//    收集箱推送（`》`/`>` 前缀联想）撞车 → 换波浪号；且不再限行首，任意
//    位置（行首/空白/句读后）命中。**相对延时同日取消**（`>30m`/`>稍后`
//    退役）——"稍后执行"交给 `/稍后` 指令：只入收集库、由人决定何时执行。
//    `~` 不是分类触发词、不进 catTriggers；命中即权威（忽略正文里的自然
//    语言时间与负向词）。可带循环后缀：`~9:00 每天` / `~15:30 每周五`。──
export interface DelayToken {
	dueAt: number;
	/** 提示文案用的时刻（"15:30"）。 */
	label: string;
	/** 定点 + 循环词组合（`~9:00 每天`）——循环词复用 parseRecurring 词形。 */
	recurring?: { kind: Recurring; anchor?: string; label: string };
	/** 点击取消的归一 key（"15:30" / "15:30|每天"）——装饰/提示/保存共尺。 */
	key?: string;
}

/** 解析 `~HH:MM`（可带循环后缀）；无命中返回 null。cancelled = 装饰点击
 *  取消的 key 集合（点掉高亮 = 不登记）。 */
export function parseDelayToken(
	text: string,
	now = new Date(),
	cancelled?: Set<string>
): DelayToken | null {
	const hit = firstDelayToken(text, now, cancelled);
	if (!hit) return null;
	return {
		dueAt: hit.dueAt,
		label: hit.label,
		...(hit.recurring ? { recurring: hit.recurring } : {}),
		key: hit.key,
	};
}

/** 即时意图负向词：命中则不转定时（正文时间词是参照不是执行时刻）。 */
const IMMEDIATE_RE = /现在|立刻|立即|马上|这就|\bnow\b|\bgo\b/i;

/** @agent 正文 → 定时意图；null = 非定时（走即时派活）。
 *
 *  `explicit: true` = **显式定时触发**（`/定时` 触发词路径，2026-11-11
 *  collector_5c863452 实锤「每天一次吧，现在立即开始一次」没触发登记）：
 *  用户已明说要定时，负向词不再一票否决整个 schedule 化——显式语境下
 *  「现在/立即开始」是**首轮立即执行**的正向意图（「每天 X，现在开始」=
 *  dueAt 现在起跑 + 循环滚动），不是「时间词是参照」的误转场景（那是
 *  @agent 隐式路径要防的）。@agent 隐式路径（无 explicit）口径不变。
 *
 *  `cancelled` = 装饰点击取消的归一名集合（quick-when 的 normWhen 尺，
 *  2026-11-12 collector_402c201a 定时触发词高亮起取消闭环）：命中触发词
 *  被用户点掉 → 该路识别让位（时间词取消退化循环-only / 循环词取消退化
 *  一次性 / 都取消 = 不登记）。「上色即保存」契约在定时语境同构成立——
 *  高亮的词就是登记的词，点掉高亮 = 不登记。`~HH:MM` token 的高亮取消走
 *  `delayCancelled`（delay-deco 的 storage，与装饰/提示同一把尺）。 */
export function scheduleIntentOf(
	text: string,
	opts?: { explicit?: boolean; cancelled?: Set<string>; delayCancelled?: Set<string> }
): AgentScheduleIntent | null {
	const body = String(text || "")
		// @token 剥除（含中文别名形态 @小鸿 这类 \w 不盖中文——mention 的合法
		// token 形态由 mention-targets 定义，这里宽松剥：@ 后非空白连续段）
		.replace(/@[^\s@，。,.、：:;；！!？?]+/g, " ");
	// `~HH:MM` 最优先（命中即权威——速记 token 是显式表达，忽略正文里的自然
	// 语言时间与负向词：「~15:30 现在开始准备」的「现在」是任务内容不是
	// 派发意图）。点掉高亮的 token 不登记。
	const delay = parseDelayToken(body, undefined, opts?.delayCancelled);
	if (delay)
		return {
			dueAt: delay.dueAt,
			delayLabel: delay.label,
			...(delay.recurring ? { recurring: delay.recurring } : {}),
		};
	const immediate = IMMEDIATE_RE.test(body);
	if (immediate && !opts?.explicit) return null;
	const cancelled = opts?.cancelled;
	// 定时 token 从自然语言识别里挖掉（`~9:00 每天` 的「每天」不是提醒的
	// 循环——token 是调度指令；点掉/未点掉都不许落 dueAt）
	const scan = maskDelayTokens(body);
	const when = parseWhen(scan);
	const rec0 = parseRecurring(scan.replace(/\s+/g, ""), scan);
	// 取消过滤（归一尺与 quick-when 装饰同源——when-parse 的 normWhen）
	const whenHit = when && !cancelled?.has(normWhen(when.text)) ? when : null;
	const rec = rec0 && !cancelled?.has(normWhen(rec0.text)) ? rec0 : null;
	if (!whenHit && !rec) return null; // 无时间也无循环（或都被点掉）——普通即时派活
	if (!whenHit && rec) {
		// 循环但无时刻锚（2026-11-02 用户例句「@agent 整理…每周执行一次」实锤
		// 漏网）：时刻是补的——缺省锚 = 当天空闲时段槽位起滚到下一个周期边界
		//（weekly 无周几锚 = 每逢登记日的那个周几，monthly 无日号 = 每月登记日，
		// nextDueAt 的 while 递推天然处理），循环时刻锚 tod 记下这个槽位。
		// 显式触发 + 即时词（「每天一次，现在立即开始」）：首轮 = 现在起跑
		//（用户明说了「立即开始」）；循环时刻仍落空闲时段——立即跑的这一轮
		// 不牵动它（滚动按 tod 定钟点）。
		const recShape = rec.recurring;
		const tod = isCalendarKind(recShape) ? idleSlotOf(body) : undefined;
		const recOut = {
			kind: recShape,
			...(rec.anchor ? { anchor: rec.anchor } : {}),
			label: rec.text,
			...(tod ? { tod } : {}),
		};
		if (immediate) return { dueAt: Date.now(), recurring: recOut };
		const base = new Date();
		if (tod) {
			const [h, m] = tod.split(":").map(Number);
			base.setHours(h ?? 0, m ?? 0, 0, 0);
		} else base.setHours(9, 0, 0, 0);
		const dueAt = nextDueAt(recShape, rec.anchor, base.getTime(), undefined, undefined, tod);
		if (!Number.isFinite(dueAt)) return null;
		return { dueAt, recurring: recOut, anchorDefaulted: true };
	}
	if (!whenHit) return null; // TS narrowing（上方两分支已保证非空）
	return {
		dueAt: whenHit.ms,
		...(rec
			? { recurring: { kind: rec.recurring, ...(rec.anchor ? { anchor: rec.anchor } : {}), label: rec.text } }
			: {}),
	};
}

/** `/定时` 触发词路径（2026-11-02 用户需求「'/定时' 允许显式触发」）：归类
 *  SCHEDULE_CAT 后的 schedule 化字段——保存路径一行 spread 进新建 transact
 *  （source 改写调度器认领口径 + metadata.schedule 调度配置）。null = 正文
 *  无可调度时间/循环（只归类不调度——该条目留在分类里由 router 定时兜底
 *  接手判定，2026-11-11 collector_5c863452）。显式触发走 explicit 口径
 *  （即时词不否决、命中即首轮 dueAt=now，见 scheduleIntentOf）。 */
export function scheduleFieldsFor(
	title: string,
	body: string,
	cancelled?: Set<string>,
	/** 保存面已从**原始输入**解析出的 `~HH:MM`（正文剥 token 后无法再扫到，
	 *  2026-11-21 顺带修「登记不生效」）：给了即权威，不再二次识别。 */
	delay?: DelayToken | null
): { source: string; schedule: Record<string, unknown> } | null {
	const intent: AgentScheduleIntent | null = delay
		? {
				dueAt: delay.dueAt,
				delayLabel: delay.label,
				...(delay.recurring ? { recurring: delay.recurring } : {}),
			}
		: scheduleIntentOf(`${title ?? ""}\n${body ?? ""}`, { explicit: true, cancelled });
	if (!intent) return null;
	return {
		source: "agent:http-schedule",
		schedule: {
			status: "scheduled",
			dueAt: intent.dueAt,
			// 嵌套权威形状（router/scheduler 滚动读 rec.recurring、前端
			// scheduleOf 读 o.recurring——2026-11-11 前的展平 `{kind,label}`
			// 两端都读不到循环，循环任务会断成一次性；router recKindOf 兼容
			// 的旧形状是 {recurring:"daily"} 字符串，非展平，此处对齐正源）
			...(intent.recurring ? { recurring: intent.recurring } : {}),
			agent: "quick",
			at: Date.now(),
		},
	};
}
