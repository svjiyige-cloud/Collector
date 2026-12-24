// ─── 通知动作执行器 + 目标定点订阅（从 notice-actions.tsx 拆出——文件行数
//     守卫 550 触顶拆分，2026-11-08 collector_56389512 dispatch-cloud 落地时）───
// 写路径全走 db.transact（乐观 + 离线队列，due-snooze 同款），blockedWrite
// 前置（行级权限对齐服务端）；展示与交互（chip 行）留在 notice-actions.tsx。
//
// kind 执行语义（扩展时 lib/notice 白名单 + HTTP/MCP 写入校验 + 此处执行器
// 三侧同改）：
//   - schedule-cycle：改目标任务条目（action.targetId）的
//     metadata.schedule.recurring 为新周期——只替换 recurring 子键（status/
//     cwd 等 router 管的键原样保留），**dueAt 同步按新周期重排**（2026-11-22
//     collector_8376ea2f 用户实锤「周期从每周改成每天，下次执行时间却没变」
//     ：旧语义「当前轮照常、之后按新周期滚」在调密周期时要等旧锚点一整轮
//     才见效——改成从当下起按新周期找第一个未来执行点（firstCycleDue 同款
//     语义），改完即进入新节奏；调稀同理重排）；
//   - schedule-stop：归档目标任务条目（archived:true = 停用，router 扫描
//     跳过归档行——「归档=停用」既有定案语义）；toast 带撤销（不弹确认框：
//     归档可逆 + 弹窗单显纪律）；已停用后通知卡上动作钮灰态；
//   - dispatch-cloud（2026-11-08 collector_56389512「Mac 离线要支持直接在
//     云端执行」）：给目标条目写 metadata.dispatchTo={where:"local"} 指令
//     ——router 侧 30s 指令扫描见到即 force-local 派发（device:"agent" 定向
//     本机 spawn，不探 Mac），成功后回写 consumedAt + 发确认通知。写指令
//     不直接派发：pending 记账/防双派都在 router 单脑里，绕开必乱。目标已
//     派发（metadata.router 存在——本钮改派的或 Mac 恢复自动补派的）灰态。
import { useMemo } from "react";
import { toast } from "sonner";
import { currentLocale, tCurrent } from "@/i18n";
import { db, newItemId, type Item } from "@/lib/realtime";
import { isSuperAdmin, myUid } from "@/lib/platform-auth";
import { scopeItems } from "@/lib/item-scope";
import { blockedWrite } from "@/lib/write-guard";
import { logDiag } from "@/lib/diag";
import { routeRemoteCwd } from "@/lib/route-mark";
import { DEFAULT_EXECUTION, continuationTarget, originalExecution, type AgentExecution } from "@/lib/agent-execution";
import { resumeDeviceOf } from "@/lib/review-continue";
import { TRANSIENT_DISPATCH_FAIL, dispatchWhereText, postAgentDispatch, postAgentDispatchWithRetry } from "@/lib/agent-dispatch";
import {
  ownerHandoff,
  buildCycleRecurring,
  syncScheduleTitle,
  type CycleUnit,
  type NoticeContinue,
  type NoticeItem,
} from "@/lib/notice";
import { carriedTod, firstCycleDue, scheduleCycleLabel, scheduleOf } from "@/lib/schedule";

/** schedule-cycle：改目标条目循环周期。只送 metadata 列（update 字段级 SET，
 *  不带旧状态字段——重放洗字段纪律），schedule 键内只替换 recurring 子键。
 *  fire-and-forget（2026-11-07 collector_1da8dd0b「点击应用后一直在转」）：
 *  不等 transact——桥接路径连接态等服务端 ack（半开连接永不回）会把调用方
 *  的 busy 转圈挂死；写离线优先入队即落袋，失败由数据层回滚 + 错误 toast。 */
