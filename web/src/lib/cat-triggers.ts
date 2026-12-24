/**
 * 快录触发词配置单点（2026-10-29 collector_90311304 用户需求三条）：
 * ① `？`/`?` 与疑问触发词**组合**触发疑问归类（2026-10-30 collector_71aa62b0
 *    用户定案「中文问号不要触发疑问分类，是中文问号加疑问组合在一起才触发」：
 *    裸问号不触发——`？疑问 内容` 才是疑问意图表达，`？ 内容` 是普通文本；
 *    问号+紧贴触发词不限位置，句尾 `内容？疑问` 同权）；
 * ② 内置中英双语触发词：系统分类（疑问/提醒/链接/探索/待办）经 `/question`、
 *    `/remind`、`/todo` 等即可直达——**不依赖词表模糊匹配**（英文环境适配；
 *    中文自映射词「疑问→疑问」等顺带根治「词表没收录则 token 退化」的脆弱点）；
 * ③ 触发词在设置中可见、可实时调整：云端偏好 `catTriggers`（useSetting 写
 *    镜像 `collector:setting:catTriggers`），纯函数每次调用直读镜像 = 改完即
 *    生效（同 voiceHotwords/autoSpacing 模式，跨端经 WS/storage 广播跟随）。
 * 词表语义：**给出即整体替换该分类的内置词表**（删词 = 编辑列表，恢复默认 =
 * 删键）；同词多分类冲突按分类值字典序先者（确定性，装饰/保存零漂移）。
 * ⚠️ 环状 import：quick-parse ↔ cat-triggers、todo-token ↔ cat-triggers——
 * 两侧都只在函数体内互调（模块初始化期零访问），ESM 安全；勿在模块顶层
 * 引用对方绑定。
 */
import { maskInlineCode, maskQuoted } from "./text-mask";
import {
  EXPLORE_CAT,
  LINK_CAT,
  QUESTION_CAT,
  REMIND_CAT,
  SCHEDULE_CAT,
  TODO_CAT,
} from "./cats";
import { ANY_CAT_TOKEN, CAT_EDGE_PAREN_SRC, CAT_EDGE_SRC, matchCat, normCat } from "./quick-parse";
import { maskTodoTokens } from "./todo-token";

/** 云端设置行 catTriggers 的值形态（全部可缺省——缺省 = 内置词表/默认开）。 */
export interface CatTriggersConf {
  /** `？`/`?`+疑问触发词组合触发疑问（默认 true；false = 关闭该触发；
   *  2026-10-30 collector_71aa62b0 定案：裸问号不触发，必须问号+紧贴触发词）。 */
  qmark?: boolean;
  /** 分类值 → 触发词列表（给出即替换内置；恢复默认 = 删键）。 */
  words?: Record<string, string[]>;
  /** `/疑问 联网` 的联网参数词（给出即替换内置；**首个为规范词**——批量导入
   *  段编辑回写 `+疑问 联网` 用的就是它）。 */
  askWords?: string[];
  /** `/探索 现在` 的立即探索参数词（2026-11-02 collector_269f99a5 用户需求
   *  「`、探索 现在/立即/马上` 也要能打开开关」——给出即替换内置）。 */
  exploreWords?: string[];
  /** 自动归类词（2026-11-04 collector_3d4d59f8「"探一下" 自动归为探索，可在
   *  设置中设置触发分类关键词」）：分类值 → 裸词列表——正文出现该词（行首/
   *  空白后，引号/code/fence 内不认）即归入该分类并剥除，无需 `/` 触发符；
   *  给出即替换内置（**空数组 = 显式停用该分类**，删键 = 回内置）。 */
  autoWords?: Record<string, string[]>;
}

