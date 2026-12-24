import { currentLocale } from "@unified-service/i18n";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search, X } from "lucide-react";
import { useT } from "@/i18n";
import { db, type Item } from "@/lib/realtime";
import { isOwnRow, scopeItems } from "@/lib/item-scope";
import { isNoticeItem } from "@/lib/notice";
import { mergedSnapshot, tombstones } from "@/lib/snapshot";
import { normItemRows } from "@/lib/norm-item";
import { overlayLocalWrites } from "@/lib/rt-bridge";

// 与主窗搜索共用活跃订阅的形状。仅搜索时订阅，首帧与离线读本地。
const OPEN_ITEMS = {
  items: { $: { where: { resolved: false, archived: false }, order: { field: "createdAt", dir: "desc" } } },
} as const;
const PAGE = 40;

export function QuickItemSearch({ open, keepDraft, onClose, onPick }: {
  open: boolean;
  keepDraft: boolean;
  onClose: () => void;
  onPick: (row: Item) => void;
}) {
  const { t } = useT();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const remote = db.useQuery(OPEN_ITEMS);
  const live = (remote.data as { items?: Item[] } | null)?.items;
  const entries = useMemo(() => {
    const deleted = tombstones();
    const rows = live ?? overlayLocalWrites("items", mergedSnapshot());
    return normItemRows(scopeItems(rows))
      .filter(row => isOwnRow(row) && !row.resolved && !row.archived && !deleted.has(row.id)
        && !isNoticeItem(row) && !row.metadata?.decision && typeof row.body === "string"
        && (row.body.trim() || row.title?.trim()))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .map(row => {
        const title = row.title?.trim() || row.body.trim().split("\n", 1)[0]!;
        const body = row.body.trim().replace(/\s+/g, " ");
        const tags = row.tags?.map(tag => "#" + tag).join(" ") ?? "";
        return { row, title, body, text: [row.title, body, tags, row.category].join(" ").toLowerCase() };
      });
  }, [live]);
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/);
    return entries.filter(e => words.every(word => e.text.includes(word)));
  }, [entries, query]);
  const index = Math.max(0, matches.findIndex(e => e.row.id === selected));
  const active = matches[index]?.row;
  const shown = Math.max(limit, index + 1);
  useLayoutEffect(() => {
    if (open) {
      setQuery("");
      setSelected("");
      setLimit(PAGE);
      input.current?.focus();
    }
  }, [open]);
  useLayoutEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, query]);

  return (
    <section className="quick-search" inert={!open} onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }}>
      <div className="flex items-center gap-3 px-1 pt-3">
        <Search className="size-4 shrink-0 text-[var(--run-ink)]" />
        <input ref={input} role="combobox" aria-expanded="true" aria-controls="quick-results"
          aria-activedescendant={active && "quick-result-" + active.id} aria-label={t("ed.quick.searchOpen")}
          className="min-w-0 flex-1 bg-transparent text-base outline-none" autoComplete="off" spellCheck={false}
          placeholder={t("ed.quick.searchInput")} value={query}
          onChange={e => {
            setQuery(e.target.value);
            setSelected("");
            setLimit(PAGE);
            if (list.current) list.current.scrollTop = 0;
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (active && !e.repeat) onPick(active);
            } else if (active && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              const next = (index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
              setSelected(matches[next]!.row.id);
            }
          }} />
        <button type="button" onClick={onClose} aria-label={t("ed.history.backAria")}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted focus-visible:bg-muted">
          Esc <X className="size-3.5" />
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <span>{t("ed.quick.searchOpen")} · {matches.length}</span>
        <span>{t("ed.quick.searchKeys")}</span>
      </div>
      <div ref={list} role="listbox" id="quick-results" aria-label={t("ed.quick.searchOpen")}
        className="h-56 overflow-y-auto overscroll-contain" onScroll={e => {
          const el = e.currentTarget;
          if (shown < matches.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 64)
            setLimit(shown + PAGE);
        }}>
        {matches.slice(0, shown).map(({ row, title, body }) => {
          const hit = body.toLowerCase().indexOf(query.trim().toLowerCase().split(/\s+/, 1)[0]!);
          const start = Math.max(0, hit - 24);
          return (
            <button key={row.id} type="button" role="option" tabIndex={-1}
              id={"quick-result-" + row.id} aria-selected={row === active}
              onMouseDown={e => e.preventDefault()} onClick={() => onPick(row)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{title}</span>
                {body && title !== body && <span className="block truncate text-xs text-muted-foreground">
                  {start > 0 && "…"}{body.slice(start, start + 120)}
                </span>}
              </span>
              <span className="max-w-28 truncate text-xs text-muted-foreground">{row.category}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {row.createdAt ? new Date(row.createdAt).toLocaleDateString(currentLocale()) : ""}
              </span>
              <CornerDownLeft className={"size-3.5 shrink-0 " + (row === active ? "text-[var(--run-ink)]" : "invisible")} />
            </button>
          );
        })}
        {!matches.length && <p className="py-20 text-center text-sm text-muted-foreground">
          {t(query.trim() ? "ed.quick.searchNone" : "ed.quick.searchEmpty")}
        </p>}
      </div>
      {keepDraft && <p className="px-1 text-xs text-muted-foreground">{t("ed.quick.searchStash")}</p>}
    </section>
  );
}