export function applyScheduleCycle(target: Item, n: number, unit: CycleUnit): boolean {
  const base = buildCycleRecurring(n, unit);
  if (!base) {
    toast.error(tCurrent("notice.actions.cycleInvalid"));
    return false;
  }
  const prevSchedule = target.metadata?.schedule;
  if (!prevSchedule || typeof prevSchedule !== "object" || Array.isArray(prevSchedule)) {
    // 目标不是定时任务条目（actions 声明与实际数据脱节）——不凭空造 schedule
    toast.error(tCurrent("notice.actions.noScheduleConfig"));
    return false;
  }
  if (blockedWrite([target])) return false;
  // 循环时刻锚带过去（2026-12-22）：改周期不改钟点，之后的每一期仍落在原时刻
  const tod = carriedTod(scheduleOf(target.metadata)?.recurring, base.kind);
  const rec = tod ? { ...base, tod } : base;
  const next = {
    ...(target.metadata ?? {}),
    schedule: {
      ...(prevSchedule as Record<string, unknown>),
      recurring: rec,
      // 周期改动即重排下次执行（2026-11-22 collector_8376ea2f）：从当下起按
      // 新周期找第一个未来点——改完立即进入新节奏（weekly→daily 明天就跑，
      // 不再等旧周锚点）；已过期的旧 dueAt 同样收敛到新周期。
      dueAt: firstCycleDue(rec),
    },
  };
  // 标题周期括注同步（collector_25889347）：标题里的「（每 12 小时）」不随
  // recurring 变化——只改频率括注，其它文字原样；没有括注就不动 title。
  const nextTitle = syncScheduleTitle(target.title, rec.label);
  void db.transact(
    db.tx.items[target.id].update({
      metadata: next,
      ...(nextTitle && nextTitle !== target.title ? { title: nextTitle } : {}),
    }),
  );
  toast.success(tCurrent("notice.actions.cycleDone", { label: scheduleCycleLabel({ recurring: rec }, currentLocale()) }));
  return true;
}

/** schedule-stop：归档目标任务条目（archived:true = 停用）；toast 带撤销
 *  （只送 archived 单字段，可逆——归档视图取消归档即恢复调度）。同上
 *  fire-and-forget——立即提示，落库在后台。 */
export function stopSchedule(target: Item): boolean {
  if (blockedWrite([target])) return false;
  const write = (archived: boolean) =>
    db.transact(db.tx.items[target.id].update({ archived }));
  void write(true);
  toast.success(tCurrent("notice.actions.stopDone"), {
    action: {
      label: tCurrent("notice.actions.stopUndo"),
      onClick: () => void write(false),
    },
    duration: 6000,
  });
  return true;
}

/** dispatch-cloud：给目标条目写改派指令（fire-and-forget 同上——指令落队即
 *  提示，router ≤30s 扫到即派，成功后由 router 发确认通知闭环）。只送
 *  metadata 列，dispatchTo 为新写的指令键不与 router 管的键重叠；重放安全
 *  （幂等指令，重复点只刷新 at）。 */
export function applyDispatchCloud(target: Item): boolean {
  if (blockedWrite([target])) return false;
  const next = {
    ...(target.metadata ?? {}),
    dispatchTo: { where: "local", at: Date.now() },
  };
  void db.transact(
    db.tx.items[target.id].update({
      metadata: next,
    }),
  );
  toast.success(tCurrent("notice.actions.dispatchCloudDone"));
  return true;
}

/** ─── 通知「下一步指令」（2026-11-10 collector_8a66aa32 用户需求「系统通知
 *     这边也要允许下一步指令，发回原会话，继续执行。点击按钮再展开下一步
 *     指令的输入」）─── 与 schedule-cycle 等 kind 不同，这不是 metadata.notice.
 *     actions 里的动作，而是独立的 continueSession 留痕（会话型通知创建时
 *     router 写入，lib/notice 的 noticeContinueOf 解析）：通知不重开、不改
 *     任务条目状态（循环任务正滚动，动它必乱）——纯把用户指令 resume 派回
 *     产生本通知的执行会话（待阅「继续」continueFromReview 同款通道与回落
 *     策略：sid 直读 → key 换算兜底 → 新会话如实提示）。结果回通知面：任务
 *     书要求完成后用 MCP add_items notice 通道发一条结果通知（从通知来、
 *     回通知去——通知行没有条目语义，别把结果写回任务条目）。 */

