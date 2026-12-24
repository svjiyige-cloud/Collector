// ─── 搜索结果分组视图（2026-10-16 用户需求「搜索后要对结果分组，不要都
//    聚到一个瀑布流里边」）：全局搜索命中全库（待处理/已处理/归档），按
//    「待办 → 收集箱 → 各分类（命中数降序）→ 系统通知 → 归档 → 已处理」
//    分块竖排，每块小标题 + 独立瀑布流（块样式与 TaskZones 的 RestZones
//    同语言）───
//    分组键语义：状态优先——已解决/归档条目无论有无分类都进尾部状态组
//    （结局态收尾、活条目在前），分类组只收未解决未归档的；子类按完整
//    路径独立分组（与分类视图口径一致）；「提醒」系统分类同走分类组。
//    「待办」组（2026-10-30 collector_2d17e9b2 用户预期「搜索视图里转待办
//    后应该马上出现待办分组」）：未解决未归档的待办条目（isTodoItem——
//    标记 ∪ 正文 task list，与待办虚拟视图同口径）跨分类独立成组、排最前
//    ——转待办 = 离开收集箱/分类去待办，搜索结果同语义（不再混进收集箱组）。
//    「系统通知」组（2026-11-23 collector_fe774c39 用户实锤「系统通知怎么
//    被归到收集箱了？这不对！」）：通知条目（isNoticeItem 单点判定，与
//    横幅/收集箱隐藏共用口径）无分类，此前全落收集箱组——通知不是用户
//    收集内容，专属入口是通知横幅；搜索可见（找到报告）但独立成组，排在
//    分类之后、归档之前（被动阅读材料收尾区）；有无分类都进本组（通知
//    永远不该混进用户内容组）。
//    组序（2026-10-16 用户定案）：待处理最前、分类其次、归档再次、
//    **已处理收尾**——归档排在已处理前边。
//    分组可折叠（2026-11-23 collector_fe774c39「分组要可折叠才对」）：标题
//    行即折叠开关 + GridFold 收拢容器（TodoGroupSection 同配方：呼吸位
//    铁律 + 折叠态本地记忆）；默认全展开。
import { useState, type ReactNode } from "react";
import { Archive, Bell, CheckCheck, ChevronDown, CircleHelp, FolderClosed, Inbox, ListTodo } from "lucide-react";
import { Badge } from "@unified-service/ui/components/badge";
import { cn } from "@unified-service/ui/lib/utils";
import { useT, tCurrent } from "@/i18n";
import { CardGrid } from "./CardGrid";
import { personalTodoOf } from "@/lib/task-zones";
import { isNoticeItem } from "@/lib/notice";
import { isDecisionItem } from "@/lib/decision";
import { GridFold } from "@/components/grid-fold";
import { collapseKey, useCollapsedSet } from "@/lib/collapse-memory";
import type { Item } from "@/lib/realtime";

type Group = { key: string; label: string; icon: ReactNode; items: Item[] };

/** 分组纯函数：待办 → 收集箱 → 各分类（命中数降序、平局按路径字典序——
 *  搜索场景命中最多的分类排最前）→ 系统通知 → 归档 → 已处理（收尾）；
 *  空组不出现。 */
export function searchGroups(items: Item[]): Group[] {
  const todo: Item[] = [];
  const inbox: Item[] = [];
  const done: Item[] = [];
  const archived: Item[] = [];
  const notice: Item[] = [];
  const decision: Item[] = [];
  const byCat = new Map<string, Item[]>();
  for (const it of items) {
    if (it.resolved) done.push(it);
    else if (it.archived) archived.push(it);
    // 2026-10-31 collector_649945ca：待办分组走 personalTodoOf（个人待办
    // 单点）——agent 工作态条目（已领取）的 task list 不进待办组，
    // 归各自分类/收集箱组（与待办视图口径一致）
    else if (personalTodoOf(it)) todo.push(it);
    // 通知组先于分类：通知永远不混进用户内容组（见文件头注）
    else if (isNoticeItem(it)) notice.push(it);
    // 决策组同款先于分类（2026-11-23 collector_21fe5580）：cc 提问卡片是
    // 等拍板的决策，不混进用户内容组——搜到时归「决策」组（点开走决策
    // 视图回答）
    else if (isDecisionItem(it)) decision.push(it);
    else if (it.category) {
      const a = byCat.get(it.category);
      if (a) a.push(it);
      else byCat.set(it.category, [it]);
    } else inbox.push(it);
  }
  const cats = [...byCat.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([path, list]) => ({
      key: `cat:${path}`,
      label: path,
      icon: <FolderClosed className="size-3.5" />,
      items: list,
    }));
  return [
    ...(todo.length
      ? [{ key: "todo", label: tCurrent("cat.todo"), icon: <ListTodo className="size-3.5" />, items: todo }]
      : []),
    ...(inbox.length
      ? [{ key: "inbox", label: tCurrent("cat.inbox"), icon: <Inbox className="size-3.5" />, items: inbox }]
      : []),
    ...cats,
    ...(notice.length
      ? [{ key: "notice", label: tCurrent("topbar.quick.notices"), icon: <Bell className="size-3.5" />, items: notice }]
      : []),
    ...(decision.length
      ? [{ key: "decision", label: tCurrent("cat.system.decision"), icon: <CircleHelp className="size-3.5" />, items: decision }]
      : []),
    ...(archived.length
      ? [{ key: "archived", label: tCurrent("cat.archive"), icon: <Archive className="size-3.5" />, items: archived }]
      : []),
    ...(done.length
      ? [{ key: "done", label: tCurrent("resolved.title"), icon: <CheckCheck className="size-3.5" />, items: done }]
      : []),
  ];
}

