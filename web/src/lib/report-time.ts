import { localClock, localDate, localStamp, localTzLabel } from "./local-time.ts";

// 只认带时区的独立时刻。无偏移的本地文本、路径和参数值没有可推断的时区或语义。
const ISO = /(?<![\w/=?#%])\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)(?![\w/])/g;

function parse(raw: string) {
  const d = new Date(raw);
  if (!Number.isFinite(+d)) return null;
  // Date 会把 2 月 30 日等非法日期进位。
  const date = raw.slice(0, 10);
  const midnight = new Date(date);
  if (!Number.isFinite(+midnight) || !midnight.toISOString().startsWith(date)) return null;
  const clock = localClock(d).slice(0, raw[16] === ":" ? 8 : 5);
  return { d, day: localDate(d), clock };
}

function shortDay(day: string, today: string) {
  return day.slice(0, 4) === today.slice(0, 4) ? day.slice(5) : day;
}

export function noteTimeLabel(date: Date) {
  const day = localDate(date);
  const today = localDate(new Date());
  const clock = localClock(date).slice(0, 5);
  return day === today ? clock : shortDay(day, today) + " " + clock;
}

/** 标题、通知横幅和纯文本摘要没有 Markdown 渲染步骤。 */
export function reportTimeText(text: string): string {
  if (!text.includes("T")) return text;
  const today = localDate(new Date());
  let previous = "";
  return text.replace(ISO, raw => {
    const stamp = parse(raw);
    if (!stamp) return raw;
    const { day, clock } = stamp;
    const date = day === (previous || today) ? "" : shortDay(day, today) + " ";
    previous = day;
    return date + clock;
  });
}

type Node = {
  type?: string;
  value?: unknown;
  children?: Node[];
  ordered?: boolean | null;
  data?: { hName: string; hProperties: Record<string, string> };
};

const textNode = (value: string): Node => ({ type: "text", value });

// Markdown folds soft breaks in pasted bullet lists. Split only paragraph text,
// keeping links, emphasis, inline code and fenced blocks intact.
function reportBullets(p: Node): Node[] {
  if (!p.children?.some(n => n.type === "text" && typeof n.value === "string" && n.value.includes("•"))) return [p];
  const lines: Node[][] = [[]];
  for (const n of p.children) {
    if (n.type !== "text" || typeof n.value !== "string") {
      lines.at(-1)!.push(n);
      continue;
    }
    n.value.split(/\r?\n/).forEach((s, i) => {
      if (i) lines.push([]);
      if (s) lines.at(-1)!.push(textNode(s));
    });
  }
  const bullet = /^[ \t]*•[ \t]+/;
  const label = /^([^｜|\s]{1,32})[ \t]*｜[ \t]*/;
  const starts = (line: Node[]) => line[0]?.type === "text" && bullet.test(String(line[0].value));
  if (!lines.some(starts)) return [p];
  const blocks: Node[] = [];
  for (let i = 0; i < lines.length;) {
    const first = i;
    const isList = starts(lines[i++]);
    while (i < lines.length && starts(lines[i]) === isList) i++;
    const group = lines.slice(first, i);
    if (!isList) {
      blocks.push({ type: "paragraph", children: group.flatMap((line, j) => j ? [textNode("\n"), ...line] : line) });
      continue;
    }
    for (const line of group) line[0].value = String(line[0].value).replace(bullet, "");
    const named = group.length > 1 && group.every(line => label.test(String(line[0].value)));
    const children = group.map(line => {
      if (named) {
        const value = String(line[0].value);
        const match = label.exec(value)!;
        line[0].value = value.slice(match[0].length);
        line.unshift({ type: "strong", children: [textNode(match[1])] });
      }
      return { type: "listItem", children: [{ type: "paragraph", children: line }] };
    });
    const list: Node = { type: "list", ordered: false, children };
    if (named) list.data = { hName: "ul", hProperties: { className: "report-rows" } };
    blocks.push(list);
  }
  return blocks;
}

/** 在 Markdown 解析后处理，绝不改写链接、代码块或命令。仅整段为时刻的行内代码例外。 */
export function reportTimes(locale: string) {
  return () => (tree: Node) => {
    const today = localDate(new Date());
    const times = new Map<Node, NonNullable<ReturnType<typeof parse>>>();

    function inline(node: Node): Node[] {
      const value = node.value;
      if (typeof value !== "string" || !value.includes("T")) return [node];
      const parts: Node[] = [];
      let end = 0;
      for (const m of value.matchAll(ISO)) {
        const raw = m[0];
        if (node.type === "inlineCode" && raw !== value) return [node];
        const stamp = parse(raw);
        if (!stamp) continue;
        const { d, day, clock } = stamp;
        if (m.index > end) parts.push(textNode(value.slice(end, m.index)));
        const time = textNode(shortDay(day, today) + " " + clock);
        time.data = { hName: "time", hProperties: {
          className: "report-clock", dateTime: raw, title: localStamp(d) + " " + localTzLabel(d),
        } };
        times.set(time, stamp);
        parts.push(time);
        end = m.index + raw.length;
      }
      if (!end) return [node];
      if (end < value.length) parts.push(textNode(value.slice(end)));
      return parts;
    }

    // 所有行都以时刻开头的无序列表按本地日期分组。保留原顺序，跨午夜另起日期。
    function timeline(list: Node, rows: Node[]) {
      const heads = rows.map(row => row.children?.[0]?.children?.[0]);
      if (!heads.every(head => head && times.has(head))) return [list];
      const blocks: Node[] = [];
      let group: Node[] = [];
      let previous = "";
      rows.forEach((row, i) => {
        const head = heads[i]!;
        const { day, d, clock } = times.get(head)!;
        if (day !== previous) {
          const label = d.toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", {
            year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
            month: "short", day: "numeric",
          });
          group = [];
          blocks.push({
            ...textNode(label), data: { hName: "time", hProperties: { className: "report-day", dateTime: day } },
          }, { ...list, children: group });
          previous = day;
        }
        head.value = clock;
        group.push(row);
      });
      return blocks;
    }

    function visit(node: Node): Node[] {
      if (node.type === "text" || node.type === "inlineCode") return inline(node);
      if (!node.children || node.type === "link" || node.type === "linkReference") return [node];
      if (node.type === "root" || node.type === "blockquote") {
        node.children = node.children.flatMap(child => child.type === "paragraph" ? reportBullets(child) : [child]);
      }
      node.children = node.children.flatMap(visit);
      if (node.type === "paragraph" || node.type === "tableCell") {
        let previous = today;
        for (const child of node.children) {
          const stamp = times.get(child);
          if (!stamp) continue;
          if (stamp.day === previous) child.value = stamp.clock;
          previous = stamp.day;
        }
      }
      if (node.type === "list" && !node.ordered && node.children.length > 1) return timeline(node, node.children);
      return [node];
    }
    visit(tree);
  };
}