/** 内置触发词（2026-10-29 collector_90311304：中英双语，英文环境可直敲）。 */
export const DEFAULT_TRIGGER_WORDS: Record<string, string[]> = {
  [QUESTION_CAT]: ["疑问", "question", "questions", "ask", "q"],
  [REMIND_CAT]: ["提醒", "remind", "reminder", "reminders"],
  [LINK_CAT]: ["链接", "link", "links"],
  [EXPLORE_CAT]: ["探索", "explore"],
  [TODO_CAT]: ["待办", "todo", "todos", "task", "tasks", "to-dos"],
  // `/loop` 循环指令（2026-11-12 collector_f2b265a9「新增 /loop 循环指令，触发
  // Agent 定时/循环任务」）：与 `/定时` 同归 SCHEDULE_CAT——显式触发登记链路
  //（归类 → scheduleFieldsFor explicit 口径），词形是用户语义偏好（loop 强调
  // 循环），行为完全同源；中文对词「循环」顺带支持（中英双语惯例同其他行）
  [SCHEDULE_CAT]: ["定时", "loop", "循环", "schedule", "cron"],
};

/** 内置联网参数词（`/疑问 联网` / `？疑问 联网` / `/question search`）。 */
export const DEFAULT_ASK_WORDS = ["联网", "search", "online"];

/** 内置立即探索参数词（`/探索 现在` / `、探索 马上` / `/explore now`——
 *  2026-11-02 collector_269f99a5：token 后紧跟参数词 = 自动拨开「立即探索」
 *  开关，保存即写 explore.status=requested 派发）。 */
export const DEFAULT_EXPLORE_WORDS = ["现在", "立即", "马上", "now"];

/** 内置自动归类词（2026-11-04 collector_3d4d59f8）：裸词无触发符，误伤面
 *  比 `/token` 大，默认只给探索两个口语词；其余分类设置里自行加。
 *  （2026-11-09 collector_16f8360e：「探一探」同权——出现即高亮 + 归探索。） */
export const DEFAULT_AUTO_WORDS: Record<string, string[]> = {
  [EXPLORE_CAT]: ["探一下", "探一探"],
};

/** 自动归类词设置面板的行序（真实分类——待办是标记不是分类不参与；定时/
 *  循环也不入自动归类词：裸词误伤面大且调度语义重，显式 `/定时` `/loop`
 *  触发词足够——2026-11-12 TRIGGER_CATS 加 SCHEDULE_CAT 后两表口径分叉）。 */
export const AUTO_TRIGGER_CATS = [QUESTION_CAT, REMIND_CAT, LINK_CAT, EXPLORE_CAT];

/** 设置面板的行序（系统分类固定清单）。SCHEDULE_CAT 2026-11-12 起入列
 *  （collector_f2b265a9 `/loop` 指令落地顺带补齐：定时/循环触发词（定时/loop/
 *  循环/schedule/cron）此前不在面板可见可调——cat-triggers ③号设计目标「触发
 *  词在设置中可见、可实时调整」的漏网行；systemCatLabel 已有现成 i18n 键）。 */
export const TRIGGER_CATS = [QUESTION_CAT, REMIND_CAT, LINK_CAT, EXPLORE_CAT, TODO_CAT, SCHEDULE_CAT];

/** 触发词/参数词的形状清理（读侧统一，坏值当没有——宁可不触发不误触发）。 */
function cleanWords(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out = [
    ...new Set(
      v
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length <= 24)
    ),
  ].slice(0, 8);
  return out.length ? out : null;
}

/** 自动归类词清理（读侧统一）：**空数组 = 显式停用**（区别于 cleanWords 的
 *  「空 = 未设置」——内置默认词表每分类常只有一个词，删空必须是停用而非
 *  回默认弹回；坏值仍当没有）。 */
function cleanAutoWords(v: unknown): string[] | null {
  return Array.isArray(v) ? (cleanWords(v) ?? []) : null;
}

function readConf(): CatTriggersConf {
  try {
    const raw = localStorage.getItem("collector:setting:catTriggers");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as CatTriggersConf) : {};
  } catch {
    return {};
  }
}

