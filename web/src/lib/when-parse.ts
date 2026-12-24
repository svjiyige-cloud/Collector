import { currentLocale } from "@unified-service/i18n";
/**
 * 中文口语日期时间识别（2026-10-03 用户需求「支持日期时间识别」）——快录/
 * 主窗新建/批量导入保存时扫描首两个非空行，把「10 月 7 号 9 点」「明天下午
 * 3 点半」「周三 10:30」这类表达解析成绝对时间存条目 metadata.dueAt
 *（dueText 留原文片段）。
 *
 * 原则（与「卡片渲染/原始输入解耦」一致）：只提取不改写——标题/正文原样
 * 保留，时间是附加元数据；识别只在新建时做一次（存绝对 ms），编辑保存不
 * 重算（「明天」这类相对表达的基准会随日期漂移，重算等于篡改）。
 *
 * 误报防御优先于覆盖率（宁可不识别，不可错识别）：
 * - 版本号/比例/编号密集文本不碰——数字 token 前后紧邻数字一律不认
 *  （v0.6.0、16:9 宽高比、RFC 2616:53）；
 * - 「第 3 点」的『第』前缀排除（会议纪要高频）；
 * - 短日期（10-07 / 10/7）必须与钟点相邻出现才认（防「3/4 的概率」）；
 * - X:XX 的分钟必须两位、≤59，时 ≤23（16:9 的一位分钟被形态拦下）；
 * - 中文数字钟点（「晚上十一点」）**只在带时段词前缀时**识别（2026-10-30
 *   collector_837a013b：用户「每天晚上十一点准时去跑步」的循环没识别到）——
 *   裸中文数字（「一点小问题」「两点原因」「三点建议」）误报率太高，一律不认；
 *   有「晚上/下午/早上…」前缀时语义已无歧义（RE_CN_PART_CLOCK）。
 *   阿拉伯数字钟点不受影响（RE_CN 原样）。
 * - 成对引号内的表达不识别（2026-10-22 用户实锤 z7yjhun1：引号里引用的
 *   「2026 年 10 月 21 日」被设成 dueAt）——被引内容是引用原文，不属于
 *   本条目；maskQuoted 掩蔽后扫描（与 #tag/链接提取同口径，2026-10-12），
 *   未闭合引号视为普通字符不掩蔽（不吞后半文）。
 * - 裸 URL 内的表达不识别（2026-10-23 用户实锤 zXyQeg7E：clerk 链接里的
 *   `2026-08-20` 被高亮成日期）——URL 里的日期是路径/参数语义；maskUrls
 *   等长掩蔽（同 maskQuoted 协议，正则见 quick-parse）。
 * - 3 日语/去日本这类粘连靠后文无法根治，接受低频误报（dueText 在卡片
 *   title 提示里可见，识别错了看得到）。
 * - 只认「下(个)月」不认「本月/这个月」（2026-10-29）：后者无日号时指向
 *   已过去的月初，且口语里常是泛指背景，误报代价高于收益。
 */

import { maskInlineCode, maskQuoted, maskMdLinks, maskUrls } from "./text-mask";
// `~HH:MM` 定时 token 不是提醒（2026-11-21）：提醒识别前等长掩蔽——装饰/
// 保存/循环滚动三层都不许把它当 dueAt。⚠️ 与 delay-token 成环（它扫循环
// 后缀要 parseRecurring）——两侧只在函数体内互调，模块初始化期零访问。
import { maskDelayTokens } from "./delay-token";
// `/稍后` 指令 token 不是提醒（2026-11-26 collector_9d2d63dc：只认 token
// 本身、不解析时间参数——提醒识别前等长掩蔽 token，避免指令词参与时间表达
// 的边界判定；token 后的时间表达是正文，照常识别）。
import { maskDeferTokens } from "./quick-defer";
import { festivalDay, festivalInYear, festName, festRecurring, matchFestival, type FestTok } from "./festivals";
import { translate, type Locale } from "@/i18n";
import { parseTod } from "../../shared/idle-window.mjs";

/** 表达归一 key（去空白与强调符）：取消集合跨层命中的统一口径——保存域
 *  dueText/定时表达来自 markdown 序列化（可能带 `**`），装饰域来自
 *  textContent（不带）；提醒（quick-when）与定时（schedule-intent）两个
 *  消费域同一把尺（2026-11-12 collector_402c201a 定时触发词高亮起，
 *  归一从 quick-when 私有挪出共享）。 */
export const normWhen = (s: string) => s.replace(/[\s*_~]+/g, "");

export interface ParsedWhen {
  /** 绝对时间戳（ms）——相对表达已按 now 折算 */
  ms: number;
  /** 原文里匹配到的表达片段（存进 dueText，编辑/排查用） */
  text: string;
}

/** 数字与单位间允许的空白（半角/全角/制表） */
const WS = "[ \\t\\u3000]?";

/** 时段词（与钟点紧邻才绑定调时）。今晚/明晚（2026-11-04 collector_db1afb47
 *  「今晚 11 点去跑步」被当裸 11 点滚到明天）：融合词自带「夜」调时语义，
 *  与晚上/夜里同列参与绑定；日期维度由 findDate 的融合词 token 单独给
 *  （今晚=今天、明晚=明天），这里只负责把钟点调进夜里。 */
const PARTS = "凌晨|清早|早上|早晨|上午|中午|午后|下午|傍晚|晚上|夜里|深夜|今晚|明晚|明早|明晨";
const RE_PART_BEFORE = new RegExp(`(${PARTS})[ \\t\\u3000]?$`);
/** 融合词日期 token（今晚/明晚）：只在带钟点时作日期（裸「今晚」没有合理
 *  默认钟点——09:00 对「今晚」是错的，宁可不识别） */
const RE_REL_FUSED = /今晚|明晚/;
/** 晨侧融合词（2026-11-25 collector_4d1847de 用户实锤「明早起来叫爷爷…」
 *  「要识别成提醒才对」）：明早/明晨——裸词即识别（早上语义有合理默认
 *  钟点，与今晚/明晚的「裸词不识别」相反：晨钟点对明早贴切）；带钟点时
 *  作日期锚，钟点经 PARTS 绑定按晨读（不调时）。
 *  凌晨语义（与「今晚」= 即将到来的夜晚对称）：<6 点说的「明早」是**睡醒
 *  后的那个早晨**（日历今天早上），不是日历明天——用户 02:08 写「明早
 *  起来叫爷爷」，要的是几小时后的今晨，relDays=1 会晚一整天。 */
const RE_REL_MORNING = /明早|明晨/;

// ─── 缺省时刻（用户可调，续做指令 2026-11-25 collector_4d1847de：「默认
//     9:30，对应的值在设置中可调，类似的都能调」）─── 晨侧裸词默认
//     09:30（用户定案值）；纯日期（明天/周三/10 月 7 号…）缺省 09:00
//     （工作语义）。App 壳挂 useWhenDefaultsSync（settings 行
//     whenMorningAt / whenDayAt，"HH:MM"）热推进来；本模块保持纯函数——
//     模块态缺省 + setter 注入，调用方（quick 装饰/保存路径）签名不变。
let DEF_MORNING = { h: 9, min: 30 };
let DEF_DAY = { h: 9, min: 0 };

