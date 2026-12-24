// ─── `/loop <interval> <prompt>` 循环指令（2026-11-14 collector_8ed05682 用户
//     原话「要支持 /loop <interval> <prompt>，如 /loop 5m 拉取和本项目相关的
//     条目进行处理。默认在 ~/.collector/loop/<interval>/ 目录执行。如果需要在
//     其他项目执行，可以 》 或 > 项目」）───
// 纯函数域：指令解析 + 循环登记字段（schedule-intent 的 scheduleFieldsFor
// 同族）。`/loop <interval>` 是**显式命令**：命中即登记 interval 循环定时任务
//（条目原地转 source=agent:http-schedule + metadata.schedule，沿用现有调度
// 体系——router scheduleBackfill 消费、完成滚动、执行历史），不走自然语言
// 识别（parseWhen/parseRecurring 一概不参与）。
//
// ── 语法 ──
//   /loop 5m 拉取和本项目相关的条目进行处理    → 每 5 分钟一轮
//   /loop 30m … /loop 2h … /loop 1.5h …       → m/h（亚小时是主场景——现有
//     循环最小粒度 hourly=1h，本指令新增 interval 分钟域）；中文单位 5分钟/2小时
//     同认。interval 域 1..1440 分钟（24h 上限，>24h 用每天/每 N 天表达更准）；
//     小数只认小时（1.5h=90m），分钟须整数（1.5m 拒绝——90 秒级的 agent 循环
//     无意义）。
//   触发符族同 `/分类`（/、、、／——中文输入法免切换；`》` 2026-11-20 起
//   退役、专职公共项目推送符 collector_96d69c12——`》loop` 不再是本命令
//   入口，走推送/普通文本语义）；指令词 =
//   loop | 循环（小写比较）。**裸 `/loop`（interval 缺省/非法/无 prompt）不是
//   本命令**——退回 SCHEDULE_CAT 触发词的既有自然语言链路（scheduleFieldsFor
//   explicit，2026-11-12 collector_f2b265a9 行为零变化）；`定时`/`schedule`/
//   `cron` 词不带 interval 命令语义（`/定时 30m` 的 30m 是自然语言域）。
//   命令位置 = 首个非空非 fence 行行首；prompt = 该行剩余部分 + 后续所有行。
//
// ── `@` 与 `》`/`>` 的分离（用户原话「把 @ 和 》、> 分离一下，后者作为指定
//     项目的专属」）──
//   `@` 保持 mention/发送/派 agent 语义不变；`》`/`>` 在 **/loop 命中语境**下
//   是项目选择器：正文里 `》unified-collector` / `>unified-collector` → 任务
//   cwd 指到该项目目录（/home/ubuntu/projects/<name>——hong1 视角存储约定，
//   调度侧 scheduleCwdPair 自动映射 Mac ~/.p/projects/<name>）。项目名源 =
//   local-projects 镜像（桌面 ~/.p/projects/ 一层目录名，仅桌面端——Web/移动
//   端镜像恒空 = `》项目` 不解析，任务落默认工作区，token 留正文）。
//   ⚠️ `>` 的消歧口径（2026-11-21 起 `>` **不再是延后/定时指令**——`>` 与
//   `》` 同为公共收集箱推送前缀，定时任务改用 `~HH:MM`，见 lib/delay-token）：
//     · `》` 专职项目——`》<项目名>` 命中已知项目即选择；
//     · `>` 后跟已知项目名 → 项目选择（推送同前缀）；
//     · `>` 后不是项目名 → 普通文本（不剥不选）。
//   项目 token 边界 = 行首/空白后（同自动归类词口径，`a>b` 粘连不误伤）；
//   引号/行内 code 内不认（掩蔽等长对位）、fence 行跳过；多个命中按文档序
//   首个生效（仅剥除生效那个，其余留正文可见）。
//
// ── 互斥（用户原话「loop 触发的时候，其他一些就不要触发了，一次只能触发
//     一种」）──
//   /loop 命中即短路（四保存面接线）：
//     · 时间提醒 resolveDueMeta 不写顶层 dueAt（条目不是提醒——顶层键归提醒
//       体系滚动，与调度双写打架）；
//     · `/定时` 自然语言 schedule 化不跑（loop 直接产 schedule 配置）；
//     · `>` 延后不触发；
//     · @ 发送/派活全部让位（mention 判空——@token 已剥的正文不复活）。
//   编辑/召回已存条目不参与 loop 登记（调度配置归创建时表达，同 /定时）；
//   命令文本照剥（指令不是内容，同 `>` 延后行的编辑态口径）。
//
// ── 存储形状（四处镜像之一，改形状全链同改）──
//   recurring = {kind:"interval", anchor:"min:<N>", label:"每 N 分钟"}——anchor
//   前缀族与 h:/d:/dom: 同构；滚动 = 纯毫秒加法（分钟偏移天然保留，同 hourly
//   h:N 思路）。镜像点：web/worker/schedule.ts 归一、web/scripts/gw-server.mjs、
//   scripts/collector-router/lib/schedule-due.mjs（nextScheduleDue）、
//   scripts/collector-scheduler/scheduler.mjs（nextDue）、前端 when-parse
//   nextDueAt/recurringLabel、lib/schedule.ts（周期调控）。中文 label 与
//   intervalLabelZh 同款（整 60 倍数入小时口径），改一侧同改另一侧。