const NC_MAX_NEXT = 1500;
const NC_MAX_BODY = 1200;

/** 待决定事项在事件备注里。新会话和路由也需要看到选项原文。 */
function noticeBackground(item: NoticeItem) {
  const note = ownerHandoff(item)?.note;
  return [note && "当前待决定事项\n" + note, item.body].filter(Boolean).join("\n\n").slice(0, NC_MAX_BODY);
}

/** 引用片段 → 任务书引用段（continue / followUp 共用形态）。 */
function quoteBlockOf(quote?: string): string {
  const qt = quote?.trim();
  return qt
    ? `\n—— 用户引用的通知原文（选中片段，指令针对这段） ——\n${qt
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n")}\n`
    : "";
}

/** 通知续做任务书（continueBrief 的通知版：无接管/重开语义，上下文换通知
 *  标题+正文摘要）。quote 可选（2026-11-23 collector_1bc72435 选中文本追加
 *  指令）：用户在通知正文里选中的片段——以引用段插在指令之后，指令对着
 *  这段话说，agent 不用全文里猜指哪段。
 *  reply = 回复形态（2026-12-22 collector_f2c39629「像这种需要决策的反馈，
 *  为什么不直接在 collector 那边提供输入入口呢？方便我直接回复啊！」）：
 *  用户在等决定/回复的通知上直接作答——文本交代成「对待决定事项的答复，
 *  按它执行、别再问同一件事」，而不是一条待理解的新指令。 */
function noticeContinueBrief(
  item: NoticeItem,
  nextAction: string,
  cont: NoticeContinue,
  resume: boolean,
  quote?: string,
  reply = false,
): string {
  const body = noticeBackground(item);
  const title = String(item.title || "系统通知").replace(/\s+/g, " ").slice(0, 60);
  const quoteBlock = quoteBlockOf(quote);
  // 措辞按有无会话分（2026-11-25 collector_6ba60ed7）：resume 形态「上下文
  // 已在直接执行」；仅项目路标形态（脚本类通知）是全新会话——交代清楚
  // 通知正文就是全部背景，别去找不存在的先前上下文
  const ask = reply
    ? "用户回复\n下面是用户对这条通知里待决定/待回复事项的直接答复——按它执行，同一件事不要再问一遍："
    : "用户要求";
  const brief = `【通知${reply ? "回复" : "续做"}】${title}
${cont.project} · ${item.id} · ${resume ? "沿用原会话" : "新会话，以下方通知为背景"}

${ask}
${nextAction.slice(0, NC_MAX_NEXT)}
${quoteBlock}
通知原文
${body || "（无）"}

只执行本轮要求，不接管、重开或完成条目，不改定时状态。
用 add_items notice:true 回报一次，标题「续做完成：<摘要>」，正文先写结论再列要点。能自己做的直接做完，非必要不问，只有必须用户本人定或做的才问；缺资料时改发通知说明卡点。`;
  return brief.length > 7900 ? brief.slice(0, 7900) : brief;
}

/** sid 定位：留痕 sid 直读 → agentSessions 行换算兜底（key → sid，Mac hook
 *  回写）→ 双双落空 = null（新会话，如实提示——continueFromReview 的
 *  resolveResumeTarget 同策略）。key 缺省（脚本类通知的仅项目路标）直接
 *  null——没有会话可回，continueFromNotice 开新会话派到该项目。
 *  notice-confirm.ts（confirm 回执侧）共用同一定位策略。 */
