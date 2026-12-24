// ─── ⌘O 快速进入分类（2026-12-13 collector_b32af797 用户需求「加一个
//     Command + O 唤起快捷命令窗口，方便快速进入某个分类——复用现有搜索
//     改造一下」）───
// 复用 vendor 的 cmdk 命令面板套件（CommandDialog/Input/List/Group/Item，
// @unified-service/ui——键盘导航/模糊筛选/分组全部白送）；数据面 = logo 菜单
// 同源（menuCategories/catCounts/系统分类计数），三组条目：视图（收集箱/
// 归档/收发/公共收集箱）/ 系统分类 / 自建分类（全路径并集平铺，子类带父链
// 面包屑）。选中即 goto 系导航 + 关面板；当前视图条目打勾。
// ⌘O/Ctrl+O 的按键监听在 Main（同 ⌘[/⌘] 的 modalVisible 让位规矩——弹窗
// 开着不抢键；本面板自身是 Dialog，打开期间其他窗口级快捷键自然让位）。
import { useMemo } from "react";
import {
  Archive,
  Bell,
  CalendarClock,
  CircleArrowOutDownRight,
  Compass,
  FolderKanban,
  FolderTree,
  HelpCircle,
  Inbox,
  Link,
  ListChecks,
  ListTodo,
  Send,
  type LucideIcon,
} from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@unified-service/ui/components/command";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import {
  buildCatTree,
  DECISION_CAT,
  EXPLORE_CAT,
  LINK_CAT,
  QUESTION_CAT,
  REMIND_CAT,
  SCHEDULE_CAT,
  TODO_CAT,
  isSystemCat,
  type CatNode,
} from "@/lib/cats";

interface PalEntry {
  /** cmdk 匹配值（自建分类 = 全路径，命中父链字也算）。 */
  value: string;
  /** 展示名。 */
  label: string;
  /** 自建分类的父链面包屑（"工作/子类" 的 "工作/"，无父为空）。 */
  prefix?: string;
  icon: LucideIcon;
  count?: number;
  /** 当前视图命中（条目打勾）。 */
  active: boolean;
  go: () => void;
}

/** 树平铺成面板条目（含后代计数与父链）。 */
const flattenTree = (nodes: CatNode[], out: PalEntry[], go: (cat: string) => void, activeCat: string | null): void => {
  for (const n of nodes) {
    const parent = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/") + 1) : "";
    out.push({
      value: n.path,
      label: n.name,
      prefix: parent,
      icon: FolderTree,
      count: n.total,
      active: activeCat === n.path,
      go: () => go(n.path),
    });
    flattenTree(n.children, out, go, activeCat);
  }
};

