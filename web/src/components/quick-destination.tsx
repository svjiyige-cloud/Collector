import { FolderClosed, FolderKanban, PictureInPicture2 } from "lucide-react";
import { useEditorState, type Editor } from "@tiptap/react";
import { lastSeg } from "@/lib/cats";
import { isDesktop } from "@/lib/platform";
import { useT } from "@/i18n";
import type { Editing } from "@/features/main/QuickEntry";

export type MainCapture = {
  editing: Extract<Editing, { mode: "new" }>;
  onClose: () => void;
  onCreated?: (id: string, category: string | null, sent?: boolean) => void;
};

// 主窗特有的落点和待办浮窗入口。召回条目时以原条目为准。
export function QuickDestination({ editing, category, onCategory, editor, close }: {
  editing: MainCapture["editing"];
  category: string | null;
  onCategory: (cat: string | null) => void;
  editor: Editor | null;
  close: () => void;
}) {
  const { t } = useT();
  const { cat, proj } = editing;
  const tasks = useEditorState({ editor, selector: ({ editor: ed }) =>
    isDesktop && !!ed?.state.doc.content.content.some(node => node.type.name === "taskList")
  });
  return (
    <>
      {cat && (
        <button type="button" aria-label={category ? t("ed.chip.toInbox") : t("ed.chip.toCat", { cat })}
          className="min-w-0 px-2 text-xs" onClick={() => onCategory(category ? null : cat)}>
          <FolderClosed /><span className="max-w-28 truncate">{category ? lastSeg(category) : t("ed.inbox")}</span>
        </button>
      )}
      {proj && (
        <span title={t("projects.projPillTitle", { name: proj.name })}
          className="mr-1 inline-flex min-w-0 items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs text-primary">
          <FolderKanban className="size-3.5 shrink-0" /><span className="max-w-28 truncate">{proj.name}</span>
        </span>
      )}
      {tasks && (
        <button type="button" aria-label={t("ed.todoFloat")} title={t("ed.todoFloatHint")} onClick={() => {
          void import("@tauri-apps/api/core").then(({ invoke }) => invoke("spawn_todo_float", { target: null })).catch(() => {});
          close();
        }}><PictureInPicture2 /></button>
      )}
    </>
  );
}
