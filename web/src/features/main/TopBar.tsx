// ─── 顶栏（logo 视图枢纽 + 搜索 + 同步徽标 + 设置入口）───
// logo = 视图切换枢纽（2026-09-28 用户定案）：单击弹分类菜单（收集箱 /
// 各分类 / 归档——菜单本身即单击教学）；移动端长按 500ms 直达归档。
// 2026-10-06 子类体系：菜单树形化（手风琴——展开当前视图分类的子类、
// 折叠同类；收集箱/归档恒并列）；navMenu 状态提升到 Main（分类视图里的
// 文件夹图标也要打开这份菜单）。
// 2026-11-23 collector_25cdd546：分类树按「待处理」分层——整子树无待处理
//（只剩已解决/已归档条目）的分类折叠进每层行尾的「暂无待处理」区，点开
// 才显示（当前视图分类例外：打开菜单时沿途折叠区种子展开，✓ 不被吞）。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuthState } from "@/lib/platform-auth";
import { Activity, Archive, ArrowLeft, ArrowRight, Bell, Bot, BotOff, CalendarClock, Check, ChevronDown, CircleArrowOutDownRight, CloudOff, Compass, FolderKanban, FolderTree, HelpCircle, Inbox, LayoutGrid, Link, ListChecks, ListTodo, Megaphone, PanelLeft, Pencil, Plus, Route, Send, Sparkles, Upload, type LucideIcon } from "lucide-react";
import { db, isAndroidApp, isDesktop } from "@/lib/realtime";
import { isMacMain } from "@/lib/platform";
import { mainTitleBar } from "./main-title-bar";
import { useSetting } from "@/lib/settings";
import { WorkspaceNav, type Destination, type useLibrarySidebar } from "./WorkspaceNav";
import { MemberAvatar } from "@/components/member-avatar";
import { WindowPinButton } from "@/components/window-pin-button";
import { DevBadge } from "@/components/dev-badge";
import { SlowBlink } from "@/components/slow-blink";
import { AnimatedThemeToggler } from "@unified-service/ui/components/animated-theme-toggler";
import { Badge } from "@unified-service/ui/components/badge";
import { Button } from "@unified-service/ui/components/button";
import { SearchInput } from "@unified-service/ui/components/search-input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@unified-service/ui/components/dropdown-menu";
import { cn } from "@unified-service/ui/lib/utils";
import { useExitKeep } from "@/lib/enter-exit";
import { modPrefix } from "@/lib/platform";
import { SettingsEntry } from "@/features/settings/SettingsEntry";
import { isTouch } from "@/features/items/actions";
import { buildCatTree, catChain, isSystemCat, REMIND_CAT, QUESTION_CAT, LINK_CAT, EXPLORE_CAT, TODO_CAT, DECISION_CAT, SCHEDULE_CAT, type CatNode } from "@/lib/cats";
import { useT } from "@/i18n";
import { useDiagUnread } from "@/lib/use-diag-unread";
import {
  AccountSwitchDialog,
  AccountSwitchTrigger,
  AddAccountDialog,
} from "@/features/main/account-switch";
import { openNoticeCenter } from "@/components/notice";
import { AgentChatHistoryHost, openAgentChatHistory } from "./agent-chat-history";
import { openDigest } from "@/features/digest/digest-dialog";
import { openRouterDaily } from "@/features/digest/router-daily-dialog";
import { digestScope, type DigestKind } from "@/lib/digest";
import { SHARE_LOGIN_OPEN_EVENT } from "@/lib/share-link";

/** 「暂无待处理」折叠区键（2026-11-23 collector_25cdd546）：根层一条 +
 *  每个节点的子层各一条——复用手风琴 expanded 开合态（键空间与分类路径
 *  天然不撞：真实路径不会以 "idle:" 开头）。 */
const IDLE_ROOT_FOLD_KEY = "idle:root";
const idleFoldKeyOf = (path: string) => `idle:${path}`;

/** 途经折叠区展开键收集：目标分类若自身（或所在祖先链）整链无待处理，
 *  把它所在的各级折叠行键收集起来当菜单打开时的种子——当前视图的分类
 *  必须看得见（✓ 选中态），不能被折叠吞掉。返回 null = 不在树里。 */
const revealIdleFolds = (
  nodes: CatNode[],
  path: string,
  foldKey: string
): string[] | null => {
  for (const n of nodes) {
    if (n.path === path) return n.pendingTotal === 0 ? [foldKey] : [];
    const sub = revealIdleFolds(n.children, path, idleFoldKeyOf(n.path));
    if (sub) return n.pendingTotal === 0 ? [foldKey, ...sub] : sub;
  }
  return null;
};

/** 折叠区内容（延迟卸载 + grid 收拢动画）：open 翻 false 时播 0fr 收拢 +
 *  淡出再卸载（useExitKeep 托底），再开时 0fr→1fr 展开 + 淡入
 *  （row-expand-in 进场半边）——出现/消失两个方向都不瞬时（UI 动画化
 *  红线）。裁剪层带呼吸位（-mx-2 px-2，outset ring 裁切铁律）。收拢后
 *  内容卸载 = Base UI 菜单项注册面同步收缩（键盘导航不会落进不可见行）。 */
