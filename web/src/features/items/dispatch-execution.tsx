import { DirectProject } from "@/components/direct-project";
import { useEffect, useState } from "react";
import { FolderGit2, Route } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@unified-service/ui/components/dialog";
import { ExecutionFields, useProjectExecution } from "@/components/agent-execution";
import { useT } from "@/i18n";
import { DEFAULT_EXECUTION, PROJECT_EXECUTION, executionOf, groupByExecution, type AgentExecution } from "@/lib/agent-execution";
import type { Item } from "@/lib/realtime";
import { guardDialogLeak, markOverlayClosed } from "@/lib/ui-events";

type Request = {
  ids: string[];
  project?: string;
  chooseProject?: boolean;
  submit: (items: Item[], override?: AgentExecution, project?: string) => void;
};

// The card and project menus are imperative DOM menus. Only the mounted
// inbox handles requests, and only confirmation can run the write callback.
const requests = new EventTarget();
export function openDispatchExecution(request: Request) {
  requests.dispatchEvent(new CustomEvent("open", { detail: request }));
}

export function DispatchExecutionHost({ pool }: { pool: Item[] }) {
  const [request, setRequest] = useState<Request | null>(null);
  useEffect(() => {
    const open = (e: Event) => setRequest((e as CustomEvent<Request>).detail);
    requests.addEventListener("open", open);
    return () => requests.removeEventListener("open", open);
  }, []);
  if (!request) return null;
  const rows = new Map(pool.map(it => [it.id, it]));
  const items = request.ids.map(id => rows.get(id)).filter((it): it is Item => !!it);
  return <DispatchExecutionDialog request={request} items={items} close={() => {
    markOverlayClosed();
    setRequest(null);
  }} />;
}

function DispatchExecutionDialog({ request, items, close }: {
  request: Request;
  items: Item[];
  close: () => void;
}) {
  const { t } = useT();
  const { ids, submit, chooseProject } = request;
  const [project, setProject] = useState(request.project ?? "");
  const isProject = !!(request.project || chooseProject);
  const mixed = groupByExecution(items, undefined, isProject ? PROJECT_EXECUTION : DEFAULT_EXECUTION).length > 1;
  const execution = useProjectExecution(isProject, mixed ? undefined : executionOf(items[0]?.metadata));
  const [unify, setUnify] = useState(false);
  const separate = mixed && !unify;
  const Icon = project || chooseProject ? FolderGit2 : Route;
  const confirm = () => {
    close();
    if (items.length !== ids.length) return toast.error(t("run.itemsChanged"));
    submit(items, separate ? undefined : execution.value, project);
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-w-[25rem] rounded-3xl p-5" {...guardDialogLeak}>
        <DialogHeader className="pr-7">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <Icon className="size-[18px] shrink-0" />
            {t(project || chooseProject ? "run.projectTitle" : "ed.routeNow.title")}
          </DialogTitle>
          <DialogDescription className="text-[13px] [overflow-wrap:anywhere]">
            {project ? t("run.projectSummary", { project, n: ids.length }) : t(chooseProject ? "run.directHint" : "run.routeSummary")}
          </DialogDescription>
        </DialogHeader>
        {chooseProject && <div className="mb-3"><DirectProject value={project} onChange={setProject} /></div>}
        {mixed && <div className="mb-3 flex gap-1 rounded-xl bg-muted p-1">
          {[false, true].map(all => <button key={String(all)} type="button" aria-pressed={unify === all}
            className="flex-1 rounded-lg py-1.5 text-[13px] font-medium text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
            onClick={() => setUnify(all)}>
            {t(all ? "run.unify" : "run.keepEach")}
          </button>)}
        </div>}
        {separate
          ? <p className="text-[13px] text-muted-foreground">{t("run.separateHint")}</p>
          : <ExecutionFields {...execution} labelled />}
        <DialogFooter className="mt-5 flex-row justify-end">
          <Button variant="secondary" onClick={close}>{t("common.cancel")}</Button>
          <Button disabled={chooseProject && !project} onClick={confirm}>{t(project || chooseProject ? "run.sendProject" : "run.sendRoute")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
