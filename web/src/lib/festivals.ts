import { currentLocale } from "@unified-service/i18n";
/**
 * 节日时间节点表与日期折算（2026-10-29 collector_931c8cec 用户需求「像
 * “过年”这样的时间节点应该识别到并高亮，国内外重大节日都识别处理一下」）。
 * when-parse 的 findDate 在显式数字日期（年月日/月日）之后、相对词（今天/
 * 明天）之前命中节日词形——「明天国庆调休」优先按国庆折算；quick 高亮
 * （scanWhenToken → matchWhen）与保存路径（resolveDueMeta）同源自动生效，
 * 识别出的 dueAt 照常进「提醒」自动归类/badge/到期横幅既有链路。
 *
 * 误报口径（when-parse「宁可不识别，不可错识别」的节日版）：
 * - 歧义大的裸简称不收：「新年」（公历元旦 vs 春节两义）、「三八」（骂人
 *   语）不认；「五一」「六一」收（假期语义高频，专名误报「五一广场」由
 *   dueText 可见 + 高亮点取消兜底）；
 * - 农历节日（春节/除夕/元宵/端午/七夕/中秋/重阳）用 Intl chinese
 *   calendar 反查公历日期（formatToParts 月/日数值，公历窗口扫描 + 模块级
 *   缓存，每 key 每公历年只算一次）；ICU 只供「哪个月第几天」，日期本身
 *   再用天文新月（Meeus）校正——朔日贴近北京午夜时 ICU 会偏一天（2027
 *   春节曾算成 2/7），校正后 2027 正月初一 = 2/6；环境不支持（resolvedOptions 非
 *   chinese）整类降级为不识别且不抢占其他日期 token——农历错一天比不认
 *   严重得多。闰月天然安全：窗口从头向后扫，非闰月总先于同名闰月出现；
 *   除夕/元宵由春节派生（春节 ± 偏移天），不单独反查；
 * - 「今年/明年」前缀支持（「明年过年」）；「今年」已过也照存（对齐
 *   matchWhen 显式年份语义：用户指名道姓）；无前缀 = 最近的将来那个
 *   （当天 23:59 前算未过，与 matchWhen 无年月日规则同口径）；
 * - 清明用寿星公式（2000-2099 有效）、复活节用 Meeus 算法、母亲节/父亲节/
 *   感恩节是「月内第 N 个周 X」——纯计算，不依赖 Intl。
 */
import type { Locale } from "@/i18n";

export interface FestRef {
  key: string;
  explicit?: "this" | "next";
}

interface FestDef {
  key: string;
  /** 词形（正则 alternation 按长度降序构造，「国庆节」先于「国庆」） */
  words: string[];
  en: string;
  kind: "fixed" | "lunar" | "derive" | "nth" | "qingming" | "easter";
  /** fixed：公历月/日 */
  m?: number;
  d?: number;
  /** lunar：农历月/日 */
  lm?: number;
  ld?: number;
  /** nth：[月, 第几个, 周几（0=周日）] */
  nth?: [number, number, number];
  /** derive：基于 from 的春节偏移 offsetDays 天（除夕/元宵） */
  from?: string;
  offsetDays?: number;
}