/** 派生配置（按 JSON 快照记忆化——逐键/正则每次重编太浪费，配置变化才重建）。 */
interface Derived {
  qmark: boolean;
  /** 触发词（小写）→ 分类值（**不含待办**——待办词走 todo 词表，见 todoTriggerWords）。 */
  aliases: Map<string, string>;
  /** 各分类生效词表（设置面板展示用，含待办）。 */
  words: Record<string, string[]>;
  askWords: string[];
  exploreWords: string[];
  /** 各分类生效的自动归类词（设置面板展示用）。 */
  autoWords: Record<string, string[]>;
  /** 裸词（小写）→ 分类值；全部词空时 autoRe 为 null（快路径）。 */
  autoCat: Map<string, string>;
  autoRe: RegExp | null;
}
let dKey = "";
let dCache: Derived | null = null;
function derived(): Derived {
  const conf = readConf();
  const key = JSON.stringify(conf);
  if (dCache && dKey === key) return dCache;
  const words: Record<string, string[]> = {};
  const aliases = new Map<string, string>();
  // 同词多分类：按分类值字典序先者（确定性）
  for (const cat of Object.keys(DEFAULT_TRIGGER_WORDS).sort()) {
    const list = cleanWords(conf.words?.[cat]) ?? DEFAULT_TRIGGER_WORDS[cat]!;
    words[cat] = list;
    if (cat !== TODO_CAT) for (const w of list) aliases.set(w, cat);
  }
  const out: Derived = {
    qmark: conf.qmark !== false,
    aliases,
    words,
    askWords: cleanWords(conf.askWords) ?? DEFAULT_ASK_WORDS,
    exploreWords: cleanWords(conf.exploreWords) ?? DEFAULT_EXPLORE_WORDS,
    ...deriveAuto(conf),
  };
  dCache = out;
  dKey = key;
  return out;
}

/** 自动归类词派生（derived 内步）：生效词表（内置 ∪ 自定义键，自定义给出
 *  即替换、空数组停用）+ 词→分类映射 + 联合正则（长词在前防短词遮蔽；i 旗
 *  做大小写不敏感——词表存的是小写规范形）。同词多分类按分类值字典序先者
 *  （与 aliases 同一确定性口径）。 */
function deriveAuto(conf: CatTriggersConf): Pick<Derived, "autoWords" | "autoCat" | "autoRe"> {
  const autoWords: Record<string, string[]> = {};
  const autoCat = new Map<string, string>();
  const keys = [
    ...new Set([...Object.keys(DEFAULT_AUTO_WORDS), ...Object.keys(conf.autoWords ?? {})]),
  ].sort();
  for (const cat of keys) {
    const list = cleanAutoWords(conf.autoWords?.[cat]) ?? DEFAULT_AUTO_WORDS[cat] ?? [];
    autoWords[cat] = list;
    for (const w of list) if (!autoCat.has(w)) autoCat.set(w, cat);
  }
  const all = [...autoCat.keys()];
  return {
    autoWords,
    autoCat,
    autoRe: all.length ? new RegExp(`(?<=^|\\s)(${alt(all)})`, "gi") : null,
  };
}

/** 掩蔽行上扫自动归类词命中（升序；装饰层 scanCatTokens 与剥除
 *  stripAutoWords 共用内核——两层零漂移）。index/len 按等长掩蔽对位原文；
 *  词前置边界 = 行首/空白（`我去看探一下` 中段贴合不算，防误伤）。 */
export function scanAutoWordHits(
  line: string,
  skip?: Set<string>
): { word: string; cat: string; index: number; len: number }[] {
  const d = derived();
  if (!d.autoRe) return [];
  const out: { word: string; cat: string; index: number; len: number }[] = [];
  for (const m of line.matchAll(d.autoRe)) {
    const w = m[0]!.toLowerCase();
    const cat = d.autoCat.get(w);
    if (cat && !skip?.has(w)) out.push({ word: w, cat, index: m.index!, len: m[0]!.length });
  }
  return out;
}