/** /loop 指令解析结果（parseInput 随返回值带给保存面）。 */
export interface LoopCommand {
	/** 循环间隔（分钟，1..1440）。 */
	minutes: number;
	/** 工作区目录段（canonical 形态：5m / 90m / 2h——整小时收 h 形态）。 */
	dirSeg: string;
	/** 循环文案（中文存档，与 worker normalizeRecurring 同口径）。 */
	label: string;
	/** `》/`>` 命中的项目名（目录名原大小写）；缺省 = 默认工作区。 */
	project?: string;
	/** 调度 cwd（hong1 视角绝对路径——schedule 体系存储约定，两侧换算归
	 *  scheduleCwdPair）。 */
	cwd: string;
}

/** interval token：数字 + 单位（分钟/小时，中英单位同认）。 */
const INTERVAL_RE = /^(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h|分钟|小时)/i;

/** 单位 → 分钟。 */
const UNIT_MIN: Record<string, number> = {
	m: 1, min: 1, mins: 1, minute: 1, minutes: 1, 分钟: 1,
	h: 60, hr: 60, hrs: 60, hour: 60, hours: 60, 小时: 60,
};

/** 项目 token：`》name` / `>name`（lookbehind 边界 = 行首/空白；name 形态与
 *  local-projects NAME_RE 同款，名单已滤非法名，这里只防 `》a>b` 粘连错切）。 */
const PROJ_TOK_RE = /(?<=[\s\n]|^)([》>])\s*([\w.\-]{1,64})/g;

/** 命令行头：触发符 + 指令词（后随空白或行尾）。触发符族 [/／、]——`》`
 *  2026-11-20 退役（专职公共项目推送，collector_96d69c12，头注释同批）。
 *  export 供 push-deco（`》` 推送装饰/联想）跳过 loop 命令行——命令语境
 *  的 `》name` 归本模块的 cwd 域，推送装饰亮了但保存不推 = 误导。 */
export const CMD_RE = /^\s*[/／、]\s*(loop|循环)(?=\s|$)/i;

/** 分钟数 → canonical 目录段（整 60 倍数收 h 形态：90→"90m"、120→"2h"）。 */
export function intervalDirSeg(minutes: number): string {
	return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}

/** 分钟数 → 中文循环文案（存档/调度通知同款；整 60 倍数入小时口径）。 */
export function intervalLabelZh(minutes: number): string {
	return minutes % 60 === 0 ? `每 ${minutes / 60} 小时` : `每 ${minutes} 分钟`;
}

/** hong1 侧家目录（schedule cwd 存储约定的视角基准——与 router
 *  scheduleCwdPair 的换算正则同源：/home/<u>/projects/<x> 与
 *  /home/<u>/.collector/… 都在其映射域内）。 */
const HONG1_HOME = "/home/ubuntu";

/** 引号/行内 code 掩蔽（等长换空格——偏移与原文对位，token 扫描天然跳过
 *  空格段；与 text-mask 同协议的本地轻量版，避免 lib→lib 重依赖边）。 */
function maskProjLine(ln: string): string {
	return ln
		.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (f) => " ".repeat(f.length))
		.replace(/“[^”]*”/g, (f) => " ".repeat(f.length))
		.replace(/「[^」]*」/g, (f) => " ".repeat(f.length))
		.replace(/"[^"\n]*"/g, (f) => " ".repeat(f.length));
}

/**
 * 解析 `/loop <interval> <prompt>`：命中返回 { text（剥除命令与生效项目
 * token 后的正文）, loop }；未命中返回 { text: 原文, loop: null }。
 *
 * skip = 编辑器点击取消的 cat token 归一名集合（`/loop` 既是分类触发词也是
 * 本命令触发词——点掉高亮 = 取消归类**并取消命令**：token 退化普通文本，
 * 不剥不登记，与 QuickCat「取消 = 不归不建不剥」契约一致）。
 */
