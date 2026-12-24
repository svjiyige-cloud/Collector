import { useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { CalendarCheck, FolderClosed, ListTodo } from "lucide-react";
import { activeCatSuggestOf, applyCatPick, suggestCats } from "@/lib/cat-suggest";

/** 最多展示候选数（超出 +N，同 MentionSuggestBar）。 */
const MAX = 6;

/**
 * 输入框下方 `/分类` 联想行（2026-10-29 collector_c3f18102「输入斜杠的时候，
 * 可以在下边自动提示一些分类啊（常用的排前边）」）：光标紧跟触发符+前缀
 * （含刚敲 `/`）时按 matchCat 分级过滤词表列候选 chip——点击补全
 * （`/前缀` → `/完整路径␣`）；无前缀 = 全量按常用度（catUse 记账），有前缀
 * 首候选 = 保存落点口径（装饰/保存/联想三处一致）。唤起/收口在 cat-suggest
 * 的 plugin state（回填/纯光标移动不弹，同 MentionSuggestBar 家族）。
 * ⚠️ chip 必须 `onPointerDown preventDefault`（IME 纪律，同家族）：编辑器
 * 焦点保持、软键盘不收。无候选不渲染（高度自适应自然收放）。
 * 子类显示末段 + muted 父路径前缀段（title 全路径）。
 */
export function CatSuggestBar({ editor, cats }: { editor: Editor | null; cats: string[] }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? activeCatSuggestOf(e.state) : null),
  });
  if (!active) return null;
  const all = suggestCats(active.text, cats);
  if (!all.length) return null;
  const list = all.slice(0, MAX);
  const rest = all.length - list.length;
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 text-[11px] leading-4 text-muted-foreground">
      {list.map((c) => (
        <button
          key={c.key}
          type="button"
          aria-label={"/" + c.insert}
          title={c.full}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => editor && applyCatPick(editor, c.insert)}
          className="flex shrink-0 items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-foreground transition-colors hover:bg-muted active:bg-muted"
        >
          {c.todo ? (
            <ListTodo className="size-3 shrink-0 text-primary" />
          ) : c.today ? (
            <CalendarCheck className="size-3 shrink-0 text-blue-600 dark:text-blue-400" />
          ) : (
            <FolderClosed className="size-3 shrink-0 text-primary" />
          )}
          <span>{c.label}</span>
          {c.full.length > c.label.length && (
            <span className="text-muted-foreground/70">
              {c.full.slice(0, c.full.length - c.label.length)}
            </span>
          )}
        </button>
      ))}
      {rest > 0 && <span className="px-1 opacity-60">+{rest}</span>}
    </div>
  );
}
