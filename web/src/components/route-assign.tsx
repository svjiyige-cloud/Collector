// ─── 路由徽标 + 手动指定项目（2026-10-26 collector_17cfb158 用户需求）───
// 路由 Agent 判定不确定留箱（metadata.router.status="unrouted"，见
// lib/route-mark）的条目，卡片标签行显示路由图标（amber 圆圈）——「Agent
// 来处理过，但无法确定」一眼可辨；点击弹窗手动指定项目：输入（移动端弹
// 软键盘）+ 历史项目 chips 快速选择，指定即打项目标并经 gw 通道派发
// cchive 会话（actions.assignRouteProject）。历史 = 云端 settings 行
// routeProjects（useSetting，跨端同步）。
// 交互纪律沿用 AiNoteBadge 先例：触发按钮 stopPropagation 不进卡片 onClick、
// DialogContent 层 guardDialogLeak 切断 portal 冒泡（touchstart 喂卡片长按
// 计时器、click 冒回卡片开编辑）、关闭吞幽灵点击（swallowGhostClick）、
// 禁外点关闭（拖选区水滴手柄落 dialog 外不误关，输入不丢）。
import { ExecutionFields, useProjectExecution } from "./agent-execution";
import { useEffect, useRef, useState } from "react";
import { guardDialogLeak } from "@/lib/ui-events";
import { Loader2, Route } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { showMainIme } from "@/lib/main-ime";
import { assignRouteProject } from "@/features/items/actions";
import { canonicalProjectName, routeMarkOf, suggestRouteProject, validRouteProject } from "@/lib/route-mark";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Input } from "@unified-service/ui/components/input";
import type { Item } from "@/lib/realtime";

/** 手动路由历史（云端 settings 行）：最近的指定项目，chips 快速选择。 */
export const ROUTE_HISTORY_KEY = "routeProjects";
const HISTORY_MAX = 10;

export function RouteBadge({
  item,
}: {
  item: Pick<Item, "id" | "title" | "body" | "tags"> &
    Partial<Pick<Item, "source" | "metadata" | "createdAt">> & { archived?: boolean | null };
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const execution = useProjectExecution(open);
  const [busy, setBusy] = useState(false);
  // 派发成功后立即本地退场（2026-10-27 collector_eef998b2）：父级口径（
  // routeBadgeOf）已经只认 unrouted，这里再兜一层「点完就走」——即使乐观
  // 写/广播在路上，徽标也不会在用户眼前多留一秒。
  const [dispatched, setDispatched] = useState(false);
  const [history, setHistory] = useSetting<string[]>(ROUTE_HISTORY_KEY, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const mark = routeMarkOf(item.metadata);
  // 按项目标回填（2026-10-26 collector_382256db）：tag 命中历史项目/唯一合法
  // tag → 预填输入框（建议可改，不锁死）
  const [tagPrefill, setTagPrefill] = useState<string | null>(null);

  // 打开即聚焦 + 显式拉 IME（Android WebView 手势链外 focus 不弹键盘——
  // rAF 后 focus 落位再 showMainIme，main-ime.ts 桥非 Android 静默 noop）
  useEffect(() => {
    if (!open) return;
    execution.reset(item.metadata);
    const suggested = suggestRouteProject(item.tags, history);
    setValue(suggested ?? "");
    setTagPrefill(suggested ?? null);
    setBusy(false);
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
      showMainIme();
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (raw: string) => {
    if (busy) return;
    const project = validRouteProject(raw);
    if (!project) {
      toast.error(t("card.route.invalid"));
      return;
    }
    setBusy(true);
    setHistory((prev) => [project, ...prev.filter((p) => p !== project)].slice(0, HISTORY_MAX));
    // 乐观提交（2026-11-26 collector_1d91b497）：标记与项目标由
    // assignRouteProject 当场 db.transact 落本地池，gw 派发是数秒级往返——
    // 指定即收弹窗 + 徽标退场，不等派发 ack；失败由它自己弹带「重试」的
    // toast（项目标已落，重试只是补一次派发通知）
    setOpen(false);
    setDispatched(true);
    swallowGhostClick();
    void (async () => {
      await assignRouteProject({ ...item, metadata: { ...item.metadata, ...execution.meta } }, project);
      setBusy(false);
    })();
  };

  // 已派发 = 徽标使命完成（失败时 assignRouteProject 自己弹带「重试」的
  // toast，徽标同样不该留着催办——用户已经指定过了）
  if (dispatched) return null;

  return (
    <>
      <button
        type="button"
        aria-label={t("card.route.assignAria")}
        title={t("card.route.badgeHint")}
        onClick={(e) => {
          e.stopPropagation(); // 不触发卡片 onClick（编辑/选择）
          setOpen(true);
        }}
        className="outline-hidden inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-amber-600/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
      >
        <Route className="size-3" />
      </button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) swallowGhostClick();
          setOpen(v);
        }}
        // 禁外点关闭（AiNoteBadge 同款）：选区手柄落 dialog 外不误关，输入不丢
        disablePointerDismissal
      >
        <DialogContent className="flex max-h-[70svh] flex-col gap-3 sm:max-w-md" {...guardDialogLeak}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5 text-sm">
              <Route className="size-3.5" />
              {t("card.route.title")}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {/* 路由 Agent 的留箱原因（「为什么需要我指定」的上下文） */}
            {mark?.status === "unrouted" && mark.reason && (
              <p className="text-xs text-muted-foreground">{t("card.route.agentLeft", { reason: mark.reason })}</p>
            )}
            {/* 上次派发失败的旧错误（manual 态留档）——徽标只对 unrouted 出，
                这里仍然兜一手：万一状态回退到 unrouted，用户能看到上次败因 */}
            {mark?.error && (
              <p className="text-xs text-destructive">{t("card.route.lastError", { msg: mark.error })}</p>
            )}
            {tagPrefill && (
              <p className="text-xs text-muted-foreground">
                {t("card.route.tagPrefill", { project: tagPrefill })}
              </p>
            )}
            <ExecutionFields {...execution} />
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(value);
              }}
            >
              <Input
                ref={inputRef}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={t("card.route.inputPh")}
                className="h-9"
                autoFocus
              />
              <button
                type="submit"
                disabled={busy}
                className="outline-hidden flex h-9 shrink-0 items-center gap-1 rounded-md bg-primary px-3 text-sm text-primary-foreground disabled:opacity-60"
              >
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                {t("card.route.assign")}
              </button>
            </form>
            {/* 历史项目 chips：点击即指定派发（「快速选择指定」）。
                显示层归一 + 去重：历史里残留的 collector-router 一律按
                unified-collector 呈现（用户定案「永远不要用 collector-router」）。 */}
            {history.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {[...new Set(history.map(canonicalProjectName))].filter(Boolean).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={busy}
                    onClick={() => void submit(p)}
                    className="rounded-full border border-input bg-muted/50 px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">{t("card.route.footHint")}</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
