// ─── 通知 confirm 回执 + run 程序化动作（从 notice-action-writes.ts 拆出——
//     文件行数守卫 550 触顶拆分，2026-12-09 发版拦截时）───
//
// confirm 回执（2026-11-25【功能扩展】自定义按钮+自定义动作，mobbin 群发确认
// 场景：用户原话「这个通知可以直接加确认按钮啊！以后 Agent 需要什么按钮，
// 以及按钮对应什么动作，要能自定义」）─── 与 continueFromNotice（「下一步
// 指令」）同通道同基建——区别只在不要求用户打字：点按钮即把「用户点了
// <label>（+value）」作为回执任务书 resume 派回**发起通知的会话**，原会话
// 上下文已在，按当时等的决定继续执行。路由三级：action 自带 continueSession
// （MCP 创建时自动注入本会话）→ 条目级 continueSession（router 会话型通知
// 留痕）→ 双落空落收集箱（followUpFromNotice 同款兜底——外部 HTTP 通知源
// 不知道会话标识时，回执由既有路由体系派新会话执行，正文带完整背景）。
// 防重：派发成功写 metadata.noticeConfirm（noticeConfirmOf 解析），持久灰态
// 多端同步。
//
// run 程序化动作（2026-11-25 collector_14d311aa 用户定案「回执派回发起
// 会话只是兜底，不能首选——前边聊了一大串动作只是部署的话，又要把一
// 大串带上多耗不少 token；有些动作安全可以程序化执行，Collector 只是
// 触发」）─── 与 confirm 的分工：动作**自包含**（写入方把定位/命令/
// 验证都写进 run.task）→ 点击派**全新最小会话**只执行这一件事：不
// resume 原会话（零上下文重放）、不带通知正文（省 token 的本体）；
// 需要原会话上下文才能做的动作用 confirm（回执通道兜底语义）。
// 项目解析四级：run.project（MCP 写入侧自动注入）→ 条目级
// continueSession → router.project → tags 首键。结果回通知面：任务书
// 约定完成发结果通知（新会话自身完成链路也带）。防重同 confirm
// （noticeConfirm 行级已点态）。
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { tCurrent } from "@/i18n";
import { db, newItemId, type Item } from "@/lib/realtime";
import { myUid } from "@/lib/platform-auth";
import { blockedWrite } from "@/lib/write-guard";
import { queueMetaPatch } from "@/lib/meta-patch";
import { logDiag } from "@/lib/diag";
import { routeRemoteCwd } from "@/lib/route-mark";
import { resumeDeviceOf } from "@/lib/review-continue";
import { dispatchWhereText, postAgentDispatch, postAgentDispatchWithRetry } from "@/lib/agent-dispatch";
import {
  confirmRoutingOf,
  noticeConfirmOf,
  noticeContinueOf,
  type NoticeAction,
  type NoticeConfirmRouting,
  type NoticeItem,
} from "@/lib/notice";
import { noticeResumeSid } from "./notice-action-writes";

async function runFromNotice(item: NoticeItem, action: NoticeAction): Promise<boolean> {
  const spec = action.run;
  if (!spec) return false;
  const cont = noticeContinueOf(item);
  const routerProject = (() => {
    const r = (item.metadata as Record<string, unknown> | null | undefined)?.router as
      | { project?: unknown }
      | undefined;
    return typeof r?.project === "string" && r.project.trim() ? r.project.trim() : null;
  })();
  const tagProject = (item.tags ?? []).filter(Boolean).sort()[0] ?? null;
  const project = spec.project ?? cont?.project ?? routerProject ?? tagProject;
  if (!project) {
    toast.error(tCurrent("notice.actions.runNoProject"));
    return false;
  }
  const cwd = routeRemoteCwd(project);
  // 精简任务书：**不带通知正文**（run 的语义就是自包含——上下文大项一个
  // 都不重放）；只带标题/来源 id 作回执定位与「按钮已授权」的交代
  const title = String(item.title || "系统通知").replace(/\s+/g, " ").slice(0, 60);
  const hint = action.hint?.trim();
  const brief = `【通知动作·程序化执行】${title}
${project} · ${item.id} · 用户已授权「${action.label}」${hint ? `（${hint}）` : ""}

${spec.task}

直接执行，用 add_items notice:true 回复一次。成功时标题写「动作完成：<摘要>」，正文先写结论再列要点。失败或缺参数时说明原因，不猜测。`;
  const device = spec.where === "cloud" ? "hong1" : spec.where === "mac" ? "mac" : undefined;
  try {
    const r = await postAgentDispatch({ cwd, text: brief, ...(device ? { device } : {}) });
    logDiag(
      "notice-run",
      `run 动作已派发（新会话） ${item.id} → ${project}（「${action.label}」· 落点 ${r.where || "?"}${device ? ` · 定向 ${device}` : ""}）`,
    );
    toast.success(tCurrent("notice.actions.runSent", { where: dispatchWhereText(r) }));
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : tCurrent("err.NETWORK");
    logDiag("notice-run", `run 动作派发失败 ${item.id}：${msg}`, "warn");
    toast.error(tCurrent("notice.actions.runFail", { msg: msg.slice(0, 120) }));
    return false;
  }
}

