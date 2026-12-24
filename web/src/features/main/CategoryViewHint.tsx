// ─── 分类视图头部（提示条 + 描述块，2026-10-06 从 Main 拆出）───
// 提示条：「「分类」· N 条」一行，文件夹图标可点（fe387de3：打开分类菜单
// 并展开当前分类的子类）。描述块（用户定案「放到具体的分类页最开头」）：
// AI 归类依据，点击编辑；meta 带样本数与模型耗时——desc 走 useSetting
//（与 Main 的镜像焐热同源）。
// 快捷删除/归档（2026-11-23 collector_71e30c9d「分类页内支持快捷删除，不用
// 点分类标题右侧的编辑」+ 同条追加「分类也要支持归档，整个分类归档」）：
// 行尾 Archive/垃圾桶直连共享流程（archiveCategory/removeCategory，与编辑
// 面板同款口径）——不必再开 logo 菜单点 Pencil 进面板。仅自定义分类渲染
//（onDelete/onArchive 由调用方 gate：系统分类不可删/归档）。
import { Archive, FolderClosed, Trash2 } from "lucide-react";
import { CatDescBanner } from "@/components/cat-desc-banner";
import { useCatDescs } from "@/lib/category-records";
import { isSystemCat, systemCatLabel } from "@/lib/cats";
import { JEV_ARCHIVED } from "@/lib/jev-archived";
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

/** 分类视图描述块挂载（cat 为 null = 非分类视图，不渲染）。系统分类
 * 「提醒」不渲染（2026-10-14）：语义是系统固定的（带日期自动归入），
 * 无 AI 学习描述、无编辑——与词表隔离的同一原则。
 * jev 归档（2026-10-31 collector_07e0eb4d）：描述块是 jev classify 的
 * criteria 载体（「添加分类描述」/✨ 重学/📜 学习记录全套入口），随
 * JEV_ARCHIVED 整体退出——恢复 = 开关改 false 自动回来；useSetting
 * 保持在短路前调用，hooks 数量恒定。 */
export function CategoryViewBody({ cat }: { cat: string | null }) {
  const [catDesc, setCatDesc] = useCatDescs();
  if (JEV_ARCHIVED || cat === null || isSystemCat(cat)) return null;
  return (
    <CatDescBanner
      cat={cat}
      desc={catDesc[cat]}
      onChange={(u) => setCatDesc(u(catDesc))}
    />
  );
}
