/**
 * 快录输入解析（纯函数，零 TipTap 依赖）——quick-capture（桌面 quick 窗）与
 * quick-sheet（Android BottomSheet）共用。独立成文件是为了让两个重 TipTap 的
 * 组件走 lazy chunk 时，主 bundle 与它们之间不因这个纯函数产生静态依赖边。
 */
import { autoSpacing, autoSpacingEnabled } from "./auto-spacing";
import { stripKeyTokens } from "./card-secret";
import { REMIND_CAT, remindAutoCatEnabled, splitCatDisplay } from "./cats";
import { applyAskSearchWord, applyExploreNowWord, competeCategory, resolveCatName, stripQmarkToken } from "./cat-triggers";
import { stripAutoWords } from "./cat-triggers";
import { readLocalProjectNames } from "./local-projects";
import { stripDeferCommand } from "./quick-defer";
import { stripDelayTokens } from "./delay-token";
import { stripLoopCommand } from "./loop-command";
import { stripProjectPush } from "./project-push";
import { maskInlineCode, maskQuoted } from "./text-mask";
import { maskTodoTokens, stripTodoTokens } from "./todo-token";

/** 标签 token：`#` 必须在行首/空白后（2026-09-27 用户实锤：URL hash 片段
 *  `https://x.com/#/dashboard` 里的 `#` 前是普通字符，不能当标签——前置
 *  断言排除；与 quick-capture 装饰层 TAG_SCAN 同口径）。 */
export const TAG_TOKEN = /(?<=^|\s)#[^\s#，,]+/g;

// 掩蔽纯函数（引号 / URL / 行内 code）拆到 ./text-mask（2026-10-27 行数守卫）；
// re-export 保持既有调用方 import 路径不变。
export { QUOTE_CLOSE_OF, quoteOpensAt, quoteClosesAt, maskQuoted, maskUrls, maskInlineCode } from "./text-mask";

/** fence 块剥除（块级：围栏整段连同标记替换成换行，2026-11-14 从 cards.ts
 *  挪此共用——card-link.ts 的 firstUrl 与 cards.ts 的 firstPath/secretKeyOf
 *  同口径扫 fence 外文本）。与 stripFenceLines（行级剔除）语义等价。 */
export const stripFences = (body: string): string =>
  normalizeFences(body).replace(
    /(^|\n)[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*(?:```|~~~)[^\n]*|$)/g,
    "\n"
  );

/** fence 行剔除（行级翻转检测，未闭合围栏开到文末也剔除）——标签提取与
 *  摘要共用（cards.ts 原实现挪此复用）。 */
export const stripFenceLines = (s: string): string => {
  let fenceOn = false;
  const lines: string[] = [];
  for (const ln of s.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(ln)) {
      fenceOn = !fenceOn;
      continue;
    }
    if (fenceOn) continue;
    lines.push(ln);
  }
  return lines.join("\n");
};

/** fence 行转义归一（2026-10-04，cards.ts 挪此共用——quick 历史召回也要）：
 *  ```lang 没被编辑器转成代码块节点时（Enter 拦截曾吞掉 tiptap input rules
 *  的转换，修复前的存量数据），反引号留在段落文本里被 tiptap-markdown 序列
 *  化成 \`\`\`——读取出口先把行首 fence 标记的反斜杠剥掉，下游 fence 正则
 *  统一按裸形态匹配。纯读取侧，不改存储。 */
export const normalizeFences = (body: string): string =>
  body.replace(/(^|\n)([ \t]*)((?:\\`){3}|(?:\\~){3})/g, "$1$2```");

/** 标签提取（保存路径统一口径，2026-10-12 抽出）：fence 代码块内与成对
 *  引号内的 `#token` 不算本条目标签——代码块里的 `#!/bin/bash`、`#include`
 *  是代码语义不是标签；引号内是引用原文的标签（引用别条记录时其标签跟着
 *  进来，成了与本条目不相关的标签）。装饰层（quick-extensions TAG_SCAN）
 *  同口径。 */
export function extractTags(text: string): string[] {
  const scan = maskQuoted(stripFenceLines(text));
  return [
    ...new Set((scan.match(TAG_TOKEN) ?? []).map((t) => t.slice(1)).filter(Boolean)),
  ];
}

export { stripDelayTokens };

