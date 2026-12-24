/**
 * 批量导入解析（纯函数，零 TipTap/SDK 依赖）——import-dialog 专用，独立成
 * 文件的理由同 quick-parse：不让重组件 chunk 因纯函数产生静态依赖边。
 *
 * 分隔符策略（2026-09-27 用户定）：智能识别 + 可手动改——识别文本里重复
 * 出现的独占符号行（-- / --- / *** / === 等），预填到输入框；用户改了以
 * 手动值为准，且手改值经 settings 云端记忆（下次识别不出的场合回退）。
 */

import { parseInput } from "@/lib/quick-parse";

/** 行像分隔符：纯符号、无空格、2-24 字符（--、---、***、===、#%%# 之类；
 *  长度 ≥2 排除单字符列表符 `-`；无空格排除表格行 `| --- |`）。 */
const SEPARATOR_LIKE = /^[-=*_~#%.+|/\\]{2,24}$/;

const FENCE = /^\s*(?:```|~~~)/;

/** 智能识别分隔符：统计围栏外独占符号行的出现次数（1 个分隔符即拆 2 条，
 *  门槛 = ≥1 次——预览可纠错，识别错只影响预填值）；取次数最多，平局取
 *  首现更早。代码围栏内的 --- 不算（fence 判定与 parseInput 一致）。 */
export function detectSeparator(text: string): { sep: string; count: number } | null {
  const counts = new Map<string, number>();
  const firstIdx = new Map<string, number>();
  let fence = false;
  for (const raw of text.split("\n")) {
    if (FENCE.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const line = raw.trim();
    if (!SEPARATOR_LIKE.test(line)) continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
    if (!firstIdx.has(line)) firstIdx.set(line, firstIdx.size);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [line, n] of counts) {
    if (n > bestN || (n === bestN && (firstIdx.get(line) ?? 0) < (firstIdx.get(best!) ?? 0))) {
      best = line;
      bestN = n;
    }
  }
  return best ? { sep: best, count: bestN } : null;
}

/** 按分隔符拆段：分隔行（整行 trim === separator）切分；段 trim 后为空丢弃
 *  （连续分隔符 / 首尾悬挂不产生空段）。围栏感知同上。 */
export function splitEntries(text: string, separator: string): string[] {
  const sep = separator.trim();
  if (!sep) return [];
  const segs: string[] = [];
  let cur: string[] = [];
  let fence = false;
  for (const raw of text.split("\n")) {
    if (FENCE.test(raw)) fence = !fence;
    if (!fence && raw.trim() === sep) {
      segs.push(cur.join("\n"));
      cur = [];
      continue;
    }
    cur.push(raw);
  }
  segs.push(cur.join("\n"));
  return segs.map((s) => s.trim()).filter(Boolean);
}

export interface ImportEntry {
  title: string;
  body: string;
  tags: string[];
  /** 段内 `/分类` token（词表模糊匹配，2026-10-19；2026-10-20 放宽）——null = 无。 */
  category: string | null;
  /** 段内 `+新分类` 声明生效的新名（2026-10-20，词表没有的）——调用方追加词表。 */
  newCats: string[];
  /** 段内 `/疑问 联网` 参数词（2026-10-27 collector_73102211）——落库并入
   *  metadata.askOpts；参数词已随 parseInput 从 title/body 剥除。 */
  askSearch: boolean;
  /** 段内 `/待办` token（2026-10-28）——落库打 metadata.todo；token 已随
   *  parseInput 从 title/body 剥除（固定词无词表门）。 */
  todo: boolean;
  /** 段内 `/稍后` token（2026-11-26 collector_9d2d63dc 补齐导入路径）——
   *  落库打 metadata.deferRoute；token 已随 parseInput 剥除，token 后的时间
   *  表达留在正文照常识别。 */
  defer: boolean;
}

/** 段 → 条目：复用 quick-parse 的 parseInput（标题只来自显式 heading、#标签
 *  全文提取、原文完整保留；cats 传入则段内 `/分类` token 生效并从 body 剥除；
 *  skip = 段编辑器里点击取消的名字）——与编辑器/quick 完全同语义。 */
export function parseImport(
  text: string,
  separator: string,
  cats?: string[],
  skip?: Iterable<string>
): ImportEntry[] {
  return splitEntries(text, separator).map((seg) => parseInput(seg, cats, skip));
}

const MD_IMG = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;

/** 提取 body 里全部外链图片 URL（去重；转存预统计与执行共用）。 */
export function extractImageUrls(body: string): string[] {
  return [...new Set([...body.matchAll(MD_IMG)].map((m) => m[1]!))];
}
