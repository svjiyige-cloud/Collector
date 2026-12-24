// ─── 总结 md 分区解析（展示层纯函数，2026-10-30 从 digest-dialog.tsx 拆出
// 行数守卫 560>550）───
// 单点职责：AI/统计版 markdown 的「## 分区切分 + 空占位判定 + 数据区正文
// 清理」；消费方 = digest-dialog 的 DigestDoc（磁贴/条形图渲染前的正文预处理）。
// lib/digest.ts 是窗口数学/统计/prompt/行存取，这里是它的 md 渲染侧搭档。

/** md 分区（## 标题切分；标题前的导语进无名首段）。 */
export function splitSections(md: string): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = [];
  let cur: { title: string; body: string } | null = null;
  for (const ln of md.split("\n")) {
    const m = /^##\s+(.*)$/.exec(ln);
    if (m) {
      cur = { title: m[1]!.trim(), body: "" };
      out.push(cur);
    } else if (cur) cur.body += ln + "\n";
    else if (ln.trim()) {
      if (out.length === 0 || out[0]!.title) out.unshift({ title: "", body: "" });
      out[0]!.body += ln + "\n";
    }
  }
  return out;
}

/** 「这一行只是『没有内容』的占位表述」判据（2026-10-29 collector_a0cf2455
 *  用户需求「待办与提醒暂无就不要显示这个折叠块（其他也类似）」）。
 *  真实产物形态远不止 `- （无）`：AI 会写 `- 到期提醒：无。`、`（无）`、
 *  `- **手动完成**：（无）`、`Nothing to report.` —— 旧正则只认「列表符 +
 *  纯（无）」，于是空块带着一行占位照样渲染成折叠块（昨日日报实锤）。
 *  这里先剥列表符/粗体/行内 code，再剥「标签：」前缀与括注/句号，最后按
 *  「无 / 暂无 / none / no items」等词表判空。有任何实质内容（条目行 /
 *  计数表格）都不算空。 */
const NONE_VALUE =
  /^(?:无|暂无|没有|空|none|nothing|n\/?a|no items?|no activity|no reminders?|no todos?|—|-)$/i;
// 整句都只是「本期无待办」才判空——句尾锚定，防「无数据支撑的结论如下」
// 这类有实质后文的行被误判（截尾标点在 isNoneLine 里已先剥掉）。
const NONE_SENTENCE =
  /^(?:本节|本期|本次|此处)?(?:暂无|没有|无)(?:任何|其他|新增|新的)*(?:待办|提醒|事项|内容|数据|条目|更新|活动)(?:[与和、及]?(?:待办|提醒|事项|内容|数据|条目|更新|活动))*$/;
const NONE_EN_SENTENCE =
  /^(?:there (?:is|are) )?(?:no (?:items?|todos?|reminders?|activity|data|updates?)|nothing(?: (?:new|else|to report))?)\b/i;
function isNoneLine(raw: string): boolean {
  let s = raw
    .trim()
    .replace(/^[-*+]\s+/, "")
    .replace(/\*\*|__/g, "")
    .replace(/[`*_]/g, "")
    .trim();
  if (!s) return true;
  // 「到期提醒：无。」→ 取冒号后的值（标签本身不算内容）
  const m = /^[^:：]{1,24}[:：]\s*(.+)$/.exec(s);
  if (m) s = m[1]!.trim();
  s = s
    .replace(/^[（(]\s*/, "")
    .replace(/\s*[）)]$/, "")
    .replace(/[。.!！]+$/, "")
    .trim();
  return NONE_VALUE.test(s) || NONE_SENTENCE.test(s) || NONE_EN_SENTENCE.test(s);
}
/** 分区是否实质为空（无正文 / 每行都是占位表述）。 */
export function isPlaceholderSection(s: { title: string; body: string }): boolean {
  if (!s.title) return false; // 无标题导语区不过滤
  const lines = s.body.split("\n").filter((l) => l.trim());
  return lines.length === 0 || lines.every((l) => isNoneLine(l));
}

/** 从分区正文里摘掉 Markdown 表格块（数据区改由指标磁贴渲染，表格是它的
 *  机器底稿，重复展示只会叠出两份数字）。 */
function stripTableBlock(body: string): string {
  const out: string[] = [];
  let inTable = false;
  for (const ln of body.split("\n")) {
    const t = ln.trim();
    if (t.startsWith("|") && t.endsWith("|")) {
      inTable = true;
      continue;
    }
    if (inTable && !t) {
      inTable = false;
      continue;
    }
    inTable = false;
    out.push(ln);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 数据区正文的「来源分布」文本行（统计版/AI 存量 md 写过——来源改由
 *  DigestSourceBars 条形组件渲染后，文本行只剩重复，摘掉；兼容「来源 /
 *  来源分布 / Sources」等标签变体与列表符/粗体修饰）。 */
function isSrcLine(raw: string, srcLabel: string): boolean {
  const s = raw
    .trim()
    .replace(/^[-*+]\s+/, "")
    .replace(/[`*_]/g, "")
    .trim();
  const m = /^([^:：]{1,16})[:：]/.exec(s);
  const label = (m ? m[1] : s).trim();
  return label === srcLabel || /^(?:来源|数据来源|来源分布|渠道|sources?|source distribution)$/i.test(label);
}

/** 数据区正文的纯日期/日期范围行（弹窗头部已展示窗口范围，正文再贴一遍
 *  纯冗余——collector_6f7187d0 用户实锤「为什么还要贴一个日期」；兼容
 *  zh「10月29日 / 2026年10月29日」、en「Oct 29 / Oct 29, 2026」、
 *  「A 至/~/to B」范围与「统计窗口：」类短前缀标签）。 */
const DATE_ONLY_LINE =
  /^(?:统计窗口|时间范围|时间|窗口|日期|范围|period|window|range)?\s*[:：]?\s*(?:(?:\d{4}\s*年)?\s*\d{1,2}\s*月\s*\d{1,2}\s*日?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:\s*,?\s*\d{4})?)(?:\s*(?:至|到|~|～|–|—|-|to)\s*(?:(?:\d{4}\s*年)?\s*\d{1,2}\s*月\s*\d{1,2}\s*日?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:\s*,?\s*\d{4})?))?$/i;
function isDateOnlyLine(raw: string): boolean {
  const s = raw
    .trim()
    .replace(/^[-*+]\s+/, "")
    .replace(/[`*_]/g, "")
    .trim();
  return DATE_ONLY_LINE.test(s);
}

/** 数据区正文清理：摘表格（磁贴的机器底稿）+ 来源/日期文本行（组件渲染）。 */
export function cleanDataBody(body: string, srcLabel: string): string {
  return stripTableBlock(body)
    .split("\n")
    .filter((l) => !isSrcLine(l, srcLabel) && !isDateOnlyLine(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
