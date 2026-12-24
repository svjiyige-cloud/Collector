/**
 * 待办列表（task list，2026-10-17 用户需求「列表条目右键转待办 + 卡片打钩」）：
 * markdown task list（`- [ ] xxx` / `- [x] xxx`）的检测 / 转换 / 打钩写回纯
 * 函数——卡片渲染（item-card）、右键转换与打钩（actions）、高度粗估共用。
 * cards.ts 不反向依赖本文件（estimate 用内联粗检），避免环。
 */
import type { Item } from "@/lib/realtime";
import { displayLine } from "@/lib/cards";

/** task 行前缀：`- [ ] ` / `* [x] `（+ 前缀同认，大小写 x 都认——本项目
 *  序列化侧只写小写 x）。行首允许缩进（嵌套层级）。 */
export const TASK_LINE_RE = /^\s*[-*+]\s+\[([ xX])\]\s*/;

/** 列表行前缀（与 cards.ts listExcerpt 的 isItem 同口径 + `+` 前缀扩认）。 */
const LIST_LINE_RE = /^([-*+]|\d+[.)])\s+/;

/** fence 行（``` / ~~~ 开头）——代码块里的「列表行」是字面代码，转换/检测
 *  一律不算（2026-10-12 引用与代码块跳过的同族纪律）。 */
