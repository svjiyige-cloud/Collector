import { useT } from "@/i18n";
import type { runningExecution } from "@/lib/agent-execution";
import { AgentLogo } from "./agent-logo";

export function RunningAgent({ run }: { run: NonNullable<ReturnType<typeof runningExecution>> }) {
  const { t } = useT();
  const { execution, pending } = run;
  const name = execution ? execution.agent === "codex" ? "Codex" : "Claude Code" : "Agent";
  const model = execution ? execution.model || t("run.defaultModel") : t("run.unreported");
  const label = [pending && t("run." + pending), name, model].filter(Boolean).join(" · ");
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px] font-medium leading-4"
      title={[t("run.executionInfo"), label, execution?.effort && t("run." + execution.effort)].filter(Boolean).join(" · ")}>
      {execution && <AgentLogo agent={execution.agent} className="size-3.5 shrink-0" />}
      <span className="truncate">{label}</span>
    </span>
  );
}
