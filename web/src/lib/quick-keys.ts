/**
 * quick 弹窗键位 —— 实际只决定「保存键」是哪个 Enter 组合（换行 = 保存键之外
 * 的一切 Enter：⌘⏎ 保存时 ⏎/⇧⏎/⌥⏎ 都换行）。newline 字段仅供设置文案展示，
 * 运行时不再参与判定（quick-capture handleKeyDown 统一放行非保存 Enter）。
 *
 * 存储：云端 settings entity（个人偏好跨端同步，useSetting 实时生效——主窗改
 * 完 WS 推到 quick 窗）。旧 localStorage `collector:quickKeys` 仅作历史值兜底
 * （云端还没写过时保持用户原选择，下次改动即上云）。“mod” 在 mac 上是 ⌘。
 */

import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { useSetting } from "@/lib/settings";
import { stripLinkMd } from "@/lib/md-normalize";

export interface QuickKeys {
  save: string;
  /** 仅文案展示用（「⏎ 换行 · ⌘⏎ 保存」）；运行时换行 = 非保存键的一切 Enter */
  newline: string;
}

export const QUICK_KEYS_CHOICES: { id: string; keys: QuickKeys }[] = [
  { id: "Enter", keys: { save: "mod+Enter", newline: "Enter" } },
  { id: "alt+Enter", keys: { save: "alt+Enter", newline: "Enter" } },
  { id: "shift+Enter", keys: { save: "Enter", newline: "shift+Enter" } },
];

export const DEFAULT_QUICK_KEYS_ID = "Enter";

/** 旧 localStorage 值（历史偏好）兜底；云端 settings 缺省时用它。 */
export function legacyQuickKeysId(): string {
  try {
    const id = localStorage.getItem("collector:quickKeys");
    if (QUICK_KEYS_CHOICES.some((c) => c.id === id)) return id!;
  } catch {
    /* ignore */
  }
  return DEFAULT_QUICK_KEYS_ID;
}

export function quickKeysById(id: string): QuickKeys {
  return QUICK_KEYS_CHOICES.find((c) => c.id === id)?.keys ?? QUICK_KEYS_CHOICES[0].keys;
}

/** 键位偏好（云端）：[当前选项 id, 写] */
export function useQuickKeysId(): [string, (id: string) => void] {
  return useSetting("quickKeys", legacyQuickKeysId());
}

/** KeyboardEvent → 规范串（如 "shift+Enter"），与选项里的字符串直接比对 */
export function serializeKey(e: {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key: string;
}): string {
  const m = [e.metaKey && "mod", e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && "shift"].filter(
    Boolean
  ) as string[];
  return (m.length ? `${m.join("+")}+` : "") + e.key;
}