/** 分类 token 正则域已拆至 cat-token.ts（行数守卫，先例 todo-token；
 *  re-export 保持既有 import 路径不破——边界常量/token 正则/normCat 的
 *  语义注释随定义迁移至该文件）。 */
import { ANY_CAT_TOKEN, CAT_TOKEN, NEW_CAT_TOKEN, normCat } from "./cat-token";
export { CAT_EDGE_SRC, CAT_EDGE_PAREN_SRC, CAT_TOKEN, NEW_CAT_TOKEN, ANY_CAT_TOKEN, normCat } from "./cat-token";

/** 词表模糊匹配（2026-10-20 用户插话「触发可以模糊一些、忽略大小写，不用
 *  完全精确——误识别我可以取消」——放宽 10-19 的词表精确门）：分级
 *  精确(小写) > 末段前缀 > 整体路径前缀 > 包含，同级多候选取字典序第一
 *  （确定性——同一 token 永远同一命中，装饰层与保存路径零漂移）；未命中
 *  null（token 退化为普通文本）。返回**词表完整路径**（category 落点、
 *  剥除判定、提示文案都用它——`/github` 命中 Github账户维稳，归类落库
 *  的是词表全名而非敲的字面）。取消兜底在 QuickCat（点击高亮处取消，
 *  token 级 key）。 */
export function matchCats(name: string, cats: Iterable<string>): string[][] {
  const t = name.trim().toLowerCase();
  if (!t) return [];
  const lc = (s: string) => s.toLowerCase();
  const tiers: ((c: string) => boolean)[] = [
    (c) => lc(c) === t, // 精确（大小写不敏感）
    // 末段前缀（`/进` → 生意/进货）；末段按展示拆段（2026-11-03）——
    // 「Agent 定时/循环」整名是末段，`/agent` 也能命中系统分类
    (c) => (splitCatDisplay(c).pop() ?? c).toLowerCase().startsWith(t),
    (c) => lc(c).startsWith(t), // 整体路径前缀（`/生意/进` → 生意/进货）
    (c) => lc(c).includes(t), // 包含（记不清顺序打中间几个字）
  ];
  return tiers.map((f) => [...cats].filter(f).sort((a, b) => a.localeCompare(b)));
}

export function matchCat(name: string, cats: Iterable<string>): string | null {
  for (const hits of matchCats(name, cats)) {
    if (hits.length > 0) return hits[0]!;
  }
  return null;
}

/** 生效分类候选（文档序）：`/旧分类`（**别名精确 > 词表模糊**——2026-10-29
 *  collector_90311304 起系统分类触发词经 cat-triggers 别名直达，见
 *  resolveCatName；词表模糊仍是兜底，2026-10-20 放宽见 matchCat）与
 *  `+新分类`（无论词表有无都认——显式新建声明；词表/别名命中则等效归类
 *  已有分类）合并按出现位置排序，首个即生效值（分类单值互斥）。skip =
 *  用户点击取消的名字集合（QuickCat 装饰层 storage——取消的 token 退化
 *  为普通文本：不生效、不剥除、不上色）。fence/引号/行内 code 内不提取
 *  （同 extractTags 口径 + 行内 code）。 */
function collectCats(
  text: string,
  cats: Set<string>,
  skip?: Set<string>
): { at: number; cat: string; isNew: boolean }[] {
  // 行内 code（`...`）掩蔽（2026-10-23 任务二）：`` `cmd /Users x` `` 空格后
  // 的 `/Users` 也算 code 语义——词表命中也不提取；与装饰层 scanCatTokens
  // 的 code mark 掩蔽同口径（上色即会被提取，两层零漂移）。todo-token 掩蔽
  // 在最后（2026-10-28）：`/待办` 是系统固定 token 不进词表匹配
  const scan = maskTodoTokens(maskInlineCode(maskQuoted(stripFenceLines(text))));
  const hits: { at: number; cat: string; isNew: boolean }[] = [];
  for (const m of scan.matchAll(CAT_TOKEN)) {
    const n = normCat(m[0]);
    const hit = resolveCatName(n, cats);
    if (hit && !skip?.has(n)) hits.push({ at: m.index, cat: hit, isNew: false });
  }
  for (const m of scan.matchAll(NEW_CAT_TOKEN)) {
    const n = normCat(m[0]);
    const hit = n ? resolveCatName(n, cats) : null;
    if (n && !skip?.has(n)) hits.push({ at: m.index, cat: hit ?? n, isNew: !hit });
  }
  return hits.sort((a, b) => a.at - b.at);
}

