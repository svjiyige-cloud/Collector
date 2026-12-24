/**
 * 分类编辑面板（2026-09-28 用户定案；2026-10-06 子类体系 + 从 category-sheet
 * 拆出独立文件）。改名保留父路径（只改末段）；解散 = 直接条目回收集箱 +
 * 子类提级；删除 = 整个子树条目一起删。词表与条目的路径改写统一走
 * lib/cats.ts 纯函数。2026-10-06 分类描述块（jev 自学习）：描述供 AI 归类
 * 理解分类意图——手工样本喂 glm-5.3-flash 学习生成，手动编辑后不再被自动
 * 覆盖；改名/删除时描述 map 的 key 同步改写。2026-10-28 危险区重设计
 * （collector_198f4eb4「按钮和提示还是有点难看」）：长括号文案按钮改
 * 动作行卡片——动作名与后果说明分离（settings-home 设置组卡片同款语言）。
 */
import { useEffect, useRef, useState } from "react";
import { FolderInput, FolderOutput, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { tCurrent, useT } from "@/i18n";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { deleteToastId } from "@/lib/save-error";
import { deleteToTrash, restoreTrashItem } from "@/lib/trash";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { Input } from "@unified-service/ui/components/input";
import {
  cleanCatSegment,
  withinCat,
  deleteCatPaths,
  deleteDescMap,
  liftUpCatPaths,
  liftUpDescMap,
  lastSeg,
  moveCatPaths,
  remapLiftUp,
  remapMove,
  parentOf,
  remapRename,
  renameCatPaths,
  renameDescMap,
} from "@/lib/cats";
import type { CatDesc } from "@/lib/cat-learn";
import { db } from "@/lib/realtime";
import type { Item } from "@/lib/realtime";
import { tombstones } from "@/lib/snapshot";
import { blockedDelete } from "@/lib/write-guard";

/**
 * 删除分类（整个子树条目一起删）共享流程（2026-11-23 collector_71e30c9d
 * 「分类页内支持快捷删除」从面板 remove 抽出）：确认弹窗（写明范围——子类
 * 名单 + 条数）→ 全量入回收站（30 天可恢复）→ 词表/描述/条目三清 → toast。
 * 面板危险区与分类页提示条垃圾桶按钮共用，返回是否真删了（取消 = false）。
 */
export async function removeCategory({
  category,
  categories,
  itemsInCat: itemsInCatProp,
  onCategoriesChange,
  onDescChange,
  onDeleted,
}: {
  category: string;
  categories: string[];
  /** 该分类子树全部条目（三池 ∪ 快照垫场；内部滤墓碑行——幽灵行 delete 是
   *  无害 no-op，但列表留着会虚增确认弹窗条数）。 */
  itemsInCat: Item[];
  onCategoriesChange: (updater: (prev: string[]) => string[]) => void;
  onDescChange: (updater: (prev: Record<string, CatDesc>) => Record<string, CatDesc>) => void;
  /** 删除后回调（next = 删后该去的视图：连内容删 = null 回首页）。 */
  onDeleted?: (cat: string, next: string | null, lift: boolean) => void;
}): Promise<boolean> {
  // 墓碑行不参与删除（与面板同口径，见 itemsInCat 过滤注释）
  const itemsInCat = itemsInCatProp.filter((it) => !tombstones().has(it.id));
  // 删除守卫（2026-11-25 桌面实锤：删测试分类连坐删成员行，6 条被服务端
  // 行级拒绝——items.delete 实体级清空、admin 也只能删 ownerUid=本人的行）。
  // 后果链：词表已删而成员行删不掉 → 行上 category 残留会把分类「重建」回
  // 来，且回收站里躺着别人行的幽灵恢复项 + toast 虚假宣称全删成功。与
  // confirmAndDelete 同款前置拦截（blockedDelete 混批量整拦：部分成功会让
  // 用户以为全删了，宁可不发），拦下时词表/回收站/描述全不动。
  if (blockedDelete(itemsInCat)) return false;
  (document.activeElement as HTMLElement | null)?.blur?.();
  const kids = categories
    .filter((c) => c !== category && withinCat(category, c))
    .map((c) => lastSeg(c));
  // 子类名单（>4 截断加「等」）与条数整体模板化——确认文案必须写明范围
  const kidList =
    kids.length > 0
      ? kids.slice(0, 4).join(tCurrent("catEdit.kidsSep")) +
        (kids.length > 4 ? tCurrent("catEdit.moreKids") : "")
      : null;
  const scope = tCurrent(kidList ? "catEdit.scopeSub" : "catEdit.scopeOnly", {
    kids: kidList ?? "",
    n: itemsInCat.length,
  });
  const ok = await confirmDialog({
    title: tCurrent("catEdit.confirmTitle", { name: lastSeg(category), scope }),
    description: tCurrent("catEdit.confirmDesc"),
    confirmText: tCurrent("catEdit.confirmBtn"),
    destructive: true,
  });
  if (!ok) return false;
  deleteToTrash(itemsInCat);
  onCategoriesChange((prev) => deleteCatPaths(prev, category));
  onDescChange((prev) => deleteDescMap(prev, category));
  // 删除即撤销（2026-11-24 collector_df491305「凡是删除操作，都要支持撤回」，
  // confirmAndDelete 同款）：恢复条目即恢复分类内容（category 存在条目行上，
  // upsert 回来自带原值，词表随条目重建）。
  const ids = itemsInCat.map((it) => it.id);
  toast.success(tCurrent("catEdit.deletedAll", { cat: category, n: itemsInCat.length }), {
    id: deleteToastId(ids),
    action: {
      label: tCurrent("actions.undo"),
      onClick: () => {
        const restored = ids.map((id) => restoreTrashItem(id)).filter(Boolean);
        if (restored.length > 0) toast.success(tCurrent("actions.restoreDone", { n: restored.length }));
        else toast.error(tCurrent("actions.restoreFail"));
      },
    },
    duration: 8000,
  });
  onDeleted?.(category, null, false);
  return true;
}

/**
 * 归档整个分类（2026-11-23 collector_71e30c9d 追加「分类也要支持归档，
 * 整个分类归档」）：子树内全部未归档条目批量 archived:true（单事务原子），
 * 分类词表保留（归档的是内容不是容器——logo 菜单计数含归档、全归档分类
 * 无待处理自动进「暂无待处理」折叠区，与 collector_25cdd546 咬合）。可逆：
 * 归档视图逐条恢复。确认弹窗非破坏样式（与删除的 destructive 区分）。
 */
export async function archiveCategory({
  category,
  itemsInCat: itemsInCatProp,
}: {
  category: string;
  /** 该分类子树全部条目（三池；内部滤墓碑与已归档行）。 */
  itemsInCat: Item[];
}): Promise<boolean> {
  const itemsInCat = itemsInCatProp
    .filter((it) => !tombstones().has(it.id))
    .filter((it) => !it.archived);
  if (itemsInCat.length === 0) {
    toast.info(tCurrent("catEdit.archiveEmpty", { name: lastSeg(category) }));
    return false;
  }
  const ok = await confirmDialog({
    title: tCurrent("catEdit.archiveConfirmTitle", {
      name: lastSeg(category),
      n: itemsInCat.length,
    }),
    description: tCurrent("catEdit.archiveConfirmDesc"),
    confirmText: tCurrent("catEdit.archiveConfirmBtn"),
  });
  if (!ok) return false;
  // 全字段 update（幽灵行 upsert 修复口径同 catPatch——只送 archived 会把
  // 服务端不存在的幽灵行撞出缺列 409）
  db.transact(
    itemsInCat.map((it) =>
      db.tx.items[it.id].update({
        archived: true,
        category: it.category,
        title: it.title ?? "",
        body: it.body ?? "",
        createdAt: it.createdAt,
      })
    )
  );
  toast.success(tCurrent("catEdit.archivedAll", { n: itemsInCat.length }));
  return true;
}

/**
 * 分类编辑面板（2026-09-28 用户定案：分类菜单项 Pencil 弹出）——打开即进入
 * 改名状态：分类名输入框**聚焦 + 全选**、软键盘直接弹出（长按手势后的短窗
 * 内 mount-effect focus 可拉 IME，QuickSheet 编辑回填同款实证），改完回车/
 * 保存即改词表 + 批量改该分类**及其子类**全部条目（含归档，单事务原子；
 * 2026-10-06 子类体系：rename 前缀整体改写）。
 * 解散（2026-10-06 子类语义）：该分类直接条目回收集箱，**子类提级**（剥
 * 前缀成一级）——收纳结构调整不毁内容。删除：整个子树条目一起删除。
 */
export function CategoryEditSheet({
  category,
  categories,
  itemsInCat: itemsInCatProp,
  onRenamed,
  onDeleted,
  onCategoriesChange,
  onDescChange,
  onClose,
}: {
  /** 编辑目标分类全路径（null = 关闭）。 */
  category: string | null;
  /** 类别词表（settings 行 categories，全路径）。 */
  categories: string[];
  /** 该分类**子树**的全部条目（含已处理/归档——重命名/删除都要覆盖）。 */
  itemsInCat: Item[];
  /** 改名成功回调（old → now）：App 跟随切换视图。 */
  onRenamed?: (from: string, to: string) => void;
  /** 删除回调：App 处理视图跟随。next = 删后该去的视图（内容上移 = 父类；
   *  连内容删 = null 回首页）；lift = 是否「内容上移」形态（子类视图路径
   *  改写 vs 回首页）。 */
  onDeleted?: (cat: string, next: string | null, lift: boolean) => void;
  /** 词表更新（函数式，离线乐观——见 CategoryPopover 同名注释）。 */
  onCategoriesChange: (updater: (prev: string[]) => string[]) => void;
  /** 分类描述 map 更新（改名/删除时 key 同步改写——值在分类页描述块编辑，
   *  2026-10-06 jev 自学习）。 */
  onDescChange: (updater: (prev: Record<string, CatDesc>) => Record<string, CatDesc>) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  // 墓碑行不参与批量改写与删除（2026-10-28 collector_439efb02「分类删不掉」）：
  // itemsInCat 含三池 ∪ 快照垫场——已删条目（含**别端删的**，云端墓碑）可能还
  // 躺在本端快照里被带进来。catPatch 全字段 update 撞服务端不存在的幽灵行会
  // 就地 upsert 把它「写活」复活（d30bda9 防误拒的副作用，audit 实锤 05:37:46
  // 解散操作把已删幽灵写回服务端）；delete 则是无害 no-op。一并滤掉。
  const itemsInCat = itemsInCatProp.filter((it) => !tombstones().has(it.id));
  // 输入框只编辑**末段名**（父路径保留，改名不挪层级）：回填/展示用末段，
  // 保存时再拼回全路径——全路径进 cleanCatSegment 会被当普通名字剥掉 "/"
  const [name, setName] = useState(category ? lastSeg(category) : "");
  /** 转移目标选择态（2026-10-28 转移分类功能）：壳内切换到目标列表。 */
  const [moveTarget, setMoveTarget] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setName(category ? lastSeg(category) : "");
    // 打开即改名态（用户定案）：聚焦 + 全选，键盘随长按手势的激活窗弹出
    if (category !== null) {
      const t = window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 80); // 等 sheet 挂载动画首帧
      return () => window.clearTimeout(t);
    }
    setMoveTarget(false); // 换分类/关闭重置选择态
  }, [category]);

  /** 关闭收键盘（Android WebView 不自动收，显式 blur）。 */
  const closeWithIme = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    onClose();
  };

  /** 批量改写 op——**带 title/body/createdAt 全字段**（2026-10-28 双 bug 修复）：
   *  分类批量写只送 category 时，撞服务端不存在的行（幽灵，历史弃单 create 的
   *  本地残留）会被当 INSERT 缺必填列 409 拒（「解散报错」根因）；带全字段
   *  让幽灵行就地 upsert 修复成真行，批量组织操作不再被单条毒行卡死。 */
  const catPatch = (it: Item, category: string | null) => ({
    category,
    title: it.title ?? "",
    body: it.body ?? "",
    createdAt: it.createdAt,
  });

  const rename = () => {
    const seg = cleanCatSegment(name);
    // 改的是末段名：父路径保留（编辑 "A/B" 改名 → "A/新名"）
    const n = !category
      ? null
      : category.includes("/")
        ? `${category.slice(0, category.lastIndexOf("/"))}/${seg}`
        : seg;
    if (!n || !category) return;
    if (n === category) {
      closeWithIme();
      return;
    }
    if (categories.includes(n)) {
      toast.error(t("catEdit.dupName", { name: n }), { duration: 2500 });
      return;
    }
    onCategoriesChange((prev) => renameCatPaths(prev, category, n));
    onDescChange((prev) => renameDescMap(prev, category, n));
    db.transact(
      itemsInCat.map((it) =>
        db.tx.items[it.id].update(catPatch(it, remapRename(it.category, category, n)))
      )
    );
    toast.success(t("catEdit.renamed", { from: category, to: n }));
    onRenamed?.(category, n);
    closeWithIme();
  };

  /** 删除分类但保留内容（2026-10-06 用户实锤「想删子类节点却只有删除全部」）：
   *  删掉节点本身，**内容上移一级**——直接条目并入父类（顶层则回收集箱）、
   *  子类挂到父类下。非破坏性不确认（真要连内容删有「删除全部」）。 */
  const delCategory = () => {
    if (!category) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const parent = parentOf(category);
    onCategoriesChange((prev) => liftUpCatPaths(prev, category));
    onDescChange((prev) => liftUpDescMap(prev, category));
    db.transact(
      itemsInCat.map((it) =>
        db.tx.items[it.id].update(catPatch(it, remapLiftUp(it.category, category)))
      )
    );
    toast.success(
      itemsInCat.length > 0
        ? parent
          ? t("catEdit.deletedLiftUnder", {
              name: lastSeg(category),
              n: itemsInCat.length,
              parent: lastSeg(parent),
            })
          : t("catEdit.deletedLiftTop", { cat: category, n: itemsInCat.length })
        : t("catEdit.deletedLiftEmpty", { name: lastSeg(category) })
    );
    onDeleted?.(category, parent, true);
    closeWithIme();
  };

  /** 转移分类（2026-10-28 用户需求「转移某个分类下所有条目到另一个分类，
   *  支持子类」）：节点与后代整树挂到目标分类下（相对层级保留），词表 +
   *  条目双改写（路径语义与 rename 同构——视图跟随/描述 key 改写直接复用）。
   *  ⚠️ to 必须不在自身子树内（目标列表已排除，双保险防御循环挂载）。 */
  const move = (to: string) => {
    if (!category || to === category || withinCat(category, to)) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    onCategoriesChange((prev) => moveCatPaths(prev, category, to));
    onDescChange((prev) => renameDescMap(prev, category, to));
    db.transact(
      itemsInCat.map((it) =>
        db.tx.items[it.id].update(catPatch(it, remapMove(it.category, category, to)))
      )
    );
    toast.success(t("catEdit.moved", { from: category, to, n: itemsInCat.length }));
    onRenamed?.(category, to);
    closeWithIme();
  };

  /** 删除（与解散区分，2026-09-29 用户定）：词表删子树 + 该分类**全部**
   *  条目（含子类下的）一起删除。⚠️ 必须确认且**写明范围**（2026-10-06
   *  用户误删事故实锤：想删子类却删了父类——确认文案要点名子类与条数）；
   *  删除前全量入回收站（30 天可恢复，lib/trash.ts）。流程抽共享
   *  removeCategory（2026-11-23 collector_71e30c9d 分类页快捷删除同款）。 */
  const remove = async () => {
    if (!category) return;
    const ok = await removeCategory({
      category,
      categories,
      itemsInCat,
      onCategoriesChange,
      onDescChange,
      onDeleted,
    });
    if (!ok) return;
    closeWithIme();
  };

  // 危险区动作说明（后果按层级/条数分支）：动作名只说「做什么」，后果
  // （并入哪、提级、条数、可恢复）进 muted 副文案——括号长文案塞按钮的时代
  // 过去了（2026-10-28 重设计）
  const n = itemsInCat.length;
  const parent = category !== null ? parentOf(category) : null;
  const dissolveHint =
    category === null
      ? ""
      : n === 0
        ? t("catEdit.dissolveHintEmpty")
        : parent
          ? t("catEdit.dissolveHintUnder", { n, parent: lastSeg(parent) })
          : t("catEdit.dissolveHintTop", { n });
  const deleteHint =
    category === null ? "" : n > 0 ? t("catEdit.deleteHint", { n }) : t("catEdit.deleteHintEmpty");

  // 转移目标列表：排除自身与子树（循环挂载防御）；层级缩进展示全路径词表
  const moveTargets =
    category === null
      ? []
      : categories.filter((c) => c !== category && !withinCat(category, c));

  // 内容块（双壳共用）：drag handle 仅移动端 sheet 形态需要。
  // 转移选择态 = 壳内视图切换（单显规矩：不叠第二层弹窗）
  const body = moveTarget && category !== null ? (
    <div className="flex flex-col gap-3">
      <p className="text-xs leading-snug text-muted-foreground">
        {t("catEdit.moveTargetHint", { cat: category })}
      </p>
      <div className="thin-sb max-h-64 overflow-y-auto rounded-lg border">
        {moveTargets.map((c) => (
          <button
            key={c}
            type="button"
            title={c}
            onClick={() => move(c)}
            className="flex w-full items-center border-b border-border/40 px-3 py-2.5 text-left text-sm transition-colors last:border-0 hover:bg-muted/60"
          >
            <span
              className="truncate"
              style={{ paddingLeft: `${(c.split("/").length - 1) * 14}px` }}
            >
              {lastSeg(c)}
            </span>
          </button>
        ))}
        {moveTargets.length === 0 && (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            {t("catEdit.moveTargetEmpty")}
          </p>
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setMoveTarget(false)}
      >
        {t("common.back")}
      </Button>
    </div>
  ) : (
    <>
      {/* 改名行（移动端打开即聚焦全选——直接进入改名状态） */}
      <div className="flex items-center gap-2">
        <Input
          {...NO_IME_SUGGEST}
          ref={inputRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              rename();
            }
          }}
          placeholder={t("catEdit.namePlaceholder")}
          enterKeyHint="done"
          autoCapitalize="off"
          autoCorrect="off"
          className="h-10 flex-1 rounded-lg text-[15px]"
        />
        <Button
          type="button"
          size="sm"
          onClick={rename}
          disabled={!cleanCatSegment(name) || cleanCatSegment(name) === lastSeg(category ?? "")}
          className="h-10 rounded-lg px-3"
        >
          {t("common.save")}
        </Button>
      </div>
      {/* 转移动作行（2026-10-28 用户需求）：普通色系卡片（非破坏性），点击
          壳内切换到目标选择列表（不叠第二层弹窗） */}
      <button
        type="button"
        onClick={() => {
          (document.activeElement as HTMLElement | null)?.blur?.();
          setMoveTarget(true);
        }}
        className="flex w-full flex-col items-start gap-1 rounded-lg border border-border bg-card/50 p-3 text-left transition-colors hover:bg-muted/60"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <FolderInput className="size-4 shrink-0 text-muted-foreground" />
          {t("catEdit.moveBtn")}
        </span>
        <span className="w-full pl-6 text-xs leading-snug text-muted-foreground">
          {n > 0 ? t("catEdit.moveHint", { n }) : t("catEdit.moveHintEmpty")}
        </span>
      </button>
      {/* 危险区动作行卡片（2026-10-28 重设计：旧「删除分类（内容并入「X」）」
          长括号文案按钮在窄屏挤压难读）——settings-home 设置组卡片同款语言：
          图标 + 短动作名 + muted 后果说明，整行可点（触屏大目标）；删除全部
          行 destructive 色系一眼可辨破坏性；范围确认弹窗纪律不变（remove 内） */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={delCategory}
          className="flex w-full flex-col items-start gap-1 rounded-lg border border-border bg-card/50 p-3 text-left transition-colors hover:bg-muted/60"
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <FolderOutput className="size-4 shrink-0 text-muted-foreground" />
            {t("catEdit.dissolveBtn")}
          </span>
          <span className="w-full pl-6 text-xs leading-snug text-muted-foreground">
            {dissolveHint}
          </span>
        </button>
        <button
          type="button"
          onClick={() => void remove()}
          className="flex w-full flex-col items-start gap-1 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-left transition-colors hover:bg-destructive/10 dark:border-destructive/40 dark:bg-destructive/10"
        >
          <span className="flex items-center gap-2 text-sm font-medium text-destructive">
            <Trash2 className="size-4 shrink-0" />
            {t("catEdit.deleteAllBtn")}
          </span>
          <span className="w-full pl-6 text-xs leading-snug text-muted-foreground">
            {deleteHint}
          </span>
        </button>
      </div>
    </>
  );

  // 统一 Dialog 居中弹窗（2026-09-29 用户定：不分端——移动端也不用 sheet；
  // 键盘弹出时 ime padding 缩视口，Dialog 随可视区居中即悬于键盘上方）
  return (
    <Dialog open={category !== null} onOpenChange={(o) => !o && closeWithIme()}>
      <DialogContent
        finalFocus={false}
        className="flex flex-col gap-3 sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{t("catEdit.title")}</DialogTitle>
          <DialogDescription>
            {category ? t("catEdit.descInfo", { cat: category, n: itemsInCat.length }) : ""}
          </DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}