export async function noticeResumeSid(cont: NoticeContinue): Promise<string | null> {
  if (cont.sid) return cont.sid;
  if (!cont.key) return null;
  try {
    const r = await db.queryOnce({ agentSessions: { $: { where: { id: cont.key } } } });
    const row = (r?.data?.agentSessions ?? [])[0] as { sid?: unknown } | undefined;
    const sid = typeof row?.sid === "string" ? row.sid : "";
    if (!sid) logDiag("notice-continue", `行换算未拿到 sid（key ${cont.key.slice(0, 8)}），回落新会话`, "warn");
    return sid || null;
  } catch (e) {
    logDiag("notice-continue", `行换算查询失败（key ${cont.key.slice(0, 8)}）：${e instanceof Error ? e.message : "?"}`, "warn");
    return null;
  }
}

/** silent = 批量发送标注时逐条压掉 toast；execution = 输入行里的模型覆写；
 *  reply = 回复形态（用户在等决定/回复的通知上直接作答——任务书与成功
 *  提示换回复语义，见 noticeContinueBrief）。 */
type NoticeSendOptions = { silent?: boolean; execution?: AgentExecution; reply?: boolean };

// 仅项目、无会话的个人通知交给能持久保存派发回执的路由器。
// 成员私有条目不进入机主路由，仍走原来的项目直派通道。
export function routeBySource(cont: NoticeContinue) {
  return !cont.sid && !cont.key && isSuperAdmin();
}

/** 「下一步指令」提交（NoticeContinueRow / 选中文本浮框 NoticeQuotePop 调
 *  用）：resume 派回原会话，失败回落新会话——「继续」永远能把指令送出去。
 *  返回是否成功（成功后 UI 收起输入行）。quote = 通知正文里选中的引用片段
 *  （可选，进任务书引用段）。 */
export async function continueFromNotice(
  item: NoticeItem,
  nextAction: string,
  cont: NoticeContinue,
  quote?: string,
  opts?: NoticeSendOptions,
): Promise<boolean> {
  const text = nextAction.trim();
  if (!text) return false;
  const origin = originalExecution(item.metadata);
  if (routeBySource(cont)) return followUpFromNotice(item, text, quote, { ...opts, execution: opts?.execution ?? origin });
  const cwd = routeRemoteCwd(cont.project);
  const { canResume, args } = continuationTarget(opts?.execution ?? origin, origin, cont.where);
  const sid = canResume ? await noticeResumeSid(cont) : null;
  const reply = !!opts?.reply;
  const brief = noticeContinueBrief(item, text, cont, !!sid, quote, reply);
  const dispatch = { ...args, cwd };
  let queueResume = false;
  if (sid) {
    // 瞬态重试（2026-11-22 collector_a3cf0680：隧道重连窗口只有 2s 一次重试
    // 仍会判离线落云端——改走退避 2s/6s/15s，覆盖自愈窗口）
    try {
      const r = await (ownerHandoff(item) ? postAgentDispatch : postAgentDispatchWithRetry)({
        ...dispatch,
        text: brief,
        resume: sid,
        device: resumeDeviceOf(cont.where),
      });
      if (r.resumeDropped || r.queued) {
        if (!opts?.silent) toast.warning(tCurrent(r.queued ? "notice.nextStep.fallback" : "notice.nextStep.fresh", { where: dispatchWhereText(r) }));
        return true;
      }
      logDiag("notice-continue", `通知续做已派回原会话 ${item.id} → ${cont.project}（${cont.where} · sid ${sid.slice(0, 8)} · 落点 ${r.where || "?"}${quote?.trim() ? " · 带引用" : ""}）`);
      // silent = 批量发送标注时逐条压掉 toast，由批量层汇总一条（2026-12-05 collector_8833a99b）
      if (!opts?.silent) toast.success(tCurrent(reply ? "notice.nextStep.replyResumed" : "notice.nextStep.resumed", { where: r.where === "mac" ? "Mac" : "hong1" }));
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "?";
      if (ownerHandoff(item)) {
        if (!opts?.silent) toast.error(tCurrent("notice.nextStep.unconfirmed"));
        return false;
      }
      queueResume = !opts?.execution && TRANSIENT_DISPATCH_FAIL.test(msg);
      logDiag("notice-continue", `原会话续派失败，改用自动派发 ${item.id}：${msg}`, "warn");
    }
  } else if (canResume && cont.key && ownerHandoff(item)) {
    if (!opts?.silent) toast.error(tCurrent("notice.nextStep.unconfirmed"));
    return false;
  } else if (canResume) {
    logDiag(
      "notice-continue",
      `未定位到原会话，开新会话续做 ${item.id}（${cont.key ? `key ${cont.key.slice(0, 8)}` : `仅项目路标 ${cont.project}`}）`,
      "warn",
    );
  }
  try {
    // 离线排队保留原会话。原会话拒绝切换模型时，带相同模型和通知背景新开。
    const r = await postAgentDispatch({
      ...dispatch,
      text: sid && !queueResume ? noticeContinueBrief(item, text, cont, false, quote, reply) : brief,
      ...(sid && queueResume && { resume: sid }),
    });
    logDiag("notice-continue", `通知续做已派发（${queueResume ? "保留原会话" : "新会话"}） ${item.id} → ${cont.project}（落点 ${r.where || "?"}）`);
    if (!opts?.silent) {
      const where = dispatchWhereText(r);
      const agent = args.execution.agent === "codex" ? "Codex" : "Claude Code";
      if (queueResume) toast.warning(tCurrent("notice.nextStep.fallback", { where }));
      // 回复形态开新会话是常态（脚本类通知只有项目路标，本就没有原会话）——
      // 成功提示说「回复已送达」，不套「原会话不可寻」的告警口吻
      else if (reply) toast.success(tCurrent("notice.nextStep.replyFresh", { where, agent }));
      else if (opts?.execution || !canResume || sid) toast.success(tCurrent("notice.nextStep.configuredFresh", { where, agent }));
      else toast.warning(tCurrent("notice.nextStep.fresh", { where }));
    }
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : tCurrent("err.NETWORK");
    logDiag("notice-continue", `通知续做派发失败 ${item.id}：${msg}`, "warn");
    if (!opts?.silent) toast.error(tCurrent("notice.nextStep.fail", { msg: msg.slice(0, 120) }));
    return false;
  }
}

