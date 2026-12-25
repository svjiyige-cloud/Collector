import { DEFER_ARCHIVED } from "@/lib/defer-archived";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentType, type Ref } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  AtSign, Bell, Bot, CalendarCheck, CalendarClock, CheckSquare, Clock3, Compass, CornerDownLeft,
  Folder, FolderPlus, Globe, Hash, HelpCircle, History, ImagePlus, Link, ListRestart, NotebookPen, Paperclip, Pin,
  Radio, Repeat2, Route, Send, Settings2, SlidersHorizontal, Timer,
} from "lucide-react";
import { useT } from "@/i18n";
import { activeCatSuggestOf, dismissCatSuggest, suggestCats } from "@/lib/cat-suggest";
import { aliasTarget, askSearchWords, exploreNowWords, triggerWordsOf, TRIGGER_CATS } from "@/lib/cat-triggers";
import { QUESTION_CAT, EXPLORE_CAT, SCHEDULE_CAT, TODO_CAT, LINK_CAT, REMIND_CAT } from "@/lib/cats";
import { filterMentionCandidates, hasAgentIntent } from "@/features/items/mention-targets";
import { cancelledMentionTokens } from "@/lib/quick-mention";
import { modPrefix } from "@/lib/platform";
import { CollectorLogo, TeamLogo } from "./mention-icon";
import { AgentLogo } from "./agent-logo";
import type { Picker } from "./agent-execution";

export type CommandKeys = { handle: (event: KeyboardEvent) => boolean };
type Props = {
  ref: Ref<CommandKeys>;
  editor: Editor | null;
  cats: string[];
  onFile: (image: boolean) => void;
  onPicker: (field: Picker) => void;
  onAgent: (agent: "codex" | "claude") => void;
  onRoute: () => void;
  routeNow: boolean;
  onPin?: () => void;
  pinned: boolean;
  onHistory: () => void;
};

// 让工具按钮和手输复用同一条识别链，避免把 / 当成路径中间的字符。
export function insertPrefix(editor: Editor, prefix: string) {
  const { $from } = editor.state.selection;
  const prev = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset, "", " ");
  editor.chain().focus().insertContent((prev.trim() ? " " : "") + prefix).run();
}

