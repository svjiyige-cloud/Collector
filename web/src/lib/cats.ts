// ─── 分类路径工具（2026-10-06 子类体系；同日终版回归斜杠路径——用户定案
//     「根据斜杠区分一级和二级，这样更简单」，另需「子类可删除」= liftUp 系列）───
// 分类值 = 斜杠分隔路径 "A/B"（items.category 与词表存全路径，MCP 原样字符串
// 零改动兼容）。展示层用 buildCatTree 组树；改名/删除/上移的词表与条目改写
// 统一走这里的纯函数（单侧实现防漂移）。
// ⚠️ 名字里的 "/" 保留为层级语义（cleanCatSegment 会剥掉新建名里的斜杠）；
// 存量平名若含 "/" 会被树形渲染为嵌套——已知取舍，用户接受。

export const CAT_SEP = "/";

/** 系统分类展示名（i18n 展示层映射，2026-10-25）：存储值恒中文（"提醒"/
 *  "疑问"/"链接"/"探索"——真实分类值，语义绝不动），仅展示时换本地化名；
 *  子类路径只换顶层段（"提醒/X" → "Reminders/X"）。非系统分类返回 null
 *  （调用方用原名/末段）。t 由调用方注入（组件传 useT 的 t，函数库传
 *  i18n 的 tCurrent）——本文件保持纯函数零 i18n 依赖。 */
export function systemCatLabel(
  t: (key: string, params?: Record<string, unknown>) => string,
  path: string
): string | null {
  if (!isSystemCat(path)) return null;
  // 展示拆段（2026-11-03）：「Agent 定时/循环」是原子系统分类名——原
  // splitCat 会取首段「Agent 定时」逐支匹配全部落空，兜底错标成「探索」
  const segs = splitCatDisplay(path);
  const top = segs[0] ?? "";
  const label = t(
    top === REMIND_CAT
      ? "cat.system.remind"
      : top === QUESTION_CAT
        ? "cat.system.question"
        : top === LINK_CAT
          ? "cat.system.link"
          : top === TODO_CAT
            ? "cat.system.todo"
            : top === DECISION_CAT
              ? "cat.system.decision"
              : top === EXPLORE_CAT
              ? "cat.system.explore"
              : top === SCHEDULE_CAT
                ? "cat.system.schedule"
                : "cat.system.explore" // 兜底（未知系统分类值）——explore 同款文案
  );
  return segs.length <= 1 ? label : [label, ...segs.slice(1)].join(CAT_SEP);
}

/** 系统分类「提醒」（2026-10-14 用户需求「带日期的，自动归到提醒这个分类
 *  吧，这是系统分类，放到归档上边，固定住」）：新建时识别出 dueAt 的条目
 *  自动归入（手动选了分类的优先）；logo 菜单里固定渲染在归档上方、不进
 *  词表（改名/删除对它天然不可达）。归类浮窗照常可手动归入。 */
export const REMIND_CAT = "提醒";
/** 系统分类「疑问」「链接」（2026-10-24 collector_af9d1079 用户需求「也
 *  作为系统分类，固定，加前图标」）：疑问 = AI 问询的目标分类（ask watcher
 *  只问询归入它的条目）；链接 = 链接条目书签式渲染的分类强制开关
 *  （2026-10-22 收口）。两者从普通词表升格——固定项渲染、不可改名/删除，
 *  归类浮窗照常可手动归入。 */
export const QUESTION_CAT = "疑问";
export const LINK_CAT = "链接";
/** 系统分类「探索」（2026-10-26 collector_9371ff4d 用户需求「把探索也作为
 *  系统分类」）：路由 Agent 把需要外部研究/查证的探索类条目归入此分类，
 *  并派云端 Agent（完整工具栈）处理；成果经 metadata.explore 写回（见
 *  lib/explore），卡片上「Agent 探索」徽标点开查看。同疑问/链接：固定项
 *  渲染、不可改名/删除，归类浮窗照常可手动归入。 */
export const EXPLORE_CAT = "探索";
/** 系统分类「待办」（2026-10-26 collector_d082e4c7 用户需求「新增待办系统
 *  分类，它在 logo 分类菜单那边出现，也在 tags 右侧出现，特殊一点」）：
 *  **虚拟分类**——与提醒/疑问/链接/探索（真实存储值）不同，条目**不存**
 *  category="待办"，判定来自 lib/task-list 的 isTodoItem（正文 task list
 *  ∪ metadata.todo 标记）单点口径，所以跨分类成立：一条归在「工作」里的
 *  打钩清单照样进待办视图。视图 = 全库待办（未退出收集箱的也看得见），
 *  tags 右侧那个待办 Badge 是同一概念的另一入口（当前视图内筛选）。
 *  ⚠️ 因为不是存储值：新建落点不能写它（newItemCat 归收集箱）、不改名/
 *  删除（不进词表）、MCP 侧 category:"待办" 查不到（MCP 只有真实分类）。 */