const FESTS: FestDef[] = [
  { key: "chunjie", words: ["春节"], en: "Spring Festival", kind: "lunar", lm: 1, ld: 1 },
  // 「过年」口语 = 除夕夜（2026-10-30 collector_7903d307 用户明确「我说的过年，
  // 指的就是除夕夜！」）——不是正月初一；归 chuxi 由春节 -1 天派生
  { key: "chuxi", words: ["除夕", "大年三十", "过年"], en: "Chinese New Year's Eve", kind: "derive", from: "chunjie", offsetDays: -1 },
  { key: "yuanxiao", words: ["元宵节", "元宵"], en: "Lantern Festival", kind: "derive", from: "chunjie", offsetDays: 14 },
  { key: "duanwu", words: ["端午节", "端午", "端阳"], en: "Dragon Boat Festival", kind: "lunar", lm: 5, ld: 5 },
  { key: "qixi", words: ["七夕"], en: "Qixi Festival", kind: "lunar", lm: 7, ld: 7 },
  { key: "zhongqiu", words: ["中秋节", "中秋", "Mid-Autumn Festival", "Mid-AutumnFestival"], en: "Mid-Autumn Festival", kind: "lunar", lm: 8, ld: 15 },
  { key: "chongyang", words: ["重阳节", "重阳"], en: "Double Ninth Festival", kind: "lunar", lm: 9, ld: 9 },
  { key: "yuandan", words: ["元旦"], en: "New Year's Day", kind: "fixed", m: 1, d: 1 },
  { key: "qingren", words: ["情人节"], en: "Valentine's Day", kind: "fixed", m: 2, d: 14 },
  { key: "funv", words: ["三八妇女节", "妇女节"], en: "Women's Day", kind: "fixed", m: 3, d: 8 },
  { key: "zhishu", words: ["植树节"], en: "Arbor Day", kind: "fixed", m: 3, d: 12 },
  { key: "yuren", words: ["愚人节"], en: "April Fools' Day", kind: "fixed", m: 4, d: 1 },
  { key: "qingming", words: ["清明节", "清明"], en: "Qingming Festival", kind: "qingming" },
  { key: "wuyi", words: ["五一劳动节", "劳动节", "五一"], en: "Labor Day", kind: "fixed", m: 5, d: 1 },
  { key: "muqin", words: ["母亲节"], en: "Mother's Day", kind: "nth", nth: [5, 2, 0] },
  { key: "ertong", words: ["六一儿童节", "儿童节", "六一"], en: "Children's Day", kind: "fixed", m: 6, d: 1 },
  { key: "fuqin", words: ["父亲节"], en: "Father's Day", kind: "nth", nth: [6, 3, 0] },
  { key: "jiaoshi", words: ["教师节"], en: "Teachers' Day", kind: "fixed", m: 9, d: 10 },
  { key: "guoqing", words: ["国庆节", "国庆"], en: "National Day", kind: "fixed", m: 10, d: 1 },
  { key: "wansheng", words: ["万圣节"], en: "Halloween", kind: "fixed", m: 10, d: 31 },
  { key: "ganen", words: ["感恩节"], en: "Thanksgiving", kind: "nth", nth: [11, 4, 4] },
  { key: "pingan", words: ["平安夜"], en: "Christmas Eve", kind: "fixed", m: 12, d: 24 },
  { key: "shengdan", words: ["圣诞节", "圣诞"], en: "Christmas", kind: "fixed", m: 12, d: 25 },
  { key: "fuhuo", words: ["复活节"], en: "Easter", kind: "easter" },
];

const WORD2KEY = new Map<string, string>();
for (const f of FESTS) for (const w of f.words) WORD2KEY.set(w, f.key);
const ALT = [...WORD2KEY.keys()].sort((a, b) => b.length - a.length).join("|");
/** 节日词形（可选「今年/明年」前缀，中间容「的」——「明年过年」「今年的中秋」） */
const RE_FEST = new RegExp(`(?:(今|明)年的?)?(${ALT})`);
const RE_FEST_REC = new RegExp(`每(?:个)?年的?(${ALT})`);

/** 词形匹配结果（findDate 的节日 token） */
export interface FestTok extends FestRef {
  start: number;
  end: number;
}

/** 扫描文本里的节日词形（长词优先）。只判词形，不折算日期——农历降级场景
 *  由调用方（when-parse findDate）拿 festivalDay 复核，null 则继续走后续
 *  分支，不抢占「明天」等其他 token。 */