const parseHHMM = (s: unknown): { h: number; min: number } | null => {
  if (typeof s !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { h, min };
};

/** 设置面板→本模块的缺省时刻注入（"HH:MM" 形态；非法值忽略保持现值）。 */
export function setWhenTimeDefaults(opts: { morning?: unknown; day?: unknown }): void {
  const mo = parseHHMM(opts.morning);
  if (mo) DEF_MORNING = mo;
  const da = parseHHMM(opts.day);
  if (da) DEF_DAY = da;
}

// ─── 日期 token（按优先级，第一个命中者生效） ───
// 2026 年 10 月 7 号 / 2026年10月7日
const RE_YMD = new RegExp(`(\\d{4})${WS}年${WS}(\\d{1,2})${WS}月${WS}(\\d{1,2})${WS}[号日]`);
// 2026-10-07（ISO 短横；点/斜杠分隔同认）
const RE_ISO = /(?<![\d.])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/;
// 10 月 7 号 / 10月7日
const RE_MD = new RegExp(`(\\d{1,2})${WS}月${WS}(\\d{1,2})${WS}[号日]`);
// 大后天/后天/明天/今天
const RE_REL = /(大后天|后天|明天|今天)/;
// 下个月 / 下月 / 下个月 15 号 / 下月15日（2026-10-29 collector_419d9f92
// 用户需求「自动识别到下月」）——不带日号 = 下月 1 号 09:00；带日号 = 下月
// 该日。只认「下」前缀：本月/这月无日期锚点时指向已过去的月初，语义别扭
// 且「这个月」在口语里常是泛指的背景描述，误报代价高。
const RE_NEXT_MONTH = new RegExp(`下(?:个)?月(?:${WS}(\\d{1,2})${WS}[号日])?`);
// 下周三 / 本周三 / 这周三（前缀词必须先于裸形式尝试）。频次量词排除
// （2026-11-05 collector_77f8bbf7 用户实锤「每周一次…审查」被识别成每周一）：
// 「周X」后紧跟 次/回/遍/趟 是频次结构（每周一次/每两周一趟），「周一」不是
// 周几——与 parseRecurring 带锚正则的 lookahead 同款（那边多挡「下」，这边
// 不挡：「每周一下午 3 点」的日期锚必须命中周一）
const RE_WEEK_PFX = /(下|本|这)(?:周|星期|礼拜)([一二三四五六日天])(?![次回遍趟])/;
// 周三 / 星期三 / 礼拜三（同款频次排除）
const RE_WEEK = /(?:周|星期|礼拜)([一二三四五六日天])(?![次回遍趟])/;
// 7 号 / 7日（仅日号，月份取当前）——数字与号/日间允许空白（中文输入习惯）
const RE_DAY = new RegExp(`(?<![\\d.])(\\d{1,2})${WS}[号日](?!\\d)`);
// 10-07 / 10/7（短日期——只在同句有钟点时启用，见 parseWhen）
const RE_MD_SHORT = /(?<![\d.])(\d{1,2})[-/.](\d{1,2})(?!\d)/;

// ─── 时间 token ───
// 9:30 / 09：30（全角冒号；分钟必须两位、时≤23、分≤59——16:9 被 (?!\d)
// 与两位约束共同拦下；冒号表达式要求紧邻两位数字，「2616: 53」这类带空格的不认）
const RE_CLOCK = /(?<![\d.:：])(\d{1,2})[:：](\d{2})(?!\d)/;
// 9 点 / 9点30分 / 3 点半 / 3 点一刻 / 4 时。数字与点/时、点与分钟词间允许
// 空白（中文输入「9 点」数字后习惯补空格）；分钟必须带「分」字——
// 「3 点 5 个工作日」里的裸 5 不是分钟
const RE_CN = new RegExp(
  `(?<![\\d.])(\\d{1,2})${WS}[点时]${WS}(半|一刻|(\\d{1,2})${WS}分)?(?!\\d)`
);

/** 「第 3 点」排除：钟点 token 前紧邻『第』（或『每』，允许空白）不是时刻 */
const RE_NOT_TIME_BEFORE = /[第每][ \t　]?$/;

// ─── 中文数字钟点（2026-10-30 collector_837a013b）───
// 只认「时段词 + 中文数字 + 点/时」——时段词在 token 内自带，语义无歧义；
// 裸中文数字（「一点小问题」）不进 RE_CN，「第/每」前缀排除同款生效
const CN_NUM_CHARS = "一二两三四五六七八九十";
const RE_CN_PART_CLOCK = new RegExp(
  `(${PARTS})[ \\t\\u3000]?([${CN_NUM_CHARS}]{1,3})[ \\t\\u3000]?[点时]` +
    `[ \\t\\u3000]?(半|一刻|([${CN_NUM_CHARS}]{1,3})[ \\t\\u3000]?分)?`
);
const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 中文数字 → 整数（一~九十九）。形态非法返回 null（正则只敢圈字符集，
 *  语义校验在这里：『一二点』这种连写不算数）。 */
function cnNum(s: string): number | null {
  if (!s) return null;
  if (s === "十") return 10;
  if (s.length === 1) return CN_DIGIT[s] ?? null;
  if (s.length === 2) {
    const [a, b] = [s[0]!, s[1]!];
    if (a === "十") { const u = CN_DIGIT[b]; return u ? 10 + u : null; } // 十一~十九
    if (b === "十") { const t = CN_DIGIT[a]; return t ? t * 10 : null; } // 二十/三十
    return null;
  }
  if (s.length === 3 && s[1] === "十") {
    const t = CN_DIGIT[s[0]!];
    const u = CN_DIGIT[s[2]!];
    return t && u ? t * 10 + u : null;
  }
  return null;
}

interface DateTok {
  y?: number;
  m?: number;
  d?: number;
  /** 相对天数（今天起） */
  relDays?: number;
  /** 星期目标（0=日）与是否「下周」 */
  weekday?: number;
  nextWeek?: boolean;
  thisWeek?: boolean;
  /** 「下(个)月」表达（d 缺省 = 下月 1 号） */
  nextMonth?: boolean;
  /** 裸晨侧融合词（明早/明晨）的缺省时刻（DEF_MORNING 快照；纯日期缺省
   *  仍 DEF_DAY——用户可调，见 setWhenTimeDefaults）。 */
  defTime?: { h: number; min: number };
  /** 节日词形（2026-10-29 collector_931c8cec「过年」等国内外重大节日）：
   *  festDay 为折算好的 0 点日期（农历环境降级时 null，findDate 不命中） */
  fest?: FestTok;
  festDay?: Date;
  start: number;
  end: number;
}

interface TimeTok {
  h: number;
  min: number;
  start: number;
  end: number;
  /** 「晚上 12 点」= 次日 00:00（口语午夜） */
  plusDay?: boolean;
  /** 中文数字钟点自带时段词（已在 token 内吃掉，不再从 before 找） */
  part?: string;
}

/** 扫描范围：fence 外的前两个非空行（quick 语义时间写在开头；正文深处提到
 *  的时间多为背景描述，不碰） */
function scanLines(input: string): string {
  const lines: string[] = [];
  let fence = false;
  for (const raw of input.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const l = raw.trim();
    if (l) lines.push(l);
    if (lines.length >= 2) break;
  }
  return lines.join("\n");
}

/** 当天 0 点的 Date */
function midnight(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** 中文星期数字 → 0-6（0=周日） */
function weekNum(c: string): number {
  return "日一二三四五六天".indexOf(c) % 7;
}

/** 找时间 token：冒号式与中文式各试一次，取位置更靠前者；绑定紧邻其后的
 *  时段词（凌晨/下午/晚上…）调时，并把区间起点扩进时段词。 */
function findTime(text: string): TimeTok | null {
  const cands: TimeTok[] = [];
  const a = RE_CLOCK.exec(text);
  if (a) {
    const h = Number(a[1]);
    const min = Number(a[2]);
    if (h <= 23 && min <= 59) cands.push({ h, min, start: a.index, end: a.index + a[0].length });
  }
  const b = RE_CN.exec(text);
  if (b) {
    const h = Number(b[1]);
    const min = b[2] === "半" ? 30 : b[2] === "一刻" ? 15 : b[3] ? Number(b[3]) : 0;
    if (h <= 23 && min <= 59 && !RE_NOT_TIME_BEFORE.test(text.slice(Math.max(0, b.index - 2), b.index))) {
      cands.push({ h, min, start: b.index, end: b.index + b[0].length });
    }
  }
  // 中文数字钟点（带时段词前缀）：后两项被时段词已吃进 token，无需再找
  const c = RE_CN_PART_CLOCK.exec(text);
  if (c) {
    const h = cnNum(c[2]!);
    const rawMin = c[3] === "半" ? 30 : c[3] === "一刻" ? 15 : c[4] ? cnNum(c[4]) : 0;
    const min = rawMin ?? 0;
    if (h != null && h <= 24 && min <= 59 && !RE_NOT_TIME_BEFORE.test(text.slice(Math.max(0, c.index - 2), c.index))) {
      // 「二十四点」= 次日零点（口语表达，同「晚上十二点」）
      cands.push({
        h: h === 24 ? 0 : h,
        min,
        start: c.index,
        end: c.index + c[0].length,
        part: c[1]!,
        ...(h === 24 ? { plusDay: true } : {}),
      });
    }
  }
  const tok = cands.sort((x, y) => x.start - y.start)[0];
  if (!tok) return null;
  // 时段词绑定（紧邻钟点之前，允许一个空白）——「下午 3 点」=15 点
  let part = tok.part ?? null;
  if (!part) {
    const before = text.slice(Math.max(0, tok.start - 4), tok.start);
    const pm = RE_PART_BEFORE.exec(before);
    if (pm) {
      part = pm[1]!;
      tok.start = tok.start - pm[0].length;
    }
  }
  if (part) {
    const isPm = part === "午后" || part === "下午" || part === "傍晚";
    const isNight = part === "晚上" || part === "夜里" || part === "深夜" || part === "今晚" || part === "明晚";
    if ((isPm || isNight) && tok.h < 12) tok.h += 12;
    else if (isNight && tok.h === 12) {
      tok.h = 0;
      tok.plusDay = true;
    }
  }
  return tok;
}

/** 构造日期 token（优先级从上到下，第一个命中即止；短日期仅在有钟点时参与） */
function findDate(text: string, hasTime: boolean, now: Date): DateTok | null {
  let m: RegExpExecArray | null;
  if ((m = RE_YMD.exec(text)))
    return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), start: m.index, end: m.index + m[0].length };
  if ((m = RE_ISO.exec(text)))
    return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), start: m.index, end: m.index + m[0].length };
  if ((m = RE_MD.exec(text)))
    return { m: Number(m[1]), d: Number(m[2]), start: m.index, end: m.index + m[0].length };
  // 节日（2026-10-29）：显式数字日期之后、相对词之前——「明天国庆调休」按
  // 国庆折算（更具体）；词形命中后先折算复核（农历降级 null 不命中、不抢占）
  {
    const f = matchFestival(text);
    if (f) {
      const day = festivalDay(f.key, now, f.explicit);
      if (day) return { fest: f, festDay: day, start: f.start, end: f.end };
    }
  }
  // 明早/明晨（晨侧融合词，2026-11-25 collector_4d1847de）：先于今晚/明晚与
  // 相对词——「明早」「明晨」不含「明天」子串不冲突；裸词即识别（缺省
  // 时刻 DEF_MORNING，见常量注），带钟点时钟点由 PARTS 绑定读晨；凌晨
  //（<6 点）语义 = 即将到来的今晨（relDays 0，见常量注）
  if ((m = RE_REL_MORNING.exec(text)))
    return { relDays: now.getHours() < 6 ? 0 : 1, defTime: DEF_MORNING, start: m.index, end: m.index + m[0].length };
  // 今晚/明晚（融合词，2026-11-04 collector_db1afb47）：先于相对词尝试——
  // 「明晚」不含「明天」子串不冲突，但同属日期相对域；hasTime 门控见常量注
  if (hasTime && (m = RE_REL_FUSED.exec(text)))
    return { relDays: m[0] === "今晚" ? 0 : 1, start: m.index, end: m.index + m[0].length };
  if ((m = RE_REL.exec(text)))
    return { relDays: m[1] === "今天" ? 0 : m[1] === "明天" ? 1 : m[1] === "后天" ? 2 : 3, start: m.index, end: m.index + m[0].length };
  // 「下(个)月[15 号]」必须先于裸日号（RE_DAY）——否则「下个月 15 号」的
  // 15 号会被当成「本月/下月的 15 号」按已过与否滚动，与「下个月」矛盾
  if ((m = RE_NEXT_MONTH.exec(text)))
    return { nextMonth: true, d: m[1] ? Number(m[1]) : undefined, start: m.index, end: m.index + m[0].length };
  if ((m = RE_WEEK_PFX.exec(text)))
    return { weekday: weekNum(m[2]!), nextWeek: m[1] === "下", thisWeek: m[1] !== "下", start: m.index, end: m.index + m[0].length };
  if ((m = RE_WEEK.exec(text)))
    return { weekday: weekNum(m[1]!), start: m.index, end: m.index + m[0].length };
  if (hasTime && (m = RE_MD_SHORT.exec(text)))
    return { m: Number(m[1]), d: Number(m[2]), start: m.index, end: m.index + m[0].length };
  if ((m = RE_DAY.exec(text)))
    return { d: Number(m[1]), start: m.index, end: m.index + m[0].length };
  return null;
}