export const TODO_CAT = "待办";
/** 系统分类「决策」（2026-11-23 collector_21fe5580 通用决策器）：**虚拟
 *  分类**（同「待办」模式）——Claude Code 的 AskUserQuestion 被 hook 拦截后
 * 登记的决策卡片条目（source=agent:cc-ask，判定单点 lib/decision.ts 的
 * decisionOf）不存 category="决策"，视图跨分类按 metadata.decision 判定。
 * 决策卡片与通知不同体系：通知是报告（横幅读），决策是等用户拍板的提问
 * （点选项回答，回答经 gw /api/decision/:id/answer 回给等待中的 hook）。
 * 不进词表、不可改名删除、新建不落此分类（同待办口径）。 */
export const DECISION_CAT = "决策";
/** 系统分类「Agent 定时/循环」（2026-11-02 用户需求（二次定案「独占一行放最底部」）「定时或循环 agent 任务
 *  怎么能出现在收集箱？放到专门的系统分类，底部固定区独占一行——编辑框
 *  记录的和外部 api 记录的都放这边」）：定时任务条目（source=
 *  agent:http-schedule，调度配置在 metadata.schedule）的统一收纳分类——
 *  quick 窗 @agent＋定时语义 / `/定时` 显式触发 / HTTP /api/schedule 三路
 *  写入都归这里，不落收集箱。真实存储值（同提醒/疑问——条目真存这个
 *  category），调度器认领口径是 source（与分类无关，分类只管展示收纳）。 */
export const SCHEDULE_CAT = "Agent 定时/循环";
/** 是否系统分类路径（含其子类——词表/菜单树渲染时滤掉，固定项单独渲染）。
 *  「Agent 文档」系统分类已撤（2026-10-27 collector_9f183d7f 用户定案「不要
 *  这个系统分类」——Agent 文档禁入 Collector，MCP 裸建孤儿整批拒绝）。 */
export const isSystemCat = (p: string) =>
  p === REMIND_CAT ||
  p.startsWith(REMIND_CAT + CAT_SEP) ||
  p === QUESTION_CAT ||
  p.startsWith(QUESTION_CAT + CAT_SEP) ||
  p === LINK_CAT ||
  p.startsWith(LINK_CAT + CAT_SEP) ||
  p === EXPLORE_CAT ||
  p.startsWith(EXPLORE_CAT + CAT_SEP) ||
  p === TODO_CAT ||
  p.startsWith(TODO_CAT + CAT_SEP) ||
  p === DECISION_CAT ||
  p.startsWith(DECISION_CAT + CAT_SEP) ||
  p === SCHEDULE_CAT ||
  p.startsWith(SCHEDULE_CAT + CAT_SEP);

/** 新建条目的落点分类：虚拟分类（「待办」）不能作为 category 写库——它靠
 *  task list / metadata.todo 判定，写进去反而变成一条同名真实分类里的
 *  普通条目。「Agent 定时/循环」视图里手敲新建同理落收集箱——定时任务的
 *  创建只走三条正路（@agent 定时语义 / `/定时` 触发 / API），手敲普通条目
 *  混进定时视图反而混淆调度语义。其余视图原样（分类视图 = 落进该分类，
 *  收集箱 = null）。 */
export const newItemCat = (viewCat: string | null): string | null =>
  viewCat === TODO_CAT || viewCat === DECISION_CAT || viewCat === SCHEDULE_CAT ? null : viewCat;

/** 拆路径段（空串 → []）。 */
export const splitCat = (p: string): string[] => (p ? p.split(CAT_SEP) : []);

/** **展示层**拆段（2026-11-03 collector_7b37b6e9 用户实锤「斜杠分隔还拆成
 *  二级分类了！」）：系统分类名自身含 CAT_SEP（目前仅 SCHEDULE_CAT「Agent
 *  定时/循环」）时，这个名字是**一个分类名**、不是两级层级——树形/缩进/
 *  chip 展示一律按原子段处理（单节点、不缩进、末段=全名）。仅影响展示
 *  归属，存储值与查询语义（withinCat/subtreeCount 前缀匹配）不动。 */
