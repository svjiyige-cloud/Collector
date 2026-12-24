// ─── 待阅「指定下一步继续」（2026-10-31 collector_10999e7a 用户需求「待阅
//     那边的 AI 备注弹窗，也要允许指定下一步行动，然后继续」）───
// 用户在待阅 AI 备注弹窗读完 agent 交付报告后，若还需要继续做，写下一步
// 行动点「继续」：重开条目（resolved→false）+ 归属原项目（claimedBy）+
// 指示写 metadata.resumeNote（继续指示键——MCP search 拉新 note 点名
// + 行级 resumed_note，agent 侧零改动即见）+ 经 gw /api/agent-dispatch
// 直派 cchive 会话（assignRouteProject 同款通道）。纯函数集中此处（项目
// 推断 / 派发任务书），展示（ai-note-block）与写路径（actions.
// continueFromReview）共用一份，零漂移——route-mark.ts 同款组织方式。
import { routeMarkOf, validRouteProject } from "@/lib/route-mark";

/** 续做条目入参（结构类型，同 aiNoteOf 先例）：卡片行是 Pick+Partial 组合
 *  （source/metadata 可选），弹窗链路不逼调用方凑完整 Item。metadata 与
 *  Item 同型（markReviewed 等 Pick<Item,"id"|"metadata"> 入参
 *  结构兼容，弹窗 item 可直传）。 */
export interface ReviewContinueItem {
  id: string;
  title?: string;
  body?: string;
  metadata?: Record<string, unknown> | null;
}

/** 原会话留痕（metadata.router 派发链路写的 key/where）——「继续」派回
 *  原会话的第一步（2026-10-31 用户实锤「应该派发给原会话的！」）：key 是
 *  派发 key（agentSessions 行 id），真身 session id（sid）要查行换算（hook
 *  回写）。只有 status=dispatched 的 key 是有效派发会话（failed/pending
 *  可能是死会话或从未成功）；手动路由同写 dispatched 但不建行——查行无
 *  果自然回落新会话，不会拿错。 */
export function originalRouterSession(item: {
  metadata?: unknown;
}): { key: string; where: "mac" | "local" } | null {
  const mark = routeMarkOf(item.metadata);
  if (!mark || mark.status !== "dispatched" || typeof mark.key !== "string" || !mark.key) return null;
  // 落点只认 mac/local（cchive dispatch 返回值域）；其他值当无留痕回落
  if (mark.where !== "mac" && mark.where !== "local") return null;
  return { key: mark.key, where: mark.where };
}

/** resume 派发的 device 定向：原会话在哪侧就定向哪侧——dispatch 的 resume
 *  只在本机 spawn 路径查 jsonl，定向错了（如 hong1 会话投 Mac）找不到
 *  jsonl 会静默降级新会话，上下文就丢了。⚠️ "local" 在 cchive-agent 里是
 *  **Mac 别名**（MAC_ALIASES），hong1 本机要走部署别名（CCHIVE_AGENT_ALIASES
 *  =hong-gz,hong1）——别名是部署配置，改名即断，断了会报「目标设备离线」
 *  → 调用方回落普通 dispatch，不会卡死。 */
export const resumeDeviceOf = (where: "mac" | "local"): string => (where === "mac" ? "mac" : "hong1");

/** 继续派发的目标项目推断：`metadata.router.project` 优先（派发链路落库，
 *  最准——待阅分组 reviewGroupKeysOf 同源）→ `metadata.doneBy`（**完成
 *  项目**沉淀，2026-11-22 collector_26f6b5c2：resolve_items 完成时写入的
 *  resolve 会话项目名——续做派回**做完它的项目**比 tags 猜测更准，@mac
 *  直派等无 router 无 tag 链路此前推断不出）；再回落 tags 里**唯一**合法
 *  项目名（validRouteProject 归一 + 校验；多义宁缺勿错——错项目派发的
 *  纠错成本高于不派，无推断 = 弹窗不出「继续」区）。 */
export function reviewContinueProject(item: {
  metadata?: unknown;
  tags?: readonly string[] | null;
}): string | null {
  const routed = routeMarkOf(item.metadata)?.project;
  if (typeof routed === "string" && routed) {
    const p = validRouteProject(routed);
    if (p) return p;
  }
  const done = (item.metadata as { doneBy?: unknown } | null | undefined)?.doneBy;
  if (typeof done === "string" && done) {
    const p = validRouteProject(done);
    if (p) return p;
  }
  const list = [...new Set((item.tags ?? []).map((t) => validRouteProject(t)).filter((t): t is string => !!t))];
  return list.length === 1 ? list[0] : null;
}

const MAX_NEXT = 1500;
const REVIEW_QUOTE = "\n\n引用原文（仅供参考）\n> ";

export function reviewInstructionText(text: string) {
  return text.split(REVIEW_QUOTE, 1)[0];
}

// 引用和评论分开计长，长选区不能挤掉用户指令。历史、重试和派发保留相同的引用。
export function reviewInstruction(text: string, quote?: string) {
  return quote ? `${text}${REVIEW_QUOTE}${quote.replaceAll("\n", "\n> ")}` : text;
}

/** 派发任务书（2026-11-23 collector_faecdc40 用户定案「继续执行的 prompt 搞这么
 *  复杂？Agent 又不是没有上下文」）：只放这次的新指令与条目定位——原会话 resume
 *  上下文全在；降级新会话也能 search_items 自取原始需求（body）与上一轮结论
 *  （metadata.aiNote），材料不必抄进 prompt。同时删掉旧「写完备注再顺手推一条
 *  完成通知」——那正是通知×待阅双份的源头。 */
export function continueBrief(
  item: ReviewContinueItem,
  nextAction: string,
  project: string,
  quote?: string,
): string {
  const brief = `【继续执行】${String(item.title || item.body || "续做").replace(/\s+/g, " ").slice(0, 36)}
${project} · ${item.id}

${reviewInstruction(nextAction.slice(0, MAX_NEXT), quote)}

沿用原会话。若为新会话，用 claim_items 接管（ids 和 takeover_ids 均为 ["${item.id}"]，dismiss_rest:false），再用 search_items 读取需求和上轮 aiNote。
验证后写 1–2 句 ai_note，再 resolve_items，不另发通知。能自己做的直接做完（含修复、发版部署），非必要不问，只有必须用户本人定或做的才问；缺资料或无法完成时保留领取，用 add_items notice:true 说明卡点。发给客户或第三方的消息须用户明示。`;
  return brief.length > 7900 ? brief.slice(0, 7900) : brief;
}