const FENCE_OPEN_RE = /^(```|~~~)/;

/** 卡片待办列表项：text = 展示文本（剥 `[ ] ` 前缀 + displayLine 清洗），
 *  line = body.split("\n") 的原始行下标——打钩写回按行号定位（渲染层文本
 *  是 trim / 清洗过的，不能反向匹配）。 */
export interface TaskLine {
  text: string;
  checked: boolean;
  line: number;
}

/** 卡片待办检测：body 首个连续 task 行块（前导说明 ≤1 行、空行不断块——
 *  同 listExcerpt 口径）。与 listExcerpt 的关键差异：①返回**全部项**（打钩
 *  是主诉求，3 项摘要不够用，渲染上限由展示层兜底）；②**不跳首行**——
 *  无 title 的待办条目首行就是第一项（标题让位，见 cardTitle 的 task 分支），
 *  跳首行会让第一项不可打钩。非 task 条目返回 null（回落普通列表摘要）。 */
export function taskListExcerpt(item: Pick<Item, "title" | "body">): TaskLine[] | null {
  const lines = (item.body ?? "").split("\n");
  let i = 0;
  let leads = 0;
  let first = -1;
  for (; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (!t) continue;
    if (TASK_LINE_RE.test(t)) {
      first = i;
      break;
    }
    if (++leads > 1) return null; // 前导说明超过 1 行（中段列表不认，同口径）
  }
  if (first < 0) return null;
  const items: TaskLine[] = [];
  for (let j = first; j < lines.length; j++) {
    const t = lines[j]!.trim();
    if (!t) continue; // 列表中的空行不断块（listExcerpt filter(Boolean) 同语义）
    const m = t.match(TASK_LINE_RE);
    if (!m) break; // 非 task 行终止块（普通列表行 / 正文）
    items.push({
      text: displayLine(t.replace(TASK_LINE_RE, "")),
      checked: m[1] === "x" || m[1] === "X",
      line: j,
    });
  }
  return items.length > 0 ? items : null;
}

/** 「转为待办」状态标记读取（2026-10-26 collector_abce2c27 用户需求
 *  「转为待办——从收集箱隐藏，待办 Badge 可筛选」）：条目级状态
 *  `metadata.todo === true`，**与 task list 是两回事**——task list 是正文
 *  语法（`- [ ]` 卡片可打钩），todo 是状态标记。两者都算「待办」：
 *  2026-10-26 collector_4c816491 起，收集箱隐藏与 Badge 计数/筛选统一走
 *  isTodoItem 并集（此前收集箱只藏 todo 标记条目、task list 条目仍占收集
 *  箱位——用户定案「待办不进收集箱」口径归一）。2026-10-28
 *  collector_83a2dfd6：真实分类视图同口径隐藏（转为待办 = 挪去待办视图，
 *  原分类不占位——数据层 category 不动，取消待办即回原位）。
 *  2026-11-20 collector_6b3b3302：**写侧转待办附带正文形式转换**（纯列表
 *  → `- [ ]`，setTodo/setTodayExec/quick `/待办` 三路同接）——只打标记
 *  不转形式时卡片无 checkbox、待办浮窗也不认（悬浮错位事故根因）。读侧
 *  并集口径不变。 */
export function todoOf(it: { metadata?: Record<string, unknown> | null }): boolean {
  return it.metadata?.todo === true;
}

/** 待办口径并集：带 task list 的条目 ∪ 被标记为待办的条目（TodoBadge
 *  计数/筛选、收集箱与真实分类视图隐藏的唯一判定出处——口径别各写一份）。
 *  **已发送的条目不算待办**（2026-10-30 collector_1952cfdf 用户需求「一旦被
 *  发给别人了，就不要在我的待办里显示，应该脱掉待办标志了」）：交代给
 *  成员/团队/Agent 的活不该再占自己的待办视图——写侧发送路径已清标记
 *  （dropPersonalOnShare），这里兜住老客户端与存量行（发出时没清）。 */
export function isTodoItem(
  it: Pick<Item, "title" | "body"> & {
    metadata?: Record<string, unknown> | null;
    shareToUid?: string | null;
    source?: string | null;
  }
): boolean {
  // 行引用缓存（2026-11-06 collector_e1808196 分类页保存卡顿）：isTodoItem 是
  // 全量过滤热路径（pool/catCounts/todoCount/unassignedCount/todoCatCount…
  // 保存一次 → 35 次连环 commit × 每次对全库数百行逐条跑 taskListExcerpt 正则
  // 扫 body）。判定只依赖 title/body/metadata/shareToUid/source——SDK 不可变
  // 更新保证这些变化时行引用必换，按行引用 WeakMap 缓存即安全；非对象行
  // （投影行形状意外）透传不缓存。
  const hit = todoItemCache.get(it);
  if (hit !== undefined) return hit;
  const v = isTodoItemUncached(it);
  if (typeof it === "object" && it !== null) todoItemCache.set(it, v);
  return v;
}
const todoItemCache = new WeakMap<object, boolean>();
function isTodoItemUncached(
  it: Pick<Item, "title" | "body"> & {
    metadata?: Record<string, unknown> | null;
    shareToUid?: string | null;
    source?: string | null;
  }
): boolean {
  if (it.shareToUid) return false;
  // 定时任务条目（2026-11-02「Agent 定时/循环」系统分类）：任务正文常带
  // 打钩清单（agent 写的执行计划），语法命中 ≠ 用户个人待办——调度体系
  //（router/私有服务器 scheduler）管它们的生命周期，待办视图/收集箱隐藏
  // 口径一律不算。
  if (it.source === "agent:http-schedule") return false;
  return todoOf(it) || taskListExcerpt(it) !== null;
}

// ─── 今日执行（2026-11-05 collector_6c4110af 用户需求「待办支持今日执行
//     分组，可以多选条目放到这个分组。另外，也要支持长按单个条目放到这个
//     分组」）：待办视图顶部的计划分组——metadata.todayAt = 标记时刻（ms），
//     「今日」判定 = 标记时刻与当前时刻同一**本地日**（读者本地时区，与通知
//     时间口径同纪律）——次日自然出组（未完成的条目仍在待办视图主瀑布流，
//     只是不再占「今日」位），再长按/多选加入即滚动为今天（每日计划语义）。
//     加入 = 转待办（todo:true，非待办条目一并拉进待办视图——「放到这个
//     分组」= 条目真移进组，不只打标）+ 今日标记；移出只删 todayAt（待办
//     身份保留——彻底移出待办另有「取消待办」）。写动作见 actions 的
//     setTodayExec，组员判定单点在下方 isTodayExec（口径别各写一份）。
//     快录入口 `/今日` token（2026-11-21 collector_019f9b06）同语义：todo+
//     todayAt 一并落，正文经 toTodayTaskBody 保待办清单形式（悬浮待办可见）。 ───

/** 读今日执行标记时刻（ms）；无标记/坏值返回 null。 */
export function todayAtOf(meta: Record<string, unknown> | null | undefined): number | null {
  const v = (meta ?? {}).todayAt;
  return typeof v === "number" && v > 0 ? v : null;
}

/** 是否在「今日执行」组：标记时刻与 now 同一本地日（跨午夜自然出组）。 */
export function isTodayExec(
  it: { metadata?: Record<string, unknown> | null },
  now: number = Date.now()
): boolean {
  return todayExecAgeDays(it, now) === 0;
}

/** 今日执行标记距 now 的本地日历天龄：0 = 今天标记（「今日执行」组）、
 *  1 = 昨天标记当天未完成（「昨日未完成」组）、2 = 前日未完成……以此类推
 *  （2026-11-22 collector_f256ab85 用户需求「归到今日执行的当天未完成，应
 *  该保留着，归到 "昨日未完成" 分组，如果还没完成，那就归到 "前日未完成"，
 *  以此类推」）。虚拟分组：渲染侧按 now 实时计算，跨午夜整组自然往下滚一
 *  位（昨天在「昨日未完成」的今天自动进「前日未完成」），无写路径维护；
 *  彻底出组只有两条路——条目完成（resolved）或用户主动「移出今日」删
 *  todayAt 回主瀑布流。无标记/坏值返回 null。本地日历日差用
 *  Date.UTC 拼本地年月日再折天数，不受夏令时切换影响。 */
export function todayExecAgeDays(
  it: { metadata?: Record<string, unknown> | null },
  now: number = Date.now()
): number | null {
  const at = todayAtOf(it.metadata);
  if (at == null) return null;
  const day = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  return day(now) - day(at);
}

/** 发送即脱个人标志（2026-10-30 collector_1952cfdf 待办 + collector_9b609c7e
 *  提醒）：shareToUid 非空 = 条目已交代出去（成员/团队/agent 派活），个人
 *  视角的标志作废——待办标记（todo）与提醒语义（dueAt/dueText/dueSnoozedAt
 *  + 循环三键 recurring/recurringAnchor/recurringText）一并脱掉：交代给对方
 *  的事不再是「我的待办/我的提醒」（到期横幅曾被发出去的条目弹醒——用户
 *  实锤「发给对方的条目就不要进提醒了呀！」）。发送写路径统一用它加工
 *  metadata（不改原对象，返回新对象；未发送原样返回副本）。读侧口径见
 *  isTodoItem 与 remind 消费面（横幅/通知/提醒分类）的 shareToUid 短路——
 *  老客户端与存量行发出时没清的靠那边兜底。今日执行标记（todayAt）同脱
 *  （2026-11-05 collector_6c4110af：发出去的活不占我的今日计划）。「稍后」
 *  标记（deferRoute）同脱（2026-11-20 collector_2c3f8850：交代出去的条目
 *  不再是「我的稍后」——公共收集箱条目是共享任务流，挂着个人「稍后」徽标
 *  既困惑也不符合 router 豁免本义；@ 发送/agent 派活同口径）。 */
export function dropPersonalOnShare(
  meta: Record<string, unknown> | null | undefined,
  shareToUid: string | null | undefined
): Record<string, unknown> {
  const next = { ...(meta ?? {}) };
  if (shareToUid) {
    delete next.todo;
    delete next.todayAt;
    delete next.deferRoute;
    delete next.deferUntil; // 稍后的自动取消时刻同脱（两键同进同出，见 lib/defer）
    delete next.dueAt;
    delete next.dueText;
    delete next.dueSnoozedAt;
    delete next.recurring;
    delete next.recurringAnchor;
    delete next.recurringText;
    delete next.expireAt; // 提醒期限同族（2026-11-24 collector_0b862e37）
  }
  return next;
}

/** 右键「转为待办」gate：存在列表行且至少一行还不是 task 行（全 task =
 *  已是待办，不再显示）。fence 内不算。 */
export function hasConvertibleList(body: string | null | undefined): boolean {
  if (!body) return false;
  let inFence = false;
  for (const l of body.split("\n")) {
    if (FENCE_OPEN_RE.test(l.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const t = l.trim();
    if (!LIST_LINE_RE.test(t) || TASK_LINE_RE.test(t)) continue;
    return true;
  }
  return false;
}

/** 全文列表行 → task 行（`1. xxx` / `- xxx` → `- [ ] xxx`）：保留行首缩进
 *  （嵌套层级），已是 task 行的跳过（重复转换幂等），fence 内不动。有序转
 *  待办丢序号是 task list 语义使然（markdown task list 无有序形态）。无
 *  可转行返回原串（调用方据此 no-op）。 */
export function toTaskListBody(body: string): string {
  let inFence = false;
  let changed = false;
  const out = body.split("\n").map((l) => {
    if (FENCE_OPEN_RE.test(l.trim())) {
      inFence = !inFence;
      return l;
    }
    if (inFence) return l;
    if (TASK_LINE_RE.test(l)) return l;
    const m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (!m) return l;
    changed = true;
    return `${m[1]}- [ ] ${m[3]}`;
  });
  return changed ? out.join("\n") : body;
}

/** `/今日` token 的正文形式保证（2026-11-21 collector_019f9b06 用户需求
 *  「输入 /今日 触发待办归类，但归属于今日（待办），会自动出现在全局悬浮
 *  待办中」）。⚠️ 2026-11-21 同日 collector_59013acb 用户否决首版的「纯
 *  文本正文也逐行包成 `- [ ] 行`」兜底（quick 输入「买 mobbin /今日」被
 *  强加 checkbox）：**只有纯无序列表/列表行才转 checkbox**，纯文本保持
 *  原文——/今日 的归类与悬浮待办可见性由 todo 标记承担，不靠正文形式。
 *  至此与 toTaskListBody 同语义（列表行 `1. x`/`- x` → `- [ ] x` 幂等转
 *  换，纯文本 no-op），保留独立函数承载语义与出处。 */
export function toTodayTaskBody(body: string): string {
  return toTaskListBody(body);
}

/** 待办清单全部勾完检测（2026-11-21 collector_ec49ab2e 用户需求「最后一个
 *  checkbox 被勾选完成了，整个条目也就可以自动完成了」）：首个连续 task
 *  块（taskListExcerpt 同源——卡片 checkbox 展示的就是这块）内全部已勾返回
 *  true；无 task 块 / 仍有未勾返回 false。「待办自动完成」的判定单点——
 *  卡片打钩（actions.toggleTaskLine）与编辑器保存路径共用，口径别各写一份。 */
export function allTasksDone(body: string | null | undefined): boolean {
  const tasks = taskListExcerpt({ title: "", body: body ?? "" });
  return tasks !== null && tasks.every((x) => x.checked);
}

/** 打钩写回：翻转 body 指定行的 `[ ]` ↔ `[x]`。行号来自 taskListExcerpt 的
 *  渲染帧——live query 推送及时，竞态窗口极小；行已非 task（内容被并发改
 *  过）则原样返回不动，宁可不写不错写。 */
export function toggleTaskLineBody(body: string, line: number): string {
  const lines = body.split("\n");
  const l = lines[line];
  if (l == null) return body;
  const m = l.match(TASK_LINE_RE);
  if (!m) return body;
  const checked = m[1] !== "x" && m[1] !== "X";
  lines[line] = l.replace(TASK_LINE_RE, `- [${checked ? "x" : " "}] `);
  return lines.join("\n");
}