/** 年月日 → 当日 0 点；越界（2 月 30）返回 null。月/日溢出用 Date 进位后
 *  校验回读，防「2026-11-31」被静默滚到 12-01。 */
function dayStart(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

/** 已扫描文本上的匹配结果（2026-10-21 抽出）：start/end 是完整区间
 *  （date 与 time 相邻合并后的整体——parseWhen 的 dueText 同源）；date/time
 *  子区间供 quick 窗装饰层只给日期/时间各自上色（区间中段的正文文字
 *  不高亮）；只有日期/只有时间时对应子区间缺省。 */
export interface WhenMatch {
  ms: number;
  start: number;
  end: number;
  date?: { start: number; end: number };
  time?: { start: number; end: number };
}

/** 在已扫描文本（scanLines 产物：fence 外首两个非空行、行首尾已 trim）上
 *  识别日期/时间——parseWhen 的核心。抽出供 quick 窗装饰层
 *  （quick-extensions 的 QuickWhen）复用：装饰需要命中区间映射 doc 位置，
 *  与保存路径（resolveDueMeta → parseWhen）共用同一份识别逻辑，两层零漂移。 */
export function matchWhen(text: string, now = new Date()): WhenMatch | null {
  if (!text) return null;
  // 成对引号内掩蔽（2026-10-22 用户需求「引号里边的日期和时间不要识别」）：
  // 掩蔽放 matchWhen 内部是两层零漂移的关键——保存路径（resolveDueMeta →
  // parseWhen）与 quick 装饰（quick-extensions 的 scanWhenToken）都汇到这一
  // 份。maskQuoted 等长换空格：偏移与原文对位，命中区间的 start/end 直接
  // 映射原文（装饰上色/dueText 切片无需换算），数字 token 天然扫不进空格段
  // 裸 URL 掩蔽（2026-10-23 用户需求「URL 里的日期/时间不要识别」，任务一）
  // 同协议再一层：URL 里的 `2026-08-20` 是参数语义；放 maskQuoted 外层——
  // 引号先掩，引号内的 URL 已是空格，URL 扫描天然跳过
  // markdown 链接掩蔽（2026-11-22 collector_cf790279 拖文件日期误识别）再
  // 一层：`[文件名](url)` 的 label 是文件名不是时间表达；引号先掩、链接后
  // 掩（引号内引用的 markdown 片段已空格化）；URL 掩蔽仍兜裸链接尾巴
  const masked = maskDeferTokens(maskUrls(maskMdLinks(maskDelayTokens(maskQuoted(text)))));
  const time = findTime(masked);
  const date = findDate(masked, time !== null, now);
  if (!date && !time) return null;
  let start = date ? date.start : time!.start;
  let end = date ? date.end : time!.end;
  // 日期与钟点相距太远（>10 字符）视为不相关——丢弃钟点只留日期
  let useTime = time;
  if (date && time) {
    const gap = Math.max(date.start - time.end, time.start - date.end);
    if (gap > 10) {
      useTime = null;
      start = date.start;
      end = date.end;
    } else {
      start = Math.min(date.start, time.start);
      end = Math.max(date.end, time.end);
    }
  }
  // ── 折算日期（0 点基线） ──
  let day: Date | null;
  if (date?.y != null) {
    day = dayStart(date.y, date.m!, date.d!); // 显式年份：过去也照存（用户指名道姓）
  } else if (date?.m != null && date.d != null) {
    // 无年月日：今年该日已过（23:59 前）→ 明年
    let y = now.getFullYear();
    const thisYear = dayStart(y, date.m, date.d);
    if (!thisYear) return null;
    if (thisYear.getTime() + 86_399_000 < now.getTime()) y += 1;
    day = dayStart(y, date.m, date.d);
  } else if (date?.festDay) {
    // 节日：0 点日期已由 findDate 折算好（最近的将来那个 / 显式今年明年）
    day = date.festDay;
  } else if (date?.nextMonth) {
    // 下月 1 号（无日号）或下月该日；日号溢出该月（下月 31 号落在 30 天的
    // 月份）夹到月末——与循环条目的夹界口径一致，静默丢弃会让用户觉得
    // 「写了时间却没识别」。必须排在「仅日号」之前：nextMonth token 也带 d，
    // 否则下月 31 号会被当成本月日号。
    const nm = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    if (date.d != null) {
      const last = new Date(nm.getFullYear(), nm.getMonth() + 1, 0).getDate();
      day = dayStart(nm.getFullYear(), nm.getMonth() + 1, Math.min(date.d, last));
    } else day = nm;
  } else if (date?.d != null) {
    // 仅日号：本月该日已过 → 下月
    const nm = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    let dt = dayStart(now.getFullYear(), now.getMonth() + 1, date.d);
    if (!dt || dt.getTime() + 86_399_000 < now.getTime()) dt = dayStart(nm.getFullYear(), nm.getMonth() + 1, date.d);
    day = dt;
  } else if (date?.relDays != null) {
    day = midnight(now);
    day.setDate(day.getDate() + date.relDays);
  } else if (date?.weekday != null) {
    if (date.nextWeek || date.thisWeek) {
      // 本周/下周：周一为一周之始
      const monday = midnight(now);
      monday.setDate(monday.getDate() - ((now.getDay() + 6) % 7) + (date.nextWeek ? 7 : 0));
      day = new Date(monday);
      day.setDate(day.getDate() + ((date.weekday + 6) % 7));
    } else {
      // 裸「周三」：最近的将来那个周三（含今天）
      day = midnight(now);
      day.setDate(day.getDate() + ((date.weekday - now.getDay() + 7) % 7));
    }
  } else {
    day = midnight(now); // 只有时间：今天
  }
  if (!day) return null;
  const h = useTime?.h ?? date?.defTime?.h ?? DEF_DAY.h;
  const min = useTime?.min ?? date?.defTime?.min ?? DEF_DAY.min;
  const dt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, min);
  if (useTime?.plusDay) dt.setDate(dt.getDate() + 1); // 晚上 12 点 = 次日 00:00
  let ms = dt.getTime();
  if (!date && ms <= now.getTime()) ms += 86_400_000; // 只有时间且已过 → 明天
  return {
    ms,
    start,
    end,
    date: date ? { start: date.start, end: date.end } : undefined,
    time: useTime ? { start: useTime.start, end: useTime.end } : undefined,
  };
}