export function matchFestival(text: string): FestTok | null {
  const m = RE_FEST.exec(text);
  if (!m) return null;
  return {
    key: WORD2KEY.get(m[2]!)!,
    explicit: m[1] === "今" ? "this" : m[1] === "明" ? "next" : undefined,
    start: m.index,
    end: m.index + m[0].length,
  };
}

/** 「每年春节」类循环表达（parseRecurring 的节日分支）——anchor 形如
 *  `fest:chunjie`，nextDueAt 按年重算（农历节日公历日期逐年漂移，不能当
 *  固定 md 处理）。 */
export function festRecurring(flat: string): { recurring: "yearly"; anchor: string; text: string } | null {
  const m = RE_FEST_REC.exec(flat);
  if (!m) return null;
  const key = WORD2KEY.get(m[1]!);
  return key ? { recurring: "yearly", anchor: `fest:${key}`, text: m[0] } : null;
}

/** 节日展示名（recurringLabel 用）：zh 取首个词形、en 取英文名。 */
export function festName(key: string, locale: Locale = currentLocale()): string {
  const f = FESTS.find((x) => x.key === key);
  return f ? (locale === "en" ? f.en : f.words[0]!) : key;
}

// ─── 农历反查（Intl chinese calendar）───
let lunarFmt: Intl.DateTimeFormat | null | undefined; // undefined = 未探测
function lunarMd(d: Date): [number, number] | null {
  try {
    if (lunarFmt === undefined) {
      const f = new Intl.DateTimeFormat("en-u-ca-chinese-nu-latn", { month: "numeric", day: "numeric" });
      if (f.resolvedOptions().calendar !== "chinese") {
        lunarFmt = null;
        return null;
      }
      lunarFmt = f;
    }
    if (!lunarFmt) return null;
    let mo: number | null = null;
    let dy: number | null = null;
    for (const p of lunarFmt.formatToParts(d)) {
      if (!/^\d+$/.test(p.value)) continue; // 闰月等非纯数字标记不认，窗口里非闰月先出现
      if (p.type === "month") mo = Number(p.value);
      else if (p.type === "day") dy = Number(p.value);
    }
    return mo != null && dy != null ? [mo, dy] : null;
  } catch {
    lunarFmt = null;
    return null;
  }
}

// ─── 天文新月（校正 ICU 农历的朔日偏移）───
// ⚠️ ICU 的 chinese calendar 在朔（新月）时刻贴近北京午夜时会算偏一天：
// 2027 年正月朔 = 2 月 6 日 23:55（北京），官方正月初一是 2/6，ICU 却给
// 2/7；2030 年反向偏一天（朔 2/3 00:07，ICU 给 2/2）。朔时刻本身用
// Meeus《Astronomical Algorithms》ch.49 算（序列项精度 ~1 分钟，远小于
// 那几个案例距午夜的 5~7 分钟余量），再按「含朔的北京日（UTC+8）= 月初
// 一」的官方口径取日。
//
// 用法：ICU 只负责「哪个月、第几天」，日期本身用天文月首重算——
// 节日日 = 校正月首 + (农历日 - 1)。ICU 算对时校正是恒等变换。

