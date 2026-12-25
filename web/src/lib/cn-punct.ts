// ─── 中文标点归一（2026-10-28 collector_d9950258 用户需求「Collector MCP
//     那边发的通知，要用中文标点！！！不要混用英文的！」）───
// ⚠️ 正源 = 仓库根 src/punct.ts（MCP 写侧单点）——本文件是**前端展示层副本**
//（2026-11-07 collector_838e5ae7「收到的消息中文夹英文标点，展示侧归一」：
// 成员输入习惯无法约束，展示层兜底）。实现逐行一致，改动需两侧同步。
// 通知条目（App 通知横幅/通知中心，用户直接读）的标题与正文：紧邻中文的
// 英文标点自动转中文标点。各 agent 会话写法不一（英文逗号/冒号混中文高频，
// 2026-10-28 clamshell 巡检报告实锤），MCP 写侧统一归一——源头写对与否
// 都不再漏。纯函数、零依赖（scripts/fix-notice-punct.mjs 单独 import 本模块）。
//
// 邻接判定的松紧（防误伤与防漏转的平衡）：
// - 紧邻：标点任一侧直接是中文（汉字/中文标点）→ 转换。覆盖绝大多数场景。
// - 松邻接（, ; 与 ( 的前向）：中文句子里夹的拉丁 token（「连续 6h+,v7 巡检」
//   「**设计行为**(注…)」）——跨过 token/markup（**、__）后**隔着空白**或
//   （仅 markup 穿越时可直接）落在中文上才转。「隔着空白」是硬条件：
//   node:20、2026-10-28T04:00 这类**无空格紧贴**的 token 内冒号永远不转。
// - : ? ! 不做松邻接（kind: patrol、exit=0? 这类记号保持原样）。
// - . → 。 仅前邻中文（含 markup 穿越）且后邻非字母/数字/点/连字符
//   （排除版本号 0.29.9 与省略号…）。
// - ( ) 配对：`(` 判转后其配对 `)` 一并转；反过来右括号已转或本就是全角 `）`
//   （括号里有中文）而配对的 `(` 没转时，`(` 一并转——只转一半会留下
//   「4004(Chrome 在用）」（2026-12-25 collector_9b177c81 值守补：存量通知里
//   55 处半边括号）。全角括号也入账，作者手写的「(…）」「（…)」同样配平；嵌套
//   各记各的。markdown 链接 `](url)` 的括号整体原样；孤立 `)`（本行没有配对
//   的括号）仅**紧邻**前中文时转。
// 代码语义保护：fence 代码块整行、行内 code span、http(s):// URL 原样。
// 幂等：产物是中文标点自身，再跑一遍不变。

