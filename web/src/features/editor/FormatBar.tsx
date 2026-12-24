import { useEditorState, type Editor } from "@tiptap/react";
import { Bold, ChevronDown, Code2, CodeXml, FileText, Italic, List, ListChecks, ListOrdered, Quote, Redo2, SquareCode, Strikethrough, Undo2 } from "lucide-react";
import { useT } from "@/i18n";

type Level = 1 | 2 | 3 | 4 | 5 | 6;
const formats = [
  { name: "bold", icon: Bold, run: (e: Editor) => e.chain().focus().toggleBold().run() },
  { name: "italic", icon: Italic, run: (e: Editor) => e.chain().focus().toggleItalic().run() },
  { name: "strike", icon: Strikethrough, run: (e: Editor) => e.chain().focus().toggleStrike().run() },
  { name: "code", icon: Code2, run: (e: Editor) => e.chain().focus().toggleCode().run() },
  { name: "bulletList", icon: List, run: (e: Editor) => e.chain().focus().toggleBulletList().run() },
  { name: "orderedList", icon: ListOrdered, run: (e: Editor) => e.chain().focus().toggleOrderedList().run() },
  { name: "taskList", icon: ListChecks, run: (e: Editor) => e.chain().focus().toggleTaskList().run() },
  { name: "blockquote", icon: Quote, run: (e: Editor) => e.chain().focus().toggleBlockquote().run() },
  { name: "codeBlock", icon: SquareCode, run: (e: Editor) => e.chain().focus().toggleCodeBlock().run() },
  { name: "undo", icon: Undo2, run: (e: Editor) => e.chain().focus().undo().run() },
  { name: "redo", icon: Redo2, run: (e: Editor) => e.chain().focus().redo().run() },
] as const;

export function FormatBar({ editor, source, onSwitch }: {
  editor: Editor;
  source: boolean;
  onSwitch: () => void;
}) {
  const { t } = useT();
  const state = useEditorState({
    editor,
    selector: ({ editor: ed }) => ed && !ed.isDestroyed ? {
      level: ed.getAttributes("heading").level || 0,
      active: formats.map(f => ed.isActive(f.name)),
      undo: ed.can().undo(), redo: ed.can().redo(),
    } : null,
  });
  const level = state?.level ?? 0;
  const heading = (n: number) => n ? t("ed.format.heading", { n }) : t("ed.format.paragraph");
  return (
    <div className="edit-format" role="group" aria-label={t("ed.format.label")}>
      {source ? <span className="edit-source-label"><CodeXml size={16} />Markdown</span> : (
        <div className="edit-tools">
          <label className="edit-block-picker">
            {heading(level)} <ChevronDown size={13} />
            <select aria-label={t("ed.format.block")} value={level} disabled={!state}
              onChange={e => {
                const n = Number(e.target.value) as Level | 0;
                if (n) editor?.chain().focus().setHeading({ level: n }).run();
                else editor?.chain().focus().setParagraph().run();
              }}>
              {[0, 1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{heading(n)}</option>)}
            </select>
          </label>
          {formats.map(({ name, icon: Icon, run }, i) => {
            const history = name === "undo" || name === "redo";
            const title = t(`ed.format.${name}`);
            return (
              <button key={name} type="button" title={title} aria-label={title}
                className={["bold", "bulletList", "blockquote", "undo"].includes(name) ? "edit-divider" : ""}
                disabled={!state || (history && !state[name])}
                aria-pressed={history ? undefined : !!state?.active[i]}
                onMouseDown={e => e.preventDefault()}
                onClick={() => editor && !editor.isDestroyed && run(editor)}>
                <Icon size={16} />
              </button>
            );
          })}
        </div>
      )}
      <button type="button" className="edit-mode" onClick={onSwitch} disabled={!state}>
        {source ? <FileText size={15} /> : <CodeXml size={16} />}
        {t(source ? "ed.format.visual" : "ed.format.source")}
      </button>
    </div>
  );
}
