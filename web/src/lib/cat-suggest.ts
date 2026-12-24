// ─── `/分类` 输入联想（2026-10-29 collector_c3f18102 用户需求「输入斜杠的
//     时候，可以在下边自动提示一些分类啊（常用的排前边）」）───
// 唤起/补全的 plugin state 模式照 quick-mention（纯打字才唤起、setContent
// 回填不弹、点选补全后尾空格收口）；候选过滤复用 quick-parse 的 matchCat
// 分级（matchCats 全集版），**首候选恒 = 保存落点口径**（resolveCatName =
// 别名精确 > 词表模糊——装饰/保存/联想三处一致，所见即保存所落）。
// 「常用」= 使用记账（localStorage `collector:catUse`，{cat: {n, at}}）：
// 保存落点时记（quick-capture / quick-sheet / Editor 三处 parseInput 落点，
// 待办 token 记 TODO_CAT）——quick 窗是独立 WebView 拿不到条目计数，跨窗
// localStorage 同 origin 共享（主题协议同款通道），主窗/快录的记账互通。
// ⚠️ 环状 import 纪律同 cat-triggers：本文件只做叶子消费方（quick-parse /
//     cat-triggers / quick-mention 均先于本文件加载，无回边）。
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { lastSeg, TODO_CAT } from "./cats";
import { aliasMatches, aliasTarget, todayTriggerWords, TRIGGER_CATS, triggerWordsOf } from "./cat-triggers";
import { CAT_EDGE_PAREN_SRC, CAT_EDGE_SRC, maskQuoted, matchCat, matchCats } from "./quick-parse";
import { isWholeDocReplace, textblockChars } from "./quick-mention";
import { maskInlineCode } from "./text-mask";

/** 光标前「输入中的 /前缀」尾匹配（CAT_TOKEN 的活体变体）：触发符
 *  （/／、 同款三形态——`》` 2026-11-20 退役，专职公共项目推送，
 *  collector_96d69c12）后前缀可空（刚敲 `/` 即弹全量）；前缀首字符非
 *  触发符（`//host` 协议相对地址排除）；token 内允许 `/`（子类路径）。
 *  光标必须紧跟 token 尾（token 中间不唤起，MENTION_LIVE 同款）。前置
 *  边界与 CAT_TOKEN 同源（2026-11-06 collector_a3d6fae8：句尾顿号无空格
 *  也触发——联想层同步放宽，所见即保存所落；2026-12-15 collector_
 *  MNB2HLsn：斜杠触发符吃闭括号边界 CAT_EDGE_PAREN_SRC——`![](url)/摘
 *  紧贴形态联想层同步识别，顿号分支仍用 CAT_EDGE_SRC 防枚举误伤）。
 *  触发符拆两组（斜杠 m[1] / 顿号 m[2]）——lookbehind 无法按后续字符
 *  选择边界，分支化后组序后移（名字 = m[3]）。 */
const CAT_LIVE = new RegExp(
  `(?:(?:${CAT_EDGE_PAREN_SRC}|^)([/／])|(?:${CAT_EDGE_SRC}|^)(、))([^\\s/／，,、》][^\\s，,]*)?$`
);

/** 输入中的分类前缀：triggerAt = 触发符文档位置，text = 前缀原文（可空）。 */
export interface CatActive {
  triggerAt: number;
  text: string;
}

function computeActiveIn(doc: PMNode, head: number): CatActive | null {
  const $from = doc.resolve(head);
  const parent = $from.parent;
  if (!parent.isTextblock || parent.type.name === "codeBlock") return null;
  const chars = textblockChars(parent, $from.before());
  const before = chars.slice(0, $from.parentOffset);
  // 掩蔽链同 mention（引号/字面反引号；code mark 已在 textblockChars 换空格）
  // ——等长对位原文，匹配到的区间内掩蔽串 == 原文
  const m = maskInlineCode(maskQuoted(before.map((c) => c.ch).join("")), true).match(CAT_LIVE);
  if (!m || m.index == null) return null;
  const trigI = m.index + m[0].length - (m[3]?.length ?? 0) - 1;
  const trig = before[trigI];
  if (!trig) return null; // 防御（掩蔽串匹配到则原文同位恒有字符）
  return { triggerAt: trig.at, text: m[3] ?? "" };
}