const CF_MAX_BODY = 1200;

/** confirm 回执任务书（continueFromNotice 的无输入版）：首行点明「这是你
 *  等待的决定的回执」，label/value 原样带入，通知正文作背景。 */
function noticeConfirmBrief(item: NoticeItem, action: NoticeAction, routing: NoticeConfirmRouting): string {
  const body = String(item.body || "").slice(0, CF_MAX_BODY);
  const title = String(item.title || "系统通知").replace(/\s+/g, " ").slice(0, 60);
  const hint = action.hint?.trim();
  const value = action.value?.trim();
  const brief = `【通知回执】${title}
${routing.project} · ${item.id}
用户已选「${action.label}」${hint ? `（${hint}）` : ""}${value ? `，值为 ${value}` : ""}。按此决定继续执行，无需重复确认。

通知原文
${body || "（无）"}

用 add_items notice:true 回复一次，标题「已完成：<摘要>」，正文先写结论再列要点。能自己做的直接做完，非必要不问；必须用户本人定或做的，直接问用户。`;
  return brief.length > 7900 ? brief.slice(0, 7900) : brief;
}

/** confirm 回执提交（NoticeActionRow 的 useNoticeConfirm 调用）：
 *  - 有路由：resume 派回发起会话（sid 定位：留痕 sid 直读 → key 行换算
 *    兜底，noticeResumeSid 同策略），失败回落新会话——「点了按钮回执必达」；
 *  - 无路由：落收集箱（followUpFromNotice 形态），路由派发执行。
 *  返回是否成功（成功后调用方持久化 noticeConfirm + 灰态）。 */
export async function confirmFromNotice(
  item: NoticeItem,
  action: NoticeAction,
  routing: NoticeConfirmRouting | null,
): Promise<boolean> {
  if (!routing) {
    // 无路由兜底：回执落收集箱（confirm 落箱形态——title 直书「确认：<label>」，
    // 正文带回执值 + 通知背景，路由按 tags/正文判定派发）
    const title = String(item.title || "系统通知").replace(/\s+/g, " ").slice(0, 60);
    const value = action.value?.trim();
    const body =
      `—— 用户的确认回执（来自通知按钮） ——\n用户点击了「${action.label}」按钮${value ? `，回执值：${value}` : ""}。` +
      `\n—— 来源通知正文（背景） ——\n${String(item.body || "").slice(0, CF_MAX_BODY) || "（无）"}` +
      `\n\n—— 来源通知：${item.id}`;
    const id = newItemId();
    void db.transact(
      db.tx.items[id].update({
        title: `确认：${title}`.slice(0, 120),
        body,
        tags: [...new Set((item.tags || []).filter(Boolean))].slice(0, 8),
        source: "notice-confirm",
        // routeNow：回执落条即显式提交路由（2026-12-14 collector_c4b61701 同款口径——
        // 路由侧对 noticeFollowUp 也兜底放行，老客户端行照常派发）
        metadata: { noticeFollowUp: { from: item.id, at: Date.now(), label: action.label }, routeNow: true },
        ...(myUid() && { ownerUid: myUid() }),
        resolved: false,
        archived: false,
        createdAt: Date.now(),
      }),
    );
    logDiag("notice-confirm", `confirm 回执落收集箱（无路由兜底）${item.id} → 新条目 ${id}（「${action.label}」）`);
    toast.success(tCurrent("notice.actions.confirmQueued"));
    return true;
  }
  const cwd = routeRemoteCwd(routing.project);
  const brief = noticeConfirmBrief(item, action, routing);
  const sid = await noticeResumeSid({
    key: routing.key ?? "",
    sid: routing.sid,
    where: routing.where,
    project: routing.project,
  });
  if (sid) {
    try {
      const r = await postAgentDispatchWithRetry({
        cwd,
        text: brief,
        resume: sid,
        device: resumeDeviceOf(routing.where),
      });
      logDiag(
        "notice-confirm",
        `confirm 回执已派回发起会话 ${item.id} → ${routing.project}（「${action.label}」· ${routing.where} · sid ${sid.slice(0, 8)} · 落点 ${r.where || "?"}）`,
      );
      toast.success(tCurrent("notice.actions.confirmSent", { where: r.where === "mac" ? "Mac" : "hong1" }));
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "?";
      logDiag("notice-confirm", `原会话回执派发失败，回落新会话 ${item.id}：${msg}`, "warn");
    }
  } else {
    logDiag("notice-confirm", `未定位到发起会话，回落新会话 ${item.id}（「${action.label}」）`, "warn");
  }
  try {
    // 回落保 resume：continueFromNotice 同款（collector_e093193b）——未定向
    // 派发透传 resume，Mac 在线/排队上线都不丢回执目标会话
    const r = await postAgentDispatch({ cwd, text: brief, ...(sid ? { resume: sid } : {}) });
    logDiag("notice-confirm", `confirm 回执已派发（新会话） ${item.id} → ${routing.project}（「${action.label}」· 落点 ${r.where || "?"}${sid ? " · 带 resume" : ""}）`);
    toast.warning(tCurrent(sid ? "notice.actions.confirmFallback" : "notice.actions.confirmFresh", { where: dispatchWhereText(r) }));
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : tCurrent("err.NETWORK");
    logDiag("notice-confirm", `confirm 回执派发失败 ${item.id}：${msg}`, "warn");
    toast.error(tCurrent("notice.actions.confirmFail", { msg: msg.slice(0, 120) }));
    return false;
  }
}

