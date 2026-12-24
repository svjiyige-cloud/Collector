/**
 * 保存时智能排版（2026-10-05 用户需求）：中英文之间、中文与数字之间、
 * 引号与外侧文字之间自动插入空格——云端偏好 settings `autoSpacing`
 *（默认关；开启时现有数据也全量处理一遍，见 runSpacingBackfill）。
 *
 * 智能（用户点名「已经有了，就不需要加了。要智能些」）：
 * - **已有空格天然跳过**：规则全部是「紧邻断言」——`中文 abc` 中间有空格
 *   不命中，不会重复插（幂等：跑两遍结果不变，backfill/重复保存安全）；
 * - **代码与语法保护**：fence 代码块 / 行内 code span / URL / #tag token
 *   先按保护片段切分原样保留——`#tag中文` 不被拆（tag 后空格会断 token）、
 *   代码里的 `let x = 1` 不被动、URL 内含中文路径不破坏；
 * - **引号外侧两边加空格**（2026-10-05 二轮「“完整归档”两边也要加空格」
 *   → 2026-10-29 三轮用户需求「就像中英文、中文和数字之间加空格一样」
 *   全面化）：全角引号方向明确，开引号左侧/闭引号右侧紧邻文字（汉字/
 *   数字/拉丁）即加；半角引号开闭同形——包中文的走配对扫描
 *   （spaceHalfQuotePairs）定外侧，包拉丁的用相邻断言（不碰 don't 的
 *   撇号）；反引号是 code 语法，受保护片段不动。
 */
import { db, type Item } from "@/lib/realtime";

/** 保护片段：fence（含未闭合尾）/ 行内 code / URL / tag token。 */
const PROTECT = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`|https?:\/\/[^\s）)]+|#[^\s#，,]+)/g;

const HAN = "\\u4e00-\\u9fff";

/** 引号集（全角 “”‘’「」『』 + 半角 "'——反引号是 code 语法不入此集）。 */
/** 开引号（全角方向明确）；闭引号为其镜像。半角 "' 开闭同形：包中文走
 *  配对扫描（spaceHalfQuotePairs）、包拉丁靠相邻断言（见 spaceSegment）。 */
const Q_OPEN = "“‘「『";
const Q_CLOSE = "”’」』";

/** 外侧紧邻「文字」（汉字/数字/拉丁）才加空格——标点/空白贴合（，“开引号、
 *  行首行尾）是排版惯例不动；紧邻断言与中↔英/数字规则同款，天然幂等。 */
const WORD_ADJ = /[A-Za-z0-9一-鿿]/;
const isHan = (ch: string | undefined) => !!ch && /[一-鿿]/.test(ch);

/** 半角引号配对扫描（2026-10-29 三轮「引号外侧两边加空格」）：半角 "'
 *  开闭同形，单看一侧定不了方向——配对成功才认「包中文的引号对」，对
 *  开/闭引号的外侧加空格。两道防线防英文撇号误伤（don't/it's/y'all）：
 *  - `"` 无撇号用法，配对内侧含汉字即认（引文夹英文也覆盖）；
 *  - `'` 常被当撇号，收紧为开、闭引号内侧**都紧贴汉字**才认。
 *  交替消费（配对无论成败都出栈）；等待配对中遇异种引号保守忽略、
 *  跨行配对跳过。幂等：外侧已有空格不命中 WORD_ADJ。 */
function spaceHalfQuotePairs(seg: string): string {
  const insertAt = new Set<number>();
  let open = -1;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (ch !== "'" && ch !== '"') continue;
    if (open < 0) {
      open = i;
    } else if (ch === seg[open]) {
      const inner = seg.slice(open + 1, i);
      const hanInside = /[一-鿿]/.test(inner);
      const tight = ch === '"' || (isHan(seg[open + 1]) && isHan(seg[i - 1]));
      if (hanInside && tight && !inner.includes("\n")) {
        if (open > 0 && WORD_ADJ.test(seg[open - 1]!)) insertAt.add(open);
        if (i + 1 < seg.length && WORD_ADJ.test(seg[i + 1]!)) insertAt.add(i + 1);
      }
      open = -1;
    } // 异种引号（"' 混用）——保守忽略，等下一个同字符
  }
  if (insertAt.size === 0) return seg;
  let out = "";
  for (let i = 0; i < seg.length; i++) {
    if (insertAt.has(i)) out += " ";
    out += seg[i];
  }
  return out;
}