const catSuggestKey = new PluginKey<CatActive | null>("catSuggest");

/** 当前输入中的 /前缀（CatSuggestBar 数据源；无输入中状态返回 null）。 */
export const activeCatSuggestOf = (state: EditorState): CatActive | null =>
  catSuggestKey.getState(state) ?? null;

/** 收起指令列表，保留原文和光标。 */
export function dismissCatSuggest(editor: Editor) {
  editor.view.dispatch(editor.state.tr.setMeta(catSuggestKey, "dismiss"));
}

/** 点选补全：光标前的 `触发符+前缀` 整段替换为 `/insert␣`（顿号/》/全角
 *  统一落半角 `/`——QuickCat rewrite 链路同款归一），尾空格让 CAT_LIVE 不再
 *  匹配 → 建议条自然收口；补全的是词表完整路径（含子类斜杠，token 内合法）。 */
export function applyCatPick(editor: Editor, insert: string): void {
  if (editor.isDestroyed) return;
  const active = catSuggestKey.getState(editor.state);
  if (!active) return;
  const head = editor.state.selection.head;
  if (head < active.triggerAt) return; // 光标已被外部动过——放弃（建议条随即自关）
  try {
    editor.view.dispatch(editor.state.tr.insertText("/" + insert + " ", active.triggerAt, head));
  } catch {
    /* view 未挂载竞态（MdEditor 红条同款窗口）——静默放弃 */
  }
}

export const QuickCatSuggest = Extension.create({
  name: "catSuggest",
  addProseMirrorPlugins() {
    return [
      new Plugin<CatActive | null>({
        key: catSuggestKey,
        state: {
          init: () => null,
          apply(tr, value) {
            if (tr.getMeta(catSuggestKey) === "dismiss") return null;
            if (tr.docChanged) {
              if (isWholeDocReplace(tr)) return null;
              return computeActiveIn(tr.doc, tr.selection.head);
            }
            // 纯光标移动：离开 token 尾即关（点候选 pointerdown 防抖不动光标）
            if (value && tr.selectionSet && tr.selection.head !== value.triggerAt + 1 + value.text.length)
              return null;
            return value;
          },
        },
      }),
    ];
  },
});

// ─── 常用记账（「常用的排前边」数据源）───
const USE_KEY = "collector:catUse";
interface CatUse {
  n: number;
  at: number;
}
let useCache: { at: number; m: Record<string, CatUse> } | null = null;
function useMap(): Record<string, CatUse> {
  if (!useCache || Date.now() - useCache.at > 3_000) {
    try {
      useCache = {
        at: Date.now(),
        m: JSON.parse(localStorage.getItem(USE_KEY) || "{}") as Record<string, CatUse>,
      };
    } catch {
      useCache = { at: Date.now(), m: {} };
    }
  }
  return useCache.m;
}

/** 分类使用记账（保存落点调用；同写缓存对象，TTL 内读侧立即可见）。 */
export function noteCatUsed(cat: string): void {
  if (!cat) return;
  try {
    const m = useMap();
    m[cat] = { n: (m[cat]?.n ?? 0) + 1, at: Date.now() };
    localStorage.setItem(USE_KEY, JSON.stringify(m));
  } catch {
    /* 隐私模式/配额——静默降级为无常用序 */
  }
}

/** 常用度比较：次数降序 → 最近使用降序 → 字典序（确定性基序）。 */
function cmpUse(a: string, b: string): number {
  const m = useMap();
  const ua = m[a];
  const ub = m[b];
  return (ub?.n ?? 0) - (ua?.n ?? 0) || (ub?.at ?? 0) - (ua?.at ?? 0) || a.localeCompare(b);
}

