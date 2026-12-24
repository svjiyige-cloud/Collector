// 编辑路径 idle 预热（2026-12-10 collector_3beb9e55「编辑 sheet 刚打开输入
// 卡死，后边好很多」）——
// 冷帧实测（Chrome，同款扩展）：同一页内首次 setContent(典型条目) 10-32ms、
// 首键 19ms；第二次 parse 2-3ms、之后每键 0.4ms——「后边好很多」= 冷执行
// （markdown-it / ProseMirror / 序列化链首次 JIT）。Android WebView 冷机按
// 3-10x 放大，首开面板的 setContent + 首键就顶成可见卡顿。
// 这里在 idle 用同款扩展离屏起一次编辑器，跑「parse → 输入事务 → 序列化 →
// destroy」把冷路径提前热掉，真实首开只剩热态成本（实测 10→2.7ms）。
// ⚠️ 刻意不抽公共扩展工厂：预热只求覆盖同构热路径，配置漂移只损失覆盖度、
// 不影响行为（真实编辑器状态由 QuickSheet 的 useEditor 实例独占）。
// ⚠️ 不聚焦预热编辑器：Android 离屏 contenteditable 拿视图焦点会拉起 IME。
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import { TaskItemCopy } from "@/lib/task-item-ext";
import { QuickCat, QuickTag, QuickWhen, SingleHeading } from "@/components/quick-capture";
import { QuickDelay } from "@/lib/delay-deco";
import { QuickCatSuggest } from "@/lib/cat-suggest";
import { QuickPush, QuickPushSuggest } from "@/lib/push-deco";
import { QuickMention } from "@/lib/quick-mention";
import { CodeHighlight } from "@/lib/editor-highlight";
import { ImageExt } from "@/lib/editor-images";
import { EDITOR_LINK_OPTIONS } from "@/lib/editor-link";
import { NO_IME_SUGGEST_PM } from "@/lib/input-attrs";
import { EDITOR_CLASS, getMd } from "./quick-sheet-utils";

let warmEditor: Editor | null = null;
let warmHost: HTMLDivElement | null = null;
let warmScheduled = false;

const WARM_MD = [
  "# 预热标题",
  "",
  "这是一段用于预热 markdown 解析与渲染路径的正文，包含常见的中文标点、链接 https://example.com 与行内代码 `pnpm build`。",
  "",
  "- 列表一",
  "- 列表二",
  "",
  "- [ ] 待办",
  "",
  "```ts",
  "const a = 1;",
  "```",
  "",
  "明天上午十点 #标签 /工作 》测试频道 ~10:30 ",
].join("\n");

function warmIdle(fn: () => void) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => fn(), { timeout: 1500 });
  else window.setTimeout(fn, 600);
}

function cleanupWarmEditor() {
  try {
    warmEditor?.destroy();
  } catch {
    /* 已销毁 */
  }
  warmEditor = null;
  warmHost?.remove();
  warmHost = null;
}

/** idle 预热 QuickSheet 的编辑/输入路径（幂等；失败静默不影响主流程）。 */
export function prewarmQuickEditor() {
  if (warmScheduled || typeof document === "undefined") return;
  warmScheduled = true;
  warmIdle(() => {
    try {
      const host = document.createElement("div");
      host.setAttribute("aria-hidden", "true");
      // 离屏但仍可布局：markdown→DOM 解析与 PM 渲染都走真实路径
      host.style.cssText =
        "position:fixed;left:-9999px;top:0;width:360px;height:240px;overflow:hidden;opacity:0;pointer-events:none;contain:strict";
      document.body.appendChild(host);
      warmHost = host;
      warmEditor = new Editor({
        element: host,
        extensions: [
          StarterKit.configure({
            heading: { levels: [1, 2, 3] },
            codeBlock: false,
            link: EDITOR_LINK_OPTIONS,
          }),
          CodeHighlight,
          TaskList,
          TaskItemCopy.configure({ nested: true }),
          Placeholder.configure({ placeholder: "" }),
          ImageExt,
          QuickTag,
          QuickMention,
          QuickCat.configure({ cats: () => ["工作"] }),
          QuickCatSuggest,
          QuickPush.configure({ names: () => ["测试频道"] }),
          QuickPushSuggest.configure({ names: () => ["测试频道"] }),
          QuickWhen.configure({ active: () => true }),
          QuickDelay.configure({ active: () => true }),
          SingleHeading.configure({ active: () => true, onBlocked: () => {} }),
          Markdown.configure({
            html: false,
            linkify: false,
            breaks: false,
            transformPastedText: true,
            transformCopiedText: true,
          }),
        ],
        content: "",
        editorProps: { attributes: { class: EDITOR_CLASS, ...NO_IME_SUGGEST_PM } },
      });
      warmEditor.commands.setContent(WARM_MD, { emitUpdate: false });
    } catch {
      cleanupWarmEditor();
      return;
    }
    // 第二拍：输入事务（装饰/输入规则重算）+ getMd 序列化，再销毁
    warmIdle(() => {
      try {
        const ed = warmEditor;
        if (ed && !ed.isDestroyed) {
          const end = ed.state.doc.content.size;
          if (end > 1) {
            ed.commands.setTextSelection(end - 1);
            for (let i = 0; i < 12; i++) {
              const pos = ed.state.selection.from;
              ed.view.dispatch(ed.state.tr.insertText("预", pos, pos));
            }
            void getMd(ed);
          }
        }
      } catch {
        /* 预热失败不影响主流程 */
      } finally {
        cleanupWarmEditor();
      }
    });
  });
}