/** 剥除全部自动归类词命中，并返回首个命中（文档序）的分类与原文偏移
 *  （保存路径——词是意图标记不是内容，全剥与 `/分类` token 全剥同口径；
 *  分类落点经 competeCategory 与 ？ 标记/token 按文档序竞争）。fence 行
 *  整行跳过、引号/行内 code/待办 token 掩蔽内不认（等长对位剥原文）；
 *  剥完只剩空白的行整行丢弃（同 stripCatTokens）；每处只多收一个相邻空白
 *  防双空格。⚠️ 只在传了词表的路径调（parseInput 的 catSet 门内）——纯
 *  内容整理路径（voice-fix）不剥：裸词无触发符，没有归类收益时不丢字。 */
export function stripAutoWords(
  text: string,
  skip?: Set<string>
): { text: string; cat: string | null; at: number } {
  if (!derived().autoRe) return { text, cat: null, at: -1 };
  let fence = false;
  let off = 0;
  let cat: string | null = null;
  let at = -1;
  const out: string[] = [];
  for (const ln of text.split("\n")) {
    const lineOff = off;
    off += ln.length + 1;
    if (/^\s*(?:```|~~~)/.test(ln)) {
      fence = !fence;
      out.push(ln);
      continue;
    }
    if (fence) {
      out.push(ln);
      continue;
    }
    const hits = scanAutoWordHits(maskTodoTokens(maskInlineCode(maskQuoted(ln))), skip);
    if (!hits.length) {
      out.push(ln);
      continue;
    }
    if (at < 0) {
      at = lineOff + hits[0]!.index;
      cat = hits[0]!.cat;
    }
    let s = ln;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i]!;
      // 只剥词 + 尾随一个空白（同 ？标记/token 剥除惯例——**不吃前置空白**：
      // `# 探一下标题` 吃前置会把 heading 黏成 `#标题`，破坏标题行检测）
      const b = h.index + h.len + (s[h.index + h.len] === " " ? 1 : 0);
      s = s.slice(0, h.index) + s.slice(b);
    }
    if (!s.trim()) continue;
    out.push(s);
  }
  return { text: out.join("\n"), cat, at };
}

/** 分类落点三源竞争（文档序，parseInput 单点消费）：？标记 / 自动归类词 /
 *  `/分类` token 首个生效 token——按原文偏移先到先得，同位 ？ 胜（它本就是
 *  行首标记，既有 `qm.at <= first.at` 口径不变）；bare/token 偏移不同位无
 *  平局。qmarkAt 传 -1 = ？ 标记未触发或词表未传（纯内容路径不落分类）。 */
export function competeCategory(
  qmarkAt: number,
  bareAt: number,
  bareCat: string | null,
  first: { at: number; cat: string } | undefined
): string | null {
  let cat: string | null = null;
  let at = Infinity;
  if (qmarkAt >= 0) {
    cat = QUESTION_CAT;
    at = qmarkAt;
  }
  if (bareCat && bareAt >= 0 && bareAt < at) {
    cat = bareCat;
    at = bareAt;
  }
  if (first && first.at < at) cat = first.cat;
  return cat;
}

/** `？` 前缀触发是否开启（设置可关）。 */
export const qmarkEnabled = (): boolean => derived().qmark;
/** 触发词别名精确命中（小写）——分类解析的**第一优先级**（先于词表模糊匹配：
 * 别名是显式捷径，`/q` 恒定到疑问，不被词表近似名抢走；词表模糊仍是兜底）。 */
export const aliasTarget = (name: string): string | null =>
  derived().aliases.get(name.trim().toLowerCase()) ?? null;
/** 别名**前缀**候选（2026-10-29 collector_c3f18102 联想条用）：敲到一半的
 * 英文触发词（`/rem` → remind → 提醒）给出补全方向——保存落点仍只认
 * aliasTarget 精确（前缀态先点补全再生效，装饰层同口径不上色）。 */
export function aliasMatches(prefix: string): { word: string; cat: string }[] {
  const p = prefix.trim().toLowerCase();
  if (!p) return [];
  const out: { word: string; cat: string }[] = [];
  for (const cat of Object.keys(DEFAULT_TRIGGER_WORDS).sort()) {
    if (cat === TODO_CAT) continue; // 待办词族走联想的专门分支（todo 虚拟项）
    for (const w of triggerWordsOf(cat)) {
      if (w.startsWith(p) && w !== p) out.push({ word: w, cat });
    }
  }
  return out;
}
/** 分类解析单点（quick-parse 的 collectCats/stripCatTokens/applyAskSearchWord
 *  与装饰层 scanCatTokens 共用）：别名精确 > 词表模糊（matchCat）。 */
export const resolveCatName = (name: string, cats: Set<string>): string | null =>
  aliasTarget(name) ?? matchCat(name, cats);
/** 各分类生效触发词（设置面板展示）。 */
export const triggerWordsOf = (cat: string): string[] => derived().words[cat] ?? [];
/** 联网参数词（动态）。 */
export const askSearchWords = (): string[] => derived().askWords;
/** 规范联网词（批量导入段回写 `+疑问 联网` 用首个）。 */
export const canonicalAskWord = (): string => askSearchWords()[0] ?? "联网";
/** 立即探索参数词（动态）。 */
export const exploreNowWords = (): string[] => derived().exploreWords;

/** 待办触发词（`/待办` 固定词族的动态词表——含英文 todo/task 等）。 */
export const todoTriggerWords = (): string[] => derived().words[TODO_CAT] ?? [TODO_CAT];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alt = (words: string[]) =>
  [...words].sort((a, b) => b.length - a.length).map(esc).join("|");

/** 触发符 token 正则工厂（待办/今日两族共用模板，词表参数化零漂移；todo-
 *  token 的 TODO_TOKEN_RE 动态版）。⚠️ 只用 matchAll/replace(g)——别
 *  test()，会推进共享 lastIndex。前置边界与 CAT_TOKEN 同源 CAT_EDGE_SRC
 * （2026-11-06 collector_a3d6fae8「句尾顿号无空格也触发分类」——`……。、待办`
 *  的顿号前是句号，行首/空白断言够不着）。触发符族 2026-11-20 起为 [/／、]
 *  ——`》` 退役（collector_96d69c12 定案「`》` 只触发公共项目归属」，与
 *  CAT_TOKEN 同批；`》待办` 若桶名真叫「待办」走推送语义，未命中即普通文本）。 */
const catTokenRe = (words: () => string[]): RegExp =>
  new RegExp(
    // 前置边界按触发符分支（2026-12-15 collector_b96fb35b）：斜杠 [/／] 吃
    // 闭括号边界（CAT_EDGE_PAREN_SRC 超集——`![](url)/待办` 紧贴形态），
    // 顿号 `、` 维持原边界（`）、甲` 枚举行文不误伤），与 CAT_TOKEN 同批。
    `(?:(?<=${CAT_EDGE_PAREN_SRC}|^)[/／]|(?<=${CAT_EDGE_SRC}|^)、)(?:${alt(words())})(?=\\s|$|[，,。；;])`,
    "g"
  );
/** 待办 token 正则（词表 = todoTriggerWords）。 */
export const todoTokenRe = (): RegExp => catTokenRe(todoTriggerWords);

/** `/今日` 固定词族（2026-11-21 collector_019f9b06 用户需求「输入 /今日 触发
 *  待办归类，但归属于今日（待办），会自动出现在全局悬浮待办中」）：今日
 *  待办 token——语义 = setTodayExec（todo:true + todayAt 标记时刻），比
 *  `/待办` 多一层「今日执行」归属（待办视图今日分组 + 悬浮待办可见）。词表
 *  **内置固定**（今日/today，不进设置面板——「今日」不是分类，DEFAULT_
 *  TRIGGER_WORDS 的 aliases 门同待办：今日词不进 aliases，`/今日` 永不被
 *  词表近似名抢走）。 */
export const todayTriggerWords = (): string[] => ["今日", "today"];

/** 今日 token 正则（词表 = todayTriggerWords，与待办同模板）。 */
export const todayTokenRe = (): RegExp => catTokenRe(todayTriggerWords);

/** token 后是否紧跟联网参数词（装饰层 CatTok.askSearch 与保存层共用判定，
 * 两层零漂移；原 askSearchArgOf 的词表动态版）。 */
export const askSearchArgOf = (after: string): boolean =>
  new RegExp(`^\\s+(${alt(askSearchWords())})(?=\\s|$|[，,。])`).test(after);

/** token 后是否紧跟立即探索参数词（装饰层 CatTok.exploreNow 与保存层共用
 * 判定，与 askSearchArgOf 同口径——2026-11-02 collector_269f99a5）。 */
export const exploreNowArgOf = (after: string): boolean =>
  new RegExp(`^\\s+(${alt(exploreNowWords())})(?=\\s|$|[，,。])`).test(after);

/** 剥除联网/立即探索参数词并检测其存在的**共用内核**（applyAskSearchWord
 * 原逻辑泛化——目标分类与词表参数化，两域零漂移；2026-11-02 collector_269f99a5
 * 探索版接入）。只看**首个生效**分类 token（位置序）：落点=targetCat 且后随
 * 参数词 → 剥词 + hit:true；首个 token 是其他分类或无 token → 原样 false。
 * cats 为 null（编辑路径无词表）时 token 本就不生效，参数词原样保留。 */
function applyCatArgWord(
  text: string,
  cats: Set<string> | null,
  skip: Set<string> | undefined,
  targetCat: string,
  words: () => string[]
): { text: string; hit: boolean } {
  if (!cats) return { text, hit: false };
  let fence = false;
  let done = false; // 首个生效 token 已见——参数只挂它，后文不再看
  let hit = false;
  const out: string[] = [];
  for (const ln of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(ln)) {
      fence = !fence;
      out.push(ln);
      continue;
    }
    if (fence || done) {
      out.push(ln);
      continue;
    }
    // 等长掩蔽（引号/行内 code/待办 token）——偏移对位原文，掩蔽区里的
    // 参数词天然不认；`/待办` 不算「首个生效分类 token」（todo 掩蔽跳过）
    const masked = maskTodoTokens(maskInlineCode(maskQuoted(ln)));
    // 首个生效 token：生效判定与 stripCatTokens 回调同规则（+声明非空即认、
    // /形态须别名/词表命中，skip 排除）；matchAll 单趟即 cat/new 合并位置序
    const m = [...masked.matchAll(ANY_CAT_TOKEN)].find((mm) => {
      const name = normCat(mm[0]);
      return (
        !skip?.has(name) &&
        (mm[0].startsWith("+") ? !!name : resolveCatName(name, cats) != null)
      );
    });
    if (!m || m.index == null) {
      out.push(ln);
      continue;
    }
    done = true;
    const name = normCat(m[0]);
    const landed = m[0].startsWith("+") ? (resolveCatName(name, cats) ?? name) : resolveCatName(name, cats)!;
    const arg = masked
      .slice(m.index + m[0].length)
      .match(new RegExp(`^\\s+(${alt(words())})(?=\\s|$|[，,。])`));
    if (landed !== targetCat || !arg) {
      out.push(ln);
      continue;
    }
    hit = true;
    // 剥「参数词 + 尾随一个空白」（词在行尾则只剥词）：token 自身的剥除仍归
    // stripCatTokens（保存路径同事务只剥一次），这里不碰 token——中段残留
    // 空白与既有 token 剥除行为一致（不额外收缩）
    const wordFrom = m.index + m[0].length + arg[0].length - arg[1]!.length;
    const wordEnd = wordFrom + arg[1]!.length;
    out.push(ln.slice(0, wordFrom) + ln.slice(wordEnd).replace(/^ /, ""));
  }
  return { text: out.join("\n"), hit };
}