export function stripLoopCommand(
	text: string,
	projects: string[],
	skip?: Set<string>
): { text: string; loop: LoopCommand | null } {
	const src = String(text || "");
	if (!src) return { text: src, loop: null };
	const lines = src.split("\n");
	// 命令位 = 首个非空非 fence 行行首（fence 内的 /loop 是代码不是命令）
	let cmdLine = -1;
	let fence = false;
	for (let i = 0; i < lines.length; i++) {
		const ln = lines[i]!;
		if (/^\s*(?:```|~~~)/.test(ln)) {
			fence = !fence;
			continue;
		}
		if (fence || !ln.trim()) continue;
		cmdLine = i;
		break;
	}
	if (cmdLine === -1) return { text: src, loop: null };
	const head = CMD_RE.exec(lines[cmdLine]!);
	if (!head) return { text: src, loop: null };
	if (skip?.has(head[1]!.toLowerCase())) return { text: src, loop: null };
	// interval 紧随指令词，token 后只许空白/行尾（`/loop 5m拉取` 粘连不认）
	const rest = lines[cmdLine]!.slice(head[0].length);
	const iv = INTERVAL_RE.exec(rest.replace(/^[ \t　]+/, ""));
	if (!iv) return { text: src, loop: null };
	const after = rest.replace(/^[ \t　]+/, "").slice(iv[0].length);
	if (after && !/^[ \t　]/.test(after)) return { text: src, loop: null };
	const rawMin = Number(iv[1]!) * UNIT_MIN[iv[2]!.toLowerCase()]!;
	if (!Number.isInteger(rawMin) || rawMin < 1 || rawMin > 1440) return { text: src, loop: null };
	// prompt = 命令行剩余（剥 interval token）+ 后续所有行；空 prompt 不构成
	// 命令（没活可循环——退回触发词链路给分类兜底）
	const promptLines = [...lines];
	promptLines[cmdLine] = after.replace(/^[ \t　]+/, "");
	if (!promptLines.join("").trim()) return { text: src, loop: null };
	// ── 项目 token（》/> 消歧见头注释；引号/行内 code 掩蔽、fence 跳过；
	//    文档序首个生效，剥除 token + 尾随一个空白——同 @token 剥除口径）──
	const projSet = new Map(projects.map((p) => [p.toLowerCase(), p]));
	let project: string | undefined;
	scan: {
		let f2 = false;
		for (let i = 0; i < promptLines.length; i++) {
			const ln = promptLines[i]!;
			if (/^\s*(?:```|~~~)/.test(ln)) {
				f2 = !f2;
				continue;
			}
			if (f2) continue;
			const masked = maskProjLine(ln);
			for (const m of masked.matchAll(PROJ_TOK_RE)) {
				const dir = projSet.get(m[2]!.toLowerCase());
				if (!dir) continue;
				const at = m.index!;
				promptLines[i] = ln.slice(0, at) + ln.slice(at + m[0].length).replace(/^[ \t]/, "");
				project = dir;
				break scan;
			}
		}
	}
	const minutes = rawMin;
	const loop: LoopCommand = project
		? {
				minutes,
				dirSeg: intervalDirSeg(minutes),
				label: intervalLabelZh(minutes),
				project,
				cwd: `${HONG1_HOME}/projects/${project}`,
			}
		: {
				minutes,
				dirSeg: intervalDirSeg(minutes),
				label: intervalLabelZh(minutes),
				cwd: `${HONG1_HOME}/.collector/loop/${intervalDirSeg(minutes)}`,
			};
	return { text: promptLines.join("\n").replace(/^\n+/, ""), loop };
}

/** 解析入口（只要结果不要剥除文本——提示行/装饰层用）。 */
export function parseLoopCommand(
	text: string,
	projects: string[],
	skip?: Set<string>
): LoopCommand | null {
	return stripLoopCommand(text, projects, skip).loop;
}

/**
 * `/loop` 登记字段（与 schedule-intent 的 scheduleFieldsFor 同形状——保存面
 * 一行 spread 进新建 transact）：source 换调度器认领口径（isCandidate 的
 * skipSources 跳过 agent: 前缀 → 不进常规路由，scheduleBackfill 专门消费）；
 * dueAt = 首轮 now+interval（循环语义：登记后隔一个周期首次执行，与 HTTP
 * /api/schedule「dueAt = 首次执行时刻」同口径）。
 */
export function loopScheduleFields(
	loop: LoopCommand,
	now = Date.now()
): { source: string; schedule: Record<string, unknown> } {
	return {
		source: "agent:http-schedule",
		schedule: {
			status: "scheduled",
			dueAt: now + loop.minutes * 60_000,
			// 嵌套权威形状 {kind, anchor?, label}（router/scheduler 滚动读
			// rec.recurring、前端 scheduleOf 读 o.recurring——同 scheduleFieldsFor）
			recurring: { kind: "interval", anchor: `min:${loop.minutes}`, label: loop.label },
			cwd: loop.cwd,
			agent: "loop",
			at: now,
		},
	};
}