/** 从原文剥除分类 token（`/旧` 词表匹配的 + `+新` 声明的——都是组织标记
 *  不是内容：分类在卡片 meta 行展示，正文不残留 token；与 tag 相反：tags
 *  字段是 body 的派生、token 即语法本体，category 是一等字段、token 只是
 *  快录入口）。fence 行整行跳过、引号/行内 code 内不剥（等长掩蔽对位原始
 *  偏移——collectCats 不认的就不剥，剥了没归成 = 正文凭空丢字）；剥完只剩
 *  空白的行整行丢弃。cats 为 null 时一个都不剥（编辑路径 token 原样保留）。 */
function stripCatTokens(text: string, cats: Set<string> | null, skip?: Set<string>): string {
  if (!cats) return text;
  const masked = maskTodoTokens(maskInlineCode(maskQuoted(text)));
  const out: string[] = [];
  let fence = false;
  let off = 0; // 行首在全文的绝对偏移（masked 是全文等长掩蔽）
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
    let hit = false;
    let headHit = false; // 行首就是匹配 token（剥除后行首残留 token 后随空白）
    const stripped = ln.replace(ANY_CAT_TOKEN, (full, at: number) => {
      // 生效判定：`+` 声明的非空即剥；`/／、` 的须别名/词表命中
      // （resolveCatName，2026-10-29 起含系统分类触发词别名）；取消的/
      // 引号内的跳过
      const name = normCat(full);
      const ok =
        !skip?.has(name) &&
        masked[lineOff + at] !== " " &&
        (full.startsWith("+") ? !!name : resolveCatName(name, cats) != null);
      if (!ok) return full;
      hit = true;
      if (at === 0) headHit = true;
      return "";
    });
    if (hit && !stripped.trim()) continue; // 整行只有分类标记 → 丢行
    out.push(headHit ? stripped.replace(/^\s+/, "") : stripped);
  }
  return out.join("\n");
}

/** `/疑问 联网` 的联网参数词域已搬至 ./cat-triggers（2026-10-29
 *  collector_90311304：参数词进触发词配置域、词表可调 + 随行数预算）——
 *  applyAskSearchWord / askSearchArgOf / canonicalAskWord 在那边；本文件
 *  经顶部 import 消费，语义不变（2026-10-27 collector_73102211 原版）。 */

/** 新建落点合成（2026-10-19，全部新建保存路径共用）：手敲 `/分类` token
 *  > chip 落点（FAB/主窗/quick-sheet）> 收集箱。手动来源（token/chip）记
 *  catOrigin manual（分类来源留档 + Jev 手工语料）；自动归「提醒」不记
 *  ——非用户表达。meta 可直接展开进 metadata（无手动分类时为空对象）。
 *  带日期自动归「提醒」（REMIND_CAT）：**2026-11-14 起受 remindAutoCat
 *  开关控制、默认关**（用户定案「所有的东西都往收集箱塞，除非记录的时候
 *  就指定了分类」；想恢复 2026-10-14 起的自动归入在设置里打开）——关 =
 *  带时间的条目躺收集箱，到期横幅照常（lib/remind 按 dueAt 判定与分类
 *  无关）；开 = 恢复旧自动归入。 */
export function resolveNewCat(
  inline: string | null,
  chip: string | null | undefined,
  dueAt: unknown
): { category: string | null; meta: Record<string, unknown> } {
  const manual = inline ?? chip ?? null;
  const due = typeof dueAt === "number" ? dueAt : null;
  return {
    category:
      manual ?? (remindAutoCatEnabled() && due != null ? REMIND_CAT : null),
    meta: manual ? { catOrigin: { src: "manual", at: Date.now() } } : {},
  };
}