const CJK = /[\p{Script=Han}、。—…「-』！，：；？（）]/u;
const TOKEN = /[A-Za-z0-9+@#%&/=^$|._~-]/u; // 拉丁 token（含版本号/路径字符）
const MARKUP = /[*_]/; // markdown 强调标记

const isCjk = (ch: string | undefined): boolean => (ch === undefined ? false : CJK.test(ch));

/** 向前（已产出方向）找中文：跨 MARKUP* → TOKEN* →（隔着空白 → 中文，
 *  或仅当穿越过 MARKUP 时允许直接贴上中文）。out 为已转换的产出，
 *  天然把 `（` 等产物当中文侧。 */
function cjkBefore(out: string): boolean {
  let i = out.length - 1;
  let markup = false;
  while (i >= 0 && MARKUP.test(out[i]!)) {
    markup = true;
    i--;
  }
  let token = false;
  while (i >= 0 && TOKEN.test(out[i]!)) {
    token = true;
    i--;
  }
  if (i < 0) return false;
  if (isCjk(out[i])) return markup || !token; // 紧贴：仅 markup 穿越算数；token 穿越必须有空白
  if (/\s/.test(out[i]!)) {
    while (i >= 0 && /\s/.test(out[i]!)) i--;
    return i >= 0 && isCjk(out[i]!);
  }
  return false;
}

/** 向后找中文（, ; 的松邻接用）：跨 TOKEN* → 隔着空白 → 中文才算。 */
function cjkAfterWs(line: string, from: number): boolean {
  let i = from;
  while (i < line.length && TOKEN.test(line[i]!)) i++;
  if (i < line.length && /\s/.test(line[i]!)) {
    while (i < line.length && /\s/.test(line[i]!)) i++;
    return i < line.length && isCjk(line[i]!);
  }
  return false;
}

const URL_AT = /^https?:\/\//;
const URL_STOP = /[\s\p{Script=Han}「」『』（）“”"’']/u;

function normalizeLine(line: string): string {
  let out = "";
  let i = 0;
  // 括号配对记账：每个左括号（半角或全角）记它落在 out 的位置、是否已转、是否
  // markdown 链接 `](`。嵌套各记各的（只数「已转的 (」个数会分不清层级）。
  const parens: { index: number; converted: boolean; link: boolean }[] = [];
  while (i < line.length) {
    const c = line[i]!;
    // 行内 code span：`…` 整段原样（未闭合到行尾同样原样）
    if (c === "`") {
      let j = i + 1;
      while (j < line.length && line[j] !== "`") j++;
      const end = j < line.length ? j : line.length - 1;
      out += line.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    // URL：到空白/中文/引号为止原样——URL 里的 :/?/#&= 都在保护区内
    if (URL_AT.test(line.slice(i, i + 8))) {
      let j = i;
      // 链接目标 [t](https://…) 的收尾 `)` 不在 URL_STOP 里，会被原样段一并带走——
      // 链接左括号那条记账随之作废（就地弹出）：留着会被本行后面落单的 `)` 当成
      // 自己的配对，贴着汉字也不转（2026-12-25 collector_9b177c81 值守补）。
      // 产出不变，只纠记账；URL 里成对的括号按深度跳过。
      let inLink = parens[parens.length - 1]?.link === true;
      let depth = 0;
      while (j < line.length && !URL_STOP.test(line[j]!)) {
        if (inLink && line[j] === "(") depth++;
        else if (inLink && line[j] === ")") {
          if (depth > 0) depth--;
          else {
            parens.pop();
            inLink = false;
          }
        }
        j++;
      }
      out += line.slice(i, j);
      i = j;
      continue;
    }
    const prev = out.length > 0 ? out[out.length - 1] : undefined;
    const next = i + 1 < line.length ? line[i + 1] : undefined;
    if (c === "," || c === ";") {
      // 千分位数字保护（2026-11-19 collector_8ccaee14「1，152」用户实锤）：
      // 逗号两侧都是数字 = 数字内部的千分位分隔符（1,152 / 12,345,678），
      // 不是句读——紧邻/松邻接（「中文␣1,152」「1,152␣中文」都会命中松邻接）
      // 一律放行原样，任何邻接判定不得吞进数字里边。仅 `;` 理论不出现此形
      // （1;152 非千分位），同守卫零成本顺带。
      const inNumber = /[0-9]/.test(prev ?? "") && /[0-9]/.test(next ?? "");
      // HTML 实体保护（2026-12-05 collector_1fe3811b 更新日志归一实锤
      // 「转义成 -&gt; 的问题」的实体收尾分号被吞）：out 尾部是 `&字母串`
      // 形态 = 实体前缀，`;` 是语法部分不是句读——不转。
      const entityTail = c === ";" && /&[A-Za-z]+$/.test(out);
      out += !entityTail && !inNumber && (isCjk(prev) || isCjk(next) || cjkBefore(out) || cjkAfterWs(line, i + 1))
        ? (c === "," ? "，" : "；")
        : c;
    } else if (c === ":" || c === "?" || c === "!") {
      // 注：曾试「前邻拉丁 token 的冒号不转」（护 localhost:端口）——撤销：
      // 「diff:说明」式词条句读与记号冒号形式上不可分，句读是主流形态
      // （用户抱怨的正是它），记号形态由源头写对（code span 包住）解决。
      out += isCjk(prev) || isCjk(next) ? (c === ":" ? "：" : c === "?" ? "？" : "！") : c;
    } else if (c === "(" || c === "（") {
      // markdown 链接 `[t](url)` / `![a](src)` 的 `(` 前邻必是 ]——不转
      const link = c === "(" && prev === "]";
      const converted = c === "（" || isCjk(prev) || (isCjk(next) && !link) || cjkBefore(out);
      parens.push({ index: out.length, converted, link });
      out += converted ? "（" : "(";
    } else if (c === ")" || c === "）") {
      const typed = c === "）"; // 作者自己写的全角右括号
      const open = parens.pop();
      if (open?.link) out += c; // 链接目标整体原样
      else if (open?.converted) out += "）";
      else if (open && (typed || isCjk(prev))) {
        // 括号里有中文（右括号前邻中文，或右括号已是全角）：配对的 `(` 一并转，不留半边
        out = out.slice(0, open.index) + "（" + out.slice(open.index + 1);
        out += "）";
      } else out += (typed || isCjk(prev)) ? "）" : ")"; // 孤立右括号：本行没有配对的左括号
    } else if (c === ".") {
      out += cjkBefore(out) && !TOKEN.test(next ?? "") && next !== "." ? "。" : c;
    } else out += c;
    i++;
  }
  return out;
}

/** 中文语境英文标点归一（fence 行间内容逐行处理；多行文本入口）。 */
export function normalizeCnPunct(text: string): string {
  if (!text) return text;
  let inFence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      return inFence ? line : normalizeLine(line);
    })
    .join("\n");
}
