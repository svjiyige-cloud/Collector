// 云端派发和客户端手动路由共用，保持无 Node 依赖。
const HAS_IMAGE_RE = /!\[[^\]]*\]\(\s*https?:\/\/|<img[^>]+src=["']https?:\/\//i;

export function imageRuleFor(items) {
  const list = Array.isArray(items) ? items : [items];
  return list.some((it) => HAS_IMAGE_RE.test(`${it?.title || ""}\n${it?.body || ""}`))
    ? "直接查看附图，读不到别猜。"
    : "";
}

export const DISPATCH_TITLE_MAX = 40;

/** 一行化 + 剥 markdown 结构符号（标题井号/引用符/列表符/task 勾/有序序号） */
function tidyLine(s) {
  return String(s || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:#{1,6}\s+|>\s+|(?:[-*+]|\d+[.)、])\s+(?:\[[ xX]\]\s+)?)+/, "")
    .trim();
}

/** 首段有内容文本的一句话概括：跳过 fence 代码块，截到首个句末标点或 max 字 */
export function headlineOf(text, max = DISPATCH_TITLE_MAX) {
  let inFence = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const fence = /^(```|~~~)/.test(raw.trim());
    if (fence) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // 图片保留在原文里，避免侧栏只显示半截图床 URL。
    const line = tidyLine(raw.replace(/!\[[^\]]*\]\([^)]+\)|<img\b[^>]*>/gi, " "));
    if (!line) continue;
    const m = line.match(/^[^。！？!?；;]+[。！？!?；;]/);
    const sentence = (m ? m[0].replace(/[。！？!?；;]+$/, "") : line).trim();
    const chars = Array.from(sentence);
    if (!chars.length) continue;
    return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
  }
  return "";
}

/** 派发会话摘要标题：判定侧短标题（metadata.routeTitle）优先，其次条目标题，
 *  最后从正文首句提炼——派发前就把「这条任务是干嘛的」压成一句话。 */
export function dispatchTitle(item, decision = {}) {
  const meta = item?.metadata || {};
  for (const c of [meta.routeTitle, decision?.title, item?.title, item?.body]) {
    const t = headlineOf(c);
    if (t) return t;
  }
  return "新任务";
}

// Only the first line identifies a route in the session list. Transport uses structured fields.

export function buildManualTaskText({id,title,body},project) {
  const item = { id, title, body };
  return [
    '【手动路由】' + project + '｜' + dispatchTitle(item),
    '目标项目：' + project,
    title, String(body || '').slice(0,6000), imageRuleFor(item),
    '请用 claim_items 领取并用 search_items 核对 ' + id + ' 的最新要求，按授权范围执行，验证后用 resolve_items 完成。'
  ].filter(Boolean).join('\n');
}