/** 第 k 个新月的 JDE（TT；k=0 ≈ 2000-01-06.76） */
function newMoonJde(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  const jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T2 - 0.00000015 * T3 + 0.00000000073 * T4;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const rad = Math.PI / 180;
  const M = (2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3) * rad;
  const Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4) * rad;
  const F = (160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4) * rad;
  const Om = (124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3) * rad;
  const main =
    -0.4072 * Math.sin(Mp) + 0.17241 * E * Math.sin(M) + 0.01608 * Math.sin(2 * Mp) + 0.01039 * Math.sin(2 * F) +
    0.00739 * E * Math.sin(Mp - M) - 0.00514 * E * Math.sin(Mp + M) + 0.00208 * E * E * Math.sin(2 * M) -
    0.00111 * Math.sin(Mp - 2 * F) - 0.00057 * Math.sin(Mp + 2 * F) + 0.00056 * E * Math.sin(2 * Mp + M) -
    0.00042 * Math.sin(3 * Mp) + 0.00042 * E * Math.sin(M + 2 * F) + 0.00038 * E * Math.sin(M - 2 * F) -
    0.00024 * E * Math.sin(2 * Mp - M) - 0.00017 * Math.sin(Om) - 0.00007 * Math.sin(Mp + 2 * M);
  // 行星摄动项
  const amp = [0.000325, 0.000165, 0.000164, 0.000126, 0.00011, 0.000062, 0.00006,
    0.000056, 0.000047, 0.000042, 0.00004, 0.000037, 0.000035, 0.000023];
  const arg = [
    299.77 + 0.107408 * k - 0.009173 * T2, 251.88 + 0.016321 * k, 251.83 + 26.651886 * k,
    349.42 + 36.412478 * k, 84.66 + 18.206239 * k, 141.74 + 53.303771 * k, 207.14 + 2.453732 * k,
    154.84 + 7.30686 * k, 34.52 + 27.261239 * k, 207.19 + 0.121824 * k, 291.34 + 1.844379 * k,
    161.72 + 24.198154 * k, 239.56 + 25.513099 * k, 331.55 + 3.592518 * k,
  ];
  let extra = 0;
  for (let i = 0; i < amp.length; i++) extra += amp[i]! * Math.sin(arg[i]! * rad);
  return jde + main + extra;
}

/** 第 k 个新月的北京日历日（本地日期构件，与节日展示同口径）。
 *  ΔT 取 70s（2000–2050 实测区间，只影响午夜前后 ~1 分钟内的极端案例）。 */