/** 主入口：识别文本开头的日期/时间表达。只有日期 → 当天缺省时刻（默认
 *  09:00 工作语义；晨侧融合词明早/明晨用晨缺省 09:30——用户定案「默认
 *  9:30，对应的值在设置中可调，类似的都能调」，setWhenTimeDefaults 注入，
 *  collector_4d1847de）；只有时间 → 今天（已过滚明天——due 语义面向将来）。 */
export function parseWhen(input: string, now = new Date()): ParsedWhen | null {
  const text = scanLines(input);
  const m = matchWhen(text, now);
  if (!m) return null;
  return { ms: m.ms, text: text.slice(m.start, m.end).replace(/\n/g, " ").trim() };
}

/** 卡片展示格式化：今天/明天带钟点；今年「10-07 09:00」；跨年带年份。
 *  locale（i18n 分片 A）：今天/明天进字典、月日 en 走 Intl 短月名；未指定语言时跟随界面。 */
export function formatWhen(ms: number, now = new Date(), locale: Locale = currentLocale()): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (sameDay(d, now)) return translate(locale, "time.today", { hm });
  const tm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (sameDay(d, tm)) return translate(locale, "time.tomorrow", { hm });
  const md =
    locale === "en"
      ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(d)
      : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return d.getFullYear() === now.getFullYear()
    ? translate(locale, "time.thisYear", { md, hm })
    : translate(locale, "time.crossYear", { y: d.getFullYear(), md });
}

/** 从条目 metadata 防御性读出 due（脏数据/旧结构不炸渲染层）。 */
export function dueOf(
  metadata: Record<string, unknown> | null | undefined
): { dueAt: number; dueText?: string } | null {
  if (!metadata || typeof metadata !== "object") return null;
  const at = (metadata as Record<string, unknown>).dueAt;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  const text = (metadata as Record<string, unknown>).dueText;
  return { dueAt: at, dueText: typeof text === "string" ? text : undefined };
}

// ─── 提醒期限 expireAt（2026-11-24 collector_0b862e37「后边七天每天逛一下
//     币安市场……得在 7 天后过期」）───
// metadata.expireAt（ms 时间戳）= 循环提醒的硬期限：到期后不再滚动、不再
// 横幅/通知（视为提醒结束），与归档/已解决正交（那两个是条目生命周期，
// 这里只约束提醒语义）。语义边界：expireAt 时刻本身不含最后一轮——「首次
// dueAt + 7 天」= 第 1..7 天共 7 轮提醒照发，第 8 天的 nextDueAt 恰触
// expireAt 即停（滚动判定用严格 <）。自然语言不识别此键（口语「7 天后
// 过期」暂不接 when-parse，agent/MCP 显式写入）。清键面与循环三键同族：
// 发送脱标志（dropPersonalOnShare）、badge ✕ 取消、原文删时间清 dueAt。
/** 防御性读出提醒期限（无/脏数据返回 null）。 */
export function expireOf(metadata: Record<string, unknown> | null | undefined): number | null {
  if (!metadata || typeof metadata !== "object") return null;
  const e = (metadata as Record<string, unknown>).expireAt;
  return typeof e === "number" && Number.isFinite(e) ? e : null;
}