type Group = "notes" | "tasks" | "tools" | "cats";
type Entry = {
  id: string; group: Group; label: string; icon: ComponentType<{ className?: string }> | "codex" | "claude"; text: string;
  detail?: string; action?: () => void; match?: string;
};
function entries(p: Props, lang: string, t: (key: string) => string, query: string, categoriesOnly: boolean): Entry[] {
  // 完整自定义分类已由 CatHintBar 确认，回车不能再被同名命令（如 /agent）截走。
  // 系统触发词仍按保存时的别名优先级处理。
  if (query && !aliasTarget(query) && p.cats.some(cat => cat.toLowerCase() === query)) return [];
  // Honor customized trigger words. Only insert aliases recognized by the parser.
  const alias = (words: string[], preferred?: string) => lang === "en"
    ? (preferred && words.includes(preferred) ? preferred : words.find(w => /^[a-z]/i.test(w))) ?? words[0]
    : words[0];
  const list: Entry[] = [];
  const add = (group: Group, id: string, label: string, icon: Entry["icon"], text: string, detail?: string, action?: () => void, match?: string) =>
    list.push({ group, id, label, icon, text, detail, action, match });
  const word = (cat: string) => "/" + (alias(triggerWordsOf(cat), cat === SCHEDULE_CAT ? "schedule" : undefined) || cat) + " ";
  if (!categoriesOnly) {
    add("notes", "todo", t("cmd.todo"), CheckSquare, word(TODO_CAT), t("cmd.checklist"));
    add("notes", "today", t("cmd.today"), CalendarCheck, lang === "en" ? "/today " : "/今日 ", t("cmd.addToday"));
    add("notes", "remind", t("cmd.reminder"), Bell, word(REMIND_CAT), t("cmd.reminderExample"));
    add("tasks", "agent", t("cmd.assign"), Bot, "@agent ", "@agent");
    add("tasks", "schedule", t("cmd.schedule"), CalendarClock, word(SCHEDULE_CAT), word(SCHEDULE_CAT) + t("cmd.scheduleExample"), undefined, "cron");
    add("tasks", "loop", t("cmd.loop"), Repeat2, "/loop ", "/loop 5m …  》" + t("cmd.project"));
    if (!DEFER_ARCHIVED) add("notes", "defer", t("cmd.defer"), Clock3, "/稍后 ", "/稍后 14:20 …");
    add("notes", "draft", t("cmd.draft"), NotebookPen, lang === "en" ? "/draft " : "/草稿 ", t("cmd.stash"));
    add("notes", "ask", t("cmd.question"), HelpCircle, word(QUESTION_CAT), t("cmd.ask"));
    add("notes", "search", t("cmd.online"), Globe, word(QUESTION_CAT) + alias(askSearchWords()) + " ", t("cmd.search"));
    add("notes", "link", t("cmd.link"), Link, word(LINK_CAT), t("cmd.bookmark"));
    add("notes", "recurring", t("cmd.repeat"), ListRestart, t("cmd.daily") + " ", t("cmd.repeatExample"));
    add("notes", "holiday", t("cmd.holiday"), CalendarClock, t("cmd.holidayWord") + " ", t("cmd.holidayExample"));
    add("tasks", "explore", t("cmd.explore"), Compass, word(EXPLORE_CAT), t("cmd.research"));
    add("tasks", "now", t("cmd.now"), Radio, word(EXPLORE_CAT) + (alias(exploreNowWords()) || "现在") + " ");
    add("tasks", "delay", t("cmd.delay"), Timer, "~", t("cmd.delayExample"));
    add("tasks", "collector", "Collector", CollectorLogo, "@collector ", "@collector");
    for (const agent of ["codex", "claude"] as const) {
      add("tasks", agent, agent === "codex" ? "Codex" : "Claude Code", agent, "@agent ",
        t("cmd.agent"), () => p.onAgent(agent));
    }
    add("tasks", "route", t("cmd.route"), Route, "", p.routeNow ? t("cmd.disable") : t("cmd.enable"), p.onRoute);
    add("tasks", "model", t("cmd.model"), Settings2, "", t("cmd.chooseModel"), () => p.onPicker("model"));
    add("tasks", "effort", t("cmd.effort"), SlidersHorizontal, "", t("cmd.depth"), () => p.onPicker("effort"));
    // Surface only targets the existing mention resolver permits for this user.
    for (const target of filterMentionCandidates(query)) {
      if (target.collector || target.kind === "member" || (!query && target.proj)) continue;
      const token = "@" + target.token;
      add("tasks", token, token, target.kind === "team" ? TeamLogo : Send, token + " ", target.name || (target.proj ? t("cmd.local") : t("cmd.team")), undefined, query);
    }
    add("tools", "mention", t("cmd.mention"), AtSign, "@", t("cmd.targets"));
    add("tools", "push", t("cmd.publish"), Send, "》", t("cmd.channel"));
    add("tools", "tag", t("cmd.tag"), Hash, "#", "#");
    add("cats", "category", t("cmd.category"), FolderPlus, "+", t("cmd.categoryName"));
    if (p.onPin) add("tools", "pin", p.pinned ? t("cmd.unpin") : t("cmd.pin"), Pin, "", modPrefix + "D", p.onPin);
    if (p.editor?.state.doc.content.size === query.length + 3)
      add("tools", "history", t("cmd.history"), History, "", "↑", p.onHistory);
    add("tools", "image", t("cmd.image"), ImagePlus, "", undefined, () => p.onFile(true));
    add("tools", "file", t("cmd.file"), Paperclip, "", undefined, () => p.onFile(false));
  }
  const filtered = !query ? list : list.filter(e => [e.label, e.id, e.text.trim(), e.match, e.detail]
    .some(s => s?.toLowerCase().includes(query)));
  const catRows: Entry[] = [];
  for (const c of suggestCats(query, p.cats)) {
    if (!categoriesOnly && (TRIGGER_CATS.includes(c.full) || c.today || c.todo)) {
      const command = list.find(e => e.text === "/" + c.insert + " " || (e.id === "schedule" && c.full === SCHEDULE_CAT));
      if (command && !filtered.includes(command)) filtered.push(command);
      continue;
    }
    catRows.push({ group: "cats", id: "cat:" + c.key, label: c.full, icon: Folder, text: "/" + c.insert + " " });
  }
  return query ? [...catRows, ...filtered].sort((a,b) => Number(b.id === query || b.label === query) - Number(a.id === query || a.label === query)) : [...filtered, ...catRows];
}