// ─── 候选与排序（纯函数，建议条消费）───
export interface CatSuggestion {
  /** 补全插入的 token 体（不含触发符，如 "生意/进货"）。 */
  insert: string;
  /** 去重键（小写全路径，待办/今日带前缀区隔）。 */
  key: string;
  /** 显示末段（同快录分类菜单的平铺口径）。 */
  label: string;
  /** 全路径（chip title 提示 / 子类前缀段展示）。 */
  full: string;
  /** 待办虚拟分类（不存 category，token 走 /待办 固定词族）。 */
  todo?: boolean;
  /** 今日待办虚拟分类（2026-11-21 collector_019f9b06：不存 category，token
   *  走 /今日 固定词族——todo+todayAt，今日执行组 + 悬浮待办可见）。 */
  today?: boolean;
}

/** 联想候选：无前缀（刚敲触发符）= 全量按常用度；有前缀 = **首候选保存
 *  落点口径**（aliasTarget > matchCat，装饰/保存/联想一致）→ 待办（词族
 *  前缀，CJK 单字起认/拉丁 2 字起认）→ matchCat 分级各 tier（tier 内常用
 *  度）。候选源 = 词表 ∪ 系统分类（TRIGGER_CATS 词表未收录的——如「提醒」
 *  靠条目聚合存在，联想口径补齐；待办单列虚拟项）。 */
export function suggestCats(prefix: string, cats: string[]): CatSuggestion[] {
  const base = [...new Set([...cats, ...TRIGGER_CATS.filter((c) => c !== TODO_CAT)])];
  const p = prefix.trim().toLowerCase().replace(/[／、》]/g, "/");
  const out: CatSuggestion[] = [];
  const seen = new Set<string>();
  const add = (full: string, virt?: "todo" | "today") => {
    const key = (virt ? virt + ":" : "") + full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ insert: full, key, label: lastSeg(full), full, todo: virt === "todo", today: virt === "today" });
  };
  const todoWords = triggerWordsOf(TODO_CAT);
  const todoWord = todoWords[0] ?? TODO_CAT;
  // 今日规范词（插入补全用首个内置词——cat-triggers 的 TODAY_TRIGGER_WORDS
  // 是固定词表，联想补全取规范中文词）
  const todayWord = todayTriggerWords()[0] ?? "今日";
  if (!p) {
    add(todoWord, "todo");
    add(todayWord, "today");
    for (const c of base) add(c);
    return out.sort((a, b) => cmpUse(a.full, b.full));
  }
  const first = aliasTarget(p) ?? matchCat(p, base);
  // 完整命中（token 已生效——CatHintBar 已显示「将归入 X」确认）= 联想退场
  // （2026-11-02 collector_251e78de 用户实锤「上边都显示将归入疑问了，下边
  // 还有一个带文件夹图标的疑问，重复了吧」）：联想的本职是半途补全，敲完
  // 整词后只剩重复噪音；别名形态（`/q`→疑问）同样算已生效；子类前缀
  // （`/生意` 命中「生意/进货」）不算完整——继续提示更深的完整路径
  if (aliasTarget(p) != null || (first != null && first.toLowerCase() === p)) return [];
  if (first) add(first);
  // 待办词族前缀（`/待`、`/to`）：完整词才算 token——前缀态先补全再生效
  if (todoWords.some((w) => w.startsWith(p) && (/[一-鿿]/.test(p) || p.length >= 2)))
    add(todoWord, "todo");
  // 今日词族前缀（`/今`，2026-11-21 collector_019f9b06）：同待办前缀口径
  if (todayTriggerWords().some((w) => w.startsWith(p) && (/[一-鿿]/.test(p) || p.length >= 2)))
    add(todayWord, "today");
  // 别名前缀候选（`/rem` → remind → 提醒）：半途英文词给补全方向（补全落
  // 规范中文词，保存口径不变——前缀态本身不生效，装饰层同口径不上色）
  for (const a of aliasMatches(p)) add(a.cat);
  for (const tier of matchCats(p, base)) {
    for (const c of [...tier].sort(cmpUse)) add(c);
  }
  return out;
}
