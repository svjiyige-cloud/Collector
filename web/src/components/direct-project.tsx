import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, ChevronsUpDown, FolderGit2, Search, X } from "lucide-react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { readLocalProjectNames, refreshLocalProjects } from "@/lib/local-projects";
import { projectName } from "@/lib/direct-project";
import { isAdmin } from "@/lib/platform-auth";

export function DirectProject({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [local, setLocal] = useState<string[]>([]);
  const [recent, setRecent] = useSetting<string[]>("routeProjects", []);
  if (!isAdmin()) return null;
  const typed = projectName(query);
  const names = [...new Set([value, ...recent, ...local].map(projectName).filter(Boolean))];
  const options = names.filter(n => n.toLowerCase().includes(query.trim().toLowerCase()));
  if (typed && !options.some(n => n.toLowerCase() === typed.toLowerCase())) options.push(typed);
  function choose(name: string) {
    setOpen(false);
    if (name) setRecent(prev => [name, ...prev.filter(n => n !== name)].slice(0, 10));
    onChange(name);
  }
  return <Popover.Root open={open} onOpenChange={next => {
    setOpen(next);
    if (next) {
      setQuery("");
      setLocal(readLocalProjectNames());
      void refreshLocalProjects().then(() => setLocal(readLocalProjectNames()));
    }
  }}>
    <Popover.Trigger type="button" className="run-trigger direct-project" data-selected={!!value}
      aria-label={t("run.direct") + (value ? " · " + value : "")} title={value || t("run.directHint")}>
      <FolderGit2 className="size-4 shrink-0" />
      <span className="truncate">{value || t("run.direct")}</span>
      <ChevronsUpDown className="size-3 shrink-0 opacity-60" />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="top" align="start" sideOffset={6} collisionPadding={6} className="z-[1200]">
        <Popover.Popup className="run-menu w-60" onKeyDown={e => {
          if (e.key !== "Escape") e.stopPropagation();
        }}>
          <Popover.Title className="px-2 py-1 text-xs text-muted-foreground">{t("run.directHint")}</Popover.Title>
          <label className="m-1 flex items-center gap-2 rounded-md border px-2 focus-within:border-[var(--run-ink)]">
            <Search className="size-3.5 shrink-0 opacity-60" />
            <input className="h-8 min-w-0 flex-1 outline-none" value={query} onChange={e => setQuery(e.target.value)}
              placeholder={t("run.projectInput")} autoCapitalize="none" autoComplete="off" spellCheck={false}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || e.key !== "Enter") return;
                e.preventDefault();
                const pick = options.find(n => n.toLowerCase() === typed.toLowerCase()) || (options.length === 1 ? options[0] : undefined);
                if (pick) choose(pick);
              }} />
          </label>
          <div className="overflow-y-auto overscroll-contain">
            {options.map(n => <button type="button" key={n} className="run-option" aria-pressed={n === value} onClick={() => choose(n)}>
              <FolderGit2 className="size-4 shrink-0" /><span className="truncate">{n}</span>
              {n === value && <Check className="ml-auto size-4 shrink-0" />}
            </button>)}
            {!options.length && query.trim() && <p className="p-2 text-xs text-muted-foreground">{t("card.route.invalid")}</p>}
          </div>
          {value && <button type="button" className="run-option shrink-0" onClick={() => choose("")}>
            <X className="size-4" />{t("run.clearProject")}
          </button>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