/** 提醒是否已整体结束（期限已过）：通知/横幅/提醒视图过期分组的统一排除
 *  口径（单点，Kotlin :notice 服务同式镜像）。滚动出界判定（nextDueAt 不
 *  再 < expireAt）在 remind.ts 的滚动处单独做——那个比较的是下一轮时刻
 *  而非 now。 */
export function reminderEnded(metadata: Record<string, unknown> | null | undefined, now = Date.now()): boolean {
  const e = expireOf(metadata);
  return e !== null && now >= e;
}

// ─── 循环（定期）表达识别（2026-10-21 用户需求「每月 19 号这类定期原生支持」）───
// 只认「每 + 单位」形态；且必须与具体时间表达共存（parseWhen 命中）——
// 「每天都可能发生」这类无锚点时刻的裸循环词不识别（循环必须绑一个
// 具体 dueAt 时刻，badge/滚动都以它为基）。
// interval（分钟域，2026-11-14 collector_8ed05682 `/loop <interval>` 指令）：
// 自然语言识别（parseRecurring）**不产**此 kind——它只由 /loop 指令与
// HTTP /api/schedule {kind:"interval",minutes:N} 写入 metadata.schedule.recurring
//（调度体系域）；这里纳入联合是为了展示/调控层（recurringLabel/nextDueAt/
// lib/schedule 周期编辑）同型消费。anchor = min:N（N 分钟 1..1440），滚动 =
// 纯毫秒加法（同 hourly h:N 思路）——四处镜像：worker/schedule.ts、
// gw-server.mjs、router schedule-due.mjs、collector-scheduler scheduler.mjs。
export type Recurring = "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "interval";

export interface ParsedRecurring {
  recurring: Recurring;
  /** monthly → dom:N；weekly → wd:N（0=周日）；yearly → md:M-D / fest:<key>；
   *  daily → d:N（每 N 天的间隔，2026-10-31 起支持「每两天」——缺省无 anchor = 每天）；
   *  hourly → h:N（每 N 小时，2026-11-05 起——滚动纯毫秒加法，分钟偏移保留） */
  anchor?: string;
  /** 频次量词结构（每+单位+数字+次/回/遍/趟，2026-11-05）：频率声明的
   *  通行证——裸词「每周」因背景描述误报纪律不独立成提醒（「每周都可能」），
   *  但「每周一次」的量词后缀明示频率语义，resolveDueMeta/quick 提示行
   *  据此放行独立成提醒（standaloneRecOk） */
  freq?: true;
  /** 原文片段（「每月 19 号」）——badge title / 通知文案用 */
  text: string;
}

/** 锚点 → 循环展示文案（badge title / 滚动通知）。locale（i18n 分片 A）：
 *  zh 星期「日一二三四五六」/en 周名月名缩写——语序差异走字典参数化模板。
 *  months（2026-12-09）：recurring.months 月份门——monthly + [1,4,7,10] 展示
 *  成「每季度 N 号」，其余形态在文案末尾括注月份（与 worker/router 存档
 *  label 同语义；只影响展示，滚动由 nextDueAt 同门跳过非白名单月）。 */
const EN_WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EN_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** months 门归一（1..12 去重升序；脏值丢弃）。 */
export function normMonths(months?: number[]): number[] {
  return Array.isArray(months)
    ? [...new Set(months.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12))].sort((a, b) => a - b)
    : [];
}
function isQuarterMonths(months: number[]): boolean {
  return months.length === 4 && months.every((m, i) => m === [1, 4, 7, 10][i]);
}
export function recurringLabel(
  rec: Recurring,
  anchor?: string,
  locale: Locale = currentLocale(),
  months?: number[]
): string {
  const ms = normMonths(months);
  if (rec === "monthly" && ms.length) {
    const dom = anchor?.startsWith("dom:") ? anchor.slice(4) : "";
    if (isQuarterMonths(ms))
      return dom ? translate(locale, "rec.quarterly", { dom }) : translate(locale, "rec.quarterlyBare");
    const base = dom ? translate(locale, "rec.monthly", { dom }) : translate(locale, "rec.monthlyBare");
    return base + translate(locale, "rec.monthsSuffix", { months: ms.join("/") });
  }
  const base = recurringLabelBare(rec, anchor, locale);
  return ms.length ? base + translate(locale, "rec.monthsSuffix", { months: ms.join("/") }) : base;
}
function recurringLabelBare(rec: Recurring, anchor: string | undefined, locale: Locale): string {
  if (rec === "interval") {
    // /loop 分钟域（min:N 存档）：整 60 倍数展示成小时口径（与存档 label
    // intervalLabelZh 同款）；脏/缺 anchor 回落 60 分钟（展示宁慢勿风暴）
    const n = anchor?.startsWith("min:") ? Number(anchor.slice(4)) : NaN;
    const m = Number.isInteger(n) && n >= 1 && n <= 1440 ? n : 60;
    if (m === 60) return translate(locale, "rec.hourly");
    if (m === 1) return translate(locale, "rec.minute");
    return m % 60 === 0
      ? translate(locale, "rec.everyHours", { n: String(m / 60) })
      : translate(locale, "rec.everyMinutes", { n: String(m) });
  }
  if (rec === "hourly")
    // 每 N 小时：h:N 存档（n=1「每小时」）；无锚/脏锚回落每小时
    return anchor?.startsWith("h:") && Number(anchor.slice(2)) >= 2
      ? translate(locale, "rec.everyHours", { n: anchor.slice(2) })
      : translate(locale, "rec.hourly");
  if (rec === "monthly" && anchor?.startsWith("dom:"))
    return translate(locale, "rec.monthly", { dom: anchor.slice(4) });
  if (rec === "weekly" && anchor?.startsWith("wd:")) {
    const n = Number(anchor.slice(3)) % 7;
    return translate(locale, "rec.weekly", { wd: locale === "en" ? EN_WD[n] : "日一二三四五六"[n] });
  }
  if (rec === "yearly" && anchor?.startsWith("md:")) {
    const [mm, dd] = anchor.slice(3).split("-");
    return translate(locale, "rec.yearly", {
      mon: locale === "en" ? EN_MON[Number(mm) - 1] : String(Number(mm)),
      d: String(Number(dd)),
    });
  }
  if (rec === "yearly" && anchor?.startsWith("fest:"))
    return translate(locale, "rec.yearlyFest", { fest: festName(anchor.slice(5), locale) });
  if (rec === "daily" && anchor?.startsWith("d:"))
    return translate(locale, "rec.everyDays", { n: anchor.slice(2) });
  // 无锚循环（裸「每周/每月/每年」，2026-11-03）：专属文案取代笼统的「定期」
  if (rec === "weekly") return translate(locale, "rec.weeklyBare");
  if (rec === "monthly") return translate(locale, "rec.monthlyBare");
  if (rec === "yearly") return translate(locale, "rec.yearlyBare");
  return translate(locale, "rec.daily");
}

/** 中文数字（限「每 N 天」域：一~三十一）→ 数值。支持 一~十、两、
 *  十一~十九、二十~三十一；解析不了返回 0（调用方按不识别丢弃）。 */
function cnNumDays(s: string): number {
  const D: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s === "十") return 10;
  if (/^十[一两二三四五六七八九]$/.test(s)) return 10 + D[s[1]!]!;
  const m = /^([二三])十([一两二三四五六七八九])?$/.exec(s);
  if (m) return D[m[1]!]! * 10 + (m[2] ? D[m[2]]! : 0);
  return D[s] ?? 0;
}

