// ─── 公共收集箱视图·按频道分组列表（2026-11-14 collector_12346555 多收集箱；
//     2026-11-20 collector_80ea40d8 频道化——改名公共收集箱，可选成员圈 +
//     仓库转可选绑定）───
// 与 SharedGroups/SentGroups 同族：组头即折叠开关（频道名 + 计数 + chevron），
// 收拢态落 localStorage（键带团队 app id），组内容保持一般卡片瀑布流。
// 新建/成员管理弹窗 = project-dialogs.tsx 自包含组件（状态内聚）；改绑仓库
// 弹窗体量小留在本组件。三个入口弹窗单显互斥（视图页不是弹窗，不违反
// 弹窗单显规矩）。
// 组头管理钮（成员/仓库/停用）：仅创建者/team 主可见（isOthersItem 同款
// 归属判定——别人建的频道动不了，行级权限也会拒，入口先不误导）。
// 2026-11-21 collector_9d259e10 触屏收纳：桌面 hover 横排不变，触屏四项
// 收进 ProjectHeadMenu 三点菜单（窄屏横排图标曾把频道名挤没）。
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Archive, ChevronDown, ExternalLink, FolderKanban, FolderPen, Plus, RadioTower, SquarePen, UserCog } from "lucide-react";
import { Masonry } from "@/components/masonry";
import { firstScreen, itemIds } from "@/components/viewport-card";
import { estimateCardHeight } from "@/lib/cards";
import { useT } from "@/i18n";
import { currentAppId } from "@/lib/app-scope";
import { isTouch } from "@/lib/platform";
import { myUid } from "@/lib/platform-auth";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import { Dialog, DialogContent, DialogTitle } from "@unified-service/ui/components/dialog";
import { cn } from "@unified-service/ui/lib/utils";
import { MemberAvatar } from "@/components/member-avatar";
import { fetchMembersData, isOthersItem, memberDisplayName, readMembersCache, type MemberRow } from "./share";
import { openExternal } from "./actions";
import { CreateProjectDialog, MembersEditDialog, RenameProjectDialog } from "./project-dialogs";
import { ProjectHeadMenu } from "./project-head-menu";
import {
  isProjectItem,
  isProjectOpen,
  projectGroupsOf,
  setProjectRepo,
  setProjectRouterVisible,
  type Project,
  type ProjectGroup,
} from "./projects";
import type { Item } from "@/lib/realtime";

/** 收拢组键存储键：数组 = 收拢中的频道 id。按团队 app 分域（换团队不继承
 *  折叠记忆——SharedGroups/SentGroups 同款语义）。 */
function storageKey(): string {
  return `collector:projCollapsed:${currentAppId()}`;
}

function readCollapsed(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((k): k is string => typeof k === "string"));
  } catch {
    return new Set();
  }
}