export function CatPalette({
  open,
  onOpenChange,
  menuCategories,
  catCounts,
  counts,
  viewCategory,
  viewArchive,
  viewShared,
  viewSent,
  viewProjects,
  gotoView,
  gotoArchive,
  gotoShared,
  gotoSent,
  gotoProjects,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 自建分类全路径并集（Main 的 menuCategories——系统分类已滤）。 */
  menuCategories: string[];
  /** 各路径直接条目计数（未归档全量口径，Main 的 catCounts）。 */
  catCounts: Map<string, number>;
  /** 视图/系统分类计数（与 logo 菜单同源）。 */
  counts: {
    unassignedCount: number;
    archivedCount: number;
    remindCount: number;
    questionCount: number;
    linkCount: number;
    exploreCount: number;
    todoCatCount: number;
    decisionCount: number;
    scheduleCount: number;
    sharedCount: number;
    sentCount: number;
  };
  viewCategory: string | null;
  viewArchive: boolean;
  viewShared: boolean;
  viewSent: boolean;
  viewProjects: boolean;
  gotoView: (cat: string | null) => void;
  gotoArchive: () => void;
  gotoShared: () => void;
  gotoSent: () => void;
  gotoProjects: () => void;
}) {
  const { t } = useT();

  const { viewEntries, sysEntries, customEntries } = useMemo(() => {
    // 视图组（收集箱/归档常驻；收发按有无条目——同 logo 菜单显隐口径）
    const views: PalEntry[] = [
      {
        value: "__inbox",
        label: t("cat.inbox"),
        icon: Inbox,
        count: counts.unassignedCount,
        active: !viewArchive && !viewShared && !viewSent && !viewProjects && viewCategory == null,
        go: () => gotoView(null),
      },
      { value: "__archive", label: t("cat.archive"), icon: Archive, count: counts.archivedCount, active: viewArchive, go: gotoArchive },
    ];
    if (counts.sharedCount > 0)
      views.push({ value: "__shared", label: t("topbar.shared"), icon: CircleArrowOutDownRight, count: counts.sharedCount, active: viewShared, go: gotoShared });
    if (counts.sentCount > 0)
      views.push({ value: "__sent", label: t("topbar.sent"), icon: Send, count: counts.sentCount, active: viewSent, go: gotoSent });
    views.push({ value: "__projects", label: t("projects.entry"), icon: FolderKanban, active: viewProjects, go: gotoProjects });

    // 系统分类组（同 logo 菜单 sysCats 口径：计数 0 不显示；待办/决策常驻）。
    // ⚠️ 跳转/命中判定用常量不是本地化标签——gotoView("提醒") 进的是视图，
    // 英文界面下 t() 出的 "Reminders" 会指到一个不存在的分类
    const sys: PalEntry[] = [];
    const sysDefs: Array<[string, LucideIcon, string, number, boolean]> = [
      [t("cat.system.remind"), Bell, REMIND_CAT, counts.remindCount, false],
      [t("cat.system.question"), HelpCircle, QUESTION_CAT, counts.questionCount, false],
      [t("cat.system.link"), Link, LINK_CAT, counts.linkCount, false],
      [t("cat.system.explore"), Compass, EXPLORE_CAT, counts.exploreCount, false],
      [t("cat.system.todo"), ListTodo, TODO_CAT, counts.todoCatCount, true],
      [t("cat.system.decision"), ListChecks, DECISION_CAT, counts.decisionCount, true],
      [t("cat.system.schedule"), CalendarClock, SCHEDULE_CAT, counts.scheduleCount, false],
    ];
    for (const [label, icon, cat, count, always] of sysDefs) {
      if (!always && count <= 0) continue;
      sys.push({ value: `__sys:${cat}`, label, icon, count, active: viewCategory === cat && !viewArchive && !viewShared && !viewSent && !viewProjects, go: () => gotoView(cat) });
    }

    // 自建分类组（buildCatTree 同源：空分类剪枝 + 含后代计数；平铺全路径）。
    // counts 也要滤系统分类（buildCatTree 对 counts 里不在 cats 的键会无条件
    // 补节点——logo 菜单同款坑，见 TopBar catTree memo 注释）
    const treeCounts = new Map(catCounts);
    for (const k of [...treeCounts.keys()]) if (isSystemCat(k)) treeCounts.delete(k);
    const custom: PalEntry[] = [];
    flattenTree(buildCatTree(menuCategories, treeCounts), custom, gotoView, viewCategory);
    return { viewEntries: views, sysEntries: sys, customEntries: custom };
    // counts/view* 逐字段依赖太碎，引用比较走调用方 memo——面板重开重算即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuCategories, catCounts, viewCategory, viewArchive, viewShared, viewSent, viewProjects, counts]);

  const renderEntry = (e: PalEntry) => (
    <CommandItem
      key={e.value}
      value={e.value}
      // 展示名必须进匹配面（2026-12-13 collector_bf882990「一些系统分类也
      // 搜不到啊（比如归档啥的）」）：cmdk 默认只对 value 模糊匹配——视图
      // 组 value 是 __archive 这类内部键、系统分类组是 `__sys:${常量}`，
      // 本地化展示名（归档/收集箱/公共收集箱…）一个都不在匹配面。keywords
      // 是 cmdk 原生的额外匹配词通道（此前只用来带自建分类的父链前缀），
      // 展示名一律塞进去，英文界面 t() 出的 label 同样覆盖。
      keywords={e.prefix ? [e.prefix, e.label] : [e.label]}
      data-checked={e.active || undefined}
      onSelect={() => {
        e.go();
        onOpenChange(false);
      }}
    >
      <e.icon className="size-4 shrink-0 text-muted-foreground" />
      {/* label flex-1 吃满剩余空间（category-popover 同款正例）：vendor
          CommandItem 在 children 之后追加 CheckIcon（自带 ml-auto，不可见
          也占 16px 槽）——计数若也用 ml-auto，两个 auto margin 会平分剩余
          空间，计数右缘随标签宽度漂移（227~278px 实测），各行数字对不齐。
          label 吃满空间后计数被推到 check 图标左侧的固定位置，所有行同一列 */}
      <span className="min-w-0 flex-1 truncate">
        {e.prefix && <span className="text-xs text-muted-foreground/60">{e.prefix}</span>}
        {e.label}
      </span>
      {typeof e.count === "number" && e.count > 0 && (
        <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
          {e.count}
        </span>
      )}
    </CommandItem>
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("palette.title")}
      description={t("palette.desc")}
      // 垂直居中 + 收窄（2026-12-13 collector_bf882990「怎么没有居中呢？
      // 现在是沉底了」「感觉有点宽，实际上不需要那么宽的」）：vendor
      // CommandDialog 默认 top-1/3 translate-y-0（顶部对齐 1/3 线、面板
      // 高度随内容长——条目多时直接顶到屏底 = 「沉底」观感），这里覆盖回
      // DialogContent 基础样式的居中定位（top-1/2 + -translate-y-1/2，
      // tailwind-merge 同 group 后者胜）；宽度 sm:max-w-md(448px) 收到
      // sm:max-w-sm(384px)——分类条目是短标签 + 计数，384 足够容纳。
      className="top-1/2 -translate-y-1/2 sm:max-w-sm"
    >
      <Command>
        <CommandInput placeholder={t("palette.placeholder")} />
        <CommandList className="max-h-[min(60svh,26rem)]">
          <CommandEmpty>{t("palette.empty")}</CommandEmpty>
          <CommandGroup heading={t("palette.group.views")}>{viewEntries.map(renderEntry)}</CommandGroup>
          {sysEntries.length > 0 && (
            <CommandGroup heading={t("palette.group.sys")}>{sysEntries.map(renderEntry)}</CommandGroup>
          )}
          {customEntries.length > 0 && (
            <CommandGroup heading={t("palette.group.custom")}>{customEntries.map(renderEntry)}</CommandGroup>
          )}
        </CommandList>
        {/* 底部键位提示（一次性习惯养成后纯噪音，保持极轻） */}
        <div className={cn("flex items-center justify-center gap-3 px-3 pb-1.5 pt-1 text-[11px] text-muted-foreground/70")}>
          <span>↑↓ {t("palette.hint.nav")}</span>
          <span>⏎ {t("palette.hint.enter")}</span>
          <span>esc {t("palette.hint.close")}</span>
        </div>
      </Command>
    </CommandDialog>
  );
}