/** 在去空格文本上识别循环表达（与 resolveDueMeta 同域调用）。 */
export function parseRecurring(flat: string, original = flat): ParsedRecurring | null {
  // 引号内掩蔽（2026-10-22，与 matchWhen 同口径）：被引的「每月 19 号」不是
  // 本条目的循环——掩蔽后正则天然扫不进（匹配永不落在空格段，m[0] 即原文）
  flat = maskQuoted(flat);
  // Quick Capture's English template. Require an adjacent clock, never a bare "daily".
  if (/(?:^|[^a-z])daily(?=[ \t　]*(?:[01]?\d|2[0-3]):[0-5]\d(?!\d))/i.test(maskQuoted(original))) return { recurring: "daily", text: "Daily" };
  // 「每年春节」类节日循环（2026-10-29）：anchor `fest:<key>`——农历节日
  // 公历日期逐年漂移，滚动按年重算（nextDueAt），不能当固定 md 处理
  const fr = festRecurring(flat);
  if (fr) return fr;
  let m: RegExpExecArray | null;
  // 频次量词结构（2026-11-05 collector_77f8bbf7 用户实锤「每周一次，对
  // collector 的项目代码进行审查」应识别成每周循环而非每周一）：「每+单位+
  // 数字+次/回/遍/趟」是频率声明，量词后缀让它与背景描述（「每周都可能」）
  // 划清界限——freq 通行证独立成提醒。放分支链最前：带锚形态的数字后都是
  // 号/日/月/点这类非量词字（「每月 19 号」「每周三 9 点」「每 2 天一次」的
  // d:2 都天然不冲突）；数字必须有（「每周回顾」的「回」是动词开头不成
  // 频次）、「一次性」的「性」隔断也天然不匹配。anchor 缺省（无锚滚动
  // nextDueAt 取 from 的周几/日号——登记日起算）
  if ((m = /每(?:个)?(小时|周|星期|礼拜|月|年|天|日)([0-9一两二三四五六七八九十]{1,3})(?:次|回|遍|趟)/.exec(flat))) {
    const unit = m[1]!;
    const recurring: Recurring =
      unit === "小时" ? "hourly"
      : unit === "月" ? "monthly"
      : unit === "年" ? "yearly"
      : unit === "天" || unit === "日" ? "daily"
      : "weekly";
    return { recurring, freq: true, text: m[0] };
  }
  // 每 N 小时（2026-11-05 加，任务需求「每 6 小时一轮的日志审查」）：阿拉
  // 伯与中文数字（cnNumDays 复用，上限 24——>24h 用每天/每 N 天表达更准）；
  // anchor h:N 统一存档（N=1 也存——hourly 只有一种表达，与 daily「n=1 回落
  // 无锚」不同，与 HTTP /api/schedule 写入侧形状一致）。裸「每小时」= h:1。
  // ⚠️「每隔 X 小时」暂不认（小时域维持保守；天域「每隔 N 天」2026-11-05
  // 起已按周期语义认，小时域需要时同款扩展——正则天然不匹配「隔」）
  if ((m = /每(?:个)?(?<![\d.])(\d{1,2})小时(?!\d)/.exec(flat))) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 24) return { recurring: "hourly", anchor: `h:${n}`, text: m[0] };
  }
  if ((m = /每(?:个)?([一两二三四五六七八九十]{1,3})小时/.exec(flat))) {
    const n = cnNumDays(m[1]!);
    if (n >= 1 && n <= 24) return { recurring: "hourly", anchor: `h:${n}`, text: m[0] };
  }
  if (/每(?:个)?小时/.test(flat)) return { recurring: "hourly", anchor: "h:1", text: "每小时" };
  if ((m = /每(?:个)?月(?<![\d.])(\d{1,2})[号日](?!\d)/.exec(flat))) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return { recurring: "monthly", anchor: `dom:${d}`, text: m[0] };
  }
  if ((m = /每(?:个)?(?:周|星期|礼拜)([一二三四五六日天])(?![次回遍趟下])/.exec(flat)))
    return { recurring: "weekly", anchor: `wd:${weekNum(m[1]!)}`, text: m[0] };
  if ((m = /每(?:个)?年(?<![\d.])(\d{1,2})月(?<![\d.])(\d{1,2})[号日](?!\d)/.exec(flat))) {
    const mm = Number(m[1]);
    const d = Number(m[2]);
    if (mm >= 1 && mm <= 12 && d >= 1 && d <= 31) return { recurring: "yearly", anchor: `md:${mm}-${d}`, text: m[0] };
  }
  // 裸循环词（2026-11-03 用户实锤「@agent 整理…每周执行一次」漏网、「每周一次」
  // 被反转成每周一）：无锚循环 = 登记日滚动（nextDueAt 无锚分支取 from 的
  // 周几/日号/月日，四处滚动镜像同款）。频次后缀由上方 lookahead 挡住
  //（「每周一次」的「一」不落周几，落到这里）；「每周期/每月份/每年份」
  // 的裸词后紧跟 期/份 是别的词，不认。
  if (/每(?:个)?(?:周|星期|礼拜)(?![期])/.test(flat)) return { recurring: "weekly", text: "每周" };
  if (/每(?:个)?月(?![份])/.test(flat)) return { recurring: "monthly", text: "每月" };
  if (/每(?:个)?年(?![份])/.test(flat)) return { recurring: "yearly", text: "每年" };
  // 每(隔) N 天（2026-10-31 collector_0f65f678 用户需求「每两天隔一次」；
  // 2026-11-05 collector_cb2087ab 用户实锤「每隔 7 天擦亮一次」应识别成提醒
  // ——此前「每隔 X 天不认」作废）：阿拉伯与中文数字，anchor `d:N`（N≥2——
  // N=1 语义即每天，回落无 anchor 的 daily）；上限 31（月内习惯周期，
  // 「每 60 天」月度表达更准）。「每隔 N 天」按周期语义折算 = 每 N 天（用户
  // 自己把「每隔 7 天」复述成「每 7 天」）；唯「隔 N=1」不认——「隔一天」
  // 口语是跳过语义（=每两天），与周期语义（=每天）真歧义，宁缺勿滥
  if ((m = /每(?:个|隔)?(?<![\d.])(\d{1,2})[天日](?!\d)/.exec(flat))) {
    const n = Number(m[1]);
    if (n === 1 && !m[0].includes("隔")) return { recurring: "daily", text: "每天" };
    if (n >= 2 && n <= 31) return { recurring: "daily", anchor: `d:${n}`, text: m[0] };
  }
  if ((m = /每(?:个|隔)?([一两二三四五六七八九十]{1,3})[天日]/.exec(flat))) {
    const n = cnNumDays(m[1]!);
    if (n === 1 && !m[0].includes("隔")) return { recurring: "daily", text: "每天" };
    if (n >= 2 && n <= 31) return { recurring: "daily", anchor: `d:${n}`, text: m[0] };
  }
  if (/每(?:个)?[天日]/.test(flat)) return { recurring: "daily", text: "每天" };
  return null;
}

/** 从条目 metadata 防御性读出循环（与 dueOf 同风格）。 */
export function recurringOf(
  metadata: Record<string, unknown> | null | undefined
): { recurring: Recurring; anchor?: string; text?: string } | null {
  if (!metadata || typeof metadata !== "object") return null;
  const r = (metadata as Record<string, unknown>).recurring;
  if (r !== "hourly" && r !== "daily" && r !== "weekly" && r !== "monthly" && r !== "yearly" && r !== "interval") return null;
  const a = (metadata as Record<string, unknown>).recurringAnchor;
  const t = (metadata as Record<string, unknown>).recurringText;
  return { recurring: r, anchor: typeof a === "string" ? a : undefined, text: typeof t === "string" ? t : undefined };
}