export function ProjectsGroups({
  items,
  roster,
  children,
  onAddToProject,
  onArchiveProject,
}: {
  /** 当前视图条目（组件内先滤回频道集——搜索全局池混入的普通条目不进分组）。 */
  items: Item[];
  /** roster（useProjects 的 projects——含停用项，孤儿组判定用）。 */
  roster: readonly Project[];
  /** 组内卡片渲染（Main 组装——ItemCardSelectable 配置与各视图一致）。 */
  children: (item: Item) => ReactNode;
  /** 组头/空桶「添加条目到本收集箱」（2026-11-16 collector_91e1b333「要允许
   *  直接在项目下添加条目」）：Main 侧开编辑器并携带 proj 隐式落桶目标
   *  （2026-11-20 collector_51c14bdd 撤预填 `》项目名 ` token——编辑器干净
   *  打开 + 归属 pill，保存时 proj 兜底直接落桶；文本 》token 显式命中优先）。 */
  onAddToProject?: (project: Project) => void;
  /** 组头「停用收集箱」（创建者/team 主）：确认与执行在 Main 侧（confirmDialog
   *  + setProjectArchived + toast），组件只上报频道与组内条数。 */
  onArchiveProject?: (project: Project, count: number) => void;
}) {
  const { t } = useT();
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify([...collapsed]));
    } catch {
      /* 配额/隐私模式：本次会话内折叠照常可用 */
    }
  }, [collapsed]);
  const toggleGroup = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const groups = useMemo(
    () => projectGroupsOf(items.filter(isProjectItem), roster),
    [items, roster]
  );

  // ── 成员表（2026-11-20 collector_45408dd8「收集箱右侧的人头图标改成
  //    成员头像堆叠」）：组头成员圈的头像堆叠要 uid → 名字/头像映射。
  //    本地快照秒开 + 挂载后台刷新（MemberChips/members-view 同款链路）；
  //    无成员制频道时数据白拉一次无碍（快照读，无网络往返）。──
  const [memberRows, setMemberRows] = useState<MemberRow[]>(
    () => readMembersCache()?.members ?? []
  );
  useEffect(() => {
    let alive = true;
    void fetchMembersData()
      .then((d) => {
        if (alive) setMemberRows(d.members);
      })
      .catch(() => {}); // 离线/未登录：保持本地快照（头像回退首字母块）
    return () => {
      alive = false;
    };
  }, []);
  const memberById = useMemo(
    () => new Map(memberRows.map((m) => [m.account_id, m])),
    [memberRows]
  );

  // ── 弹窗单显互斥（四个入口开一关三：新建收集箱 / 成员管理 / 改绑仓库 /
  //    改名——2026-12-11 collector_5b0de7e0）──
  // 新建/成员管理/改名是自包含组件（project-dialogs.tsx——状态内聚），这里
  // 只管「哪个开」；改绑弹窗体量小留在本组件
  const [creating, setCreating] = useState(false);
  const [membersEditFor, setMembersEditFor] = useState<Project | null>(null);
  const [renameFor, setRenameFor] = useState<Project | null>(null);
  const [repoEditFor, setRepoEditFor] = useState<Project | null>(null);
  const [repoEditInput, setRepoEditInput] = useState("");
  const closeAllDialogs = () => {
    setCreating(false);
    setMembersEditFor(null);
    setRenameFor(null);
    setRepoEditFor(null);
  };
  const openRepoEdit = (p: Project) => {
    closeAllDialogs();
    setRepoEditInput(p.repo ?? "");
    setRepoEditFor(p);
  };
  const closeRepoEdit = () => {
    setRepoEditFor(null);
    setRepoEditInput("");
  };
  const submitRepoEdit = () => {
    if (!repoEditFor) return;
    // 空输入：已绑行 = 清除绑定（2026-12-11 collector_5b0de7e0「绑定的仓库
    // 要能清除绑定」）；未绑行按钮 disabled 已守（无绑可解）
    if (!repoEditInput.trim() && !repoEditFor.repo) return;
    const ok = setProjectRepo(repoEditFor, repoEditInput);
    if (!ok) {
      toast.error(t("projects.badRepo"));
      return;
    }
    if (!repoEditInput.trim()) {
      toast.success(t("projects.repoCleared", { name: repoEditFor.name }));
    } else {
      toast.success(t("projects.repoSaved", { name: repoEditFor.name }));
    }
    closeRepoEdit();
  };

  const canCreate = !!myUid(); // 平台登录态（owner 与成员都可建）

  if (groups.length === 0 && !canCreate) {
    return (
      <p className="animate-section-in text-sm text-muted-foreground">
        {t("projects.empty")}
      </p>
    );
  }

  const viewport = firstScreen(itemIds);
  return (
    <>
      {/* 视图头部：说明 + 新建入口 */}
      <div className="mb-4 flex items-center gap-2">
        <p className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
          <FolderKanban className="size-3.5 shrink-0" />
          {t("projects.hint", { n: items.length })}
        </p>
        {canCreate && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const was = creating; // toggle 语义保留（再点关闭）
              closeAllDialogs();
              setCreating(!was);
            }}
            className="h-7 shrink-0 gap-1 px-2 text-xs"
          >
            <Plus className="size-3.5" />
            {t("projects.new")}
          </Button>
        )}
      </div>
      {/* 新建收集箱弹窗（自包含组件——project-dialogs.tsx；repo 可选 + 成员圈） */}
      {creating && canCreate && (
        <CreateProjectDialog onClose={() => setCreating(false)} />
      )}
      {/* 频道成员管理弹窗（自包含组件；chips 预选当前成员，清空 = 全员开放） */}
      {membersEditFor && (
        <MembersEditDialog project={membersEditFor} onClose={() => setMembersEditFor(null)} />
      )}
      {/* 改收集箱名弹窗（2026-12-11 collector_5b0de7e0「要允许改名」；自包含
          组件——预填当前名聚焦全选，重名/空名 toast 分岔） */}
      {renameFor && (
        <RenameProjectDialog project={renameFor} onClose={() => setRenameFor(null)} />
      )}
      {/* 补绑/改绑仓库弹窗（2026-11-20 collector_7c54e92d「还没绑定的要
          支持后续补充绑定，已经绑定的也要支持修改」；2026-12-11
          collector_5b0de7e0 追加「绑定的仓库要能清除绑定」）：单输入框预填
          当前 repo（存量未绑行空串起步 = 补充绑定；已绑改值 = 改绑；已绑
          清空提交 = 解绑）。归一化与合法性在 setProjectRepo
          （normalizeGithubRepo），未绑行空输入不给提交（无绑可解）。Esc
          关闭、Enter 提交；与其他弹窗互斥（单显规矩） */}
      {repoEditFor && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) closeRepoEdit();
          }}
        >
          <DialogContent>
            <DialogTitle>
              {t("projects.repoEditTitle")} · {repoEditFor.name}
            </DialogTitle>
            <input
              autoFocus
              value={repoEditInput}
              maxLength={300}
              placeholder={t("projects.repoPlaceholder")}
              onChange={(e) => setRepoEditInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitRepoEdit();
                e.stopPropagation(); // 视图级 Esc（回首页）让位弹窗
              }}
              className="mt-3 h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            <p className="mt-2 text-xs text-muted-foreground">
              {repoEditFor.repo ? t("projects.repoClearHint") : t("projects.repoHint")}
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              {/* 打开仓库（2026-11-20 collector_45408dd8 追加「移除那个分支
                  图标，要打开的话，可以在弹窗那边加一个打开按钮嘛」）：
                  组头 GitBranch 外链锚点移除后，直达 GitHub 的入口收进本
                  弹窗——只对已绑 repo 显示（未绑没有可打开的目标）。走
                  openExternal（Tauri WebView 里 window.open = 内置导航，
                  2026-12-03 collector_27e8c253 全线改默认浏览器）；解绑态
                  （输入已清空）下打开当前已绑仓库仍有意义，保留 */}
              {repoEditFor.repo && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openExternal(repoEditFor.repo!)}
                  className="mr-auto gap-1"
                >
                  <ExternalLink className="size-3.5" />
                  {t("projects.repoOpen")}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={closeRepoEdit}>
                {t("common.cancel")}
              </Button>
              <Button
                size="sm"
                onClick={submitRepoEdit}
                disabled={!repoEditInput.trim() && !repoEditFor.repo}
              >
                {/* 已绑且输入清空 = 本提交是解绑动作，按钮直说语义 */}
                {!repoEditInput.trim() && repoEditFor.repo
                  ? t("projects.repoClearBtn")
                  : t("common.save")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {groups.map((g: ProjectGroup) => {
        const open = !collapsed.has(g.key);
        const me = myUid();
        const mine = g.project ? !isOthersItem({ ownerUid: g.project.ownerUid ?? null }) : false;
        return (
          <div key={g.key} className="mb-7 last:mb-0">
            {/* 组头行 = 折叠开关（flex-1）+ 管理钮并列（button 嵌 button 无效
                HTML——外层 div.flex，SharedGroups 同配方） */}
            <div className="group/head mb-3 flex w-full items-center gap-1.5">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggleGroup(g.key)}
                title={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left transition-colors"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/70">
                  <FolderKanban className="size-3.5 text-muted-foreground" />
                </span>
                <span className="min-w-0 truncate text-sm font-medium">{g.name}</span>
                <span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
                  {g.items.length}
                </span>
                {/* 成员圈头像堆叠（2026-11-20 collector_45408dd8「收集箱右侧
                    的人头图标改成成员头像堆叠」；同日 collector_2d46d4c7 补
                    「也要加上我的呀，不然以为只有其他成员」——堆叠 = 频道
                    归属圈 = 创建者 ∪ 成员（严格圈可见性同口径，创建者前置），
                    当前查看者（创建者本人）也在其中）：全员开放频道不标（缺省
                    形态），成员圈频道叠前 3 枚圈成员头像（-space-x 重叠，
                    MemberAvatar 首字母色块兜底）+ 溢出 +N；title 悬浮全圈
                    名单——一眼分清「谁的圈子」 */}
                {g.project && !isProjectOpen(g.project) && (() => {
                  const members = g.project!.members ?? [];
                  const owner = g.project!.ownerUid;
                  const circle =
                    owner && !members.includes(owner) ? [owner, ...members] : members;
                  return (
                    <span
                      className="flex shrink-0 items-center -space-x-1.5"
                      title={circle
                        .map((u) =>
                          memberDisplayName(memberById.get(u) ?? ({ account_id: u } as MemberRow))
                        )
                        .join("、")}
                    >
                      {circle.slice(0, 3).map((u) => {
                        const m = memberById.get(u);
                        return (
                          <MemberAvatar
                            key={u}
                            name={m ? memberDisplayName(m) : u.slice(0, 8)}
                            avatarUrl={m?.avatar_url ?? null}
                            className="size-4.5"
                          />
                        );
                      })}
                      {circle.length > 3 && (
                        <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-muted text-[9px] font-medium tabular-nums text-muted-foreground ring-1 ring-border">
                          +{circle.length - 3}
                        </span>
                      )}
                    </span>
                  );
                })()}
                {!g.project && (
                  <span className="shrink-0 text-[11px] text-muted-foreground/70">
                    {t("projects.orphanTag")}
                  </span>
                )}
              </button>
              {/* 添加条目到本收集箱（2026-11-16 collector_91e1b333）：开编辑器
                  携带隐式落桶目标——保存即落桶（组头高频动作，排首位） */}
              {onAddToProject && g.project && (
                <button
                  type="button"
                  aria-label={t("projects.addToProject")}
                  title={t("projects.addToProject")}
                  onClick={() => onAddToProject(g.project!)}
                  className={cn(
                    "shrink-0 rounded-lg p-1.5 text-muted-foreground/70 transition-all hover:bg-muted hover:text-foreground",
                    isTouch
                      ? "opacity-60"
                      : "opacity-0 focus-visible:opacity-100 group-hover/head:opacity-100"
                  )}
                >
                  <Plus className="size-3.5" />
                </button>
              )}
              {/* 触屏：管理动作收三点菜单（2026-11-21 collector_9d259e10「这些
                  按钮在移动端要收起来啊，收成那种三点菜单嘛，不要全部横排
                  在一起，只有一些常用的可以放上来」）——窄屏横排图标把频道
                  名挤没；项条件与桌面同判定（mine && me 门在外，菜单内停用项
                  再按 onArchiveProject），全部不满足菜单整体不出现 */}
              {isTouch && g.project && mine && me && (
                <ProjectHeadMenu
                  project={g.project}
                  count={g.items.length}
                  onMembersEdit={(p) => {
                    closeAllDialogs();
                    setMembersEditFor(p);
                  }}
                  onRename={(p) => {
                    closeAllDialogs();
                    setRenameFor(p);
                  }}
                  onRepoEdit={openRepoEdit}
                  onArchive={onArchiveProject}
                />
              )}
              {/* 桌面：hover 横排保持现状（改名/成员管理/改绑仓库/路由视野/
                  停用，仅创建者/team 主可见——别人建的频道动不了，行级权限
                  也会拒，入口先不误导） */}
              {!isTouch && g.project && mine && me && (
                <>
                  {/* 改收集箱名（2026-12-11 collector_5b0de7e0「要允许改名」）：
                      FolderPen 与组头 FolderKanban 同族（文件夹身份属性）；
                      开 RenameProjectDialog（弹窗单显互斥） */}
                  <button
                    type="button"
                    aria-label={t("projects.renameBtn")}
                    title={t("projects.renameBtn")}
                    onClick={() => {
                      closeAllDialogs();
                      setRenameFor(g.project!);
                    }}
                    className="shrink-0 rounded-lg p-1.5 text-muted-foreground/70 opacity-0 transition-all hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/head:opacity-100"
                  >
                    <FolderPen className="size-3.5" />
                  </button>
                  {/* 频道成员管理（2026-11-20 collector_80ea40d8）：开
                      MembersEditDialog（弹窗单显互斥） */}
                  <button
                    type="button"
                    aria-label={t("projects.membersEditBtn")}
                    title={t("projects.membersEditBtn")}
                    onClick={() => {
                      closeAllDialogs();
                      setMembersEditFor(g.project!);
                    }}
                    className="shrink-0 rounded-lg p-1.5 text-muted-foreground/70 opacity-0 transition-all hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/head:opacity-100"
                  >
                    <UserCog className="size-3.5" />
                  </button>
                  {/* 补绑/改绑仓库（2026-11-20 collector_7c54e92d）：未绑行
                      这个铅笔是仓库绑定的唯一入口；直达外链在改绑弹窗的
                      「打开仓库」按钮（组头图标群只留动作） */}
                  <button
                    type="button"
                    aria-label={g.project.repo ? t("projects.repoEditBtn") : t("projects.repoBindBtn")}
                    title={g.project.repo ? t("projects.repoEditBtn") : t("projects.repoBindBtn")}
                    onClick={() => openRepoEdit(g.project!)}
                    className="shrink-0 rounded-lg p-1.5 text-muted-foreground/70 opacity-0 transition-all hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/head:opacity-100"
                  >
                    <SquarePen className="size-3.5" />
                  </button>
                  {/* 云端路由视野开关（2026-11-21 collector_7f7f0c32）：开 =
                      该频道条目进云端路由巡检候选、自动判定派发（图标点亮
                      恒可见）；关/默认 = 不进（只归 loop 拉取）。轻开关直接
                      切换 + toast，不走弹窗——与停用（破坏性）不同档。触屏
                      形态在 ProjectHeadMenu（aria-pressed 同语义保留） */}
                  <button
                    type="button"
                    aria-label={t("projects.routeVisionBtn")}
                    aria-pressed={g.project.routerVisible === true}
                    title={
                      g.project.routerVisible === true
                        ? t("projects.routeVisionTitleOn")
                        : t("projects.routeVisionTitleOff")
                    }
                    onClick={() => {
                      const on = g.project!.routerVisible === true;
                      setProjectRouterVisible(g.project!, !on);
                      toast.success(
                        on
                          ? t("projects.routeVisionOff", { name: g.project!.name })
                          : t("projects.routeVisionOn", { name: g.project!.name })
                      );
                    }}
                    className={cn(
                      "shrink-0 rounded-lg p-1.5 transition-all hover:bg-muted hover:text-foreground",
                      g.project.routerVisible === true
                        ? "bg-primary/10 text-primary opacity-100"
                        : "text-muted-foreground/70 opacity-0 focus-visible:opacity-100 group-hover/head:opacity-100"
                    )}
                  >
                    <RadioTower className="size-3.5" />
                  </button>
                  {onArchiveProject && (
                    <button
                      type="button"
                      aria-label={t("projects.archiveBtn")}
                      title={t("projects.archiveBtn")}
                      onClick={() => onArchiveProject(g.project!, g.items.length)}
                      className="shrink-0 rounded-lg p-1.5 text-muted-foreground/70 opacity-0 transition-all hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/head:opacity-100"
                    >
                      <Archive className="size-3.5" />
                    </button>
                  )}
                </>
              )}
              {/* 折叠 chevron 移到组头最右端（2026-11-20 collector_45408dd8
                  「箭头统一放到右侧，不要放到图标左侧」）：原在折叠按钮内
                  ml-auto，hover 出现的管理图标排在它右边——箭头反而悬在图标
                  群左侧；移出按钮作为组头行最后一个元素，恒在最右、管理图标
                  出现在它左边。点击仍触发折叠（独立小钮，不嵌套进上方折叠
                  button） */}
              <button
                type="button"
                aria-label={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
                onClick={() => toggleGroup(g.key)}
                className="shrink-0 rounded-lg p-1.5 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
              >
                <ChevronDown
                  className={cn(
                    "size-4 transition-transform duration-300",
                    open && "rotate-180"
                  )}
                />
              </button>
            </div>
            {/* 组内容收拢（grid-rows 0fr↔1fr + 呼吸位 -mx-2 px-2 + 展开态
                py 过渡——SharedGroups 同配方，四处分组容器统一形态） */}
            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
                open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 -mb-3"
              )}
            >
              <div
                className={cn(
                  "min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
                  open ? "py-1.5" : "py-0"
                )}
              >
                {g.items.length > 0 ? (
                  <Masonry viewport={viewport(g.items.length, open)} items={g.items} estimate={estimateCardHeight} keyOf={(it) => it.id}>
                    {(it) => <Fragment key={it.id}>{children(it)}</Fragment>}
                  </Masonry>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 px-2 py-1">
                    <p className="text-xs text-muted-foreground">
                      {t("projects.emptyBucket")}
                    </p>
                    {onAddToProject && g.project && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onAddToProject(g.project!)}
                        className="h-6 gap-1 px-1.5 text-xs"
                      >
                        <Plus className="size-3" />
                        {t("projects.addFirst")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