/** ─── 通知「追问」（2026-11-23 collector_ea1562f4 用户需求「像这种通知可以
 *     加上下一步指令嘛，方便我直接追问」）─── 无 continueSession 留痕的通知
 *     （HTTP /api/notify 类——ul-mirror 告警、巡检报告等）此前没有任何续做
 *     入口：读完想追问只能去收集箱手写一条。
 *
 *     ⚠️ 2026-11-25 collector_6ba60ed7 用户定案「这种追问不要放到收集箱啊，
 *     直接派回不行吗？！不能派回就拿上对应的 id 去开新会话嘛」——追问的
 *     主路径改为**直接派**：带路标的通知（条目级 continueSession：有 sid/key
 *     resume 原会话、仅 project 开新会话）走 continueFromNotice，不落箱。
 *     无会话时也可按来源通知绑定首轮回执，由路由派发（通知 tags 随行 = 路由
 *     线索，正文带通知背景与来源 id）——「从通知来、回路由去」，路由/防
 *     双派都在 router 单脑里，不绕开自派（dispatch-cloud 同纪律）。
 *     ⚠️ 2026-12-13 collector_e562ce7d 用户定案「这种追问的中间过程不要放
 *     到收集箱（不显示），直接交给 Agent 处理就成」——条目是中间载体不是
 *     收集内容，两键齐落：① metadata.routeNow = true（显式路由闸门——追问
 *     本就是「交给 Agent」的显式意图，SSE 秒级唤醒巡检立即派发，不等 5
 *     分钟节拍）；② noticeFollowUp 留痕（isNoticeFollowUpItem 判据）——前端
 *     收集箱与 MCP 默认拉取同口径不显示（分类/归档/搜索照常可见，ids 点名
 *     仍可读——派发出去的会话拿 id 领取不受影响）。
 *     返回是否成功（成功后 UI 收起输入行）。 */