/** 范围 chip（与 TagFilterBar/TodoBadge 的 badge 语言一致：实底选中 +
 *  secondary 未选；button flex 居中——badge 对齐的既知坑见 TodoBadge 注释）。 */
function ScopeChip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="flex shrink-0 items-center">
      <Badge variant={on ? "default" : "secondary"} className="cursor-pointer gap-1 whitespace-nowrap">
        {children}
      </Badge>
    </button>
  );
}

export function SearchGroups({
  items,
  toolbar,
  emptyText,
  emptyIcon,
  children,
}: {
  items: Item[];
  /** 顶部标签过滤条插槽（搜索态与看板的 toolbar 同款位置语义）。 */
  toolbar?: ReactNode;
  emptyText?: string;
  emptyIcon?: ReactNode;
  children: (item: Item) => ReactNode;
}) {
  const { t } = useT(); // 订阅 locale——语言切换时 searchGroups 的 tCurrent 标签重算
  const groups = searchGroups(items);
  // 范围聚焦（2026-10-30 collector_13b2acd4 用户需求「如果能筛选收集箱、
  // 已完成这些就好了」）：点组 chip 只看该组（null = 全部混排）。换搜索词后
  // 选中组从结果里消失 → 回落全部（不筛空气）；组 <2 个没得筛不显 chips。
  const [scope, setScope] = useState<string | null>(null);
  const scopeAlive = scope != null && groups.some((g) => g.key === scope);
  const shown = scopeAlive ? groups.filter((g) => g.key === scope) : groups;
  // 分组折叠（2026-11-23 collector_fe774c39）：折叠态本地记忆（默认展开；
  // 键含组 key——各组独立，跨搜索词复用「收集箱收着、待办展开」这类形态）
  const [collapsed, toggleCollapse] = useCollapsedSet(collapseKey("searchGroup"), []);
  return (
    <>
      {/* toolbar 兜底间距与 TaskZones 无打标回退流一致（mb-4） */}
      <div className="mb-4">{toolbar}</div>
      {groups.length > 1 && (
        <div className="mb-4 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <ScopeChip on={!scopeAlive} onClick={() => setScope(null)}>
            {t("main.searchScopeAll")}
          </ScopeChip>
          {groups.map((g) => (
            <ScopeChip
              key={g.key}
              on={scopeAlive && scope === g.key}
              onClick={() => setScope(scope === g.key ? null : g.key)}
            >
              {g.icon}
              <span className="max-w-40 truncate">{g.label}</span>
              <span className="tabular-nums opacity-60">{g.items.length}</span>
            </ScopeChip>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <CardGrid items={[]} emptyText={emptyText} emptyIcon={emptyIcon}>
          {children}
        </CardGrid>
      ) : (
        shown.map((g, i) => {
          // 标题行即折叠开关（TodoGroupSection 同款交互语言：muted 悬浮
          // 变色 + ChevronDown 旋转指示；计数恒显——折叠态也知道组里几条）
          const isOpen = !collapsed.has(g.key);
          return (
            <div key={g.key} className={cn("animate-section-in flex flex-col gap-3", i > 0 && "mt-7")}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${g.label} ${g.items.length}`}
                onClick={() => toggleCollapse(g.key)}
                className="flex w-full items-center gap-1.5 px-0.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {g.icon}
                <span className="min-w-0 break-all">{g.label}</span>
                <span className="tabular-nums opacity-70">{g.items.length}</span>
                <ChevronDown
                  className={cn("ml-auto size-3.5 shrink-0 transition-transform", isOpen && "rotate-180")}
                />
              </button>
              {/* 收拢容器：GridFold 单点（呼吸位铁律 + 高度/透明度同过渡）；
                  内容恒挂载（组随搜索词出现即渲染，折叠只是 0fr 裁剪不卸载，
                  无首展抖动） */}
              <GridFold open={isOpen}>
                <CardGrid items={g.items}>{children}</CardGrid>
              </GridFold>
            </div>
          );
        })
      )}
    </>
  );
}