function newMoonDayBJ(k: number): Date {
  const ms = (newMoonJde(k) - 2440587.5) * 86_400_000 - 70_000 + 8 * 3_600_000;
  const d = new Date(ms);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** 2000-01-06 18:14 UTC 的新月对应 k=0 */
const NM_EPOCH_DAY = Date.UTC(2000, 0, 6, 18, 14) / 86_400_000;

/** 离 day 最近的天文新月日；偏差 >2 天（异常）原样返回，不做校正 */
function nearestNewMoonDay(day: Date): Date {
  const target = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / 86_400_000;
  const k0 = Math.round((target - NM_EPOCH_DAY) / 29.530588853);
  let best = day;
  let bestDiff = 3; // >2 天不认
  for (let i = -2; i <= 2; i++) {
    const nm = newMoonDayBJ(k0 + i);
    const diff = Math.abs(Date.UTC(nm.getFullYear(), nm.getMonth(), nm.getDate()) / 86_400_000 - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = nm;
    }
  }
  return best;
}

/** ICU 命中的农历日 → 校正后的公历日：月首按天文新月重算，节日日 = 月首 + (ld-1)。 */
function lunarFestDate(icuDay: Date, ld: number): Date {
  const start = new Date(icuDay.getFullYear(), icuDay.getMonth(), icuDay.getDate() - (ld - 1));
  const fixed = nearestNewMoonDay(start);
  return new Date(fixed.getFullYear(), fixed.getMonth(), fixed.getDate() + (ld - 1));
}

/** 农历节日公历扫描窗（festivalInYear 内用）：春节/除夕/元宵在公历
 *  1 月下旬~2 月中旬（窗口含上一年 12 月防 1 月下旬错配），其余按漂移
 *  范围 ±3 周收紧——窗口收得越紧，calendar 回落 gregory 时的假阳性越无门。 */
function lunarWindow(key: string, year: number): [Date, Date] {
  switch (key) {
    case "chunjie":
      return [new Date(year - 1, 11, 1), new Date(year, 2, 1)];
    case "duanwu":
      return [new Date(year, 4, 1), new Date(year, 6, 15)];
    case "qixi":
      return [new Date(year, 6, 15), new Date(year, 8, 1)];
    case "zhongqiu":
      return [new Date(year, 7, 15), new Date(year, 9, 15)];
    default:
      return [new Date(year, 8, 15), new Date(year, 10, 15)]; // 重阳
  }
}

// ─── 纯计算节日 ───
/** 清明：寿星公式（2000-2099）——[Y*0.2422+4.81]-[Y/4]，Y=年份后两位 */
function qingmingDay(year: number): Date | null {
  const y = year % 100;
  if (year < 2000 || year > 2099) return null;
  const d = Math.floor(y * 0.2422 + 4.81) - Math.floor(y / 4);
  return d >= 4 && d <= 6 ? new Date(year, 3, d) : null;
}

/** 复活节：Meeus/Butcher 算法（Gregorian） */
function easterDay(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** 月内第 N 个周 X（母亲节/父亲节/感恩节） */
function nthWeekday(year: number, m: number, nth: number, wd: number): Date {
  const first = new Date(year, m - 1, 1);
  const d = new Date(year, m - 1, 1 + ((wd - first.getDay() + 7) % 7) + (nth - 1) * 7);
  return d;
}

/** festDayInYear 缓存（key:year → 0 点 ms；0 = 算不出/不支持）——quick 每
 *  次输入都过 matchWhen，lunar 反查一次 ~90 天 formatToParts，缓存后 O(1)。 */
const cache = new Map<string, number>();

/** 某公历年份内该节日的日期（0 点）。每个公历年只有一个春节/一个中秋，
 *  农历年与公历年在此口径下对齐；算不出（农历降级/年份越界）返回 null。 */
export function festivalInYear(key: string, year: number): Date | null {
  const ck = `${key}:${year}`;
  const hit = cache.get(ck);
  if (hit !== undefined) return hit ? new Date(hit) : null;
  let out: Date | null = null;
  const f = FESTS.find((x) => x.key === key);
  if (f) {
    if (f.kind === "fixed") out = new Date(year, f.m! - 1, f.d!);
    else if (f.kind === "nth") out = nthWeekday(year, f.nth![0], f.nth![1], f.nth![2]);
    else if (f.kind === "qingming") out = qingmingDay(year);
    else if (f.kind === "easter") out = easterDay(year);
    else if (f.kind === "derive") {
      const base = festivalInYear(f.from!, year);
      if (base) out = new Date(base.getFullYear(), base.getMonth(), base.getDate() + f.offsetDays!);
    } else {
      // lunar：窗口扫第一个农历 lm/ld 匹配日（ICU 只供「哪个月第几天」），
      // 日期本身用天文月首校正重算
      const [a, b] = lunarWindow(key, year);
      for (let i = 0; ; i++) {
        const day = new Date(a.getFullYear(), a.getMonth(), a.getDate() + i);
        if (day.getTime() > b.getTime()) break;
        const p = lunarMd(day);
        if (p && p[0] === f.lm && p[1] === f.ld) {
          out = lunarFestDate(day, f.ld);
          break;
        }
      }
    }
  }
  cache.set(ck, out ? out.getTime() : 0);
  return out;
}

/** 节日 → 具体日期（when-parse findDate 折算入口）：无前缀 = 最近的将来
 *  那个（当天 23:59 前算未过，对齐 matchWhen 无年月日规则）；「今年」已过
 *  也照存、「明年」恒 now+1 年（显式指名道姓语义）。 */
export function festivalDay(key: string, now: Date, explicit?: "this" | "next"): Date | null {
  if (explicit === "this") return festivalInYear(key, now.getFullYear());
  if (explicit === "next") return festivalInYear(key, now.getFullYear() + 1);
  const cur = festivalInYear(key, now.getFullYear());
  if (!cur) return null;
  return cur.getTime() + 86_399_000 >= now.getTime() ? cur : festivalInYear(key, now.getFullYear() + 1);
}
