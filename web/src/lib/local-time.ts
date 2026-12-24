/**
 * 用户可见时间的**本地时区口径**（2026-10-26 collector_997d6d9a 用户需求
 * 「日志里的时间要用本地时间——有的用户在印尼、有的在美国，需要自适应」）。
 *
 * 两条铁律：
 * - **存储/传输用机器格式**（ms 时间戳 / ISO-8601 UTC），写入方绝不猜读者时区
 *   ——同一个告警发给全团队，印尼（UTC+7）和美国（UTC-7）各看各的钟点；
 * - **展示一律按读者所处时区现算**：本模块的 getters 全走设备本地时区
 *   （WebView / 浏览器都跟随系统时区设置），不传 timeZone、不用固定偏移。
 *
 * `localizeIsoTimes` 专治「Agent / 服务端写进正文的 ISO UTC 串」：路由告警、
 * 恢复通知等的 body 是纯文本（写到条目里就得是确定的、无歧义的时刻），渲染时
 * 再本地化——这样历史条目也自动跟着读者时区走，不用回改数据。
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** 本地日期：YYYY-MM-DD（跟随设备时区）。 */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 本地钟点：HH:mm:ss（24 小时制，日志/技术面板口径）。 */
export function localClock(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 本地日期时间：YYYY-MM-DD HH:mm:ss。 */
export function localStamp(d: Date): string {
  return `${localDate(d)} ${localClock(d)}`;
}

/** 本地日期时间（分钟粒度）：YYYY-MM-DD HH:mm——聊天/消息流的展示口径
 *  （2026-10-31 collector_1cb54b4e「时间精确到分钟即可」——秒级是日志
 *  语义，对话场景噪音）。 */
export function localStampMin(d: Date): string {
  return `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 本地时区标签（UTC+08:00 形态）——复制出来的日志/诊断文本里标注口径，
 *  跨时区协作时不会被误读成「UTC 时刻」。 */
export function localTzLabel(d = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** 带时区标记的 ISO-8601 时刻（Z 或 ±hh:mm 收尾——无时区标记的串语义不明，
 *  不动，避免把作者的本地时间错当 UTC 换算）。 */
const ISO_TZ_RE =
  /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})/g;

function localizeSegment(seg: string): string {
  return seg.replace(ISO_TZ_RE, (m) => {
    const d = new Date(m);
    return Number.isNaN(d.getTime()) ? m : localStamp(d);
  });
}

/**
 * 把文本里的 ISO-8601 UTC 时刻换成本地时区的 YYYY-MM-DD HH:mm:ss。
 * 代码块（fence）与行内 code span 原样跳过——那里的时间串是字面量。
 */
export function localizeIsoTimes(text: string): string {
  if (!text || !text.includes("T")) return text;
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const f = line.match(/^\s*(```+|~~~+)/);
      if (f) {
        const mark = f[1]!;
        if (!fence) fence = mark;
        else if (mark[0] === fence[0]) fence = null;
        return line;
      }
      if (fence || !line.includes("T")) return line;
      // 行内 code：按反引号切分，奇数段是代码（原样保留）
      return line
        .split(/(`[^`]*`)/)
        .map((part, i) => (i % 2 === 1 ? part : localizeSegment(part)))
        .join("");
    })
    .join("\n");
}
