// ─── Agent 探索徽标 + 成果弹窗（2026-10-26 collector_9371ff4d 用户需求
//     「探索成为系统分类；探索条目派云端 Agent 处理，成果写回；在探索条目
//     标题下加专门的 Agent 探索徽标，点击可弹窗查看」）───
// 数据 = metadata.explore（写回方 = 云端探索 Agent，格式见 lib/explore
// 头注释）；本组件只读展示，不提供编辑/删除入口——成果由 Agent 写回，
// 条目正文与成果各归各的字段（卡片渲染与原始输入解耦原则）。
// 手动触发（2026-10-29 collector_4bdb52a6 用户定案「探索不要自动触发，分类页
// 点 Badge 手动触发，默认关闭」）：idle（探索分类里未被触发过）的 Badge 就是
// 触发按钮——点击写 metadata.explore={status:"requested"}，路由器消费后派发；
// requested/deferred 转圈等派发；failed 弹窗里可「重新探索」。
// 交互纪律沿用 AiNoteBadge 先例：触发按钮 stopPropagation 不进卡片
// onClick、DialogContent 层 guardDialogLeak 切断 portal 冒泡、关闭吞幽灵
// 点击（swallowGhostClick）、禁外点关闭（拖选区水滴手柄落 dialog 外误关）。
import { useEffect, useState } from "react";
import { AlertTriangle, Ban, Compass, Loader2, Play } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { formatDate } from "@/lib/cards";
import { exploreBadgeOf, exploreReportOf, exploreSessionKeyOf, type ExploreItem } from "@/lib/explore";
import { registerFabViewer } from "@/lib/fab-viewer";
import { CopyButton } from "@/components/card-blocks";
import { ViewerBody, ViewerDialog } from "@/components/viewer-dialog";
import { requestExplore } from "@/features/items/actions";

/** 状态短标签（徽标文字；done 用主标签「Agent 探索」，其余标状态）。
 *  返回字面量联合（t() 的 key 类型安全）。 */
function statusLabel(
  status: string
):
  | "card.explore"
  | "card.explore.running"
  | "card.explore.pending"
  | "card.explore.requested"
  | "card.explore.idle"
  | "card.explore.failed"
  | "card.explore.cancelled" {
  if (status === "done") return "card.explore";
  if (status === "failed") return "card.explore.failed";
  if (status === "cancelled") return "card.explore.cancelled";
  if (status === "running") return "card.explore.running";
  if (status === "requested") return "card.explore.requested";
  if (status === "idle") return "card.explore.idle";
  return "card.explore.pending"; // deferred/queued 等在途排队态
}