/** 循环滚动：从 fromMs（当前 dueAt）滚一个周期，跳到 > now 的第一个时刻。
 *  时分保持 fromMs 原值；dom/wd 溢出夹界（每月 31 号 → 2 月 28；每年 2-29 → 平年 2-28）。
 *  months（2026-12-09）：月份门——与 router schedule-due.mjs 同款，跳过非
 *  白名单月份（「每季度」= monthly + [1,4,7,10]）。
 *  tod（2026-12-22）：循环时刻锚 "HH:MM"——日历型周期每期固定在这个钟点，
 *  不再沿用 fromMs 的时分（首轮立即跑 / 被手动提前都不牵动循环时刻）；
 *  按读者本地时区解释。无值或脏值 = 旧口径；hourly/interval 纯毫秒加法不读。 */
export function nextDueAt(
  rec: Recurring,
  anchor: string | undefined,
  fromMs: number,
  now = Date.now(),
  months?: number[],
  tod?: string
): number {
  const allowed = normMonths(months);
  const monthOk = (t: number) => allowed.length === 0 || allowed.includes(new Date(t).getMonth() + 1);
  const from = new Date(fromMs);
  const at = parseTod(tod);
  const h = at ? at.h : from.getHours();
  const min = at ? at.min : from.getMinutes();
  let ms: number;
  if (rec === "interval") {
    // /loop 分钟域（min:N，2026-11-14）：纯毫秒加法——分钟/秒偏移天然保留
    //（同 hourly h:N）；脏/缺 anchor 回落 60 分钟（滚动宁慢勿风暴）；落后于
    // now 由末尾递归逐周期推进（不积压补跑）——四处滚动镜像同款
    const step = anchor?.startsWith("min:") ? Number(anchor.slice(4)) : 60;
    ms = fromMs + (Number.isInteger(step) && step >= 1 && step <= 1440 ? step : 60) * 60_000;
  } else if (rec === "hourly") {
    // 每 N 小时（h:N anchor，2026-11-05）：纯毫秒加法——分钟/秒偏移天然
    // 保留，无日历构造/夹界；脏 anchor 回落 1（滚动宁快勿卡）。落后于 now
    // 由末尾递归逐周期推进（不积压补跑）
    const step = anchor?.startsWith("h:") ? Number(anchor.slice(2)) : 1;
    ms = fromMs + (Number.isInteger(step) && step >= 1 && step <= 24 ? step : 1) * 3_600_000;
  } else if (rec === "daily") {
    // 每 N 天（d:N anchor）：步长 N；裸 daily = 每天。防御脏 anchor（非数字
    // /<2）回落 1——滚动宁快勿卡
    const step = anchor?.startsWith("d:") ? Number(anchor.slice(2)) : 1;
    ms = new Date(from.getFullYear(), from.getMonth(), from.getDate() + (step >= 2 ? step : 1), h, min).getTime();
  } else if (rec === "weekly") {
    const wd = anchor?.startsWith("wd:") ? Number(anchor.slice(3)) % 7 : from.getDay();
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h, min);
    d.setDate(d.getDate() + (((wd - d.getDay() + 7) % 7) || 7)); // 锚点周几的下一次（同日也 +7）
    ms = d.getTime();
  } else if (rec === "monthly") {
    const dom = anchor?.startsWith("dom:") ? Number(anchor.slice(4)) : from.getDate();
    const y = from.getFullYear();
    const mo = from.getMonth() + 1; // 下月（0-based；12 月自动跨年进位）
    const d = Math.min(dom, new Date(y, mo + 1, 0).getDate()); // 夹下月月末
    ms = new Date(y, mo, d, h, min).getTime();
  } else {
    // 节日锚点（每年春节）：下一年该节日的日期逐年重算（农历漂移），时分
    // 保留 from 原值；算不出（农历降级）回落 from 月日 +1 年的既有逻辑
    if (anchor?.startsWith("fest:")) {
      const fd = festivalInYear(anchor.slice(5), from.getFullYear() + 1);
      if (fd) {
        const fms = new Date(fd.getFullYear(), fd.getMonth(), fd.getDate(), h, min).getTime();
        return fms <= now || !monthOk(fms) ? nextDueAt(rec, anchor, fms, now, months, tod) : fms;
      }
    }
    const [mm, dd] = (anchor?.startsWith("md:") ? anchor.slice(3) : `${from.getMonth() + 1}-${from.getDate()}`).split("-").map(Number);
    const y = from.getFullYear() + 1;
    const d = Math.min(dd, new Date(y, mm, 0).getDate());
    ms = new Date(y, mm - 1, d, h, min).getTime();
  }
  // 长期没开机一步落不到未来 → 逐周期推进（每月 19 号停机 3 个月 → 直达未来那个 19 号）；
  // months 门叠加：非白名单月份继续滚，直到未来且月份允许
  return ms <= now || !monthOk(ms) ? nextDueAt(rec, anchor, ms, now, months, tod) : ms;
}

/** 间隔型循环（每(隔) N 天）无钟点独立成提醒的首期锚点：now + N 天 09:00
 *  ——「只有日期 → 默认 09:00」的工作语义默认同口径；间隔从记录时刻起算，
 *  后续周期由 nextDueAt 的 d:N 步长滚动接管（时分保留）。保存域
 *  （resolveDueMeta）与 quick 提示行（scanWhenToken）共用——提示行预告的
 *  时刻即保存落库的时刻（2026-11-05 collector_cb2087ab）。 */
export function intervalRecDue(rec: ParsedRecurring, now = new Date()): number {
  // 每 N 小时（h:N，2026-11-05 hourly 域扩展）：间隔语义无「默认时刻」概念
  //（09:00 是天域锚），首期 = now + N 小时最贴近「从现在起每 N 小时」
  if (rec.anchor?.startsWith("h:")) {
    const n = Number(rec.anchor.slice(2));
    return now.getTime() + (Number.isInteger(n) && n >= 1 && n <= 24 ? n : 1) * 3_600_000;
  }
  const day = midnight(now);
  // 无锚频次词（2026-11-05 collector_77f8bbf7「每周一次」）：首期 = 登记日
  // 滚一个周期的 09:00（明天/下周同日/次月同日/次年同月日）——与 nextDueAt
  // 无锚滚动同口径，登记日的周几/日号就是此后每期的锚；月末与 2-29 夹界
  if (!rec.anchor) {
    if (rec.recurring === "hourly") return now.getTime() + 3_600_000;
    if (rec.recurring === "monthly") {
      const last = new Date(day.getFullYear(), day.getMonth() + 2, 0).getDate();
      return new Date(day.getFullYear(), day.getMonth() + 1, Math.min(day.getDate(), last), 9, 0).getTime();
    }
    if (rec.recurring === "yearly") {
      const y = day.getFullYear() + 1;
      const last = new Date(y, day.getMonth() + 1, 0).getDate();
      return new Date(y, day.getMonth(), Math.min(day.getDate(), last), 9, 0).getTime();
    }
    day.setDate(day.getDate() + (rec.recurring === "weekly" ? 7 : 1));
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0).getTime();
  }
  const n = Number(rec.anchor.slice(2));
  day.setDate(day.getDate() + n);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0).getTime();
}

/** 间隔型/频次型放行（裸词独立成提醒的口径，resolveDueMeta 与 quick 提示行
 *  同源共用——「提示即保存」契约）：d:N / h:N 均 N≥2，或频次量词结构
 *  （freq，「每周一次」）——N=1（「每天」/「每小时」裸词语义）与纯裸词
 *  「每周/每月」（「每周都可能」「每小时处理 100 条」背景描述）误报代价高
 *  不独立成提醒。 */
