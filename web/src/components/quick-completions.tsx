import { useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { CornerDownLeft, Inbox } from "lucide-react";
import { filterMentionCandidates, type MentionCandidate } from "@/features/items/mention-targets";
import { useT } from "@/i18n";
import { activeMentionOf, applyMentionPick, dismissMention } from "@/lib/quick-mention";
import { activePushSuggestOf, applyPushPick, dismissPushSuggest, suggestPushes } from "@/lib/push-deco";
import { MentionIcon } from "./mention-icon";
import { useMentionRefresh } from "./mention-suggest";
import type { CommandKeys } from "./quick-commands";

type Props = { editor: Editor | null; ref: Ref<CommandKeys> };
type Match = { token: string; mention?: MentionCandidate };

export function QuickCompletions(props: Props & { projectNames: () => string[] }) {
  const { editor } = props;
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || !e.state.selection.empty) return null;
      const mention = activeMentionOf(e.state);
      if (mention) return { type: "mention", at: mention.start - 1, text: mention.text };
      const channel = activePushSuggestOf(e.state);
      if (channel) return { type: "channel", at: channel.triggerAt, text: channel.text };
      return null;
    },
  });
  useMentionRefresh(active?.type === "mention");
  if (!editor || !active) return null;
  const mention = active.type === "mention";
  const matches = mention
    ? filterMentionCandidates(active.text).map(c => ({ token: c.token, mention: c }))
    : suggestPushes(active.text, props.projectNames()).map(token => ({ token }));
  if (!matches.length) return null;
  return <CaretList key={active.type + active.at + ":" + active.text} ref={props.ref}
    editor={editor} at={active.at} matches={matches} mention={mention} />;
}

function CaretList({ editor, ref, at, matches, mention }: Props & {
  editor: Editor; at: number; matches: Match[]; mention: boolean;
}) {
  const { t } = useT();
  const id = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  // Keep a user's selection stable if the project/member mirror refreshes.
  const [selected, setSelected] = useState<string>();
  const index = Math.max(0, matches.findIndex(c => c.token === selected));
  const pick = mention ? applyMentionPick : applyPushPick;
  const dismiss = mention ? dismissMention : dismissPushSuggest;

  useImperativeHandle(ref, () => ({
    handle(event) {
      if (event.key === "Escape") { dismiss(editor); return true; }
      if (event.key === "Enter" && (mention || !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey))) {
        pick(editor, matches[index]!.token);
        return true;
      }
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
      const step = event.key === "ArrowUp" ? -1 : 1;
      setSelected(matches[(index + step + matches.length) % matches.length]!.token);
      return true;
    },
  }));

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const panel = menu?.offsetParent;
    if (!menu || !(panel instanceof HTMLElement) || editor.isDestroyed) return;
    const view = editor.view;
    const place = () => {
      if (editor.isDestroyed || !menu.isConnected || at > view.state.doc.content.size) return;
      const frame = panel.getBoundingClientRect();
      const visible = view.dom.getBoundingClientRect();
      const caret = view.coordsAtPos(view.state.selection.head);
      const start = view.coordsAtPos(at);
      // Anchor to the trigger while typing; follow the caret across a soft wrap.
      const x = start.bottom > caret.top ? start.left : caret.left;
      const bottom = Math.min(frame.bottom, window.innerHeight);
      const top = Math.max(frame.top, 0);
      const below = bottom - caret.bottom - 12;
      const above = caret.top - top - 12;
      const flip = below < Math.min(menu.scrollHeight + 2, 150) && above > below;
      const room = flip ? above : below;
      const hidden = caret.bottom <= visible.top || caret.top >= visible.bottom || room < 36;
      menu.style.visibility = hidden ? "hidden" : "visible";
      menu.style.maxHeight = Math.min(210, Math.max(0, room)) + "px";
      const left = Math.max(8, Math.min(x - frame.left - 3, panel.clientWidth - menu.offsetWidth - 8));
      menu.style.left = left + "px";
      menu.style.top = (flip ? caret.top - menu.offsetHeight - 4 : caret.bottom + 4) - frame.top - panel.clientTop + "px";
    };
    const outside = (event: PointerEvent) => {
      if (!editor.isDestroyed && !menu.contains(event.target as Node)) dismiss(editor);
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(view.dom);
    resize.observe(panel);
    resize.observe(menu);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", outside, true);
    view.dom.setAttribute("aria-controls", id);
    return () => {
      resize.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", outside, true);
      view.dom.removeAttribute("aria-controls");
      view.dom.removeAttribute("aria-activedescendant");
    };
  }, [editor, at, id, dismiss]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const option = menu?.children[index] as HTMLElement | undefined;
    if (!menu || !option || editor.isDestroyed) return;
    editor.view.dom.setAttribute("aria-activedescendant", option.id);
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight;
  }, [editor, index]);

  return (
    <div id={id} ref={menuRef} role="listbox" className="quick-completions" aria-label={mention ? t("run.mention") : "》"}
      onPointerDown={e => e.preventDefault()} onMouseDown={e => e.stopPropagation()}>
      {matches.map(({ mention: c, token }, i) => {
        const label = !c ? token : c.name && !c.create && !c.collector ? c.name : "@" + token;
        const detail = !c ? (matches.length === 1 ? t("ed.hint.tabComplete") : "")
          : c.kind === "team" ? t("ed.hint.mentionTeamName")
          : c.collector ? t("ed.hint.mentionCollector")
          : c.team ? t("ed.hint.mentionTeamAgent")
          : c.mac ? t("ed.hint.mentionMac")
          : c.proj ? t(c.create ? "ed.hint.mentionProjectNew" : "ed.hint.mentionProject")
          : c.name && c.name !== token ? "@" + token : "";
        return (
          <button key={(c?.kind ?? "channel") + ":" + token} id={id + "-" + i} type="button" tabIndex={-1}
            role="option" aria-selected={i === index} aria-label={(mention ? "@" : "》") + token}
            onPointerMove={e => { if (e.movementX || e.movementY) setSelected(token); }}
            onClick={() => pick(editor, token)}>
            {c ? <MentionIcon candidate={c} className="size-[17px]" /> : <Inbox className="size-4 shrink-0" />}
            <span className="truncate font-medium">{label}</span>
            {detail && <span className="min-w-0 truncate text-[11px] opacity-70">{detail}</span>}
            {i === index && <CornerDownLeft className="ml-auto size-3 shrink-0 opacity-65" />}
          </button>
        );
      })}
    </div>
  );
}
