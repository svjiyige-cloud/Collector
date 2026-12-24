/**
 * 密钥 token 识别与掩码（2026-11-03 collector_99b14c73 用户需求「这种 key 要
 * 掩码，然后放到灰色小字」）：sk-… 这类 API key / PAT 不再明文上卡片标题与
 * 摘要，由卡片专门的灰色小字行显示掩码形态（item-card 的 secretNode）。
 * 展示层纯函数——存储、编辑器、复制出口全不动（卡片渲染与原始输入解耦，
 * 见 CLAUDE.md 产品原则；点开条目/复制仍是原文，用户自己存的自己看）。
 *
 * 判定口径（防误报优先）：
 * - 已知密钥前缀（sk- / rtp_ / ghp_ / glpat- / xoxb- / AIza / AKIA / np_ …）
 *   + 尾部 ≥12 位 [A-Za-z0-9_-]（短尾可能是普通词）
 * - 无前缀裸 token：≥32 位连续 base62/base64 串（hex 是子集；正常词汇与
 *   collector 短 id 远短于此，不会误伤）
 * - JWT：eyJ… 两段点形态（header.payload 即认）
 * - 引号/反引号包裹的 token 剥壳后同判（shell 习惯贴 key 常带引号）
 */

/** 已知密钥前缀（命中任一 + 尾部够长即认）。 */
const KNOWN_PREFIXES = [
  "sk-", // OpenAI / DeepSeek / 兼容网关
  "sk_", // Anthropic 风格
  "rtp_", // Collector PAT
  "ghp_", "gho_", "ghu_", "ghs_", "github_pat_", // GitHub
  "glpat-", // GitLab
  "xoxb-", "xoxp-", "xoxa-", // Slack
  "AIza", // Google
  "AKIA", "ASIA", // AWS access key
  "np_", // npm（publish/read token）
  "dsk_", "gsk_", // 各家 LLM 网关自造前缀
] as const;

const PREFIX_TAIL = /^[A-Za-z0-9_-]{12,}$/;
const BARE_TOKEN = /^[A-Za-z0-9+/_=-]{32,}$/;
const JWT_TOKEN = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/;

/** token 是否密钥形态。 */
export function isSecretToken(t: string): boolean {
  if (!t) return false;
  if (JWT_TOKEN.test(t)) return true;
  for (const p of KNOWN_PREFIXES) {
    if (t.startsWith(p) && PREFIX_TAIL.test(t.slice(p.length))) return true;
  }
  return BARE_TOKEN.test(t);
}

/** 行内剥壳（引号/反引号包裹）后的裸 token。 */
const bareToken = (seg: string): string =>
  seg.replace(/^["'`“”‘’「」『』]+|["'`“”‘’「」『』]+$/g, "");

/** 行内剥除密钥 token（标题源/摘要行清洗用）：剥完为空的行 = 纯 key 行，
 *  调用方据此跳过该行（同路径/链接行的待遇——不当标题，取下一行）。 */
export function stripKeyTokens(line: string): string {
  if (!line) return line;
  const kept = line
    .split(/(\s+)/)
    .map((seg) => {
      if (!seg.trim()) return seg; // 空白保真
      return isSecretToken(bareToken(seg)) ? "" : seg;
    })
    .join("");
  return kept.replace(/\s{2,}/g, " ").trim();
}

/** 整行是否纯 key 行（剥壳剥 token 后不剩有效文字）。 */
export function isSecretKeyLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  return stripKeyTokens(t).length === 0;
}

/** 掩码形态：保留头 8 尾 4、中段四个圆点（sk-0b623ba…aac7f →
 *  sk-0b62••••ac7f）——足够辨认是哪把 key，不足以泄露。短 token 整遮。 */
export function maskKeyToken(t: string): string {
  if (t.length <= 12) return "••••••";
  return `${t.slice(0, 8)}••••${t.slice(-4)}`;
}