export function QuickCommands(props: Props) {
  const { editor } = props;
  const active = useEditorState({ editor, selector: ({ editor: e }) => e && activeCatSuggestOf(e.state) });
  if (!active || !editor) return null;
  const trigger = editor.state.doc.textBetween(active.triggerAt, active.triggerAt + 1);
  return <CommandList key={active.triggerAt + ":" + active.text} {...props} editor={editor}
    at={active.triggerAt} query={active.text.toLowerCase()} categoriesOnly={trigger === "、"} />;
}

function CommandList(props: Props & { editor: Editor; at: number; query: string; categoriesOnly: boolean }) {
  const { editor, ref, at, query, categoriesOnly } = props;
  const { t, locale } = useT();
  const [group, setGroup] = useState<Group | "all">(categoriesOnly ? "cats" : "all");
  const [index, setIndex] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const rows = entries(props, locale, t, query, categoriesOnly);
  const shown = rows.filter(e => group === "all" || e.group === group);
  const pick = (row: Entry) => {
    const { state, view } = editor;
    const active = activeCatSuggestOf(state);
    if (!active || active.triggerAt !== at || state.selection.head !== at + active.text.length + 1) return;
    const before = state.doc.textBetween(Math.max(0, at - 1), at);
    // Choosing a runtime inside an existing assignment keeps the target intact.
    const current = editor.getText();
    const assigned = row.text === "@agent " && (
      hasAgentIntent(current, cancelledMentionTokens(editor)) ||
      /(?:^|\s)[/／、](?:定时|循环|schedule|cron|loop)(?=\s|$)/i.test(current)
    );
    const text = assigned ? "" : row.text;
    const space = text && before.trim() ? " " : "";
    view.dispatch(state.tr.insertText(space + text, at, state.selection.head));
    view.focus();
    row.action?.();
  };
  useLayoutEffect(() => {
    const box = scroller.current;
    const el = box?.children[index] as HTMLElement | undefined;
    if (!box || !el) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
  }, [index, group]);
  useImperativeHandle(ref, () => ({
    handle(e) {
      if (!rows.length || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
      if (e.key === "Escape") { dismissCatSuggest(editor); return true; }
      if (e.key === "Enter" && shown[index]) { pick(shown[index]); return true; }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && shown.length) {
        setIndex(i => (i + (e.key === "ArrowUp" ? -1 : 1) + shown.length) % shown.length);
        return true;
      }
      return false;
    },
  }));
  if (!rows.length) return null;
  return <div className="quick-commands" onPointerDown={e => e.preventDefault()}>
    <div className="flex items-center gap-1 px-1 pb-1">
      {(["all", "notes", "tasks", "tools", "cats"] as const).map(g =>
        (g === "all" ? !categoriesOnly : rows.some(r => r.group === g)) &&
        <button type="button" key={g} aria-pressed={group === g} onClick={() => { setGroup(g); setIndex(0); }}
          className="rounded-md px-2 py-1 text-xs hover:bg-foreground/5 aria-pressed:bg-foreground/8 aria-pressed:text-foreground">
          {t("run." + g)}
        </button>)}
      <span className="ml-auto pr-2 text-[11px] max-[500px]:hidden">↑ ↓　↵　Esc</span>
    </div>
    <div className="relative max-h-44 overflow-y-auto overscroll-contain" ref={scroller}
      role="listbox" aria-label={t("run.commands")}>
      {shown.map(({ id, label, icon: Icon, detail, text }, i) => (
        <button key={id} type="button" role="option" aria-selected={index === i}
          onClick={() => pick(shown[i]!)} onPointerMove={e => { if (e.movementX || e.movementY) setIndex(i); }}>
          {typeof Icon === "string" ? <AgentLogo agent={Icon} className="size-4 shrink-0" /> : <Icon className="size-4 shrink-0" />}
          <span className="truncate text-foreground">{label}</span>
          <span className="min-w-0 flex-1 truncate text-xs">{detail ?? text}</span>
          {text.startsWith("/") && detail && !detail.startsWith("/") && <span className="text-xs max-[460px]:hidden">{text}</span>}
          {index === i && <CornerDownLeft className="size-3.5 shrink-0" />}
        </button>
      ))}
    </div>
  </div>;
}