/** "mod+Enter" → "⌘⏎"（header 提示用） */
export function prettyKey(k: string): string {
  return k
    .split("+")
    .map((p) => ({ mod: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", Enter: "⏎" })[p] ?? p)
    .join("");
}

/**
 * 「换行」的执行体——与编辑器原生 Enter 同语义的完整命令链：代码块内软换行
 * → 列表内新列表项（splitListItem，含空项末尾退出列表）→ 建相邻段落/空块
 * 提升 → 分段（splitBlock）。链序复刻 tiptap keymap 实际优先级（CodeBlock
 * 100 的 newlineInCode 先于 ListItem 51，base 链兜底）。
 *
 * 两条死路（勿回退）：
 * - commands.enter()：内部 keyboardShortcut("Enter") 派发合成 Enter 事件，
 *   会重新进入调用方的 handleKeyDown——⏎ 保存模式下合成事件被判成保存键
 *   直接触发保存（2026-09-27 实锤「⏎ 保存模式下 ⇧⏎ 不换行」的根源）。
 * - 裸 commands.splitBlock()：只劈 paragraph 一层，有序列表项内换行得到
 *   「项内缩进段」而非下一个编号项（2026-09-30 用户实锤）。
 *
 * fence 行例外（2026-10-04）：```lang / ~~~lang 行尾按 Enter 时放行——
 * 代码块转换由 tiptap 的 input rules 插件完成（@tiptap/core 注册了自己的
 * handleKeyDown：Enter 以 "\n" 为触发字符跑 typing 规则，对应
 * backtickInputRegex 的 \n 分支）。调用方 handleKeyDown（editorProps，优先
 * 于一切插件）若拦下走换行链，转换永远不触发——用户实锤「```curl 回车不出
 * 代码块」，反引号留在段落里被 tiptap-markdown 序列化成 \`\`\`，卡片 fence
 * 也不识别。返回 false（未处理）即放行插件链：规则命中则转换；预检误判时
 * 落到原生 keymap 换行，行为有兜底。代码块内部不放行（宁可不转换，别吞
 * Enter）。
 */
export function newlineLikeEnter(editor: Editor | null | undefined): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { selection } = editor.state;
  const $cursor = selection instanceof TextSelection ? selection.$cursor : null;
  if (
    $cursor &&
    $cursor.parent.type.name !== "codeBlock" &&
    /^(?:```|~~~)[a-z]*$/.test(
      $cursor.parent.textBetween(0, $cursor.parentOffset, undefined, "\ufffc")
    )
  ) {
    return false;
  }
  const c = editor.commands;
  // splitListItem 由 extension-list（StarterKit 内含）注入 Commands 接口；
  // taskItem 是独立节点类型（2026-10-17 待办列表），待办项内 Enter 优先
  // 产生下一个待办项而不是劈成普通段落
  return !!(
    c.newlineInCode() ||
    c.splitListItem("listItem") ||
    c.splitListItem("taskItem") ||
    c.createParagraphNear() ||
    c.liftEmptyBlock() ||
    c.splitBlock()
  );
}

/** 代码块复制出口（2026-10-08 用户实锤「copy 代码块带上了 ```bash 包裹」）：
 *  三编辑器 transformCopiedText 开着（复制保持 markdown 源码），代码块也
 *  被 fence 序列化——但复制「代码」的用户意图是纯命令文本。挂 editorProps
 *  的 clipboardTextSerializer：选中内容是单个 codeBlock（整块选中或块内
 *  选中几行）返回纯代码；其余返回 null 落回 markdown 序列化（粗体/链接
 *  复制保持源码语义不变）。入参用结构化类型（不 import PM 类型，主包
 *  bundle 拆分不动）。 */
export const codeBlockPlainCopy = (slice: {
  content: {
    childCount: number;
    child: (i: number) => { type: { name: string }; textContent: string };
  };
}): string | null => {
  const c = slice.content;
  // 仅单一 codeBlock（整块选中 / 块内选中几行）才还原纯代码；跨块选区
  // 保持 markdown 序列化（fence 是正当的格式边界）
  if (c.childCount === 1 && c.child(0).type.name === "codeBlock")
    return c.child(0).textContent;
  return null;
};

/** quick 窗复制出口（2026-11-20 collector_92a15239 用户需求「直接选中 copy
 *  不要把链接的 md 格式复制下来——命令就应该是纯命令」）：codeBlock 纯代码
 *  优先（codeBlockPlainCopy 原语义）；其余选区走 md 序列化后**链接拍平**
 *  （stripLinkMd——`[text](href)` → 显示文本，fence/行内 code 不动）再进
 *  text/plain。tiptap-markdown 序列化的是选区 slice（与 markdownClipboard
 *  同构——editorProps 层返回非 null 即接管，不再回落插件的 md 原样输出）。
 *  加粗等其他 md 语法保留源码（用户只点名链接；快录文本贴到 md 环境保格
 *  式的既有价值不破坏）。仅 quick 双窗用——主窗 md-editor 保持原样。 */
export const quickClipboardTextSerializer =
  (getEditor: () => Editor | null | undefined) =>
  (slice: {
    content: {
      childCount: number;
      child: (i: number) => { type: { name: string }; textContent: string };
    };
  }): string | null => {
    const code = codeBlockPlainCopy(slice);
    if (code != null) return code;
    const ed = getEditor();
    if (!ed || ed.isDestroyed) return null;
    // tiptap-markdown storage 无公开类型（同 getMd 的安全取值点口径）
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const serializer = (ed.storage as any).markdown?.serializer as
      | { serialize: (c: unknown) => string }
      | undefined;
    if (!serializer?.serialize) return null;
    try {
      return stripLinkMd(serializer.serialize(slice.content));
    } catch {
      return null;
    }
  };
