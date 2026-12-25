// ─── 分类弹窗对（归类浮窗 + 分类编辑 sheet）───
// 归类（移动端长按卡片唤起）：归入即收起 + 条目移入分类；toast「查看」直达
// 该分类视图（2026-09-28 用户定案：归类 = 收纳）。分类编辑（菜单项 Pencil）：
// 改名/删除——改名后当前视图跟随（子类体系：路径前缀改写）、删除后回首页。
import { toast } from "sonner";
import { useT } from "@/i18n";
import { CategoryPopover } from "@/components/category-popover";
import { CategoryEditSheet } from "@/components/category-edit-sheet";
import { type Item } from "@/lib/realtime";
import type { CatDesc } from "@/lib/category-descriptions";
import { remapLiftUp, remapRename, systemCatLabel, withinCat } from "@/lib/cats";
import { isTouch } from "@/features/items/actions";

export function CategorySheets({
  categorizing,
  editingCat,
  archivedItems,
  categories,
  menuCategories,
  catCounts,
  unassignedCount,
  inInboxView,
  parentContext,
  allItems,
  resolvedItems,
  viewCategoryRef,
  onCategoriesChange,
  onDescChange,
  onCategorized,
  onExitSelect,
  onCloseCategorizing,
  onCloseEditing,
  setViewCategory,
}: {
  categorizing: { items: Item[]; anchor: HTMLElement | null } | null;
  editingCat: string | null;
  archivedItems: Item[];
  categories: string[];
  menuCategories: string[];
  catCounts: Map<string, number>;
  unassignedCount: number;
  inInboxView: boolean;
  /** 新建分类的父上下文（分类视图里打开 = 该视图路径；否则 null）。 */
  parentContext: string | null;
  allItems: Item[];
  viewCategoryRef: React.RefObject<string | null>;
  onCategoriesChange: (updater: (prev: string[]) => string[]) => void;
  /** 分类描述 map 更新（编辑面板改名/删除时 key 联动——值在分类页描述块编辑）。 */
  onDescChange: (updater: (prev: Record<string, CatDesc>) => Record<string, CatDesc>) => void;
  onCategorized: (cat: string | null) => void;
  onExitSelect: () => void;
  onCloseCategorizing: () => void;
  onCloseEditing: () => void;
  /** 已处理（resolved 未归档）条目池——itemsInCat 三池之一（2026-10-28 修复
   *  「删除/解散分类不生效」：菜单分类/计数聚合含已处理池，改写目标漏了它
   *  → 已处理条目为主的分类删除时空事务静默失败、菜单聚合复活）。 */
  resolvedItems: Item[];
  setViewCategory: (cat: string | null) => void;
}) {
  const { t } = useT();
  return (
    <>
      <CategoryPopover
        target={categorizing}
        categories={menuCategories}
        counts={catCounts}
        unassignedCount={unassignedCount}
        inInboxView={inInboxView}
        parentContext={parentContext}
        onCategoriesChange={onCategoriesChange}
        onCategorized={(cat) => {
          // 移动端 toast 精简（2026-09-28 用户定）；批量显示条数。展示名过
          // 系统分类映射（存储值恒中文）；「查看」跳转仍传原始存储值
          const n = categorizing?.items.length ?? 1;
          const base =
            cat === null
              ? n > 1 ? t("cat.movedInboxMany", { n }) : t("cat.movedInboxOne")
              : n > 1
                ? t("cat.movedCatMany", { n, cat: systemCatLabel(t, cat) ?? cat })
                : t("cat.movedCatOne", { cat: systemCatLabel(t, cat) ?? cat });
          toast.success(
            isTouch || cat === null ? base : `${base}${t("cat.movedCatSuffix")}`,
            {
              duration: 5000,
              action: { label: t("cat.view"), onClick: () => onCategorized(cat) },
            }
          );
          // 批量归类完退出多选（2026-09-29 用户定；移回收集箱同权——
          //  2026-10-06 用户实锤「移动到某个分类后操作栏没隐藏」）：选中集
          //  已归走，工具条收起回常态
          if (n > 1) onExitSelect();
        }}
        onClose={onCloseCategorizing}
      />
      {/* 分类编辑（分类菜单项 Pencil 按钮）：改名/删除——目标 = 该分类整个
          子树（含子类与归档条目） */}
      <CategoryEditSheet
        category={editingCat}
        categories={categories}
        onCategoriesChange={onCategoriesChange}
        onDescChange={onDescChange}
        itemsInCat={
          editingCat !== null
            ? [...allItems, ...resolvedItems, ...archivedItems].filter((it) => {
                const c = it.category;
                return c != null && withinCat(editingCat, c);
              })
            : []
        }
        onRenamed={(from, to) => {
          // 当前视图在改名子树里 → 视图路径跟随前缀改写
          const cur = viewCategoryRef.current;
          if (cur !== null) {
            const next = remapRename(cur, from, to);
            if (next !== cur) setViewCategory(next);
          }
        }}
        onDeleted={(cat, next, lift) => {
          // 删除分类（内容上移）：浏览被删分类 → 跟去父类；子类视图路径改写。
          // 删除全部：浏览该子树 → 回首页
          const cur = viewCategoryRef.current;
          if (cur === null) return;
          if (cur === cat) setViewCategory(next);
          else if (withinCat(cat, cur))
            setViewCategory(lift ? remapLiftUp(cur, cat) : null);
        }}
        onClose={onCloseEditing}
      />
    </>
  );
}
