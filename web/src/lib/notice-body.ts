// 老通知可能用 Markdown 标题或注释标记详情。只识别独占一行的标记，代码示例不参与分段。
const MARKER = /^(?:<!--[ \t]*(?:more|详情)[ \t]*-->|#{1,6}[ \t]*详情[:：]?|(?:\*\*|__)[ \t]*详情[:：]?[ \t]*(?:\*\*|__)|[-=]{2,}[ \t]*详情[ \t]*[-=]{2,})$/i;

function linesOf(text: string) {
  let fence = "";
  return text.split(/\r?\n/).map(line => {
    const token = line.trim();
    const code = !!fence || /^`{3,}|^~{3,}/.test(token);
    if (fence) {
      if (token.startsWith(fence) && [...token].every(ch => ch === fence[0])) fence = "";
    } else if (code) {
      fence = token.match(/^`+|^~+/)![0];
    }
    return { line, token: code ? "" : token, marker: !code && MARKER.test(token) };
  });
}

/** 复制或平铺展示 AI 备注时保留全文，分隔行仅作段落间隔，保留代码示例。 */
export function fullNoteBody(text: string): string {
  const { core, detail } = splitNoticeBody(text);
  return detail ? core + "\n\n" + detail : core;
}

export interface NoticeBodySplit {
  core: string;
  detail: string | null;
}

export function splitNoticeBody(body: string | null | undefined): NoticeBodySplit {
  const text = body ?? "";
  const rows = linesOf(text);
  const at = rows.findIndex(row => row.marker);
  if (at < 0) return { core: text, detail: null };
  const core = rows.slice(0, at).map(r => r.line).join("\n").trim();
  const detail = rows.slice(at + 1).filter(r => !r.marker).map(r => r.line).join("\n").trim();
  // 首行就是分隔符时，不能让一整条通知只剩一个展开按钮。
  return core ? { core, detail: detail || null } : { core: detail, detail: null };
}

// 通知在等用户回复/决定的请求标签（2026-12-22 collector_f2c39629「像这种需要
// 决策的反馈，为什么不直接在 collector 那边提供输入入口呢？方便我直接回复
// 啊！」）：行首标签，容许标题/列表/粗体前缀，与写侧 REQUEST_LINE（MCP
// notice-shape）同口径，另认「待决策（事项）」（反馈流水线通知的小节标）与
// 英文同义标签（成员端英文通知）。只认原文明确写出的请求，不按语义猜。
const REPLY_LABEL =
  /^(?:#{1,6}\s*|[-*]\s+)?(?:\*\*|__)?(?:待决定|待决策(?:事项)?|待确认|需要[您你]?(?:决定|拍板|决策|确认)|请[您你]?(?:拍板|确认|决定)|decision needed|approval needed|please (?:confirm|decide|approve)\b)(?:[：:]|\*\*|__|\s|$)/i;
const REPLY_TITLE = /待决定|待决策|需要[您你]?(?:决定|拍板|决策)|\bdecision needed\b|\bneeds? (?:your )?(?:decision|approval)\b|\bawaiting (?:your )?(?:decision|approval|confirmation)\b/i;

/** 通知是否在等用户回复/决定：标题带决策措辞，或核心段（详情分隔行之前、
 *  代码块外）有请求标签行，或按报告结构解析出待决定段（noticeReport）。 */
export function noticeAsksReply(title: string | null | undefined, body: string | null | undefined): boolean {
  if (title && REPLY_TITLE.test(title)) return true;
  if (!body) return false;
  if (noticeReport(body).decision) return true;
  const { core } = splitNoticeBody(body);
  return linesOf(core).some(({ token }) => REPLY_LABEL.test(token));
}

const LABEL = /^(?:#{1,6}\s*|[-*]\s+)?(?:\*\*|__)?(待决定|待确认|需要[您你]?(?:留意|决定|确认|做什么|处理|操作|拍板)|请[您你]?(?:确认|决定|拍板)|下一步|结论|处理结果|结果|现状|当前状态|解决没有|发生了什么|背景|原因|影响|建议)(?:[:：]?(?:\*\*|__)[:：]?|[：:]|\s+|$)\s*(.*)$/;
const ACTION = /^(待|需要|请)/;
const RESULT = /^(结论|处理结果|结果|现状|当前状态|解决没有)$/;

// 同时保留各段原文，只有移到首屏的段落才移除标题。
function sections(text: string) {
  const blocks: { label: string; body: string; raw: string }[] = [];
  for (const { line, token } of linesOf(text)) {
    const m = LABEL.exec(token);
    if (m) blocks.push({ label: m[1], body: m[2], raw: line });
    else if (!blocks.length || /^(?:#{1,6}\s|\*\*[^*]+\*\*$)/.test(token))
      blocks.push({ label: "", body: line, raw: line });
    else {
      const block = blocks[blocks.length - 1];
      block.body += "\n" + line;
      block.raw += "\n" + line;
    }
  }
  return blocks.map(b => ({ ...b, body: b.body.trim(), raw: b.raw.trim() })).filter(b => b.raw);
}

/** 只按原文明确标注的段落提取决定与结果，不猜测状态。展开时只补充其余内容。 */
export function noticeReport(text: string) {
  const { core, detail } = splitNoticeBody(text);
  const blocks = sections(core);
  const extra = detail ? sections(detail) : [];
  // 一些旧报告被写入端按首个空行分隔，真正的决定和结论反而在详情里。
  const all = [...blocks, ...extra];
  const action = all.find(b => b.body && ACTION.test(b.label));
  const result = (action ? all : blocks).find(b => b.body && RESULT.test(b.label));
  if (action || result) {
    const request = action?.body ?? "";
    // 旧「需要您留意」常把工具清单和最后的“是否……，请您拍板”塞在一起。
    const question = request.match(/(?:^|[，。；\n])\s*(是否[^\n。！？]{2,74}?(?:请[您你]?(?:决定|确认|拍板)[。！？]?|[？?]))$/)?.[1];
    const focus = question || request;
    const context = question ? request.slice(0, -question.length).trimEnd().replace(/[，；]$/, "。") : "";
    const plain = blocks[0];
    const summaryBlock = result ?? (plain && !plain.label && plain.raw.length <= 140 ? plain : null);
    const summary = summaryBlock?.body ?? "";
    const rest = all.map(b => b === action ? context : b === summaryBlock ? "" : b.raw);
    return {
      focus, summary, detail: rest.filter(Boolean).join("\n\n") || null, replace: false,
      decision: !!question || !!action && /决定|拍板/.test(action.label),
    };
  }

  // 无结构旧报告仅在自然句末摘录。展开时恢复完整 Markdown，避免截坏链接和代码块。
  const long = core.length > 140 || core.split("\n").length > 6;
  const brief = long && core.match(/^[^\n]{1,108}?(?:[。！？]|[.]\s|\n)/)?.[0].trim();
  if (brief && brief !== core && !/^[#>`~!|*-]/.test(brief)) {
    return { focus: "", summary: brief, detail: [core, detail].filter(Boolean).join("\n\n"), replace: true, decision: false };
  }
  return { focus: "", summary: core, detail, replace: false, decision: false };
}