export function standaloneRecOk(rec: ParsedRecurring | null): rec is ParsedRecurring {
  if (!rec) return false;
  if (rec.freq) return true;
  const m = /^[dh]:(\d+)$/.exec(rec.anchor ?? "");
  return !!m && Number(m[1]) >= 2;
}

/** 保存时维护 dueAt 的统一规则（新建/编辑三端共用）：
 *  - 原文识别出 when：
 *    · 旧 dueAt 存在且 dueText 相同 → 不动（undefined = 保存不带 metadata
 *      字段——「明天」的相对基准随日期漂移，重算即篡改）
 *    · 取消记忆命中（旧 dueAt 为 null 且 dueText 相同，卡片叉点过）→ 不动
 *      （用户说过这不是时间，编辑不复活）
 *    · 其余（新识别 / 时间文字改了）→ 写入 { ...prev, dueAt, dueText }
 *  - 原文没识别出 when：
 *    · 旧 dueAt 存在且原文已不含旧 dueText（用户删了时间文字）→ 清
 *      （dueAt: null + dueText 留档作取消记忆）
 *    · 否则（格式没认出等）→ 不动
 *  返回 undefined 表示保存时不带 metadata 字段（服务端字段级 SET 不碰该列）；
 *  新建路径（prev 为空）识别不出时返回 undefined，调用方 `?? {}` 补空对象
 *  （新建必须带 metadata 初始字段）。 */
export function resolveDueMeta(
  md: string,
  prev?: Record<string, unknown> | null,
  now = new Date()
): Record<string, unknown> | undefined {
  // 空格归一（2026-10-05 auto-spacing 联动）：智能排版会在中文与数字/字母
  // 之间插空格——`10月7号9点` 存成 `10 月 7 号 9 点`，紧凑模式的时间识别
  // 与 dueText 同文判定（md.includes）都会被洗掉（误判「用户删了时间」清
  // dueAt）。全程在去空格文本上工作：时间表达内的空格无语义，顺带让手输
  // 空格的「明天 下午 3 点」也能识别。归一只发生在本函数内，存储不受影响
  // `/稍后` token 要在去空格**之前**掩掉：去空格会把 token 与正文粘成
  // 「/稍后15:30修复登录」，token 的尾边界随之丢失，matchWhen 内部那层掩蔽
  // 就认不出指令。掩蔽只把 token 换成空白，随后的去空格正好带走。引号 /
  // 行内 code 先掩（matchWhen 同款链：被引的指令不是指令）。
  const original = maskDeferTokens(maskInlineCode(maskQuoted(md)));
  md = original.replace(/[ \t　]+/g, "");
  const prevDue = dueOf(prev);
  const prevText = prev && typeof prev.dueText === "string" ? prev.dueText : undefined;
  // `~HH:MM` 定时 token 挖掉再识别（2026-11-21）：token 是调度指令不是提醒，
  // 其循环后缀（`~9:00 每天`）也不能独立成循环提醒——掩蔽在 parseWhen 内部
  // 已有一层（matchWhen），parseRecurring 这层单独给（间隔型循环独立成提醒
  // 的 !cur 分支会吃裸循环词）。
  const scan = maskDelayTokens(md);
  const cur = parseWhen(scan, now);
  const curRec = parseRecurring(scan, original);
  const prevRec = recurringOf(prev);
  const recChanged =
    (curRec?.recurring ?? null) !== (prevRec?.recurring ?? null) ||
    (curRec?.anchor ?? null) !== (prevRec?.anchor ?? null);
  const applyRec = (base: Record<string, unknown>) => {
    if (curRec) {
      base.recurring = curRec.recurring;
      // anchor 缺省必须删旧键（2026-11-05 collector_77f8bbf7）：存量「每周一次」
      // 条目带着旧 wd:1 锚，编辑保存落到无锚 freq 后残键会让滚动又回每周一
      if (curRec.anchor) base.recurringAnchor = curRec.anchor;
      else delete base.recurringAnchor;
      base.recurringText = curRec.text;
    } else {
      delete base.recurring;
      delete base.recurringAnchor;
      delete base.recurringText;
    }
    return base;
  };
  if (cur) {
    // 循环识别只在时间表达命中时采用（「每」形态须绑具体 dueAt，裸循环词
    // 不认——间隔型 d:N 的独立成提醒见下方 !cur 分支）
    if (prevDue?.dueText === cur.text) {
      if (!recChanged) return undefined; // 保留中（防漂移），循环键也一致
      // 同文保留但循环增删（用户只加/删「每月」不动时间文字）——dueAt/dueText
      // 不动，只同步循环三键
      return applyRec({ ...(prev ?? {}) });
    }
    if (!prevDue && prevText === cur.text) return undefined; // 取消记忆，不复活
    // 新识别 / 时间表达改写——循环键随写（时间文字变了循环词也变了）
    return applyRec({ ...(prev ?? {}), dueAt: cur.ms, dueText: cur.text });
  }
  // 间隔型循环无钟点独立成提醒（2026-11-05 collector_cb2087ab 用户实锤
  // 「每隔 7 天擦亮一次」应识别成提醒）：「每 7 天」自带完整间隔语义——
  // 本身回答了「何时做」，没有具体时间表达也可独立锚定（首期 =
  // intervalRecDue，滚动由 nextDueAt 接管）。放行口径 = standaloneRecOk：
  // 间隔型锚 d:N / h:N（均 N≥2，h 域扩展「每 6 小时提醒我」与「每 2 天」
  // 同权）＋ 频次量词结构 freq（2026-11-05 collector_77f8bbf7「每周一次，
  // 对 collector 的项目代码进行审查」应识别成每周循环而非每周一——findDate
  // 已挡频次后缀，这里给频次结构独立成提醒的通行证）——纯裸词「每天/每周/
  // 每小时」不在此列（「每天都可能发生」「每小时处理 100 条」背景描述误报
  // 代价高，维持不识别；h:1 与裸「每小时」同形不区分，一并不放行）。
  // 三个语义分支与时间表达路径同构：同文保留（首期锚点不随编辑漂移）/
  // 取消记忆不复活（badge ✕ 清 dueAt 留 dueText）/ 新识别写入。
  if (standaloneRecOk(curRec)) {
    if (prevDue?.dueText === curRec.text) {
      if (!recChanged) return undefined;
      return applyRec({ ...(prev ?? {}) }); // 只同步循环三键，dueAt/dueText 不动
    }
    if (!prevDue && prevText === curRec.text) return undefined; // 取消记忆，不复活
    return applyRec({ ...(prev ?? {}), dueAt: intervalRecDue(curRec, now), dueText: curRec.text });
  }
  // 「原文已不含旧时间」在掩蔽文本上判定（2026-10-22）：旧表达只剩引号内的
  // 出现（用户把它挪进引号 = 不再当时间，与「引号内不识别」同口径）等同删除；
  // 2026-10-23 起 URL 内同理（只剩 URL 里的出现 = 识别层已认不到）——与
  // matchWhen 的掩蔽同源，识别认不到的就算删了
  if (prevDue && prevDue.dueText && !maskUrls(maskQuoted(md)).includes(prevDue.dueText)) {
    // 原文删了时间表达——dueAt 清空留档 dueText（取消记忆）；循环绑 dueAt 一并清，
    // 期限绑循环（expireAt，2026-11-24 collector_0b862e37）同族清
    const base: Record<string, unknown> = { ...(prev ?? {}), dueAt: null, dueText: prevDue.dueText };
    delete base.recurring;
    delete base.recurringAnchor;
    delete base.recurringText;
    delete base.expireAt;
    return base;
  }
  return undefined;
}
