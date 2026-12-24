import { startTransition, useEffect, useOptimistic, useState } from "react";
import { mainTitleBar } from "./main-title-bar";
import { CollectorLogo } from "@/components/collector-logo";
import { ChevronDown, Folder, PanelLeft, Pencil, type LucideIcon } from "lucide-react";
import type { CatNode } from "@/lib/cats";
import { useT } from "@/i18n";

export type Destination = {
  label: string;
  Icon: LucideIcon;
  count: number;
  active: boolean;
  open: () => void;
  unread?: number;
};

function NavEntry({ entry }: { entry: Destination }) {
  return (
    <button type="button" className="library-entry" onClick={entry.open}
      title={entry.label} aria-current={entry.active ? "page" : undefined}>
      <entry.Icon aria-hidden />
      <span className="min-w-0 truncate">{entry.label}</span>
      {entry.count > 0 && <span className="library-count">{entry.count}</span>}
      {!!entry.unread && <span className="size-2 shrink-0 rounded-full bg-destructive" />}
    </button>
  );
}

function useMinWidth(width: number) {
  const [query] = useState(() => matchMedia(`(min-width: ${width}px)`));
  const [matches, setMatches] = useState(query.matches);
  useEffect(() => {
    const sync = () => setMatches(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

export function useLibrarySidebar() {
  const available = useMinWidth(720);
  const wide = useMinWidth(1200);
  // 普通窗口默认收起，宽窗默认展开。两个宽度分别记忆，双击还原也恢复原布局。
  const [regularCollapsed, setRegular] = useState(true);
  const [wideCollapsed, setWide] = useState(false);
  return {
    available,
    open: available && !(wide ? wideCollapsed : regularCollapsed),
    setCollapsed: wide ? setWide : setRegular,
  };
}

type FolderProps = {
  currentPath: string | null;
  gotoView: (path: string | null) => void;
  onEditCategory: (path: string) => void;
};

function FolderEntry({ node, ...props }: FolderProps & { node: CatNode }) {
  const { t } = useT();
  const { currentPath, gotoView, onEditCategory } = props;
  const containsView = !!currentPath?.startsWith(node.path + "/");
  const [expanded, setExpanded] = useState(containsView);
  useEffect(() => {
    if (containsView) setExpanded(true);
  }, [containsView, currentPath]);
  return (
    <>
      <div className="library-folder">
        {node.children.length > 0 && (
          <button type="button" className="folder-toggle" aria-expanded={expanded}
            aria-label={t(expanded ? "topbar.tree.collapse" : "topbar.tree.expand", { name: node.name })}
            onClick={() => setExpanded(!expanded)}>
            <ChevronDown className={expanded ? "" : "-rotate-90"} />
          </button>
        )}
        <NavEntry entry={{
          label: node.name, Icon: Folder, count: node.total,
          active: currentPath === node.path || (containsView && !expanded),
          open: () => gotoView(node.path),
        }} />
        <button type="button" className="folder-edit" aria-label={t("topbar.tree.edit", { path: node.path })}
          onClick={() => onEditCategory(node.path)}><Pencil /></button>
      </div>
      {expanded && node.children.length > 0 && (
        <div className="ml-3 border-l pl-1">
          {node.children.map(child => <FolderEntry key={child.path} node={child} {...props} />)}
        </div>
      )}
    </>
  );
}

export function WorkspaceNav({ views, categories, folders, onCollapse, ...folderProps }: FolderProps & {
  views: Destination[];
  categories: Destination[];
  folders: CatNode[];
  onCollapse: () => void;
}) {
  const { t } = useT();
  // 先切换当前项，历史栈和内容区在同一次导航中提交，避免先重绘一遍旧列表。
  const [pending, select] = useOptimistic<string | null>(null);
  const navigate = (key: string, open: () => void) => startTransition(() => {
    select(key);
    open();
  });
  const renderEntry = (entry: Destination) => (
    <NavEntry key={entry.label} entry={{
      ...entry, active: pending === null ? entry.active : pending === entry.label,
      open: () => navigate(entry.label, entry.open),
    }} />
  );
  const gotoFolder = (path: string | null) =>
    navigate(path === null ? views[0]!.label : "folder:" + path, () => folderProps.gotoView(path));
  return (
    <aside className="library-sidebar">
      <div className="library-brand" {...mainTitleBar}>
        <button type="button" aria-label="Collector" onClick={() => gotoFolder(null)} className="flex items-center gap-2.5">
          <CollectorLogo className="size-8" />
          <span className="library-name">Collector</span>
        </button>
        <button type="button" aria-label={t("workspace.sidebar")} aria-expanded
          className="library-toggle" onClick={onCollapse}><PanelLeft /></button>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-none">
        <h2>{t("palette.group.views")}</h2>
        {views.map(renderEntry)}
        <h2>{t("palette.group.sys")}</h2>
        {categories.map(renderEntry)}
        {folders.length > 0 && <h2>{t("palette.group.custom")}</h2>}
        {folders.map(node => <FolderEntry key={node.path} node={node} {...folderProps} gotoView={gotoFolder}
          currentPath={pending === null ? folderProps.currentPath : pending.startsWith("folder:") ? pending.slice(7) : null} />)}
      </nav>
    </aside>
  );
}
