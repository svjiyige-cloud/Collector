import { useState, type ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { Popover } from "@base-ui/react/popover";
import { Check, ChevronsUpDown, CornerDownLeft } from "lucide-react";
import { useT } from "@/i18n";
import { ccModels, modelLabel, DEFAULT_EXECUTION, PROJECT_EXECUTION, executionOf, type AgentExecution } from "@/lib/agent-execution";
import { cancelledMentionTokens } from "@/lib/quick-mention";
import { resolveMentions } from "@/features/items/mention-targets";
import { levels, validExecution } from "../../shared/execution.mjs";
import { AgentLogo } from "./agent-logo";
import "./execution.css";

export type Picker = keyof AgentExecution;
export function useExecution(initial?: AgentExecution) {
  const [value, onChange] = useState<AgentExecution | undefined>(initial);
  const [picker, setPicker] = useState<Picker | null>(null);
  return {
    value, onChange, picker, setPicker,
    reset: (metadata?: unknown) => { onChange(executionOf(metadata)); setPicker(null); },
    meta: value ? { agentExecution: value } : {},
  };
}

// A choice made for direct dispatch belongs to this draft only.
export function useProjectExecution(active: boolean, initial?: AgentExecution) {
  const base = useExecution(initial);
  const [choice, setChoice] = useState<AgentExecution>();
  const value = active ? choice ?? base.value ?? PROJECT_EXECUTION : base.value;
  return {
    ...base,
    value,
    meta: value ? { agentExecution: value } : {},
    onChange: active ? setChoice : base.onChange,
    reset: (metadata?: unknown) => { setChoice(undefined); base.reset(metadata); },
  };
}

type Props = {
  labelled?: boolean;
  value?: AgentExecution;
  onChange: (v: AgentExecution) => void;
  picker?: Picker | null;
  setPicker?: (picker: Picker | null) => void;
  editor?: Editor | null;
  continuation?: boolean;
  origin?: AgentExecution;
};

const models = {
  codex: ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-luna", "gpt-5.4"],
  claude: ["opus", "sonnet", "haiku"],
};

function available(agent: AgentExecution["agent"], model?: string) {
  return levels[agent].filter(v => {
    if (agent !== "codex" || !model || !models.codex.includes(model)) return true;
    if (v === "persistent") return model === "gpt-6.3-astra";
    if (v === "ultra") return !["gpt-6-luna", "gpt-5.4"].includes(model);
    return v !== "max" || model !== "gpt-5.4";
  });
}

function Meter({ effort }: { effort: string }) {
  const n = levels.codex.indexOf(effort) + 1;
  return <span aria-hidden className="flex h-3 shrink-0 items-end gap-0.5 text-[var(--run-ink)]">
    {[1, 2, 3, 4].map(i => <span key={i} className="w-0.5 rounded-sm bg-current"
      style={{ height: i * 3, opacity: i <= n ? 1 : 0.36 }} />)}
  </span>;
}

export function ExecutionFields({ value = DEFAULT_EXECUTION, onChange, picker, setPicker, editor, continuation, origin, labelled }: Props) {
  const { t } = useT();
  const [local, setLocal] = useState<Picker | null>(null);
  const [draft, setDraft] = useState("");
  const open = picker === undefined ? local : picker;
  const change = setPicker ?? setLocal;
  // Switching tabs only browses models. Escape must leave the saved choice intact.
  const [tab, setTab] = useState<AgentExecution["agent"]>("claude");
  const agent = value.agent;
  const browsing = continuation && open === "model" ? tab : agent;
  const current = { agent, model: value.model ?? "", effort: value.effort ?? "" };
  const choose = (field: Picker, option: string) => {
    if (field === "agent") {
      if (option !== agent) onChange(option === "codex" ? { agent: "codex" } : DEFAULT_EXECUTION);
    } else if (field === "model") {
      const model = option || undefined;
      if (!validExecution({ agent: browsing, model })) return;
      const effort = browsing === agent && value.effort && available(browsing, model).includes(value.effort)
        ? value.effort : undefined;
      onChange({ agent: browsing, model, effort });
    } else onChange({ ...value, agent, effort: option || undefined });
    change(null);
    setDraft("");
    if (editor && !editor.isDestroyed) editor.commands.focus();
  };
  function menu(field: Picker, label: string, choices: string[], icon?: (v: string) => ReactNode) {
    const override = field === "model" && continuation;
    const selected = override && value.agent !== browsing ? undefined : current[field];
    const name = (id: string, forAgent = browsing) => {
      if (field === "agent") return id === "codex" ? "Codex" : "Claude Code";
      if (field === "effort") return id ? t("run." + id) : t("run.defaultEffort");
      return modelLabel(forAgent, id) || t("run.defaultModel");
    };
    const caption = name(current[field], agent);
    const custom = draft.trim();
    const invalid = !!custom && !validExecution({ agent: browsing, model: custom });
    return (
      <Popover.Root open={open === field} onOpenChange={next => {
        if (next && override) setTab(agent);
        if (next || open === field) change(next ? field : null);
        setDraft("");
      }}>
        <Popover.Trigger className="run-trigger" data-field={field} aria-label={label + " · " + caption}
          title={label + " · " + caption} type="button">
          {labelled && <span className="mr-auto shrink-0 text-muted-foreground">{label}</span>}
          {override
            ? <AgentLogo agent={agent} className="size-[17px] shrink-0" />
            : icon?.(selected ?? "")}<span className="truncate">{caption}</span><ChevronsUpDown className="size-3 shrink-0 opacity-60" strokeWidth={2.25} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner className="z-[1200]" side="top" sideOffset={7} collisionPadding={6} collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }} align="start">
            <Popover.Popup className="run-menu" finalFocus={editor ? false : undefined} onKeyDown={e => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              if (e.nativeEvent.isComposing) return;
              const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-option]"));
              const i = rows.indexOf(document.activeElement as HTMLButtonElement);
              e.preventDefault();
              rows[i < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
            }}>
              <Popover.Title className={override ? "sr-only" : "px-2 py-1 text-[11px] font-medium text-muted-foreground"}>{label}</Popover.Title>
              {override && <div className="run-agents" role="group" aria-label="Agent">
                {(["claude", "codex"] as const).map(id => <button type="button" key={id}
                  aria-pressed={browsing === id} onClick={() => { setTab(id); setDraft(""); }}>
                  <AgentLogo agent={id} className="size-4" />
                  {id === "claude" ? "Claude Code" : "Codex · Mac"}
                </button>)}
              </div>}
              {field === "model" && <div className="mb-1 flex items-center rounded-md border border-input px-2 focus-within:border-[var(--run-ink)]">
                <input aria-label={t("run.enterModel")} placeholder={t("run.enterModel")} aria-invalid={invalid}
                  className="h-8 w-40 flex-1 bg-transparent outline-none aria-invalid:text-destructive"
                  autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={128} value={draft}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    if (custom) choose(field, custom);
                  }} />
                <button type="button" aria-label={t("common.save")} disabled={!custom || invalid}
                  className="p-1 text-[var(--run-ink)] disabled:text-muted-foreground" onClick={() => choose(field, custom)}>
                  <CornerDownLeft className="size-3.5" />
                </button>
              </div>}
              <div key={browsing} className="min-h-0 overflow-y-auto overscroll-contain">
                {override && origin && <button type="button" data-option="" className="run-option"
                  onClick={() => { onChange(origin); change(null); setDraft(""); }}>
                  {t("run.inherit")}
                </button>}
                {choices.map(v => <button key={v} type="button" data-option="" aria-pressed={selected === v}
                  onClick={() => choose(field, v)} className="run-option">
                  {icon?.(v)}<span className="truncate">{name(v)}</span>
                  {field === "agent" && v === "codex" && <span className="text-[11px] text-muted-foreground">Mac</span>}
                  {field === "effort" && v && name(v).toLowerCase() !== v && <span className="text-[11px] text-muted-foreground">{v}</span>}
                  {selected === v && <Check className="ml-auto size-3.5 shrink-0 text-[var(--run-ink)]" />}
                </button>)}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    );
  }
  return <div className={labelled ? "run-fields run-labelled" : "run-fields"}>
    {!continuation && menu("agent", "Agent", ["claude", "codex"], v => <AgentLogo agent={v === "codex" ? "codex" : "claude"} className="size-[17px] shrink-0" />)}
    {menu("model", continuation ? (agent === "codex" ? "Codex · Mac" : "Claude Code") : t("ed.execution.model"),
      [...new Set([browsing === "claude" ? DEFAULT_EXECUTION.model : "",
        ...(browsing === agent ? [current.model] : []),
        ...(!continuation || browsing === "codex" ? models[browsing] : []),
        ...(browsing === "claude" ? Object.keys(ccModels) : [])])])}
    {menu("effort", t("ed.execution.effort"), ["", ...available(agent, current.model)], v => <Meter effort={v} />)}
  </div>;
}

export function ExecutionOverride({ value, origin, onChange }: {
  origin?: AgentExecution;
  value?: AgentExecution;
  onChange: (value?: AgentExecution) => void;
}) {
  return <ExecutionFields value={value} onChange={onChange} continuation origin={origin} />;
}

export function TaskExecutionFields({ editor, active, ...props }: Props & { editor: Editor | null; active: boolean }) {
  const direct = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return false;
      // Restored drafts can render before Tiptap has attached the view and schema.
      const { doc } = e.state;
      const text = doc.textBetween(0, doc.content.size, "\n", " ");
      if (/[@＠]/.test(text)) {
        const m = resolveMentions(text, cancelledMentionTokens(e));
        if (m.agent?.proj || m.agent?.mac) return "project";
        if (m.agent || m.agentIntent) return true;
      }
      return /[/／、](?:定时|schedule\b|cron\b|循环|loop\b|探索)/i.test(text);
    },
  });
  if (!active && !direct && !props.value && !props.picker) return null;
  return <ExecutionFields editor={editor} {...props} value={props.value ?? (direct === "project" ? PROJECT_EXECUTION : DEFAULT_EXECUTION)} />;
}
