/**
 * `/待办` 快录 token（2026-10-28 用户需求「编辑框的 /待办 要触发」——
 * `/分类`、`/疑问` 同族语法）：触发符（`/` 及中文输入法兼容形态 `、`／
 * `／`，与 CAT_TOKEN 同口径——`》` 2026-11-20 退役，专职公共项目推送
 * collector_96d69c12）后跟固定词「待办」= 保存时打 `metadata.todo=true`
 * （与右键菜单「转为待办」同一标记——判定单点 lib/task-list 的 todoOf，
 * 待办 Badge/视图/收集箱隐藏自动跟随，零额外接线）。⚠️ 不写
 * category="待办"：「待办」是虚拟分类（视图由 isTodoItem 算出，条目不存该
 * 分类值），写了会造出同名真分类。
 * 2026-10-29 collector_90311304：固定词升级**动态词表**（cat-triggers 的
 * todoTriggerWords——内置中英双语 `待办/todo/todos/task/tasks/to-dos`，
 * 设置可调）：英文环境 `/todo` 同触发；取消 key = 命中的那个词（细粒度）。
 * 独立成文件（行数守卫，quick-parse 的待办域拆分）：只依赖 text-mask 的
 * 等长掩蔽原语 + cat-triggers 的词表，纯函数零 TipTap/SDK 依赖。与
 * `/分类` 的关键差异：**固定词不进词表模糊匹配**（系统 token，词表有无
 * 近似名都不影响）；`/待办 /工作` 组合合法（待办标记 + 归类并存——待办
 * 是跨分类虚拟视图）。
 * 2026-11-21 collector_019f9b06 用户需求「输入 /今日 触发待办归类，但归属
 * 于今日（待办），会自动出现在全局悬浮待办中」：`/今日` 固定词族并入
 * （今日/today，词表内置不进设置）——today=true **蕴含** todo=true（今日
 * 待办 ⊂ 待办），保存面据此写 metadata.todayAt（今日执行组，setTodayExec
 * 同语义：归入今日 = 转待办 + 今日标记）。
 * ⚠️ 对 todoTokenRe()/todayTokenRe() 只用 replace(g)/matchAll（都从/归
 * lastIndex 0），别用 test()——它会推进共享 lastIndex 让后续 matchAll 漏匹配。
 */
import { maskInlineCode, maskQuoted } from "./text-mask";
import { todoTokenRe, todoTriggerWords, todayTokenRe, todayTriggerWords } from "./cat-triggers";

/** 待办 token 掩蔽（等长换空格，偏移对位同 maskQuoted）：分类扫描
 *  （collectCats / applyAskSearchWord / stripCatTokens / 装饰层 scanCatTokens）
 *  统一先过——`/待办` `/todo` 是系统固定 token 永不进分类词表匹配，防词表
 *  恰有近似名（matchCat 前缀/包含级）抢走 token。2026-11-21 collector_019f9b06
 *  起 `/今日` 同掩蔽（今日词不进 aliases；词表有「今日复盘」类近似名时
 *  `／今日` 仍归今日语义，不被包含级模糊抢走）。 */
export const maskTodoTokens = (s: string): string => {
  if (
    !todoTriggerWords().some((w) => s.includes(w)) &&
    !todayTriggerWords().some((w) => s.includes(w))
  )
    return s;
  return s
    .replace(todoTokenRe(), (m) => " ".repeat(m.length))
    .replace(todayTokenRe(), (m) => " ".repeat(m.length));
};

/** 待办 token 剥除 + 检测（保存路径单点；固定词无词表门——cats 为 null 的
 *  路径同样生效）：fence 行整行跳过、引号/行内 code 内不剥（等长掩蔽对位
 *  ——剥了没打标 = 正文凭空丢字）；行首命中剥后清前导空白，剥完只剩空白
 *  的行整行丢弃（同 stripCatTokens 语义，中段残留空白不额外收缩）。skip
 *  含命中的词（点击高亮取消，2026-10-29 起按词细粒度）= 该 token 退化
 *  普通文本：不检测、不剥除、不打标。
 *  2026-11-21 collector_019f9b06：`/今日` 固定词族并入——today=true 时
 *  todo 恒 true（今日待办 ⊂ 待办，setTodayExec 同语义）；today 单独返回，
 *  保存面据此写 metadata.todayAt（今日执行组）。 */
export function stripTodoTokens(
  text: string,
  skip?: Set<string>
): { text: string; todo: boolean; today: boolean } {
  if (
    !todoTriggerWords().some((w) => text.includes(w)) &&
    !todayTriggerWords().some((w) => text.includes(w))
  )
    return { text, todo: false, today: false };
  let todo = false;
  let today = false;
  let fence = false;
  const out: string[] = [];
  for (const ln of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(ln)) {
      fence = !fence;
      out.push(ln);
      continue;
    }
    if (fence) {
      out.push(ln);
      continue;
    }
    // 掩蔽链只含引号/行内 code（等长对位）——不含 todo 掩蔽（那会把
    // 要找的 token 自己掩掉）；两族正则各扫一遍合并（词表不相交；用户把
    // 今日词配进待办词表的重叠态按位置去重——同 span 只剥一次，today 胜）
    const masked = maskInlineCode(maskQuoted(ln));
    const toks = [
      ...[...masked.matchAll(todoTokenRe())].map((m) => ({ m, today: false })),
      ...[...masked.matchAll(todayTokenRe())].map((m) => ({ m, today: true })),
    ]
      .filter(({ m }) => !skip?.has(m[0]!.slice(1))) // 词 = 去触发符（恒单字符 [/／、]）
      .sort((a, b) => a.m.index - b.m.index);
    if (!toks.length) {
      out.push(ln);
      continue;
    }
    todo = true;
    today = toks.some((t) => t.today) || today;
    let stripped = ln;
    let keptStart = Infinity; // 最近已保留 token 的起点（降序遍历）
    for (let i = toks.length - 1; i >= 0; i--) {
      const m = toks[i]!.m;
      // 重叠/同 span（用户把今日词配进待办词表的双命中）：只剥一次
      if (m.index + m[0]!.length > keptStart) continue;
      keptStart = m.index;
      stripped = stripped.slice(0, m.index) + stripped.slice(m.index + m[0]!.length);
    }
    if (stripped.trim())
      out.push(toks[0]!.m.index === 0 ? stripped.replace(/^\s+/, "") : stripped);
  }
  return { text: out.join("\n"), todo, today };
}