export function splitCatDisplay(p: string): string[] {
  if (p === SCHEDULE_CAT) return [SCHEDULE_CAT];
  if (p.startsWith(SCHEDULE_CAT + CAT_SEP)) {
    // "Agent 定时/循环/X" → ["Agent 定时/循环", "X"]（真实子类目前不
    // 存在，防御性保留拼接语义）
    const rest = p.slice(SCHEDULE_CAT.length + 1);
    return [SCHEDULE_CAT, ...splitCat(rest)];
  }
  return splitCat(p);
}

/** 分类名清理：剥空白与首部 #（防与 tag 概念混淆）；**剥路径分隔符**——
 *  名字本身不带层级（层级由新建上下文决定，用户敲 "a/b" 视为普通名字），
 *  连续空白归一。清理后为空 = 无效。 */
export function cleanCatSegment(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .trim()
    .replace(/\//g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 24);
}

/** 末段名（紧凑显示用：sheet 分类 chip、菜单缩进行）。展示拆段口径——
 *  "Agent 定时/循环" 这类含分隔符的系统分类名整名即末段（不露"循环"）。 */
export const lastSeg = (p: string): string => {
  const segs = splitCatDisplay(p);
  return segs[segs.length - 1] ?? p;
};

/** 父路径（"A/B" → "A"；顶层 "A" → null）。 */
export const parentOf = (p: string): string | null => {
  const i = p.lastIndexOf(CAT_SEP);
  return i < 0 ? null : p.slice(0, i);
};

/** b 是否 a 本身或其后代（路径前缀判定）。 */
export function withinCat(a: string, b: string): boolean {
  return a === b || b.startsWith(a + CAT_SEP);
}

/** 节点（含全部后代）条目总数：counts 为各路径**直接**计数。 */
export function subtreeCount(counts: Map<string, number>, path: string): number {
  let n = counts.get(path) ?? 0;
  const pre = path + CAT_SEP;
  for (const [k, v] of counts) if (k.startsWith(pre)) n += v;
  return n;
}

export interface CatNode {
  /** 全路径（存储/跳转值）。 */
  path: string;
  /** 末段名（缩进展示）。 */
  name: string;
  /** 直接挂在该路径的条目数。 */
  count: number;
  /** 含后代总数（菜单计数 = 视图所见，文件夹语义）。 */
  total: number;
  /** 直接挂在该路径的「待处理」条目数（未归档未解决——2026-11-23
   *  collector_25cdd546「分类没有待处理条目就折叠」）。 */
  pending: number;
  /** 含后代待处理总数（0 = 整个子树只剩已解决/已归档条目 → logo 菜单
   *  折叠区）。缺省回落 count（全部计数当待处理 = 永不折叠，兼容只算
   *  总数的调用方）。 */
  pendingTotal: number;
  children: CatNode[];
}

/** 词表（全路径集合）→ 显示树：每层按含后代计数降序；整个子树没条目的剪掉
 *  （2026-09-29 用户定「没条目的分类就当删了」在树形下的推广——父类只要
 *  后代有条目就保留）。counts 里存在而词表没有的孤儿路径兜底进树（词表
 *  丢失/未同步时在用分类仍可达）。
 *  pendingCounts（可选，2026-11-23 collector_25cdd546）：各路径「待处理」
 *  （未归档未解决）直接计数——供展示层把整子树无待处理的分类折叠进
 *  「暂无待处理」区；缺省回落 counts（全部当待处理，行为与旧版一致）。 */
export function buildCatTree(
  cats: string[],
  counts: Map<string, number>,
  pendingCounts?: Map<string, number>
): CatNode[] {
  const pend = pendingCounts ?? counts;
  const nodes = new Map<string, CatNode>();
  const ensure = (p: string): CatNode => {
    let n = nodes.get(p);
    if (!n) {
      n = { path: p, name: lastSeg(p), count: 0, total: 0, pending: 0, pendingTotal: 0, children: [] };
      nodes.set(p, n);
    }
    return n;
  };
  for (const c of cats) ensure(c);
  for (const [k, v] of counts) {
    if (!nodes.has(k)) ensure(k);
    const n = nodes.get(k)!;
    n.count = v;
    n.pending = pend.get(k) ?? 0;
  }
  const roots: CatNode[] = [];
  for (const n of nodes.values()) {
    // 展示拆段（2026-11-03）：「Agent 定时/循环」整名是原子节点——绝不
    // 拆成「Agent 定时」父类＋「循环」子级混进自定义分类树（归类浮窗
    // usedCategories 未滤系统分类，靠这里保原子）
    const segs = splitCatDisplay(n.path);
    if (segs.length <= 1) roots.push(n);
    else ensure(segs.slice(0, -1).join(CAT_SEP)).children.push(n);
  }
  const walk = (n: CatNode): number => {
    n.total = n.count + n.children.reduce((s, c) => s + walk(c), 0);
    n.pendingTotal = n.pending + n.children.reduce((s, c) => s + c.pendingTotal, 0);
    n.children.sort((a, b) => b.total - a.total);
    return n.total;
  };
  roots.forEach(walk);
  roots.sort((a, b) => b.total - a.total);
  const prune = (n: CatNode): boolean => {
    n.children = n.children.filter((c) => prune(c));
    return n.total > 0 || n.children.length > 0;
  };
  return roots.filter(prune);
}

/** 搜索筛选归类树（2026-10-19 归类浮窗输入框二合一「搜索 + 新建」）：
 *  路径包含匹配（无大小写——末段名是路径的子串，天然覆盖），命中节点保留、
 *  祖先撑缩进结构；flatMatches 顺路按**展示序**（先父后子）收集——回车选
 *  首个匹配用。纯展示层过滤，不改词表数据；q 为空原样返回（matches 空）。 */
export function filterCatTree(
  nodes: CatNode[],
  rawQ: string
): { shown: CatNode[]; flatMatches: string[] } {
  const q = rawQ.toLowerCase();
  const hit = (p: string) => p.toLowerCase().includes(q);
  const flatMatches: string[] = [];
  const walk = (list: CatNode[]): CatNode[] => {
    const out: CatNode[] = [];
    for (const n of list) {
      if (hit(n.path)) flatMatches.push(n.path);
      const children = walk(n.children);
      if (children.length > 0 || hit(n.path)) out.push({ ...n, children });
    }
    return out;
  };
  return { shown: q ? walk(nodes) : nodes, flatMatches };
}

/** 词表重命名：精确命中 + 后代前缀整体改写。 */
export function renameCatPaths(cats: string[], from: string, to: string): string[] {
  return cats.map((c) =>
    c === from ? to : c.startsWith(from + CAT_SEP) ? to + c.slice(from.length) : c
  );
}

/** 条目 category 的重命名改写值（非目标子树原样返回；undefined/null 同义）。 */
export function remapRename(
  cat: string | null | undefined,
  from: string,
  to: string
): string | null {
  if (cat == null) return null;
  if (cat === from) return to;
  if (cat.startsWith(from + CAT_SEP)) return to + cat.slice(from.length);
  return cat;
}

/** 解散改写：父类直接条目回收集箱（null），后代提级（剥前缀）。 */
export function remapDisband(
  cat: string | null | undefined,
  from: string
): string | null {
  if (cat == null) return null;
  if (cat === from) return null;
  if (cat.startsWith(from + CAT_SEP)) return cat.slice(from.length + 1);
  return cat;
}

/** 词表解散：移除父类 + 后代提级。 */
export function disbandCatPaths(cats: string[], from: string): string[] {
  const pre = from + CAT_SEP;
  const out: string[] = [];
  for (const c of cats) {
    if (c === from) continue;
    out.push(c.startsWith(pre) ? c.slice(pre.length) : c);
  }
  return out;
}

/** 词表删除（连后代子树全删）。 */
export function deleteCatPaths(cats: string[], from: string): string[] {
  const pre = from + CAT_SEP;
  return cats.filter((c) => c !== from && !c.startsWith(pre));
}

/** 路径的祖先链（含自身）：菜单展开态种子用（展示拆段口径）。 */
export function catChain(p: string): string[] {
  const segs = splitCatDisplay(p);
  return segs.map((_, i) => segs.slice(0, i + 1).join(CAT_SEP));
}

/** 删除分类但保留内容（上移一级，2026-10-06 用户需求「子类可删除」）：条目
 *  改写值——目标本身 → 父类（顶层 → 收集箱 null）；后代剥掉该段挂到父类下
 *  （"A/B/C" 删 B → "A/C"）。 */
export function remapLiftUp(cat: string | null | undefined, node: string): string | null {
  if (cat == null) return null;
  const parent = parentOf(node);
  if (cat === node) return parent;
  const pre = node + CAT_SEP;
  if (cat.startsWith(pre))
    return parent ? `${parent}${CAT_SEP}${cat.slice(pre.length)}` : cat.slice(pre.length);
  return cat;
}

/** 词表版 remapLiftUp：移除该节点 + 后代上挂父类。 */
export function liftUpCatPaths(cats: string[], node: string): string[] {
  return cats
    .filter((c) => c !== node)
    .map((c) => remapLiftUp(c, node))
    .filter((c): c is string => c !== null);
}

/** 转移改写（2026-10-28 用户需求「转移某个分类下所有条目到另一个分类」）：
 *  目标本身 → to；后代整树挂过去（相对层级保留，"A/B" 从 A→C 变 "C/B"）；
 *  非子树原样。⚠️ 调用方须先排除 to ∈ from 子树（循环挂载）。 */
export function remapMove(
  cat: string | null | undefined,
  from: string,
  to: string
): string | null {
  if (cat == null) return null;
  if (cat === from) return to;
  const pre = from + CAT_SEP;
  if (cat.startsWith(pre)) return `${to}${CAT_SEP}${cat.slice(pre.length)}`;
  return cat;
}

/** 词表版 remapMove：from 节点及后代整体挂到 to 下（词表内节点搬家）。 */
export function moveCatPaths(cats: string[], from: string, to: string): string[] {
  return cats
    .map((c) => remapMove(c, from, to))
    .filter((c): c is string => c !== null);
}

// ─── 描述 map 的路径改写（2026-10-06 jev 自学习：categoryDesc 的 key 是
//     分类全路径，改名/删除时与词表同步改写——泛型值，与上面三件套一一对应）───

/** 改名：key 精确命中 + 后代前缀整体改写（值不动）。 */
export function renameDescMap<T>(
  m: Record<string, T>,
  from: string,
  to: string
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(m)) {
    const nk = k === from ? to : k.startsWith(from + CAT_SEP) ? to + k.slice(from.length) : k;
    out[nk] = v;
  }
  return out;
}