/** 持久化 confirm 已点（防重复回执——群发类动作二次触发是真实风险）：
 *  成功才写（失败保持可重点），fire-and-forget 同写路径纪律。只送 metadata。
 *  blockedWrite 前置（applyScheduleCycle 同款——成员视角点别人名下的通知行
 *  时灰因提示而非静默入队被服务端拒）。 */
export function markNoticeConfirm(item: NoticeItem, actionId: string): void {
  if (blockedWrite([item as Item])) return;
  const prev = noticeConfirmOf(item);
  if (prev[actionId] !== undefined) return; // 幂等
  // 只提交本次要置的键，由 lib/meta-patch 按服务端最新行合并——拿手里的
  // metadata 整列回写会把他端（值守台）刚写进同行的 incident 等键盖旧
  queueMetaPatch(item.id, { set: { noticeConfirm: { ...prev, [actionId]: Date.now() } } });
}

/** confirm/run chip 交互态 hook（NoticeActionRow 用）：已点态 = 行级
 *  noticeConfirm ∪ 本会话刚点（广播落地前的弥合窗）。⚠️ 乐观更新
 *  （2026-11-26 collector_1d91b497「系统通知这边的 action 不是乐观更新的」）：
 *  派发是数秒级往返（退避重试 2s/6s/15s）——点击**当帧**转已点（Check），
 *  派发后台跑；仅成功才落行级 noticeConfirm（持久防重多端一致），失败回滚
 *  本地乐观态可重点（错误 toast 由执行器发）。 */
export function useNoticeConfirm(item: NoticeItem) {
  const [local, setLocal] = useState<string[]>([]);
  // 在途去重（不进渲染——点击即已点态，重复点击由 confirmed 拦下）
  const inflight = useRef<Set<string>>(new Set());
  const stored = useMemo(() => noticeConfirmOf(item), [item]);
  const confirmed = (id: string) => stored[id] !== undefined || local.includes(id);
  const confirm = (action: NoticeAction) => {
    if (confirmed(action.id) || inflight.current.has(action.id)) return;
    inflight.current.add(action.id);
    setLocal((s) => [...s, action.id]);
    void (async () => {
      let ok = false;
      try {
        ok = action.kind === "run" ? await runFromNotice(item, action)
          : await confirmFromNotice(item, action, confirmRoutingOf(action, item));
      } finally {
        inflight.current.delete(action.id);
      }
      if (ok) markNoticeConfirm(item, action.id);
      else setLocal((s) => s.filter((id) => id !== action.id));
    })();
  };
  return { confirmed, confirm };
}
