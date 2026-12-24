// 提示只从明确的回复格式提取。任何一个选项不完整时，保留全文供手写回复。
export function handoffReply(note: string) {
  const raw = { context: note, question: "", choices: [] as { label: string; hint: string }[] };
  if (/[`~]{3}|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(note)) return raw;
  const request = /(?:^|(?<=[。！？；\n]))\s*(?:需要[你您]?(?:定|拍板|决定|确认|决策)|请[你您]?(?:决定|确认|选择)|待决定|待确认)[:：]\s*/u.exec(note);
  const tail = request ? note.slice(request.index + request[0].length) : note;
  const first = tail.search(/(?:^|(?<=[？?。！\n]))\s*回复\s*「/u);
  if (first < 0) return raw;
  const parts = tail.slice(first).trim().split(/(?:[;；。]\s*|\s*\n+\s*)(?=回复\s*「)/u);
  if (parts.length < 2 || parts.length > 4) return raw;
  const choices: typeof raw.choices = [];
  for (const part of parts) {
    const match = /^回复\s*「([^「」\n]{1,28})」\s*(?:[=＝:：]\s*(.{1,100}))?$/u.exec(part);
    const label = match?.[1]?.trim();
    const hint = match?.[2]?.trim() || "";
    if (!label || /回复\s*[「“"]/.test(hint) || choices.some(c => c.label === label)) return raw;
    choices.push({ label, hint });
  }
  return {
    context: request ? note.slice(0, request.index).trim() : "",
    question: tail.slice(0, first).trim(),
    choices,
  };
}