/** 标题提取：显式 heading 行（`# ` 开头，任意位置——SingleHeading 保证全文最多
 *  一个）优先做标题并从正文移除；没有 heading 时首段即标题。代码围栏内的 # 不是
 *  heading。标签全文提取（含标题行；fence/引号内除外）。
 *  分类（2026-10-19；2026-10-20 模糊化）：传词表 cats 才启用 `/分类` 语法——首个词表/别名
 *  命中的 token 为 category，匹配 token 从 title/body 剥除；**不传**（纯内容整理路径，如
 *  voice-fix）则 token 是普通文本，原样保留（**空词表 [] ≠ 不传**：系统触发词照常生效，
 *  见函数头注释——2026-10-30 collector_f8c4ae07）。
 *  skip（2026-10-20）= 用户点击取消的名字集合——取消 token 退化为普通文本
 *  （不归、不建、不剥），与「不匹配」同形态。
 *  askSearch（2026-10-27 collector_73102211）：首个生效 token 命中「疑问」
 *  且后随联网参数词（`/疑问 联网`）→ true，参数词已从 title/body 剥除——
 *  保存方并入 metadata.askOpts（askOptsMeta(askSearch)，见 lib/ask）。
 *  exploreNow（2026-11-02 collector_269f99a5）：同机制，落点「探索」+ 后随
 *  立即参数词（`/探索 现在`）→ true——保存方写 metadata.explore=
 *  {status:"requested"} 即时派发（分类提示行开关与词双路，取或）。
 *  `？` 前缀（2026-10-29 collector_90311304）：行首/空白后问号 = 疑问标记，
 *  标记与随行联网词剥除、category 落「疑问」（与 `/分类` token 文档序竞争）；
 *  词表 cats 不传时标记仍剥但不落分类（纯内容整理路径，同 todo 口径）。 */
