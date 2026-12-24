import type { Item } from "./realtime";

// 仅识别通知生成的独立行。旧记录可能在来源 ID 之后追加结论，或把答复插在背景之前。
const ASK = "—— 用户的追问指令（来自通知） ——";
const REPLY = "—— 用户的回复（来自通知；针对待决定/待回复事项，按它执行，不要再问同一件事） ——";
const QUOTE = "—— 用户引用的通知原文（选中片段，指令针对这段） ——";
const BACKGROUND = /^—— 来源通知正文（背景(?:，未变)?）\s*——$/;

const SOURCE = /^—— 来源通知：(\S+)$/;
const RESULT = /^—— (?:Agent 解答|解答|答复|(?:处置|处理|交付|排查)(?:结果|结论))(?:（[^）]+）)?\s*——$/;
const RESULT_TITLE = /^(?:---\s*)?(?:\*\*|#{1,6}\s*)(?:处置|处理|交付|排查)?(?:结论|结果|答复|解答)/;

export function reviewFollowUp(body: string, from?: string) {
  const lines = body.trim().split(/\r?\n/);
  const header = lines.shift();
  if (header !== ASK && header !== REPLY) return null;

  // ID 是来源与追加内容的分界，不要求位于末行。元数据可定位旧版省去的来源行。
  const at = lines.findIndex(line => SOURCE.test(line) && (!from || line === "—— 来源通知：" + from));
  const id = at < 0 ? from : lines[at].match(SOURCE)?.[1];
  if (!id || (at < 0 && lines.some(line => SOURCE.test(line)))) return null;
  const tail = at < 0 ? "" : lines.splice(at).slice(1).join("\n").trim();
  const source = lines.findIndex(line => BACKGROUND.test(line));
  if (source >= 0 && lines.slice(source + 1).some(line => BACKGROUND.test(line))) return null;
  const quote = lines.indexOf(QUOTE);
  const result = lines.findIndex(line => RESULT.test(line) || (source < 0 && /^\*\*【(?:已查明|处理结果|处置结论).+】\*\*$/.test(line)));
  const hasResult = result >= 0 && (source < 0 || result < source || at < 0);
  if (source < 0 && !(from && hasResult)) return null;
  const end = lines.length;
  const stop = (n: number) => n < 0 ? end : n;
  const messageEnd = Math.min(stop(quote), stop(source), hasResult ? result : end);
  const message = lines.slice(0, messageEnd).join("\n").trim();
  const quoteEnd = Math.min(stop(source), hasResult ? result : end);
  const excerpt = quote < 0 ? [] : lines.slice(quote + 1, quoteEnd);
  const background = source < 0 ? "" : lines.slice(source + 1, hasResult && result > source ? result : end).join("\n").trim();
  if (!message || (source >= 0 && !background) || quote !== lines.lastIndexOf(QUOTE)
    || (quote >= 0 && !excerpt[0]?.startsWith("> ")) || excerpt.some(line => line && !line.startsWith("> "))) return null;

  // 正文附记原样保留，只有明确标为结果的段落才可充当没有独立备注时的答复。
  const inserted = hasResult ? lines.slice(result, result < source ? source : end).join("\n").trim() : "";
  const extra = [inserted, tail].filter(Boolean).join("\n\n");
  const answer = RESULT.test(extra.split("\n", 1)[0]) ? extra.split("\n").slice(1).join("\n").trim()
    : RESULT_TITLE.test(extra) ? extra : "";
  return {
    reply: header === REPLY, message, id, background,
    excerpt: excerpt.map(line => line.slice(2)).join("\n").trim(),
    ...(extra && { extra }), ...(answer && { answer }),
  };
}

/** 通知「追问」落箱条目（2026-12-13 collector_e562ce7d 用户定案「这种追问的
 *  中间过程不要放到收集箱（不显示），直接交给 Agent 处理就成」）：无
 *  continueSession 路标的通知追问走 followUpFromNotice 兜底建条（source =
 *  notice-followup，metadata.noticeFollowUp 留痕）——它是「通知 → 追问 →
 *  Agent 处理」的中间载体，不是用户的收集内容：收集箱不显示（分类/归档/
 *  搜索视图照常可见，不会丢），路由 Agent 见 routeNow 立即派发。⚠️ 与 MCP
 *  侧 project.ts 的 isNoticeFollowUpRow 同源镜像（双侧同款纪律）。 */
export function isNoticeFollowUpItem(item: Pick<Item, "metadata">): boolean {
  const v = (item.metadata ?? {}).noticeFollowUp;
  return !!v && typeof v === "object";
}

/** 卡片和待阅详情共用。只在任务书完整时去掉自动生成的标题前缀。 */
export function noticeFollowUpOf(item: Pick<Item, "body" | "title" | "metadata" | "source">) {
  if (item.source !== "notice-followup" && !isNoticeFollowUpItem(item)) return null;
  const meta = item.metadata?.noticeFollowUp as { from?: unknown } | undefined;
  const from = typeof meta?.from === "string" && /^\S+$/.test(meta.from) ? meta.from : undefined;
  const parsed = reviewFollowUp(item.body ?? "", from);
  if (!parsed) return null;
  const topic = (item.title ?? "").replace(parsed.reply ? /^回复：/ : /^追问：/, "").trim();
  return { ...parsed, topic };
}
