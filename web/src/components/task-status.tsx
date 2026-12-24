import { CircleAlert, Clock3, ShieldCheck } from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";
import { statusSince, taskStatus } from "../../shared/task-status.mjs";
import { useElapsedHours } from "./relative-time";

export function TaskStatus({ item }: { item: { metadata?: unknown } }) {
  const { t } = useT();
  const since = statusSince(item);
  const hours = useElapsedHours(since);
  const status = taskStatus(item, since + hours * 3_600_000);
  if (!status) return null;
  const { phase, detail } = status;
  const handling = phase === "handling";
  const urgent = phase === "blocked" || phase === "decision" || phase === "unconfirmed";
  const Icon = handling ? ShieldCheck : urgent ? CircleAlert : Clock3;
  return (
    <div className={cn(
      "flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs leading-5",
      handling ? "bg-sky-500/10 text-sky-800 dark:text-sky-300"
        : urgent ? "bg-orange-500/10 text-orange-800 dark:text-orange-300"
        : "bg-amber-500/10 text-amber-800 dark:text-amber-300",
    )}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="font-medium">{t("board.task." + phase)}</span>
          {hours >= 2 && <span className="tabular-nums">{t("board.task.hours", { n: hours })}</span>}
        </div>
        {detail && <div className="mt-0.5 [overflow-wrap:anywhere]">{detail}</div>}
      </div>
    </div>
  );
}