export async function followUpFromNotice(item: NoticeItem, nextAction: string, quote?: string, opts?: NoticeSendOptions): Promise<boolean> {
  const text = nextAction.trim();
  if (!text) return false;
  const title = String(item.title || "系统通知").replace(/\s+/g, " ").slice(0, 60);
  const quoteBlock = quoteBlockOf(quote);
  // 回复形态（opts.reply）：标题与正文交代成「用户对待决定事项的答复」，
  // 路由判定不靠标题前缀（认 noticeFollowUp + tags），措辞只给读到的会话看
  const reply = !!opts?.reply;
  const body =
    `—— 用户的${reply ? "回复" : "追问指令"}（来自通知${reply ? "；针对待决定/待回复事项，按它执行，不要再问同一件事" : ""}） ——\n${text.slice(0, NC_MAX_NEXT)}\n${quoteBlock}` +
    `\n—— 来源通知正文（背景） ——\n${noticeBackground(item) || "（无）"}` +
    `\n\n—— 来源通知：${item.id}`;
  const id = newItemId();
  try {
    await db.transact(
      db.tx.items[id].update({
        title: `${reply ? "回复" : "追问"}：${title}`.slice(0, 120),
        body,
        // 通知 tags 随行（≤8：告警/报告通知多带项目名 tag，路由判定的现成线索）
        tags: [...new Set((item.tags || []).filter(Boolean))].slice(0, 8),
        source: "notice-followup",
        // routeNow（collector_e562ce7d）：追问即显式提交路由——创建即派；
        // noticeFollowUp 留痕 = 收集箱/MCP 默认拉取的隐藏判据
        metadata: {
          noticeFollowUp: { from: item.id, at: Date.now() },
          routeNow: true,
          agentExecution: opts?.execution ?? DEFAULT_EXECUTION,
        },
        ...(myUid() && { ownerUid: myUid() }),
        // 布尔初值必带（NULL 行被 where 过滤——create 全布尔初值纪律）
        resolved: false,
        archived: false,
        createdAt: Date.now(),
      }),
    );
  } catch (e) {
    if (!opts?.silent) toast.error(tCurrent("notice.nextStep.fail", { msg: e instanceof Error ? e.message : tCurrent("err.NETWORK") }));
    return false;
  }
  logDiag(
    "notice-followup",
    `通知追问已落条并提交路由（routeNow，收集箱不显示） ${item.id} → 新条目 ${id}（tags：${(item.tags || []).join(",") || "无"}${quote?.trim() ? " · 带引用" : ""}）`,
  );
  if (!opts?.silent) toast.success(tCurrent("notice.nextStep.askDone"));
  return true;
}


/** 定点订阅动作目标条目（schedule / dispatch-cloud 类 targetId → 最新行）。
 *  2026-11-06 collector_fa11ca0d 实锤：定时任务条目等待下一轮的常态就是
 *  resolved:true（router 每轮完成即 resolve 滚动），而通知中心宿主池只喂
 *  活跃条目——已解决订阅还是**条件激活 + 分页窗口**的（use-items #3），
 *  靠宿主池解析目标恒 miss，schedule 类 chip 永远灰态「点不了」。改为按
 *  targetId 定点 live query（voice-log-view 同款 id $in 形态），与宿主池
 *  彻底解耦；ids 空 = useQuery(null) 暂停（零订阅开销）。$in 上限 90
 *  （增量广播三杀纪律），超出的目标按解析 miss 走灰态——通知目标现实中
 *  个位数。⚠️ ids 引用必须稳定（调用方 useMemo 派生）——查询对象按它
 *  memo，乱序/新引用会反复重建订阅。 */
export function useNoticeTargets(ids: string[]): Map<string, Item> {
  const key = useMemo(() => [...new Set(ids)].sort().slice(0, 90), [ids]);
  const q = useMemo(
    () => (key.length > 0 ? ({ items: { $: { where: { id: { $in: key } } } } } as const) : null),
    [key]
  );
  const r = db.useQuery(q);
  const rows = (r.data as Record<string, Item[]> | undefined)?.items;
  return useMemo(() => new Map(scopeItems(rows ?? []).map((x) => [x.id, x] as const)), [rows]);
}