/** 剥除联网参数词并检测其存在（parseInput 的最前道——先剥再提取，词不进
 * 标题/标签/正文/token 提取；2026-10-27 collector_73102211 原版自 quick-parse
 * 搬入——联网参数词属触发词配置域，词表动态化随本文件）。语义见上方共用内核
 * applyCatArgWord 注释。 */
export function applyAskSearchWord(
  text: string,
  cats: Set<string> | null,
  skip?: Set<string>
): { text: string; askSearch: boolean } {
  const r = applyCatArgWord(text, cats, skip, QUESTION_CAT, askSearchWords);
  return { text: r.text, askSearch: r.hit };
}

/** 剥除立即探索参数词并检测其存在（`/探索 现在`——2026-11-02 collector_269f99a5：
 * 词触发 = 保存即写 explore.status=requested 派发；与联网参数词同机制，
 * 目标分类换成「探索」）。 */
export function applyExploreNowWord(
  text: string,
  cats: Set<string> | null,
  skip?: Set<string>
): { text: string; exploreNow: boolean } {
  const r = applyCatArgWord(text, cats, skip, EXPLORE_CAT, exploreNowWords);
  return { text: r.text, exploreNow: r.hit };
}

/** `？`/`?`+疑问触发词**组合**触发疑问（2026-10-29 collector_90311304 用户
 * 需求「直接在中文问号后边输入疑问触发归类」→ 2026-10-30 collector_71aa62b0
 * 用户定案收口「中文问号不要触发疑问分类，是中文问号加疑问组合在一起才
 * 触发」）：问号后**紧贴**疑问触发词（疑问/question/q…，triggerWordsOf(疑问)
 * 动态词表）时整段 `？疑问` 是完整触发短语——词与问号一体高亮、一并剥除，
 * 不残留在正文（`？疑问 天为什么是蓝的` 的 body 是「天为什么是蓝的」，与
 * `/疑问` 完全同形）；词后可跟联网参数词（`？疑问 联网 x`）。
 * **裸问号（`？ 内容`）不触发不剥除**——本条定案把 2026-10-29 首版的
 * 「行首/空白后裸问号即标记」撤回；`？ 疑问`（隔空白）同为普通文本（紧贴
 * 才算组合）。**组合不限位置**（2026-10-30 collector_2a023fe4「tRPC 批量
 * 调用？疑问」三报实锤——句尾后缀用法与前缀同权，问号后紧贴触发词本身
 * 就是意图表达）；首个命中者胜（文档序）。
 * 误伤防线：引号/行内 code 掩蔽 + fence 跳过（掩蔽区里的问号是引用/代码
 * 语义不触发）。
 * at = 问号在**原文**中的偏移（与 `/分类` token 的位置序竞争——文档序在前
 * 者胜分类，`？疑问 x /工作` 归疑问、`/工作 ？疑问 x` 归工作，装饰层同口径）。
 * skip 含 QMARK_KEY（点击高亮取消）= 退化为普通文本标点：不触发、不剥除。 */
