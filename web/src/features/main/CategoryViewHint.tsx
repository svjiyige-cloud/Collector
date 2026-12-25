// ─── 分类视图头部（提示条 + 描述块，2026-10-06 从 Main 拆出）───
// 提示条：「「分类」· N 条」一行，文件夹图标可点（fe387de3：打开分类菜单
// 并展开当前分类的子类。
// 快捷删除/归档（2026-11-23 collector_71e30c9d「分类页内支持快捷删除，不用
// 点分类标题右侧的编辑」+ 同条追加「分类也要支持归档，整个分类归档」）：
// 行尾 Archive/垃圾桶直连共享流程（archiveCategory/removeCategory，与编辑
// 面板同款口径）——不必再开 logo 菜单点 Pencil 进面板。仅自定义分类渲染
//（onDelete/onArchive 由调用方 gate：系统分类不可删/归档）。
import { Archive, FolderClosed, Trash2 } from "lucide-react";
import { systemCatLabel } from "@/lib/cats";
import { useT } from "@/i18n";

export function CategoryViewHint({
  cat,
  count,
  onOpenMenu,
  onArchive,
  onDelete,
}: {
  cat: string;
  count: number;
  onOpenMenu?: () => void;
  /** 整分类归档（2026-11-23 追加）：不传 = 不可归档——按钮不渲染。 */
  onArchive?: () => void;
  /** 快捷删除（2026-11-23 collector_71e30c9d）：不传 = 不可删（系统分类/
   *  调用方未接）——按钮不渲染。 */
  onDelete?: () => void;
}) {
  const { t } = useT(); // i18n 分片 A：提示条文案；系统分类名走展示映射
  return (
    <p className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
      {onOpenMenu && <button
        type="button"
        aria-label={t("catview.subcats")}
        title={t("catview.subcats.title")}
        onClick={onOpenMenu}
        className="rounded-md transition-colors hover:bg-muted hover:text-foreground"
      >
        <FolderClosed className="size-3.5" />
      </button>}
      {t("catview.hint", { cat: systemCatLabel(t, cat) ?? cat, n: count })}
      {(onArchive || onDelete) && <span className="ml-auto" />}
      {onArchive && (
        <button
          type="button"
          aria-label={t("catview.archiveAria")}
          title={t("catview.archiveTitle")}
          onClick={onArchive}
          className="rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
        >
          <Archive className="size-3.5" />
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          aria-label={t("catview.deleteAria")}
          title={t("catview.deleteTitle")}
          onClick={onDelete}
          className="rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-destructive"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </p>
  );
}