/** 删除分类但保留内容（上移）：节点自身的描述随分类消失，后代描述剥段上挂。 */
export function liftUpDescMap<T>(m: Record<string, T>, node: string): Record<string, T> {
  const parent = parentOf(node);
  const pre = node + CAT_SEP;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(m)) {
    if (k === node) continue;
    if (k.startsWith(pre)) {
      const nk = k.slice(pre.length);
      out[parent ? `${parent}${CAT_SEP}${nk}` : nk] = v;
    } else out[k] = v;
  }
  return out;
}

/** 删除全部（连子树）：整个子树的 key 一起移除。 */
export function deleteDescMap<T>(m: Record<string, T>, node: string): Record<string, T> {
  const pre = node + CAT_SEP;
  return Object.fromEntries(
    Object.entries(m).filter(([k]) => k !== node && !k.startsWith(pre))
  );
}

/** 「识别时间自动归提醒」开关（2026-11-14 用户定案：设置可开关、**默认关**
 *  ——「所有的东西都往收集箱塞，除非记录的时候就指定了分类」；想恢复
 *  2026-10-14 起的自动归入行为在设置里打开）。读 useSetting 镜像
 *  （云端偏好 remindAutoCat，同 autoSpacingEnabled 模式——纯函数直读、
 *  改完即生效，跨端经 WS/storage 广播跟随）。 */