function IdleFold({ open, children }: { open: boolean; children: ReactNode }) {
  const { visible } = useExitKeep(open, 320);
  if (!visible) return null;
  return (
    <div
      className={cn(
        "row-expand-in grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      )}
    >
      <div className="min-h-0 overflow-hidden -mx-2 px-2">{children}</div>
    </div>
  );
}

export function TopBar({
  viewArchive,
  viewCategory,
  menuCategories,
  catCounts,
  catPendingCounts,
  archivedCount,
  remindCount,
  questionCount,
  scheduleCount,
  linkCount,
  exploreCount,
  todoCatCount,
  decisionCount,
  unassignedCount,
  unassignedTotal,
  offline,
  stale,
  queryInput,
  upd,
  sidebar,
  navMenu,
  onNavMenuChange,
  gotoView,
  gotoArchive,
  gotoShared,
  gotoSent,
  gotoProjects,
  canNavBack,
  canNavForward,
  onNavBack,
  onNavForward,
  viewShared,
  viewSent,
  viewProjects,
  sharedUnread,
  sharedCount,
  sentCount,
  projectsCount,
  projectsRosterCount,
  noticeUnread,
  noticeIndicator,
  onQueryInput,
  onImeComposing,
  onClearQuery,
  onOpenDiag,
  onImport,
  onNew,
  onUpdateFound,
  onEditCategory,
  markManualThemeToggle,
}: {
  viewArchive: boolean;
  viewCategory: string | null;
  /** 发给我的视图（2026-10-25 多用户）：别人 @ 我的条目。 */
  viewShared: boolean;
  /** 已发送视图（2026-10-28 collector_1b50cca5 发件侧）：我发出去的条目。 */
  viewSent: boolean;
  /** 发给我的未读数（客户端水位口径——徽标）。 */
  sharedUnread: number;
  /** 发给我的条目总数（含已读）——为 0 时菜单不显示该分类（2026-10-27
   *  用户需求「如果『发给我的』分类下没有任何条目，就不要显示这个分类」）。 */
  sharedCount: number;
  /** 已发送条目总数（2026-10-28 collector_b1534ce7/collector_1b50cca5）——
   *  为 0 时菜单不显示（与「发给我的」同显隐口径）。 */
  sentCount: number;
  /** 未读系统通知数（>0 时快捷入口菜单「系统通知」行计数 primary 强调，
   *  2026-10-28 collector_db1dbea9 入口收敛进顶栏快捷入口位）。 */
  noticeUnread: number;
  noticeIndicator: ReactNode;
  menuCategories: string[];
  catCounts: Map<string, number>;
  /** 各分类「待处理」（未归档未解决）直接计数（2026-11-23
   *  collector_25cdd546）：logo 菜单树据此把整子树无待处理的分类折叠进
   *  「暂无待处理」区——只剩已解决/已归档条目的分类不再常驻菜单。 */
  catPendingCounts: Map<string, number>;
  archivedCount: number;
  /** 「提醒」系统分类计数（2026-10-14 固定项用，未归档全量口径）。 */
  remindCount: number;
  /** 「疑问」「链接」系统分类计数（2026-10-24 collector_af9d1079 固定项）。 */
  questionCount: number;
  scheduleCount: number;
  linkCount: number;
  /** 「探索」系统分类计数（2026-10-26 collector_9371ff4d 固定项）。 */
  exploreCount: number;
  /** 「待办」系统分类计数（2026-10-26 collector_d082e4c7 固定项）：虚拟
   *  分类，口径 = isTodoItem（task list ∪ metadata.todo）。2026-10-30
   *  collector_e206ae57：范围 = all（未解决未归档）——待办是状态语义，
   *  已 resolve 的清单条目不再计数（与其他系统分类的「未归档全量」不同）。 */
  todoCatCount: number;
  decisionCount: number;
  unassignedCount: number;
  unassignedTotal: number;
  /** 收集箱菜单行可见性（历史口径——2026-11-08 collector_114dab2c 起收集箱
   *  行**常驻**，本字段保留仅为调用方签名兼容，不再参与显隐）。 */
  inboxEntryVisible: boolean;
  offline: boolean;
  stale: boolean;
  queryInput: string;
  upd: boolean;
  /** 分类菜单开合（提升到 Main：分类视图的文件夹图标也打开它）。 */
  sidebar: ReturnType<typeof useLibrarySidebar>;
  navMenu: boolean;
  onNavMenuChange: (v: boolean) => void;
  gotoView: (cat: string | null) => void;
  gotoArchive: () => void;
  gotoShared: () => void;
  /** 进「已发送」视图（2026-10-28 collector_1b50cca5，Main 的 gotoSent）。 */
  gotoSent: () => void;
  /** 进「公共项目」视图（2026-11-14 collector_12346555 多收集箱，Main 的
   *  gotoProjects）。 */
  gotoProjects: () => void;
  /** 公共项目视图激活态（互斥族第五维）。 */
  viewProjects: boolean;
  /** 公共项目条目总数（菜单行尾括号计数分母；入口恒显——创建入口在视图里）。 */
  projectsCount: number;
  /** 活跃公共项目数（2026-11-16 collector_91e1b333「怎么不显示项目数和总条数
   *  （括号显示，没有就不显示）」：菜单行尾改 (项目数/总条数) 括号双计数；
   *  项目数为 0 = 一个桶都没有 → 括号整体不显示）。 */
  projectsRosterCount: number;
  /** 视图历史栈可用态（2026-11-02 collector_00df8868 前进/回退）：有得
   *  回/有得进才显示按钮组（切过一次视图后恒在——换向只挪栈不清栈）。 */
  canNavBack: boolean;
  canNavForward: boolean;
  onNavBack: () => void;
  onNavForward: () => void;
  onQueryInput: (v: string) => void;
  /** IME 组合期上报（防抖落定暂停——见 Main 的搜索防抖）。 */
  onImeComposing: (v: boolean) => void;
  /** 清除按钮：同步清 queryInput + query（clearQuery，不等防抖窗）。 */
  onClearQuery: () => void;
  onOpenDiag: () => void;
  onImport: () => void;
  onNew: () => void;
  onUpdateFound: () => void;
  onEditCategory: (cat: string) => void;
  markManualThemeToggle: () => void;
}) {
  // 个人资料（2026-10-25 品牌个性化）：头像替换 logo / 首页品牌名换
  // username——useAuthState 订阅（设置里保存即时生效，多窗 storage 同步）
  const auth = useAuthState();
  // 移动端「头像与搜索框之间」显示 **username**（2026-10-27 用户实锤
  // 「显示的应该是用户名，不是展示名——就是能直接 @ 的那个名称」）：
  // 这里是身份标识，不是资料卡标题，@ 提及时用的就是 username；无
  // username 才回落展示名/邮箱前缀（老账户兼容）
  const displayName = auth
    ? auth.username || auth.name || auth.email.split("@")[0]
    : null;
  const { t } = useT(); // i18n 分片 A：菜单/视图标题/徽标文案
  // 未读异常日志 → 日志入口慢闪红点（2026-10-26 collector_1h2vw774）
  const diagUnread = useDiagUnread();
  // 收集箱处理开关（2026-11-19 collector_b262c56f「放到首页方便快捷操作」）：
  // 云端 settings 行 routerAutoSort——与设置面板「路由自动分拣」同一行两处
  // 可拨（useSetting live 同步 + 乐观更新，跨端一致）。菜单行仅 admin 渲染，
  // 但 hook 无条件调（成员读不到 owner 裸行、回落默认开，横幅侧同 gate）
  const [autoSortOn, setAutoSortOn] = useSetting<boolean>("routerAutoSort", true);
  // 手风琴展开态（路径集合）。打开菜单时种子 = 当前视图分类的祖先链（含
  // 自身——进来就直接看到它的子类，收集箱/归档并列，其他同类折叠，
  // fe387de3 用户定案）；手动展开某节点时只保留它的祖先链（同类折叠）
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // 账户切换 Dialog 的开态提到这里：按钮在分类菜单行内，点它要先收菜单，
  // 菜单卸载会带走同在菜单里的 Dialog（见 account-switch 头注释）
  const [accountSwitchOpen, setAccountSwitchOpen] = useState(false);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  // 只读分享（2026-11-20）：横幅「重新输入授权码」→ 直接开切换弹窗的输码
  // 视图（单壳两级视图，不叠第二层 Dialog）
  const [accountCodeSignal, setAccountCodeSignal] = useState(0);
  useEffect(() => {
    const h = () => {
      setAccountSwitchOpen(true);
      setAccountCodeSignal((n) => n + 1);
    };
    window.addEventListener(SHARE_LOGIN_OPEN_EVENT, h);
    return () => window.removeEventListener(SHARE_LOGIN_OPEN_EVENT, h);
  }, []);
  // 个人资料直达信号（2026-10-27 collector_8d15eda5）：logo 菜单账户行点击
  // 时递增，SettingsEntry 收到即开弹窗落 profile 分组（目录入口已移除）
  const [profileSignal, setProfileSignal] = useState(0);
  useEffect(() => {
    if (navMenu) {
      const next = new Set(viewCategory ? catChain(viewCategory) : []);
      // 当前视图分类落在「暂无待处理」折叠区（自身/祖先整链无待处理）→
      // 沿途各级折叠行一并种子展开——✓ 选中态不能被折叠吞掉
      if (viewCategory) {
        const keys = revealIdleFolds(catTree, viewCategory, IDLE_ROOT_FOLD_KEY);
        if (keys) for (const k of keys) next.add(k);
      }
      setExpanded(next);
    }
    // 只在开合沿取值：菜单开着时切换视图会关菜单，无需跟随
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navMenu]);
  const toggleExpand = (path: string) => {
    setExpanded((prev) => {
      if (prev.has(path)) {
        // 收起该节点（祖先保持展开——否则整枝瞬间消失）
        const next = new Set(prev);
        next.delete(path);
        return next;
      }
      // 展开 = 只留它的祖先链 + 自身（其他同类折叠）
      return new Set(catChain(path));
    });
  };
  // 折叠区开合（与手风琴 toggleExpand 分立：不重置祖先链，纯成员翻转——
  // 折叠键不是分类路径，catChain 语义不适用）
  const toggleIdleFold = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // 分类树行渲染（数据在 catTree memo——树渲染/角标/通知入口判定共用）
  const renderCat = (node: CatNode, depth: number): React.ReactNode => (
    <div key={node.path}>
      <DropdownMenuItem
        onClick={() => gotoView(node.path)}
        style={{ paddingLeft: 8 + depth * 14 }}
        className="py-2.5"
      >
        <Check className={cn("size-4 shrink-0", !viewArchive && viewCategory === node.path ? "opacity-100" : "opacity-0")} />
        <span className="min-w-0 truncate" title={node.path}>{node.name}</span>
        {/* 计数紧跟分类名（2026-09-28 用户反馈：数字别甩到最右边）——含后代 */}
        <span className="ml-1 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
          {node.total}
        </span>
        {/* 子类展开/收起（手风琴）；叶子留占位保持右侧对齐 */}
        {node.children.length > 0 ? (
          <button
            type="button"
            aria-label={expanded.has(node.path) ? t("topbar.tree.collapse", { name: node.name }) : t("topbar.tree.expand", { name: node.name })}
            aria-expanded={expanded.has(node.path)}
            onClick={(e) => {
              e.stopPropagation(); // 不进分类视图
              toggleExpand(node.path);
            }}
            className="ml-auto shrink-0 rounded-md p-1 text-muted-foreground/70 transition-all hover:bg-muted hover:text-foreground"
          >
            <ChevronDown className={cn("size-3.5 transition-transform", !expanded.has(node.path) && "-rotate-90")} />
          </button>
        ) : (
          <span className="ml-auto shrink-0" />
        )}
        {/* 编辑分类（改名/删除）——全端通用按钮入口（桌面无长按，
            2026-09-28 用户定案：各端用各自适合的交互）。子类体系：
            编辑作用于整个子树 */}
        <button
          type="button"
          aria-label={t("topbar.tree.edit", { path: node.path })}
          onClick={(e) => {
            e.stopPropagation(); // 不触发菜单项本身（进分类视图）
            onNavMenuChange(false);
            onEditCategory(node.path);
          }}
          className={cn(
            "shrink-0 rounded-md p-1 text-muted-foreground/70 transition-all hover:bg-muted hover:text-foreground",
            isTouch ? "opacity-70" : "opacity-0 group-hover/dropdown-menu-item:opacity-100",
            node.children.length === 0 && "ml-0"
          )}
        >
          <Pencil className="size-3.5" />
        </button>
      </DropdownMenuItem>
      {expanded.has(node.path) &&
        renderLevel(node.children, depth + 1, idleFoldKeyOf(node.path))}
    </div>
  );

  // ── 按层渲染（2026-11-23 collector_25cdd546「分类没有待处理条目就折叠，
  //    点开才能看到」）：同层兄弟按 pendingTotal 一分为二——有待处理的
  //    正常渲染；整子树无待处理（只剩已解决/已归档条目）的收进该层行尾
  //    「暂无待处理」折叠区（IdleFold 动画开合），点开才见。当前视图分类
  //    落在折叠区时菜单打开的种子已沿途展开（见 navMenu effect）。 ──
  const renderLevel = (nodes: CatNode[], depth: number, foldKey: string) => {
    const active = nodes.filter((n) => n.pendingTotal > 0);
    const idle = nodes.filter((n) => n.pendingTotal === 0);
    if (idle.length === 0) return <>{active.map((n) => renderCat(n, depth))}</>;
    const idleOpen = expanded.has(foldKey);
    return (
      <>
        {active.map((n) => renderCat(n, depth))}
        <div key={foldKey}>
          {/* 折叠行本体：点击只开合不关菜单（closeOnClick={false}，收集箱
              处理开关同款）；文案弱化（muted）与可操作分类行区分 */}
          <DropdownMenuItem
            closeOnClick={false}
            onClick={() => toggleIdleFold(foldKey)}
            style={{ paddingLeft: 8 + depth * 14 }}
            className="py-2.5"
            aria-expanded={idleOpen}
          >
            <Check className="size-4 shrink-0 opacity-0" />
            <span className="min-w-0 truncate text-muted-foreground">
              {t("topbar.tree.idle")}
            </span>
            <span className="ml-1 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
              {idle.length}
            </span>
            <span className="ml-auto shrink-0" />
            <span className="shrink-0 rounded-md p-1 text-muted-foreground/70">
              <ChevronDown
                className={cn("size-3.5 transition-transform", !idleOpen && "-rotate-90")}
              />
            </span>
          </DropdownMenuItem>
          <IdleFold open={idleOpen}>
            {idle.map((n) => renderCat(n, depth))}
          </IdleFold>
        </div>
      </>
    );
  };

  // ── 菜单分类树（提升 useMemo：树渲染 / 角标计数 / 通知入口「分类多寡」
  //    判定三处共用）。⚠️ counts 也要滤系统分类（2026-10-15 用户实锤「两个
  //    提醒——固定的 + 滚动列表里的」）：buildCatTree 对 counts 里不在 cats
  //    的 key 会**无条件补节点**，counts（条目聚合）带着系统分类又补回树里。
  //    空分类剪枝在 buildCatTree 内（整个子树没条目才剪——2026-10-27
  //    collector_7ed66fa2「任何分类没条目就不显示」树侧本就成立）。 ──
  const catTree = useMemo(() => {
    const counts = new Map(catCounts);
    for (const k of [...counts.keys()]) if (isSystemCat(k)) counts.delete(k);
    // 待处理计数同样滤系统分类（与 totals 同口径；键缺省 0 = 该分类无待处理）
    const pend = new Map(catPendingCounts);
    for (const k of [...pend.keys()]) if (isSystemCat(k)) pend.delete(k);
    return buildCatTree(menuCategories, counts, pend);
  }, [menuCategories, catCounts, catPendingCounts]);
  const treeNodes = useMemo(() => {
    let n = 0;
    const walk = (list: CatNode[]) => {
      for (const x of list) {
        n += 1;
        walk(x.children);
      }
    };
    walk(catTree);
    return n;
  }, [catTree]);
  // ── 自建分类收纳组（2026-12-13 collector_b32af797「系统分类太多，把自建
  //    分类的可视区域压缩了，经常需要滚动才能找到；自建分类单独占一个菜单
  //    项，hover 开浮窗显示全一些；本来就没几个分类就不用这么折腾」）：
  //    树大到阈值后整组收进单个菜单项，hover（触屏点按）开子菜单浮窗全量
  //    展示——浮窗更宽（w-64）独立滚动，找分类不再挤主菜单。阈值内维持原
  //    平铺。8 ≈ 平铺形态下菜单树区的无滚动容量（85svh 减 pinned ~4 行 +
  //    系统分类两列网格后约剩 7-8 行），超过即必然滚动、收纳才有净收益。──
  const treeGrouped = treeNodes >= 8;
  // ── 底部固定系统分类项（数据驱动渲染，2026-10-27 collector_7ed66fa2
  //    菜单省空间改造）：提醒（2026-10-14「放到归档上边，固定住」）/ 疑问·
  //    链接（2026-10-24 collector_af9d1079 词表升格系统分类）/ 探索
  //    （2026-10-26 collector_9371ff4d，成果写 metadata.explore）/ 待办
  //    （2026-10-26 collector_d082e4c7 虚拟分类，isTodoItem 口径，条目不存
  //    category="待办"）/ 归档（cat=null 是视图入口，不是分类）。全部不进
  //    词表、不可改名删除（树里已滤 isSystemCat，编辑入口天然不可达）。 ──
  const sysCats: { key: string; cat: string | null; Icon: LucideIcon; label: string; count: number }[] = [
    { key: REMIND_CAT, cat: REMIND_CAT, Icon: Bell, label: t("cat.system.remind"), count: remindCount },
    { key: QUESTION_CAT, cat: QUESTION_CAT, Icon: HelpCircle, label: t("cat.system.question"), count: questionCount },
    { key: LINK_CAT, cat: LINK_CAT, Icon: Link, label: t("cat.system.link"), count: linkCount },
    { key: EXPLORE_CAT, cat: EXPLORE_CAT, Icon: Compass, label: t("cat.system.explore"), count: exploreCount },
    { key: TODO_CAT, cat: TODO_CAT, Icon: ListTodo, label: t("cat.system.todo"), count: todoCatCount },
    // 决策（2026-11-23 collector_21fe5580）：cc 提问卡片的专属视图入口，
    // 常驻（同待办——决策不答完不会自己消失，且新用户要能发现入口）；
    // 图标 ListChecks 与「疑问」的 HelpCircle 拉开区分（问 ≠ 拍板）
    { key: DECISION_CAT, cat: DECISION_CAT, Icon: ListChecks, label: t("cat.system.decision"), count: decisionCount },
    { key: "archive", cat: null, Icon: Archive, label: t("cat.archive"), count: archivedCount },
  ];
  // 计数 0 不显示（collector_7ed66fa2「任何分类，里边没有条目就不要显示！」
  // ——树侧 buildCatTree 剪枝同口径；条目回来计数 >0 自然重现）。
  // 归档常驻（2026-11-08 collector_114dab2c「收集箱和归档分类始终显示，不要
  // 跟随计数而显隐」）：归档是视图入口不是可空分类，0 条也要留在菜单里
  //（其余系统分类维持「空则不显示」口径）。
  // 待办常驻（2026-11-21 collector_7182f078「移除待办 badge，放到 logo 菜单
  // 底部的某个地方」）：tags 行的待办筛选 badge 退役后，菜单底部这一项就是
  // 待办视图的主入口——0 条也留着（否则新账户无处进入待办视图）。
  // 网格阈值 ≥5 → ≥2（2026-11-08 collector_ab1b5087「如果有可以并列的话，
  // 你就并列啊」）：可见 ≥2 项即进两列网格——只剩待办+归档两项也要并排，
  // 不再竖排两条整行；单剩 1 项不进网格 = 整行全宽居中（同下 centered）
  const sysVisible = sysCats.filter(
    (s) => s.cat === null || s.cat === TODO_CAT || s.cat === DECISION_CAT || s.count > 0
  );
  const sysGrid = sysVisible.length >= 2;
  // ── 分类总数（logo 角标）：2026-10-26 collector_95100798「改回分类数，
  //    包含系统分类（除去收集箱和归档）」；2026-10-27 collector_7ed66fa2
  //    起对齐菜单显示口径——不显示的（空分类）不再计入，角标 ≈ 菜单里数
  //    得出来的分类数（可见树节点 + 计数 >0 的系统分类；归档是视图不计）。 ──
  const catTotal = treeNodes + sysVisible.filter((s) => s.cat !== null).length + (scheduleCount > 0 ? 1 : 0);
  // ── 分隔线只在「相邻两组都有内容」时出现（2026-10-27 collector_e2094507
  //    用户实锤「新账户没有任何分类，logo 菜单账户那一行下边不该有分隔
  //    线」）：菜单内容分四组——账户行 / pinned（收集箱·发给我的·我发送
  //    的；系统通知入口 2026-10-28 collector_db1dbea9 收敛进顶栏快捷入口
  //    位，不再是 pinned 成员）/ 分类树 / 固定系统分类组。原实现里账户分
  //    隔线只看账户在不在、pinned
  //    分隔线只看 pinned 有没有，新账户（无条目无分类）会在菜单末尾留一条
  //    孤儿线；把三处判定都补上「另一边还有内容」，同时避免两条线相邻：
  //    - 账户线：后面有 pinned 或分类树才画（只剩系统分类组时由该组自带
  //      的线兼任）
  //    - pinned 线：后面有分类树才画（只剩系统分类组时同样由它自带线分
  //      隔，否则两条线挨在一起）
  //    - 系统分类线：前面有任何一组内容才画（空态菜单不留在底部的孤儿线）
  // ──
  // 收集箱行常驻（collector_114dab2c）→ pinned 组恒有内容（分隔线判定用）
  const hasPinnedRows = true;
  const hasTree = treeNodes > 0;
  const hasSysCats = sysVisible.length > 0;
  const sepAfterAccount = !!auth && (hasPinnedRows || hasTree);
  const sepAfterPinned = hasPinnedRows && hasTree;
  const sepBeforeSysCats = hasSysCats && (!!auth || hasPinnedRows || hasTree);

  const accountHint = t(sidebar.open ? "workspace.account" : "topbar.logo.title");
  const inLibrary = !viewArchive && !viewProjects && !viewShared && !viewSent;
  const views = [
    { label: t("cat.inbox"), Icon: Inbox, count: unassignedCount, active: inLibrary && !viewCategory, open: () => gotoView(null) },
    { label: t("projects.entry"), Icon: FolderKanban, count: projectsRosterCount, active: viewProjects, open: gotoProjects },
    { label: t("topbar.shared"), hidden: !sharedCount && !viewShared, Icon: CircleArrowOutDownRight, count: sharedCount, unread: sharedUnread, active: viewShared, open: gotoShared },
    { label: t("topbar.sent"), hidden: !sentCount && !viewSent, Icon: Send, count: sentCount, active: viewSent, open: gotoSent },
    { label: t("cat.archive"), Icon: Archive, count: archivedCount, active: viewArchive, open: gotoArchive },
  ].filter(v => !v.hidden);
  const categories: Destination[] = [
    ...sysCats.filter(s => s.cat && (sysVisible.includes(s) || s.cat === viewCategory)),
    ...((scheduleCount || viewCategory === SCHEDULE_CAT) ? [{
      cat: SCHEDULE_CAT, Icon: CalendarClock, label: t("cat.system.schedule"), count: scheduleCount,
    }] : []),
  ].map(s => ({ ...s, active: inLibrary && s.cat === viewCategory, open: () => gotoView(s.cat) }));
  const current = views.find(v => v.active) ?? categories.find(c => c.active);
  const heading = queryInput.trim() ? t("workspace.results") : current?.label ?? viewCategory ?? t("cat.inbox");
  // 只有侧栏不可见时才让账户按钮兼任分类入口。
  const logoLongFired = useRef(false);
  const logoPressTimer = useRef<number>(undefined);
  const logoStart = useRef<[number, number]>([0, 0]);
  const logoTouchStart = (e: React.TouchEvent) => {
    logoLongFired.current = false;
    logoStart.current = [e.touches[0].clientX, e.touches[0].clientY];
    window.clearTimeout(logoPressTimer.current);
    logoPressTimer.current = window.setTimeout(() => {
      logoLongFired.current = true;
      try {
        navigator.vibrate?.(12);
      } catch {}
      onNavMenuChange(false);
      gotoArchive();
    }, 500);
  };
  const logoTouchMove = (e: React.TouchEvent) => {
    if (logoLongFired.current) return;
    const [sx, sy] = logoStart.current;
    if (Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > 10)
      window.clearTimeout(logoPressTimer.current);
  };
  const logoTouchEnd = () => window.clearTimeout(logoPressTimer.current);

  // ── 分类菜单蒙层 + 列表禁滚（2026-10-14 用户需求）──
  // 菜单打开时列表盖一层轻蒙层并禁止滚动：蒙层垫在 header（z-40）之下只
  // 盖列表、不动菜单自身的 floating-ui 层叠（菜单面板 z-50）；蒙层吃掉触摸
  // （移动端滚不动）+ 点击蒙层 = 菜单外点击（Base UI 自动关）；桌面滚轮的
  // 滚动锁在 Main（容器化后滚动体是内滚容器，body 本就不滚——锁容器才有
  // 效）。
  // z-[35]（2026-10-31 collector_07f2fdd6）：TaskZones 的 sticky 工具条
  // （sm:sticky sm:z-30 sm:bg-background 满宽负 margin——分类/看板/搜索
  // 各视图内容顶部第一行）与蒙层同 z-30 时 DOM 顺序在后者胜出，菜单打开
  // 时以纯白满宽条浮在蒙层上（用户实锤「白色的行」）。蒙层提到 35 压过
  // toolbar（30）与待阅组头（20），仍低于 header（40）/FAB 类前景控件/
  // 菜单面板（50）。

  return (
    <>
      {/* 分类菜单蒙层（见上注释）：列表轻微蒙层 + 滚动/触摸拦截。 */}
      {navMenu && <div aria-hidden className="fixed inset-0 z-[35] bg-black/15" />}
    {sidebar.open && <WorkspaceNav views={views} categories={categories} folders={catTree}
      currentPath={inLibrary ? viewCategory : null} gotoView={gotoView} onEditCategory={onEditCategory}
      onCollapse={() => sidebar.setCollapsed(true)} />}
    <header
      className="library-topbar relative z-40 pt-[env(safe-area-inset-top)]"
      data-mac={isMacMain || undefined}
      {...mainTitleBar}
    >
      <div className="workspace-width library-tools">
        {sidebar.available && !sidebar.open && <button type="button" aria-label={t("workspace.sidebar")} aria-expanded={false}
          className="library-toggle" onClick={() => sidebar.setCollapsed(false)}><PanelLeft /></button>}
        <DropdownMenu open={navMenu} onOpenChange={onNavMenuChange}>
          <DropdownMenuTrigger
            render={
              <button
                className="account-button relative flex shrink-0 items-center gap-2.5 select-none [-webkit-touch-callout:none]"
                title={accountHint}
                aria-label={displayName ? displayName + " · " + accountHint : accountHint}
                onClickCapture={(e) => {
                  if (logoLongFired.current) {
                    logoLongFired.current = false;
                    e.preventDefault();
                    e.stopPropagation(); // 长按已触发：松手不开菜单
                  }
                }}
                onContextMenu={(e) => e.preventDefault()}
                onTouchStart={sidebar.open ? undefined : logoTouchStart}
                onTouchMove={logoTouchMove}
                onTouchEnd={logoTouchEnd}
                onTouchCancel={logoTouchEnd}
              />
            }
          >
            {auth?.avatarUrl ? (
              <MemberAvatar name={displayName ?? "Collector"} avatarUrl={auth.avatarUrl} className="size-8 text-sm" />
            ) : (
              <span className="grid size-8 place-items-center rounded-full bg-muted text-sm font-medium ring-1 ring-border">
                {displayName ? displayName.slice(0, 1).toUpperCase() : "C"}
              </span>
            )}
            {!sidebar.open && catTotal > 0 && (
              <span className="absolute -top-1 left-4 min-w-4 rounded-full bg-muted px-1 text-center text-[9px] font-semibold leading-4 text-muted-foreground ring-1 ring-border">
                {catTotal > 99 ? "99+" : catTotal}
              </span>
            )}
            {upd && <span className="account-update" aria-label={t("settings.update.title")} />}
          </DropdownMenuTrigger>
          {/* 分类菜单（2026-10-06 树形化）：首页（未分类）/ 分类树（手风琴，
              展开当前视图的子类、折叠同类；计数 = 含后代）/ 归档。菜单存在
              本身就是「点 logo 干什么」的教学 */}
          {/* 收集箱/归档 pinned（2026-10-08 用户需求「分类菜单里收件箱和归档
              不随滚动而滚动」）：分类多时首尾两枚入口常驻可见——只有中间
              分类树独立滚（真机实测原整容器滚动本身正常，诉求是页眉页脚式
              固定，滚到底才够得着归档太远）。max-h 85svh（2026-10-26
              collector_95100798「分类菜单再长一些，不溢出屏幕就好」——原
              70svh；顶栏 3.5rem 下沿起弹，常见竖屏视口 85svh + 56px 仍留
              呼吸，极矮视口由 floating-ui 视口碰撞兜底） */}
          <DropdownMenuContent
            align="start"
            className="flex max-h-[85svh] w-52 flex-col"
          >
            {/* 账户信息行（2026-10-25 collector_857c5bc8 用户需求「第一项
                要能看到自己的用户名和显示名」）：行本身是普通 div 不是
                DropdownMenuItem；名字与退出/切换/添加小图标整组居中
                （2026-10-27 collector_b7418249 用户需求「整个账户信息居中
                显示」——去掉名字的 flex-1 撑满，justify-center 整组居中）。
                ⚠️ 头像按钮是菜单里第一个可聚焦元素——打开菜单时 DOM 焦点会
                落在它上面（触屏无键盘无高亮副作用；方向键的 roving 高亮仍
                从「首页」开始，菜单项导航不受影响）。点击先收起本菜单再弹
                Dialog（弹窗单显），Dialog 本体在 TopBar 顶层（菜单卸载不带
                走开态）。编辑资料 = 点头像按钮直达（collector_8d15eda5，
                设置目录入口已移除） */}
            {auth && (
              <>
              <div className="flex shrink-0 items-center justify-center gap-1.5 px-2 py-2.5">
                {/* 头像+展示名+用户名整体可点击（2026-10-27 collector_8d15eda5
                    「点击即可设置个人资料页，无需去设置页进行」）：头像回归
                    账户行（取代早前 collector_b7418249「移除头像」定案），
                    无头像时首字母圆块占位（ProfileSetting 同款）；点击收菜单
                    + 递增 profileSignal 开设置弹窗直达 profile 分组 */}
                <button
                  type="button"
                  title={t("topbar.menu.accountHint")}
                  disabled={auth.readonly === true}
                  onClick={() => {
                    // 只读分享身份不能编辑库主资料（updateProfile 亦已闸）
                    if (auth.readonly) return;
                    onNavMenuChange(false);
                    setProfileSignal((s) => s + 1);
                  }}
                  className="flex min-w-0 items-center gap-2 rounded-lg p-1 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {auth.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <MemberAvatar name={displayName ?? "Collector"} avatarUrl={auth.avatarUrl} className="size-6" />
                  ) : (
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-1 ring-border">
                      {(auth.ownerName || auth.name || auth.email || "?").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  {/* 展示名与用户名竖向排列（2026-11-08 collector_114dab2c
                      「名字长了就会被省略掉」）：菜单宽 208px，横向并排时两段
                      各分一半、长名必截断；竖排后每行独立占满宽度，只在自己
                      那行超长时才截 */}
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="max-w-full truncate text-sm leading-snug font-medium">
                      {auth.name || auth.username || auth.email.split("@")[0]}
                    </span>
                    {auth.username && (
                      <span className="max-w-full truncate text-xs leading-snug text-muted-foreground">
                        @{auth.username}
                      </span>
                    )}
                  </span>
                </button>
                {/* 退出/切换/添加（2026-10-26 collector_f688e88d 用户定案：放
                    用户信息行右侧空位）——无他账户=退出+加号（加号走验证码
                    登录新增账户，collector_b7418249），有=双箭头弹 Dialog 免
                    验码切换；点击先收菜单（弹窗单显），Dialog 本体在 TopBar
                    顶层渲染（菜单卸载不带走它） */}
                <AccountSwitchTrigger
                  onActivate={() => onNavMenuChange(false)}
                  onSwitch={() => setAccountSwitchOpen(true)}
                  onAdd={() => setAddAccountOpen(true)}
                />
              </div>
              {/* 分隔线与账户行同组（2026-10-27 用户实锤「没有账户信息时顶部
                  只剩一条分隔线 + 一小段空白」）；账户行下方没有任何内容时
                  也不画（collector_e2094507「新账户没有任何分类，账户那一
                  行下边不该有分隔线」——判定见 sepAfterAccount） */}
              {!sidebar.open && sepAfterAccount && <DropdownMenuSeparator className="shrink-0" />}
              </>
            )}
            {/* 版本行已从 logo 菜单移除（2026-12-24 collector_e3e4b0f8 用户定案
                「版本信息从 logo 菜单中移除」）：原账户行下一行 = 构建号 +
                「有新版本」入口（2026-12-20 随工具栏统一从顶栏账户标签挪
                进来），整行不再渲染——菜单只留导航。版本号仍在设置「当前
                版本」与诊断弹窗；更新入口 = 自动弹窗（每版一次）+ 头像右下
                角更新点 + 设置目录横幅（移动端另有设置图标红点）。⚠️ 别把
                版本/更新类内容加回本菜单。dev 实例标识只在开发构建保留一行
                （主窗唯一的 dev 辨识位），生产构建被静态折叠零痕迹 */}
            {import.meta.env.DEV && (
              <div className="flex shrink-0 items-center py-1.5 pl-0.5 pr-2">
                <DevBadge />
              </div>
            )}
            {sidebar.open && !auth && (
              <DropdownMenuItem onClick={() => setAddAccountOpen(true)}>
                <Plus className="size-4" />{t("topbar.account.add")}
              </DropdownMenuItem>
            )}
            {!sidebar.open && <>
            {/* 收集箱行常驻（2026-11-08 collector_114dab2c「收集箱和归档分类
                始终显示，不要跟随计数而显隐」——推翻 2026-10-27 zbZXajrc
                「收集箱空则整行退场」）；数字仍按计数显隐（0 = 只留入口） */}
            <DropdownMenuItem
              onClick={() => gotoView(null)}
              className="shrink-0 py-2.5"
            >
              {/* !viewShared（2026-10-26）：发给我的视图下收集箱不再打 ✓——
                  发给我的移到收集箱下边后两个 ✓ 并排，选中态必须互斥（已发送
                  视图同口径互斥，2026-10-28） */}
              <Check className={cn("size-4 shrink-0", !viewCategory && !viewArchive && !viewShared && !viewSent && !viewProjects ? "opacity-100" : "opacity-0")} />
              {/* 收集箱图标（2026-10-27 用户需求「收集箱前边可以加一个图标」）：
                  Inbox 与「发给我的」的带圈右下箭头区分（收到 vs 落库） */}
              <Inbox className="size-3.5 shrink-0 text-muted-foreground" />
              {/* 只显示「收集箱」（2026-10-27 用户需求「收集箱把首页去掉，
                  只要收集箱」）——原「首页 · 收集箱」文案去掉前缀 */}
              <span className="min-w-0 truncate">{t("cat.inbox")}</span>
              {/* 计数 = 待处理区口径（2026-10-30 collector_55d00997：不含
                  已领取列的条目）；为 0（全被领取）时不显数字只留入口 */}
              {unassignedCount > 0 && (
                <span className="ml-1 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                  {unassignedCount}
                  {unassignedTotal > unassignedCount && (
                    <span className="opacity-60"> ({unassignedTotal})</span>
                  )}
                </span>
              )}
            </DropdownMenuItem>
            {/* 公共收集箱固定项（2026-11-14 collector_12346555 多收集箱；
                2026-11-20 collector_80ea40d8 频道化）：按主题共享的频道——
                可选成员圈，loop 一并拉取。**恒显**（区别于发给我的/已发送的
                >0 才显）：「新建收集箱」的创建入口在视图里，菜单项是这个
                概念的唯一门户，藏了就没法建第一个。2026-11-20
                collector_98517ebd 移到收集箱正下方（「公共收集箱放到我的
                收集箱下边」——两桶对举相邻，消息流入口往后排） */}
            <DropdownMenuItem onClick={gotoProjects} className="shrink-0 py-2.5">
              <Check className={cn("size-4 shrink-0", viewProjects ? "opacity-100" : "opacity-0")} />
              {/* FolderKanban = 共享桶（收集箱 Inbox 是个人落库、发给我的/已发送
                  是消息流三分之后，公共项目是第四种容器形态） */}
              <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">{t("projects.entry")}</span>
              {/* 括号双计数 (项目数/总条数)（2026-11-16 collector_91e1b333）：
                  桶都没有（roster 活跃 0）不显示；建了桶哪怕 0 条也显示
                  (n/0)——项目数本身就是有效信息 */}
              {projectsRosterCount > 0 && (
                <span className="ml-1 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                  ({projectsRosterCount}/{projectsCount})
                </span>
              )}
            </DropdownMenuItem>
            {/* 系统通知入口已退役（2026-10-28 collector_db1dbea9 用户需求
                「入口收敛进顶栏快捷入口位」）：logo 菜单两处入口（独立行 +
                「发给我的」行内联）与设置首页快捷三件套同日移除——通知的
                专属入口回到通知横幅（未读）+ 顶栏快捷菜单（回看通知中心） */}
            {/* 发给我的固定项（2026-10-25 多用户）：别人 @ 我的条目（单发/
                群发），未读徽标按客户端水位。2026-10-26 collector_d5eed3e1
                用户需求「发给我的分类移到收集箱下边」——从归档上方移到
                收集箱正下方（收件是高频入口，与收集箱同在顶部 pinned 区） */}
            {sharedCount > 0 && (
            <DropdownMenuItem onClick={gotoShared} className="shrink-0 py-2.5">
              <Check className={cn("size-4 shrink-0", viewShared ? "opacity-100" : "opacity-0")} />
              {/* 发给我的专用图标 = 带圆圈的右下箭头（2026-10-30
                  collector_ce231ffa 定右下方向 → collector_7d574c3a 加圆圈：
                  裸箭头「看着有点小，和发送图标不太协调」，带圈后视觉重量与
                  Send 的纸飞机齐平）。方向语义不变：发出 = Send 朝右上 /
                  收到 = CircleArrowOutDownRight 朝右下；与收集箱 Inbox 区分
                  （2026-10-25「不要混用收集箱图标」），Mailbox 退役；⚠️ 转存
                  按钮不用右下箭头——转存 = Import（托盘落入收集箱），语义不混用 */}
              <CircleArrowOutDownRight className="size-3.5 shrink-0 text-muted-foreground" />
              {/* 名字 + 条目总数同文本块（2026-10-30 collector_b393d617 用户
                  需求「logo 菜单那边要显示分类计数啊！发给我的也不例外，不
                  论是否已读」）：数字内嵌进名字 span 省一个 flex gap——三位
                  数总数 + 未读徽标同行时外置会把「发给我的」挤成省略号
                  （实测 128/12 截断）；形态同分类项「名字 计数」，含已读全
                  量（与菜单显隐 sharedCount>0 同口径）。此前 2026-10-25
                  collector_9d803ccd 的总数角标曾在同日退役，这次按用户点名
                  恢复 */}
              <span className="min-w-0 truncate">
                {t("topbar.shared")}
                <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">
                  {sharedCount}
                </span>
                {/* 未读红色数字圆圈（2026-11-05 collector_da60c1a4「没看的消
                    息得用红色数字圆圈显示在总计数后边」）：紧跟总数之后（原
                    ml-auto 靠行尾按用户点名改位）；红色 destructive 实心圆圈
                    ——未读是「要注意」的信号，红色与已读 muted 的
                    注意力层级对齐；口径 = 逐条已读模型（无回执且晚于基线，
                    isSharedReadByMe——2026-11-05 起进视图不再烧水位） */}
                {/* ⚠️ text-white! 是 important（2026-10-28 collector_36b1c863
                    同款坑）：vendor 菜单项的 focus:**:text-accent-foreground
                    通配会把后代文字强制变色——自带底色的徽标文字必须锁死，
                    important 压过 **: 通配 */}
                {sharedUnread > 0 && (
                  <span
                    className="ml-1.5 inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-destructive px-1 align-middle text-[10px] font-medium leading-none tabular-nums text-white!"
                    title={`${sharedUnread} ${t("main.sharedUnread")}`}
                    aria-label={`${sharedUnread} ${t("main.sharedUnread")}`}
                  >
                    {sharedUnread}
                  </span>
                )}
              </span>
            </DropdownMenuItem>
            )}
            {/* 已发送固定项（2026-10-28 collector_b1534ce7「我发送给其他人的，
                不要进首页的收集箱」+ collector_1b50cca5 发件侧消息视图）：我发
                出去的条目（单发/群发，@agent 派活不算——任务流留在工作面），
                紧挨「发给我的」（收发对称的两个消息入口）；为 0 不显示（同
                「发给我的」显隐口径） */}
            {sentCount > 0 && (
              <DropdownMenuItem onClick={gotoSent} className="shrink-0 py-2.5">
                <Check className={cn("size-4 shrink-0", viewSent ? "opacity-100" : "opacity-0")} />
                {/* Send = 发出（与「发给我的」带圈右下箭头收到、收集箱 Inbox 落库三分） */}
                <Send className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{t("topbar.sent")}</span>
                <span className="ml-1 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                  {sentCount}
                </span>
              </DropdownMenuItem>
            )}
            {/* 收集箱与分类树的分隔（2026-10-08 用户需求）——pinned 首项
                与滚动区之间的视觉分界；pinned 区整组隐藏（收集箱空 + 无通知
                + 发给我的空）时分隔线一并消失，不留孤儿线；pinned 之后没有
                分类树时也不画（只剩固定系统分类组，由它自带的线分隔，见
                sepAfterPinned / sepBeforeSysCats） */}
            {sepAfterPinned && (
              <DropdownMenuSeparator className="shrink-0" />
            )}
            {/* 分类树（树数据在 catTree memo——系统分类过滤 + 空分类剪枝 +
                待处理分层都在那）。两种形态（2026-12-13 collector_b32af797）：
                树小 = 平铺独立滚动区（原形态；overflow-x-hidden：折叠区裁剪层
                带 -mx-2 呼吸位（outset 裁切铁律），单写 overflow-y-auto 会让
                x 计算成 auto 多出 8px 横向滚动晃动）；树大 = 收纳进单个菜单项
                （hover/点按开子菜单浮窗，宽随内容自适应、max-w-64 封顶独立
                滚动——系统分类多不再挤压自建分类可视区，找分类免滚动） */}
            {treeGrouped ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="shrink-0 py-2.5">
                  {/* ✓ 跟随「当前视图在自建分类里」点亮（系统分类视图不点亮） */}
                  <Check
                    className={cn(
                      "size-4 shrink-0",
                      viewCategory != null &&
                        !isSystemCat(viewCategory) &&
                        !viewArchive &&
                        !viewShared &&
                        !viewSent &&
                        !viewProjects
                        ? "opacity-100"
                        : "opacity-0",
                    )}
                  />
                  <FolderTree className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate">{t("topbar.tree.group")}</span>
                  {/* 计数 = 分类数（收纳的是「分类的集合」，进浮窗前先知道
                      里面有多少类——同公共收集箱 (n/总数) 的「桶计数」语义） */}
                  <span className="ml-1 shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                    {treeNodes}
                  </span>
                </DropdownMenuSubTrigger>
                {/* 宽度适应内容（2026-12-13 collector_96b87ff5 用户反馈「自建
                    分类浮窗太宽了，适应内容宽度；有二级分类的可适当宽些」）：
                    w-auto 让浮窗随最长分类名收缩（SubContent 内置 min-w-36 保
                    底），max-w-64 封顶病理长名（条目自带 truncate 长名省略）；
                    二级分类的缩进+父链天然把内容撑宽，即「有二级适当宽一些」 */}
                <DropdownMenuSubContent className="max-h-[70svh] w-auto max-w-64 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {renderLevel(catTree, 0, IDLE_ROOT_FOLD_KEY)}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {renderLevel(catTree, 0, IDLE_ROOT_FOLD_KEY)}
              </div>
            )}
            {/* 底部固定系统分类组（sysCats 数据驱动，2026-10-27
                collector_7ed66fa2 菜单省空间）：计数 0 不显示；可见 ≥5 转
                grid-cols-2 网格省竖直空间——全组隐藏时尾随分隔线一并消失；
                前面没有任何组（空态新账户）时也不画（sepBeforeSysCats） */}
            {hasSysCats && (
              <>
                {sepBeforeSysCats && <DropdownMenuSeparator className="shrink-0" />}
                <div className={cn("shrink-0", sysGrid && "grid grid-cols-2 gap-1")}>
                  {sysVisible.map((s) => {
                    // 待办的 !viewShared 是原判定残留的防御（发给我的视图下
                    // viewCategory 恒 null），统一口径对其他分类无害（已发送
                    // 视图同口径互斥，2026-10-28）
                    const active =
                      s.cat === null
                        ? viewArchive
                        : !viewArchive && !viewShared && !viewSent && viewCategory === s.cat;
                    // 独占整行 = 奇数尾项（2026-11-08 collector_ab1b5087
                    // 「如果有可以并列的话，你就并列啊」——推翻同日 wRplZ3L4
                    // 「归档恒独占」：归档排末位，偶数时与待办等并列成对，
                    // 奇数时它正是那个残留项 → 全宽）。居中沿用 wRplZ3L4
                    // 「占满整宽，居中显示」；非网格态只剩归档一项同口径
                    const fullRow = sysGrid && sysVisible.length % 2 === 1 && s === sysVisible.at(-1);
                    const centered = fullRow || sysVisible.length === 1;
                    return (
<DropdownMenuItem
                        key={s.key}
                        onClick={() => (s.cat === null ? gotoArchive() : gotoView(s.cat))}
                        className={cn(
                          // ⚠️ 不加任何视觉覆盖（2026-10-27 用户实锤「原来的
                          // hover 效果回不来」）：rounded-2xl / px-3 / py-2 /
                          // gap-2.5 全部沿用 vendor 菜单项的原样式，固定分类
                          // 与普通分类项长得完全一样；只保留选中态背景
                          active && "bg-accent text-accent-foreground",
                          fullRow && "col-span-2",
                          centered && "justify-center"
                        )}
                      >
                        <s.Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        {/* 计数内嵌进文本块（2026-10-27 用户「分类和数字隔太远」
                            「图标和文本又太近」）：数字紧跟分类名，行尾留白；
                            图标↔文本 gap 提到 2（原 1.5 太挤），左右 padding
                            对称 */}
                        <span className="min-w-0 truncate">
                          {s.label}
                          <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">
                            {s.count}
                          </span>
                        </span>
                      </DropdownMenuItem>
                    );
                  })}
                </div>
              </>
            )}
            {/* 「定时/循环 Agent」独占一行（2026-11-02 用户二次定案「独占一行
                ！！放最底部」——不与其它系统分类混排/不进网格化，菜单最底部
                单独成行；scheduleCount 0 不显示同 sysCats 口径） */}
            {scheduleCount > 0 && (
              <>
                <DropdownMenuSeparator className="shrink-0" />
                <div className="shrink-0">
                  <DropdownMenuItem
                    onClick={() => gotoView(SCHEDULE_CAT)}
                    className={cn(
                      !viewArchive && !viewShared && !viewSent && viewCategory === SCHEDULE_CAT &&
                        "bg-accent text-accent-foreground"
                    )}
                  >
                    <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">
                      {t("cat.system.schedule")}
                      <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">
                        {scheduleCount}
                      </span>
                    </span>
                  </DropdownMenuItem>
                </div>
              </>
            )}
            </>}
          </DropdownMenuContent>
        </DropdownMenu>
        {/* 视图前进/回退（2026-11-02 collector_00df8868 桌面诉求「进入一个
            分类，之后要切回去，有点麻烦」）：视图级历史栈的顶栏入口，浏览器
            ←/→ 同款。切过一次视图后才出现（无历史不占位），之后恒在（换向只
            挪栈不清栈）——单侧耗尽侧 disabled 不卸载，视觉稳定。移动端不在
            诉求内（isTouch gate——顶栏空间稀缺，Android 有系统返回键/Esc
            链路兜底）；键盘 ⌘[/⌘]（Ctrl 同认、Windows 附赠 Alt+←/→）在
            use-view-nav 监听。进场动画 animate-section-in（UI 一律动画化）。 */}
        {!isTouch && (canNavBack || canNavForward) && (
          <div className="library-history flex shrink-0 animate-section-in sm:mr-1">
            <Button
              variant="ghost"
              size="icon"
              disabled={!canNavBack}
              onClick={onNavBack}
              aria-label={t("topbar.nav.back", { mod: modPrefix })}
              title={t("topbar.nav.back", { mod: modPrefix })}
              className="size-8 text-muted-foreground"
            >
              <ArrowLeft className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!canNavForward}
              onClick={onNavForward}
              aria-label={t("topbar.nav.forward", { mod: modPrefix })}
              title={t("topbar.nav.forward", { mod: modPrefix })}
              className="size-8 text-muted-foreground"
            >
              <ArrowRight className="size-4" />
            </Button>
          </div>
        )}
        {/* 移动端用户名（2026-10-26 collector_0a2e1f4b 用户需求「移动端可以
            把用户名放到头像右侧，搜索框左侧」）：头像簇右侧、搜索框之前——
            sm:hidden 只补移动端（桌面品牌位本就有用户名/视图名）；长名
            max-w 夹住 + truncate，min-w-0/shrink 让搜索框先保可用宽度再让位 */}
        {displayName && (
          <span
            title={displayName}
            className="max-w-[16vw] min-w-0 shrink truncate text-sm font-medium sm:hidden"
          >
            {displayName}
          </span>
        )}
        <div className="library-heading">
          <h1 title={heading}>{heading}</h1>
          {!queryInput.trim() && current && <span className="heading-count">{current.count}</span>}
        </div>
        {/* 搜索框 = @unified-service/ui 的 SearchInput（2026-10-14 用户定案
            抽通用组件复用）：⌘K 键帽/全局聚焦、清除叉号、IME 建议全关内置；
            onClear 同步清 query 防抖源（不等 250ms），组合事件上报见 Main */}
        <SearchInput
          className="library-search min-w-0 flex-1"
          value={queryInput}
          onChange={onQueryInput}
          onClear={onClearQuery}
          placeholder={t("topbar.search")}
          // 触屏端不显示 ⌘K 键帽（2026-10-14 用户需求「搜索框快捷键 label
          // 移动端不需要」）——快捷键本身保留（外接键盘仍可用），只藏视觉
          shortcut={!isTouch}
          onCompositionStart={() => onImeComposing(true)}
          onCompositionEnd={() => onImeComposing(false)}
        />
        {/* 待同步文本徽标已退役（2026-10-08 用户定案「不需要看到同步了几个，
            只要确保有网会同步即可」）——断网保存/有网自动补推是 SDK 队列内建
            行为无需 UI 呈现，队列数字只在诊断面板（主动查看处）可见 */}
        {/* 独立离线 Badge 已退役（2026-10-07 用户实锤「两个离线图标，一个
            带框一个不带」）：离线态由下方日志按钮承担——图标换 CloudOff
            （amber 原色）+ 点击立即重连并开日志，全端单一来源 */}
        {stale && (
          <Badge
            variant="outline"
            // 移动端同收进日志图标位（暂态，连上自动消失；真断线会转离线
            // CloudOff——那才是要用户看见的持续异常）
            className="hidden shrink-0 whitespace-nowrap text-muted-foreground lg:inline-flex"
            title={t("topbar.stale.title")}
          >
            {t("topbar.stale")}
          </Badge>
        )}
        {/* 待办视图快捷入口（2026-11-21 collector_7182f078「桌面端可以在
            header 那边加一个图标，快捷进入」）：tags 行待办 badge 退役后的
            桌面常驻入口——点图标直接进待办虚拟分类（TODO_CAT）；当前在
            待办视图时高亮 primary。移动端不收（顶栏优先留给搜索与新建） */}
        {isDesktop && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("cat.system.todo")}
            title={t("cat.system.todo")}
            onClick={() => gotoView(TODO_CAT)}
            className={cn(
              "hidden text-muted-foreground sm:inline-flex",
              !viewArchive && !viewShared && !viewSent && viewCategory === TODO_CAT && "text-primary"
            )}
          >
            <ListTodo className="size-4" />
          </Button>
        )}
        <WindowPinButton />
        {/* 快捷入口位（2026-10-28 collector_db1dbea9 用户需求：原顶栏日志
            按钮位升级）——系统通知 / 总结 / 日志收进一个菜单，各带图标；
            设置首页快捷三件套、设置「数据」组日志入口、设置「记录」组总
            结回顾与 logo 菜单系统通知入口同日退役（入口收敛于此，不再四
            处散布）。在线态 LayoutGrid 菜单图标（2026-10-28 collector_db1dbea9
            入口收敛版形态；2026-10-29 collector_d732497f 用户实锤「咋变回
            日志图标了，改回来」——6159839 曾按 collector_9143519f 撤回
            FileClock，用户不要日志图标）；离线态仍换 CloudOff amber 警告
            色（RasXbpX6 真正要的「断网的警告色图标切换显示，和之前的显示
            逻辑一样」——断网警告语义保留）。点菜单内「日志」项会先 db.wake
            立即重连再开面板；未读异常日志红点保留。 */}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("topbar.quick.aria")}
                title={offline ? t("topbar.log.offline.title") : t("topbar.quick.aria")}
                className="relative text-muted-foreground"
              />
            }
          >
            {offline ? (
              <CloudOff className="size-4 text-amber-600 dark:text-amber-400" />
            ) : (
              <LayoutGrid className="size-4" />
            )}
            {/* 慢闪红点：有新异常日志未读（打开日志面板即熄）。2026-10-31
                耗电第三刀：原 diag-alert-blink 无限动画改 JS 两态慢闪
                （slow-blink.tsx）——告警存续期间常亮在顶栏，不能让合成器
                恒 60fps 产帧 */}
            {diagUnread && (
              <SlowBlink data-diag-alert="1" className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-red-500" periodMs={2000} dim="opacity-20" />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {!isAndroidApp && (
              <DropdownMenuItem onClick={onImport} title={t("topbar.import.title")}>
                <Upload className="size-3.5 shrink-0 text-muted-foreground" />
                {t("topbar.import")}
              </DropdownMenuItem>
            )}
            {/* 系统通知：开通知中心（已读回看 + 未读列表都从这里进；
                未读时顶栏另有直达按钮） */}
            <DropdownMenuItem onClick={() => openNoticeCenter()}>
              <Megaphone className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">{t("topbar.quick.notices")}</span>
              {noticeUnread > 0 && (
                <span className="ml-auto shrink-0 text-xs font-medium tabular-nums text-primary">
                  {noticeUnread}
                </span>
              )}
            </DropdownMenuItem>
            {/* Agent 问答（2026-11-21 collector_80475ce9「会话消息要专门显示，
                不要放到收集箱当中」）：@collector 问答的常驻回看入口——问答
                条目已退出收集箱，历史沉淀在面板（处理中/未读的活跃信号仍在
                右上角浮窗，这里不带计数——菜单行是回看入口不是通知位） */}
            <DropdownMenuItem onClick={() => openAgentChatHistory()}>
              <Bot className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">{t("topbar.quick.agentChat")}</span>
            </DropdownMenuItem>
            {/* 总结：日报/周报/月报任意一期直达（2026-10-28 collector_1a0aecf8
                用户实锤「想生成昨天的日报怎么办？没有提供入口」——原单行入口
                的 manualDigestScope 月 > 周 > 日取当前到期，昨日日报永远排不
                上号；改子菜单三 kind 各自取最近一期，有档读档、无档当场生成
                （DigestInner 首开自动跑）。起床自动触发照旧） */}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{t("topbar.quick.digest")}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {(["daily", "weekly", "monthly"] as const satisfies DigestKind[]).map((kind) => (
                  <DropdownMenuItem key={kind} onClick={() => openDigest(digestScope(kind, Date.now()))}>
                    <span className="min-w-0 truncate">{t(`digest.title.${kind}`)}</span>
                  </DropdownMenuItem>
                ))}
                {/* 路由日报（2026-11-16 collector_153cb313）：报表行是 owner
                    裸 settings 行，成员账户读不到——只对 admin 显示入口 */}
                {auth?.role === "admin" && (
                  <DropdownMenuItem onClick={() => openRouterDaily()}>
                    <Route className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">{t("topbar.quick.routerDaily")}</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {/* 日志：应用运行日志（离线时先立即重连再开面板，原顶栏日志
                按钮语义）。手动重连升级全量重置（2026-11-15 collector_8f00bf16
                「手动点击也是老样子」实锤：crate 连接任务僵死时轻唤醒 wake 是
                静默 no-op）——关旧连接 + 清退避 + 重新换票才救得回来；web 路径
                维持 wake（SDK 状态机自带 20s 看门狗，不会僵死）。 */}
            <DropdownMenuItem
              onClick={() => {
                if (offline) {
                  // 结构探测（不引 RtBridgeDb 类型——db 的公开面是 SDK 形状）
                  const bridge = db as unknown as {
                    __rtBridge?: true;
                    fullReset?: () => void;
                  };
                  if (bridge.__rtBridge) bridge.fullReset?.();
                  else db.wake("manual");
                }
                onOpenDiag();
              }}
            >
              <Activity className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">{t("topbar.quick.diag")}</span>
            </DropdownMenuItem>
            {/* 收集箱处理开关（2026-11-19 collector_b262c56f「把开启或关闭
                收集箱处理放到首页来，方便快捷操作」）：菜单行即开关本体——
                点击切换、closeOnClick={false} 保持菜单开着看轨道翻转（Base UI
                Menu.Item 原生 prop）；轨道是纯指示（非交互），行是唯一点击
                目标无双发。关着时图标转 amber BotOff 语义色（同离线 CloudOff
                的警告色切换惯例），首页另有常驻横幅一键恢复（RouterAutoSort-
                OffBanner）。仅 admin：行是 owner 裸 settings 行，成员读写都
                不可达（routerDaily 入口同 gate 先例）。 */}
            {auth?.role === "admin" && (
              <DropdownMenuItem
                closeOnClick={false}
                onClick={() => setAutoSortOn(!autoSortOn)}
              >
                {autoSortOn ? (
                  <Bot className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <BotOff className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                )}
                <span className="min-w-0 truncate">{t("topbar.quick.autoSort")}</span>
                {/* 开关轨道（span 自绘，圆点位移 transition 动画化——UI 一律
                    动画化；尺寸：w-8 轨道 − 2×p-0.5 − size-3.5 圆点 = 14px 位移 */}
                <span
                  aria-hidden
                  className={cn(
                    "ml-auto flex h-4.5 w-8 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200",
                    autoSortOn ? "bg-primary/80" : "bg-muted-foreground/25"
                  )}
                >
                  <span
                    className={cn(
                      "size-3.5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
                      autoSortOn ? "translate-x-3.5" : "translate-x-0"
                    )}
                  />
                </span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <SettingsEntry
          onUpdateFound={onUpdateFound}
          profileSignal={profileSignal}
        />
        {/* 主题切换：桌面顶栏直挂；移动端收进设置面板（见 SettingsEntry）。
            手势打标透传给偏好桥（vendor 只写 sessionStorage，quick 读不到） */}
        <span className="hidden sm:inline-flex">
          <AnimatedThemeToggler
            className="library-theme"
            ariaLabel={t("topbar.theme")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") markManualThemeToggle();
            }}
            onPointerDown={markManualThemeToggle}
          />
        </span>
        {noticeIndicator}
        <Button size="sm" className="library-new hidden sm:inline-flex" onClick={onNew} aria-label={t("topbar.new")}>
          <Plus className="h-4 w-4" /> <span>{t("topbar.new")}</span>
        </Button>
      </div>
    </header>
    {/* 标签占用独立的自适应行。保留槽位，避免 WebView 滚动时裁掉多行标签。 */}
    <div className="workspace-width library-filters">
      <div data-tags-row-slot className="hidden min-w-0 sm:block" />
    </div>
    {/* 账户切换 Dialog（2026-10-26 collector_f688e88d）：触发器在分类菜单
        用户行里，弹窗本体挂这里——点图标先收菜单，菜单卸载不带走开态。
        添加账户 Dialog（2026-10-27 collector_b7418249 单账户加号入口）同款 */}
    <AccountSwitchDialog
      open={accountSwitchOpen}
      onOpenChange={setAccountSwitchOpen}
      codeSignal={accountCodeSignal}
    />
    <AddAccountDialog
      open={addAccountOpen}
      onOpenChange={setAddAccountOpen}
    />
    {/* @collector 问答历史面板（2026-11-21 collector_80475ce9「会话消息要
        专门显示，不要放到收集箱」）：问答条目已退出收集箱（isOffInboxItem），
        沉淀回看常驻这里——快捷菜单「Agent 问答」行经 openAgentChatHistory
        打开（通知中心同族通道形态；活跃信号仍在浮窗，这里是历史入口） */}
    <AgentChatHistoryHost />
    </>
  );
}