export function ExploreBadge({ item }: { item: ExploreItem }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  // 查看类弹窗 FAB 提层注册（fab-viewer，collector_a68efd75——探索成果是
  // 长文阅读场景，边看边记同 AI 备注/通知）
  useEffect(() => {
    if (!open) return;
    return registerFabViewer("explore", () => setOpen(false));
  }, [open]);
  const info = exploreBadgeOf(item);
  // hooks 之后 return（Rules of Hooks，AiNoteBadge 同款）
  if (!info) return null;
  const { record, status } = info;
  const report = exploreReportOf(item.metadata);
  // 已解决/归档的条目没被触发过（idle）= 无探索入口可给：路由不会消费它的
  // 请求（backfill 只扫未解决未归档），不渲染免得点了永远转圈
  const idleGone =
    status === "idle" && (item.resolved === true || item.archived === true);
  if (idleGone) return null;
  const idle = status === "idle";
  const waiting = idle || status === "requested" || status === "pending" || status === "deferred";
  const running = status === "running";
  const failed = status === "failed";
  const canRetry =
    failed && item.resolved !== true && item.archived !== true;
  // 执行会话的派发 key（2026-11-02 collector_9fbc952f「探索弹窗带上执行会话
  // 的 session id，方便 copy 后定位」）：explore.key（router 派发后补写），
  // 存量条目回退 metadata.router（exploring 态）
  const sessionKey = exploreSessionKeyOf(item);
  // footer 判空（壳用 `footer && …` 渲染动作条——空 Fragment 是 truthy 会漏
  // 一条空 border-t，两者皆无时显式 undefined）
  const footerNode = canRetry || report || sessionKey ? (
    <>
      {canRetry ? (
        <button
          type="button"
          onClick={() => {
            requestExplore(item);
            setOpen(false);
          }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Play className="size-3.5" />
          {t("explore.retry")}
        </button>
      ) : null}
      {report ? (
        <CopyButton
          label={t("explore.copy")}
          title={t("explore.copy")}
          text={t("explore.copy")}
          onCopy={() => navigator.clipboard.writeText(report)}
          className="shrink-0 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        />
      ) : null}
      {sessionKey ? (
        <CopyButton
          label={t("explore.copySession")}
          title={t("explore.copySession")}
          text={t("explore.copySession")}
          onCopy={() => navigator.clipboard.writeText(sessionKey)}
          className="shrink-0 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        />
      ) : null}
    </>
  ) : undefined;
  return (
    <>
      {/* 标题下独立一行（2026-10-26 用户定「探索条目标题下加专门的徽标」）：
          sky 色与 AI 解答（primary）/ AI 备注（灰）区分，一眼可辨是探索成果；
          idle = 触发按钮（Play 图标 + hover 强化，点击即请求派发）。
          done 换 emerald（2026-11-02 collector_269f99a5 用户需求「还没探索到
          和已经探索到的徽标要有所区别」）：有成果（已探索到）= 绿色 Compass，
          未出成果（idle 待触发 / 在途转圈）= sky——探索页扫一眼即分「可读的
          成果」与「还没探索到的」 */}
      <button
        type="button"
        aria-label={idle ? t("card.explore.idleAria") : t("card.explore.viewAria")}
        title={idle ? t("card.explore.idleHint") : t("card.explore.badgeHint")}
        onClick={(e) => {
          e.stopPropagation(); // 不触发卡片 onClick（编辑/选择）
          if (idle) {
            requestExplore(item);
            return;
          }
          setOpen(true);
        }}
        className={cn(
          "outline-hidden inline-flex w-fit items-center gap-1 rounded-full border py-0.5 pl-1.5 pr-2 text-[11px] leading-4",
          failed
            ? "border-destructive/30 bg-destructive/10 text-destructive"
            : status === "cancelled"
              ? "border-border bg-muted/60 text-muted-foreground"
              : status === "done"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : idle
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-600 transition-colors hover:bg-sky-500/20 dark:text-sky-400"
                  : "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
        )}
      >
        {failed ? (
          <AlertTriangle className="size-3 shrink-0" />
        ) : status === "cancelled" ? (
          <Ban className="size-3 shrink-0" />
        ) : idle ? (
          <Play className="size-3 shrink-0" />
        ) : waiting || running ? (
          <Loader2 className="size-3 shrink-0 animate-spin" />
        ) : (
          <Compass className="size-3 shrink-0" />
        )}
        {t(statusLabel(status))}
      </button>
      {/* 查看壳（2026-10-29 collector_43ddd685「类似的都像那个靠齐」）：
          与通知/备注/翻译预览同款三段式；时间/agent meta 上移头部小字，
          底部动作条：复制成果 / 失败重试。吞幽灵点击/禁外点误关/portal
          冒泡切断在壳内 */}
      {/* meta 行不放执行会话 key（2026-11-02 collector_934ee3cb 用户实锤
          「“· 执行会话 1fd4ad16-…” 不要把这个放标题下」）：会话定位由
          footer 的「复制会话 ID」按钮承载，meta 只留时间/agent 小字——
          一长串 uuid 垫在标题下既占视觉又没人读 */}
      <ViewerDialog
        open={open}
        icon={Compass}
        title={t("explore.title")}
        meta={
          record?.at
            ? t("explore.at", { time: formatDate(record.at, locale) })
            : (record?.agent || undefined)
        }
        onClose={() => setOpen(false)}
        footer={footerNode}
      >
        {report ? (
          <ViewerBody text={report} />
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {failed
              ? `${t("explore.failedHint")}${record?.error ? `\n\n${record.error}` : ""}`
              : status === "cancelled"
                ? `${t("explore.cancelledHint")}${record?.error ? `\n\n${record.error}` : ""}`
                : status === "running"
                  ? t("explore.runningHint")
                  : waiting
                    ? t("explore.pendingHint")
                    : t("explore.empty")}
          </p>
        )}
      </ViewerDialog>
    </>
  );
}