export const QMARK_KEY = "？";
/** 全部问号候选（组合形态唯一入口——collector_71aa62b0 起裸问号无边界
 *  版正则，问号只有紧跟触发词才成为 token）。 */
const QMARK_ANY_RE = /[？?]/g;
/** 问号后紧贴的疑问触发词长度（0 = 裸问号，不触发）——保存剥除与装饰层
 * span/联网参数判定共用（quick-extensions 同口径，两层零漂移）。 */
export const qmarkAliasLen = (after: string): number => {
  // ⚠️ 问号组合只认**中文触发词**（2026-11-14 collector_9299e0e0 用户实锤
  // 「问号后边我随便输入一个什么（中文输入法还没确定候选）就触发疑问归类」）：
  // 内置词表里 `q`/`ask` 这类拉丁别名在**拼音组合期**天然命中（打「q…」开
  // 头的中文词，首字母就是 q，未确定候选时正文里就是拉丁串），于是随手打字
  // 就误归疑问。收窄为含 CJK 的词（疑问）——要求「问号后打出『疑问』两个
  // 字」才成为触发短语；`/q`、`/question` 这类显式斜杠别名不受影响。
  const words = triggerWordsOf(QUESTION_CAT).filter((w) => /[\u4e00-\u9fff]/.test(w));
  if (!words.length) return 0;
  const m = after
    .toLowerCase()
    .match(new RegExp(`^(${alt(words)})(?=\\s|$|[，,。])`));
  return m?.[0].length ?? 0;
};
export function stripQmarkToken(
  text: string,
  skip?: Set<string>
): { text: string; question: boolean; askSearch: boolean; at: number } {
  if (skip?.has(QMARK_KEY) || !qmarkEnabled())
    return { text, question: false, askSearch: false, at: -1 };
  let fence = false;
  let off = 0; // 行首在全文的绝对偏移
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]!;
    const lineOff = off;
    off += ln.length + 1;
    if (/^\s*(?:```|~~~)/.test(ln)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    // 等长掩蔽（引号/行内 code）——掩蔽区里的问号是引用/代码语义不触发
    const masked = maskInlineCode(maskQuoted(ln));
    // 问号候选按文档序扫描，**只认组合形态**（问号后紧贴疑问触发词，
    // collector_71aa62b0 定案）：不限位置——句尾后缀「内容？疑问」与前缀
    // 「？疑问 内容」同权触发；裸问号（`？ 内容`/句尾标点）一律不触发。
    // 首个命中者胜（文档序）
    let m: RegExpMatchArray | null = null;
    let wlen = 0;
    for (const c of masked.matchAll(QMARK_ANY_RE)) {
      const wl = qmarkAliasLen(masked.slice(c.index! + 1));
      if (wl > 0) {
        m = c;
        wlen = wl;
        break;
      }
    }
    if (!m || m.index == null) continue;
    // 标记（或短语）后随联网参数词：可选空白 + 词 + 词边界（「？联网功能
    // 怎么开」是正文不剥，同 ASK_SEARCH_ARG 口径）
    const arg = masked
      .slice(m.index + 1 + wlen)
      .match(new RegExp(`^[ \\t]*(${alt(askSearchWords())})(?=\\s|$|[，,。])`));
    const cutEnd = m.index + 1 + wlen + (arg?.[0].length ?? 0);
    const stripped = (ln.slice(0, m.index) + ln.slice(cutEnd).replace(/^ /, "")).trimEnd();
    if (!stripped.trim()) lines.splice(i, 1); // 剥完只剩空白的行整行丢弃（同 stripCatTokens）
    else if (m.index === 0) lines[i] = stripped.replace(/^\s+/, "");
    else lines[i] = stripped;
    return {
      text: lines.join("\n"),
      question: true,
      askSearch: !!arg,
      at: lineOff + m.index,
    };
  }
  return { text, question: false, askSearch: false, at: -1 };
}

/** 问号标记后是否跟联网参数词（装饰层 CatTok.askSearch 的问号形态判定，
 * 与 stripQmarkToken 同口径）。 */
export const qmarkArgOf = (after: string): boolean =>
  new RegExp(`^[ \\t]*(${alt(askSearchWords())})(?=\\s|$|[，,。])`).test(after);

/** 全部问号正则（装饰层组合扫描用，2026-10-30 collector_2a023fe4 短语
 *  补扫起 + collector_71aa62b0 合并为唯一入口——问号只有紧跟触发词才上色；
 *  只在 qmarkEnabled 时给真则）。 */
export const qmarkAnyRe = (): RegExp => (qmarkEnabled() ? QMARK_ANY_RE : /$^/g);