export function parseInput(
  text: string,
  cats?: string[],
  skip?: Iterable<string>,
  /** 公共项目名单（2026-11-14 collector_12346555 `》项目` 推送 token）：
   *  保存面从 readProjectsCache 取活跃项目名传入；不传 = 不解析（装饰/
   *  提示层与 quick 小窗的现状——token 留正文，推送走右键菜单）。 */
  projectNames?: string[]
) {
  // 词表未传（undefined）＝纯内容整理路径（voice-fix 等）——token/问号不
  // 落分类；**传了但为空（[]）＝词表冷启动**（overlay 独立存储、镜像未
  // 焐热）——系统触发词（？标记/？疑问短语/别名 token）**照常生效**，它们
  // 本就不依赖词表（resolveCatName 别名优先），只有词表模糊匹配自然不命中。
  // 此前 `cats.length` 门把 [] 当 null：装饰/提示层（空 Set 照常上色）与
  // 保存层漂移——高亮提示「将归入疑问」、保存却不归类（2026-10-30
  // collector_f8c4ae07「要在全端所有输入口应用」修齐三层）。
  const catSet = cats != null ? new Set(cats) : null;
  const skipSet = skip ? new Set(skip) : undefined;
  // `/loop <interval> <prompt>` 循环指令（2026-11-14 collector_8ed05682）：
  // 命中即整段剥除（指令 + interval + 生效的 `》/`>` 项目 token 是语法不是
  // 内容），loop 信息随返回值交给保存面登记（新建路径；编辑/召回不登记——
  // 调度配置归创建时表达）。放在 `>` 延后行剔除**之前**：`>`/`》` 项目 token
  // 归本指令的消歧域（`>`+时间仍是延后、`》`+项目名在此消费，详见
  // lib/loop-command.ts 头注释）；skip = 点击取消的 token 归一名（取消命令）。
  const lp = stripLoopCommand(text, readLocalProjectNames(), skipSet);
  text = lp.text;
  // `/稍后` 指令（2026-11-17 collector_2540a4e9）：token 是指令不是内容——
  // 剥除，defer 随返回值交保存面写 metadata.deferRoute（router 巡检不收捡，
  // 卡片「稍后」徽标/菜单可解除放回）。只认 token 本身，不解析时间参数
  // （2026-11-26 collector_9d2d63dc 用户定案「只要稍后、稍等这些，不需要
  // 时间表达式」）——token 后的时间表达留在正文，照常按提醒识别。
  // skipSet = 点过取消高亮的 token（与下方各指令同一把尺）——不剥不标
  const dv = stripDeferCommand(text, skipSet);
  const defer = dv != null;
  if (dv != null) text = dv;
  // `》<公共项目名>` 推送 token（2026-11-14 collector_12346555 多收集箱）：
  // 与 @ 分离的推送入口——命中即剥除（token 是语法不是内容），项目名随
  // 返回值交保存面（新建直接落桶；loop 命中时上面已把 `》` 归 loop 的 cwd
  // 域消费，这里对残余正文再扫——保存面另有 !loop 门双保险）。放 `>` 延后
  // 行剔除之前：`>`+时间形态是延后域，roster 精确匹配天然不命中（互不扰）。
  const pp = projectNames ? stripProjectPush(text, projectNames, skipSet) : { text, projectPush: null as string | null };
  text = pp.text;
  // `？` 前缀疑问标记先剥（2026-10-29 collector_90311304：标记/随行联网词
  // 是语法不是内容；at = 原文偏移，与 `/分类` token 按文档序竞争——在前者胜）
  // `~HH:MM` 定时任务 token 剔除（2026-11-21：token 是指令不是内容——剥在
  // 一切提取之前；检测门（保存面 gate）用原始输入，剥除后的 body 干净）。
  // 只剥 token 本身，同行任务文字原样保留（旧 `>` 是整行剔除）。
  text = stripDelayTokens(text);
  const qm = stripQmarkToken(text, skipSet);
  // `/疑问 联网` 参数词先剥（词不进标题/标签/正文/token 提取）
  const asw = applyAskSearchWord(qm.text, catSet, skipSet);
  text = asw.text;
  // `/探索 现在` 立即探索参数词同机制剥除（2026-11-02 collector_269f99a5：
  // 落点=探索 + 后随参数词 → exploreNow:true，保存方写 explore.status=
  // requested 即时派发；与联网参数词各自只挂首个生效 token，互不冲突）
  const enw = applyExploreNowWord(text, catSet, skipSet);
  text = enw.text;
  // 自动归类词剥除（2026-11-04 collector_3d4d59f8「探一下」自动归探索）：
  // 裸词触发走词表门（cats 未传的纯内容路径不剥不归——无归类收益不丢字）
  const baw = catSet ? stripAutoWords(text, skipSet) : null;
  text = baw?.text ?? text;
  // `/待办` `/今日` token 剥除 + 检测（2026-10-28；固定词无词表门，编辑路径
  // 同生效；today 蕴含 todo——collector_019f9b06，保存面写 todayAt 进今日组）
  const tw = stripTodoTokens(text, skipSet);
  text = tw.text;
  const tags = extractTags(text);
  const first = catSet ? collectCats(text, catSet, skipSet)[0] : undefined;
  // 分类落点：？标记/自动归类词/首个生效 token 按文档序竞争（competeCategory 单点）
  const category = competeCategory(
    qm.question && catSet ? qm.at : -1,
    baw?.at ?? -1,
    baw?.cat ?? null,
    first
  );
  // `+新分类` 声明的生效名（词表没有的）——调用方负责追加词表（与归类
  // 浮窗「回车即建即归」同纪律；幂等 Set 并集）
  const newCats = first?.isNew ? [first.cat] : [];
  const lines = text.split("\n");
  let titleLine = -1;
  let fence = false;
  for (let i = 0; i < lines.length && titleLine === -1; i++) {
    if (/^\s*(?:```|~~~)/.test(lines[i]!)) {
      fence = !fence;
      continue;
    }
    if (!fence && /^#{1,6}\s/.test(lines[i]!)) titleLine = i;
  }
  // 标题语义（2026-09-26 用户收紧）：title **只**来自显式 heading 行
  //（`# ` 开头）——首段不再是隐式标题（不自作主张把正文提为标题）。
  // 无 heading：title 空、全文都是 body（原始输入完整保留）。
  const titleLineText = titleLine === -1 ? "" : (lines[titleLine] ?? "");
  // 标题剥 tag token 与提取同口径（引号内的不剥——没进 tags，剥了就丢字）
  const maskedTitle = titleLine === -1 ? "" : maskQuoted(titleLineText);
  const titleTagStripped = titleLineText.replace(TAG_TOKEN, (full, offset: number) =>
    maskedTitle[offset] === " " ? full : ""
  );
  // 分类 token 剥除在 tag 之后（tag 剥除的引号对位依赖原始偏移）
  const title = (catSet ? stripCatTokens(titleTagStripped, catSet, skipSet) : titleTagStripped)
    .replace(/^#{1,6}\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const bodyJoined = (titleLine === -1 ? lines : lines.filter((_, i) => i !== titleLine)).join("\n");
  const body = catSet ? stripCatTokens(bodyJoined, catSet, skipSet) : bodyJoined;
  // 智能排版（2026-10-05，settings autoSpacing 开启时）：title/body 统一过
  // autoSpacing——本函数是全部保存路径（quick×2/主窗编辑器/批量导入）的
  // 单点，接入即全覆盖；tags 从原文提取（格式化不影响标签解析）。幂等：
  // 重复保存不重复加空格
  if (autoSpacingEnabled()) {
    return { title: autoSpacing(title), body: autoSpacing(body).trimEnd(), tags, category, newCats, askSearch: asw.askSearch || qm.askSearch, exploreNow: enw.exploreNow, todo: tw.todo, today: tw.today, loop: lp.loop, projectPush: pp.projectPush, defer };
  }
  return { title, body: body.trimEnd(), tags, category, newCats, askSearch: asw.askSearch || qm.askSearch, exploreNow: enw.exploreNow, todo: tw.todo, today: tw.today, loop: lp.loop, projectPush: pp.projectPush, defer };
}

/** 纯标签行：整行只由 tag token 组成（`#tag` / `#tag1 #tag2`）。分类标记
 *  不是内容——不占标题位（2026-09-29 用户定「标签放到首行也不能作为标题」，
 *  标题取下一行真内容；tags 本就有卡片 Badge 展示位，信息不丢）。字符集
 *  与 TAG_TOKEN 同口径（中文逗号也断 token）。 */
export const TAG_LINE = /^#[^\s#，,]+(?:\s+#[^\s#，,]+)*$/;

/** body 原文里已含的 tag 集合（token 级提取，与 parseInput 同口径——fence/
 *  引号内不算，2026-10-12）——编辑回填「补缺失」判定用（2026-09-29 实锤：
 *  tags 无条件拼回末尾与原文里的 tag 重复，保存后重复被固化进存储）。 */
export function tagsInBody(body: string): Set<string> {
  return new Set(extractTags(body));
}

/** 引文行（2026-09-29）：整行被成对引号包裹（“”/""/「」/『』，前后引号
 *  混用也算——真实输入常不严格配对）。被引用的内容是背景不是用户的话：
 *  引用 + 短评形态（“…” 换行「没太懂」）里短评才是重点。只认单行引文
 *  （跨行引文见 quoteLines）。 */
export const QUOTE_LINE = /^[“"「『][\s\S]*[”"」』]$/;

/** 开引号 → 对应闭引号的映射（跨行引文配对用；混用容忍与 maskQuoted 同口径）。 */
const QUOTE_PAIRS: Record<string, string> = { "“": "”", '"': '"', "「": "」", "『": "』" };
const QUOTE_CLOSERS = /[”"」』]/;

/** 逐行判定引文（2026-10-21 用户实锤「被引号包裹的部分不应该作为标题。
 *  引号包裹的场景，没考虑到换行的情况」）：单行成对引号（QUOTE_LINE）之外，
 *  还认**跨行引文区**——某行以开引号开头、且该行内没有对应闭引号 → 进入引文
 *  态，后续行直到出现任一闭引号都算引文（未闭合到文末 = 剩余全文都是引文）。
 *  返回与 lines 等长的布尔数组，调用方按行过滤。 */
export function quoteLines(lines: string[]): boolean[] {
	const out: boolean[] = new Array(lines.length).fill(false);
	let inQuote = false;
	for (let i = 0; i < lines.length; i++) {
		const l = (lines[i] ?? "").trim();
		if (!l) continue;
		if (inQuote) {
			out[i] = true;
			if (QUOTE_CLOSERS.test(l)) inQuote = false;
			continue;
		}
		if (QUOTE_LINE.test(l)) {
			out[i] = true;
			continue;
		}
		const pair = QUOTE_PAIRS[l[0] ?? ""];
		if (!pair) continue;
		// 行内已有闭引号 = 单行引文（QUOTE_LINE 命中）或普通行，不展开成跨行态
		if (!l.slice(1).includes(pair)) {
			inQuote = true;
			out[i] = true;
		}
	}
	return out;
}

/** body 首个有文字的行（剥图片 markdown，不截断）——展示层需要先在完整
 *  行上二次加工（如卡片标题剥命令 span）再截断：先截断会把长命令后的
 *  剩余文字挤没（2026-09-28 实锤「代理稳」三字标题）。
 *  纯链接行不算「有文字」（2026-09-28 用户实锤：链接 + 说明的条目标题
 *  变成超长 URL——链接行有专门的链接行展示）；整条只有链接时也回退
 *  空串（2026-11-09 collector_4dccc42a：链接独占行不占标题，链接走
 *  标题下的链接行展示位——与纯路径/纯 key 同口径）。
 *  纯标签行跳过（TAG_LINE）。
 *  引文行跳过（2026-09-29 用户需求：首行引号包裹的引文降为摘要，后面
 *  用户自己的行提为标题）；整条只剩引文时仍回退引文行。 */
/** 有效内容行（fence 外、剥图片 markdown、剔标签行、非空）——标题候选
 *  行集；firstMeaningfulLine 与 cards.ts 纯列表判定共用同一口径。 */
export function effectiveBodyLines(body: string): string[] {
	const IMG_MD = /!\[[^\]]*\]\([^)]*\)/g;
	const FENCE = /^\s*(?:```|~~~)/;
	// fence 代码块整块跳过（2026-09-29「代码块不能作为标题」）；围栏判定
	// 与 parseInput 同口径
	let fence = false;
	const lines: string[] = [];
	for (const raw of body.split("\n")) {
		if (FENCE.test(raw)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		const l = raw.replace(IMG_MD, "").trim();
		if (l && !TAG_LINE.test(l)) lines.push(l);
	}
	return lines;
}

export function firstMeaningfulLine(body: string): string {
	const lines = effectiveBodyLines(body);
	// 引文行（整行引号包裹 / 跨行引文区）先从候选里剔除——标题取用户自己
	// 的话；全是引文时回退首行（总得显示点什么）。2026-10-21 跨行引文：
	// 整段被引的邮件/长引文不会把「“您好，」这样的开头行提成标题
	const quoted = quoteLines(lines);
	const plain = lines.filter((_, i) => !quoted[i]);
	// 本地路径同链接待遇（2026-10-21 用户实锤「路径不应当作为标题」）：
	// 路径有卡片专门的路径行展示位，剥完没字的行跳过、取下一行。
	// 密钥 token 同款（2026-11-03 collector_99b14c73「这种 key 要掩码」）：
	// 纯 key 行有专门的掩码灰字展示位，不当标题——剥完没字的行跳过
	const cleaned = plain
		.map((l) => stripKeyTokens(stripPathTokens(stripInlineLinks(l))))
		.filter((l) => l.length > 0);
	if (cleaned[0]) return cleaned[0];
	// 回退：全是引文行时取原文首行（总得显示点什么——既有口径）；但有非引文
	// 行却被剥光时（纯路径/纯 key 条目）回退空串——专门的展示位不当标题。
	// 纯链接条目同款（2026-11-09 collector_4dccc42a：链接独占行不占标题，
	// 链接走标题下的链接行——回退也要过 stripInlineLinks，否则原始 URL
	// 回流标题，与「纯路径/纯 key 回退空串」口径不一）
	if (!plain.length) return lines[0] ?? "";
	return stripKeyTokens(stripPathTokens(stripInlineLinks(plain[0] ?? "")));
}

// 路径/链接 token 剥除（标题清洗层）拆到 ./path-link-strip（2026-11-06
// 行数守卫，继 text-mask / cat-triggers 后第三次拆分）；re-export 保持
// 既有调用方（cards.ts 等）import 路径不变。
export { PATH_TOKEN_RE, stripPathTokens, stripInlineLinks } from "./path-link-strip";
import { stripPathTokens, stripInlineLinks } from "./path-link-strip";

/** 标题回退（无显式标题时）：取第一个有文字的行——纯图片行跳过（否则
 *  标题会变成 "![](https://...)" 的 markdown 文本）；行内图片标记剥掉。 */
export function fallbackTitle(body: string): string {
  return firstMeaningfulLine(body).slice(0, 60);
}

// 保存序列化归一（normalizeLinkMd / normalizeTaskListMd /
// unescapeTextEntities）拆到 ./md-normalize（2026-11-07 行数守卫，继
// text-mask / cat-triggers / path-link-strip 后第四次拆分）；re-export
// 保持既有调用方 import 路径不变。
export { normalizeLinkMd, normalizeTaskListMd, unescapeTextEntities } from "./md-normalize";