export function remindAutoCatEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:remindAutoCat");
    return raw === null ? false : JSON.parse(raw) === true;
  } catch {
    return false;
  }
}

/** 编辑保存的提醒归类（2026-11-04 collector_db1afb47；**2026-11-14 起受
 *  remindAutoCat 开关控制、默认关**）：编辑路径新写入 dueAt（resolveDueMeta
 *  返回 dueAt 数值——时间表达首次识别或改写重算，非同文保留/取消记忆）且
 *  条目行**查得到且未分类**（target.category nullish——快照行未分类时字段
 *  缺省 undefined，与 null 同义；行本身查不到（target nullish）不盲归——
 *  看不到的行可能有既有分类）、无手敲 token、非 @ 发送 → 自动归「提醒」。
 *  与新建路径「识别出 dueAt 即归提醒」（quick-parse 的 resolveNewCat）收口
 *  成同一不变量。已分类条目不动（编辑不洗原分类）、发送物不归（share 脱
 *  个人标志同口径）。开关关 = 恒 null（带时间的条目留收集箱，到期横幅按
 *  dueAt 判定与分类无关照常）。 */
export function remindCatOnEdit(
  target: { category?: string | null } | null | undefined,
  inlineCategory: string | null,
  dueMeta: Record<string, unknown> | undefined,
  sending: boolean
): string | null {
  if (!remindAutoCatEnabled()) return null;
  if (sending || inlineCategory || target == null || target.category != null) return null;
  return typeof dueMeta?.dueAt === "number" ? REMIND_CAT : null;
}
