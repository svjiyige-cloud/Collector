/**
 * quick 窗草稿暂存（2026-11-07 collector_90f6438c 用户需求「允许 /草稿，
 * 暂存当前 quick 窗的内容，作为草稿。下次点 quick 窗上的草稿图标唤起继续。
 * 所有草稿都放到一个 quick 窗内，以 `--` 分隔（加换行）」）：
 * - `/草稿` 指令 token：保存动作整体变为「暂存」——剥 token 的剩余内容
 *   进本栈（FIFO 上限 20），清稿关窗，不建条目、不走归类/提醒/发送链；
 * - 草稿图标（quick 窗 header）唤起：整栈取出、`--` 分隔拼进一个窗里
 *   继续编辑（空文档填入，有内容追加）。
 *
 * 与既有草稿体系的分工：draft.ts 的 draft-quick 主草稿是「正在写的这一
 * 份」（编辑期防抖落盘）；本栈是「主动搁置的多份」。唤起 = 整栈消费
 * （内容进窗后 Esc 不保存也不丢——onUpdate 已把它落进主草稿键兜底）。
 * 本机 localStorage（仅本机状态，不进 settings 云端），账号切换随
 * account-scope 清单一起弃。
 */
const STASH_KEY = "collector:quick-stash";
const STASH_MAX = 20;

export interface StashEntry {
  md: string;
  at: number;
}

/** 拼接分隔（用户口径「以 `--` 分隔（加换行）」）：`--` 独立成行、前后
 * 空行——markdown 段落独立，相邻草稿首尾行不黏并成一段。 */
export const STASH_SEP = "\n\n--\n\n";

export const joinStash = (list: StashEntry[]): string =>
  list.map((e) => e.md).join(STASH_SEP);

/** 指令词面（取消集合 key / 装饰 name 单点——保存门、点击取消、装饰扫描共用） */
export const STASH_WORD = "草稿";

/**
 * `/草稿` 指令 token（命令不是分类，不进 quick-parse 词表链）：触发符与
 * CAT_TOKEN 同源（/／、——中文输入法免切符号页；`》` 2026-11-20 退役，
 * 专职公共项目推送，collector_96d69c12），词面精确「草稿」或 draft，
 * 尾边界空白/行末（`/草稿x`、`/草稿。接文` 这类紧贴文字不算指令——那是
 * 分类路径形态）。
 */
const STASH_TOKEN = /(?<=^|\s)[/／、](?:草稿|draft)(?=\s|$)/;

/** 全局形态（装饰扫描/掩蔽用——quick-extensions 的 scanCatTokens 在掩蔽
 *  后的等长文本上 matchAll）。 */
export const STASH_TOKEN_G = /(?<=^|\s)[/／、](?:草稿|draft)(?=\s|$)/g;

/** 指令 token 掩蔽（等长替换为空格——索引与原文对位）：quick-extensions
 *  的分类扫描在掩蔽文本上跑，`/草稿` 指令优先于分类词表（用户词表有近似
 *  「草稿」名时命令仍生效——内置直达先例如 /q 别名 > 词表模糊）。 */
export function maskStashTokens(s: string): string {
  return s.replace(STASH_TOKEN_G, (m) => " ".repeat(m.length));
}

export const hasStashToken = (s: string): boolean => STASH_TOKEN.test(s);

/** 单次剥除（内部用）：剥掉首个指令 token，无 token 返回 null。 */
function stripOnce(s: string): string | null {
  const m = STASH_TOKEN.exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index);
  const after = s.slice(m.index + m[0].length);
  const lineStart = before.lastIndexOf("\n") + 1;
  const nlAt = after.indexOf("\n");
  const restOfLine = nlAt === -1 ? after : after.slice(0, nlAt);
  if (before.slice(lineStart).trim() === "" && restOfLine.trim() === "") {
    // 纯指令行：整行吞掉（含行尾换行），多出空行收拢
    const head = before.slice(0, lineStart);
    const tail = nlAt === -1 ? "" : after.slice(nlAt + 1);
    return (head + tail).replace(/^\n+/, "").replace(/\n{3,}/g, "\n\n").trim();
  }
  return (before + after).replace(/ {2,}/g, " ").trim();
}

/**
 * 剥除指令 token（多个全剥），返回剩余正文；无 token 返回 null（调用方
 * 据此分流正常保存/暂存）。纯指令行（行内除 token 外无内容）整行丢弃
 * ——对齐 `/分类` token 的剥除口径，不留空行；行中指令剥除后收拢空格。
 */
export function stripStashToken(s: string): string | null {
  let out: string | null = null;
  for (let cur = s, r = stripOnce(cur); r != null; cur = r, r = stripOnce(cur)) {
    out = r;
  }
  return out;
}

export function readQuickStash(): StashEntry[] {
  try {
    const raw = localStorage.getItem(STASH_KEY);
    if (!raw) return [];
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (e): e is StashEntry =>
        !!e && typeof (e as StashEntry).md === "string" && (e as StashEntry).md.trim() !== ""
    );
  } catch {
    return [];
  }
}

export function pushQuickStash(md: string): boolean {
  const text = md.trim();
  if (!text) return false;
  const list = readQuickStash();
  list.push({ md: text, at: Date.now() });
  try {
    localStorage.setItem(STASH_KEY, JSON.stringify(list.slice(-STASH_MAX)));
    return true;
  } catch {
    return false;
  }
}

/** 唤起：整栈取出并清空——内容进了窗 = 草稿已消费（Esc 不存也不丢，
 * onUpdate 已把内容落进主草稿键）。空栈原样返回 []。 */
export function takeQuickStash(): StashEntry[] {
  const list = readQuickStash();
  if (list.length) {
    try {
      localStorage.removeItem(STASH_KEY);
    } catch {
      /* 尽力而为 */
    }
  }
  return list;
}