/** 一段非保护文本的空格化（紧邻断言 = 已有空格天然跳过）。 */
function spaceSegment(seg: string): string {
  // 半角引号包中文：配对扫描先行（定位到配对内侧才知外侧在哪，正则做不了）
  let s = spaceHalfQuotePairs(seg);
  // 汉字 ↔ 拉丁字母/数字（两个方向）
  s = s.replace(new RegExp(`([${HAN}])([A-Za-z0-9])`, "g"), "$1 $2");
  s = s.replace(new RegExp(`([A-Za-z0-9])([${HAN}])`, "g"), "$1 $2");
  // 引号 ↔ **外侧**文字（2026-10-05 二轮「“完整归档”两边」→ 2026-10-29
  // 三轮「就像中英文之间一样」）：全角引号方向明确——开引号左侧/闭引号
  // 右侧紧邻文字（汉字/数字/拉丁）即加，内侧（引号与所包内容之间）保持
  // 贴合不拆对；半角 "' 开闭同形，包中文的配对扫描已先行，这里只管包
  // 拉丁的——lookahead/lookbehind 判「另一侧是拉丁内容」= 引号对外侧，
  // 天然不碰 don't 这类拉丁内部的撇号
  s = s.replace(new RegExp(`([A-Za-z0-9${HAN}])([${Q_OPEN}])`, "g"), "$1 $2");
  s = s.replace(new RegExp(`([${Q_CLOSE}])([A-Za-z0-9${HAN}])`, "g"), "$1 $2");
  s = s.replace(new RegExp(`([${HAN}])(?=['"][A-Za-z0-9])`, "g"), "$1 ");
  s = s.replace(new RegExp(`(?<=[A-Za-z0-9]['"])([${HAN}])`, "g"), " $1");
  return s;
}

/** 智能排版纯函数（幂等）。保护片段切分：split 带捕获组时奇数索引即保护段。 */
export function autoSpacing(text: string): string {
  if (!text) return text;
  return text
    .split(PROTECT)
    .map((seg, i) => (i % 2 === 1 ? seg : spaceSegment(seg)))
    .join("");
}

/** 开关（读 useSetting 镜像；未设置 = false）。 */
export function autoSpacingEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:autoSpacing");
    return raw === null ? false : JSON.parse(raw) === true;
  } catch {
    return false;
  }
}

// ─── 存量处理（开启开关时对现有数据全量跑一遍；attach 模式同 cos-migrate，
// 由 Main 喂全量条目——设置面板触发时才有最新数据可读）───
let itemsRef: Item[] = [];
export function attachSpacingItems(items: Item[]): void {
  itemsRef = items;
}

/** 全量条目格式化：变化的逐条 update（只送 title/body 内容字段）。同步
 *  计算 + transact 入队（SDK 离线队列，断网安全），返回处理条数。幂等——
 *  重跑只处理新输入的未格式化内容。 */
export function runSpacingBackfill(): number {
  let n = 0;
  for (const it of itemsRef) {
    const body = typeof it.body === "string" ? autoSpacing(it.body) : it.body;
    const title = typeof it.title === "string" ? autoSpacing(it.title) : it.title;
    if (body === it.body && title === it.title) continue;
    n++;
    const patch: Record<string, unknown> = {};
    if (body !== it.body) patch.body = body;
    if (title !== it.title) patch.title = title;
    void db.transact(db.tx.items[it.id].update(patch)).catch(() => {});
  }
  return n;
}
