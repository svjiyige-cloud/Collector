// ─── 决策视图（2026-11-23 collector_21fe5580 用户需求「通用决策器：cc 的
//     提问协议适配 Collector」）───
// Claude Code 的 AskUserQuestion 被 PreToolUse hook（scripts/cc-ask-hook/）
// 拦截登记的决策卡片（metadata.decision，source=agent:cc-ask）在这里等
// 用户拍板：pending 卡渲染问题 + 选项按钮组，点选即 POST gw
// /api/decision/:id/answer（乐观更新——点击立即降档，失败回滚 + toast），
// 等待中的 hook 长轮询拿到答案后把结果 block 回给模型继续干活。
//
// 与通知不同体系（用户原话「这个决策卡片和通知不同，不要混在一起」）：
// 通知是读报告（横幅），决策是回答问题（点选项）——入口独立、渲染独立。
//
// 排版：单列卡片流（表单式交互不进瀑布流——同看板「列内单列」纪律）；
// 动画：卡片进场 animate-section-in 轻落淡入；回答后选项组 grid-rows
// 0fr 收拢（裁剪层呼吸位铁律 -mx-2 px-2）+ 答案条淡入；已答/超时降档
// （灰态、沉到列表尾部），不瞬时消失。
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCheck, ChevronDown, CircleHelp, Clock } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import type { Item } from "@/lib/realtime";
import { answerDecision, decisionOf, decisionTimedOut } from "@/lib/decision";
import { localStampMin } from "@/lib/local-time";

/** 条目时间 → 展示（分钟粒度，消息流口径；可空防御）。 */
const timeLabel = (t?: number | null) => localStampMin(new Date(t ?? Date.now()));

/** 决策来源的展示名（source → 可读标签；cc-ask 之外留扩展位）。 */
function sourceLabel(src: string | null | undefined): string | null {
  if (!src) return null;
  if (src === "agent:cc-ask") return "Claude Code";
  return src.replace(/^agent:/, "");
}

/** 单张决策卡。optimistic = 本地已答（点击后、服务端确认前的乐观值）。 */
function DecisionCard({
  item,
  optimistic,
  onAnswer,
  busy,
}: {
  item: Item;
  optimistic?: { answer: string; at: number };
  onAnswer: (id: string, answer: string) => void;
  busy: boolean;
}) {
  const { t } = useT();
  const d = decisionOf(item);
  if (!d) return null;
  const answered = d.status === "answered" || !!optimistic;
  const answer = d.answer ?? optimistic?.answer ?? "";
  const timedOut = !answered && decisionTimedOut(d);
  const src = sourceLabel(item.source);

  return (
    <div
      className={cn(
        "animate-section-in rounded-xl border bg-card p-4 shadow-sm transition-opacity",
        answered && "opacity-70"
      )}
    >
      {/* 问题标题 + 时间 */}
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-medium leading-relaxed">{item.title}</h3>
        <span className="mt-0.5 shrink-0 text-[11px] text-muted-foreground">
          {timeLabel(item.createdAt)}
        </span>
      </div>

      {/* 选项组：answered 后 grid-rows 收拢（呼吸位铁律：裁剪层自带
          -mx-2 px-2，outset ring 卡片两侧不被切） */}
      <div
        className={cn(
          "-mx-2 grid px-2 transition-[grid-template-rows,padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          answered ? "grid-rows-[0fr] py-0" : "grid-rows-[1fr] pt-3"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-1.5">
            {d.multiSelect && (
              <p className="px-1 text-[11px] text-muted-foreground">{t("decision.multiHint")}</p>
            )}
            {d.options.map((o) => (
              <button
                key={o.label}
                type="button"
                disabled={busy}
                onClick={() => onAnswer(item.id, o.label)}
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-[background-color] motion-reduce:transition-none",
                  "hover:bg-muted/50 disabled:pointer-events-none disabled:opacity-60"
                )}
              >
                <ChevronDown className="mt-0.5 size-3.5 shrink-0 -rotate-90 text-muted-foreground/70" />
                <span className="min-w-0">
                  <span className="block text-sm leading-snug">{o.label}</span>
                  {o.description && (
                    <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                      {o.description}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 状态行：已答（答案 + 时间）/ 超时降档 */}
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          answered ? "grid-rows-[1fr] pt-3" : "grid-rows-[0fr]"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          {answered ? (
            <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2">
              <CheckCheck className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-xs">{answer}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t("decision.answeredAt", {
                  time: timeLabel(d.answeredAt ?? optimistic?.at ?? item.createdAt),
                })}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {/* 待答/超时状态 chip */}
      {!answered && (
        <div className="flex items-center gap-2 pt-3">
          {timedOut ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              <Clock className="size-3" />
              {t("decision.timeout")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
              <CircleHelp className="size-3" />
              {t("decision.waiting")}
            </span>
          )}
          {src && <span className="text-[11px] text-muted-foreground">{t("decision.source", { src })}</span>}
        </div>
      )}
    </div>
  );
}

/** 决策视图本体：pending 在前、已答/超时降档沉底（回答后不消失——降档
 *  留档可回看；新决策由 live query 推进来，进场动画自然播）。 */
export function DecisionView({ items }: { items: Item[] }) {
  const { t } = useT();
  // 本地乐观：id → {answer, at}（服务端确认由 live query 推真值接管——
  // optimistic 与真值同形，重复渲染无感）
  const [optimistic, setOptimistic] = useState<Map<string, { answer: string; at: number }>>(new Map());
  // 提交中的卡（防双击；失败连乐观值一起回滚）
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  // 超时是时间函数：30s 重算一次（新卡到达/用户停留都会自然刷新）
  const [, forceTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => forceTick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // 乐观行合流清理：live query 推到真值 answered 后删掉对应乐观键
  //（防 Map 无界增长；渲染层乐观值与真值同形，删早删晚都无感）
  useEffect(() => {
    if (optimistic.size === 0) return;
    const stillLocal = new Set(optimistic.keys());
    for (const it of items) {
      if (!stillLocal.has(it.id)) continue;
      if (decisionOf(it)?.status === "answered") stillLocal.delete(it.id);
    }
    if (stillLocal.size === optimistic.size) return;
    setOptimistic((m) => {
      const next = new Map(m);
      for (const id of stillLocal) next.delete(id);
      return next;
    });
  }, [items, optimistic]);

  const rows = useMemo(() => {
    const hits: { it: Item; d: NonNullable<ReturnType<typeof decisionOf>> }[] = [];
    for (const it of items) {
      if (it.resolved) continue;
      const d = decisionOf(it);
      if (d) hits.push({ it, d });
    }
    const isAnswered = (id: string, status: string) =>
      status === "answered" || optimistic.has(id);
    // 排序：pending 未超时 → 超时 → 已答（组内均新的在前）
    const rank = (r: (typeof hits)[number]) =>
      isAnswered(r.it.id, r.d.status) ? 2 : decisionTimedOut(r.d) ? 1 : 0;
    return hits
      .map((r, i) => ({ r, i }))
      .sort(
        (a, b) =>
          rank(a.r) - rank(b.r) ||
          (b.r.it.createdAt ?? 0) - (a.r.it.createdAt ?? 0)
      )
      .map(({ r }) => r);
    // forceTick 由外层 interval 触发重渲染，排序依赖 Date.now（超时翻转）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, optimistic]);

  const onAnswer = async (id: string, answer: string) => {
    if (busyIds.has(id)) return;
    setBusyIds((s) => new Set(s).add(id));
    const at = Date.now();
    setOptimistic((m) => new Map(m).set(id, { answer, at }));
    try {
      await answerDecision(id, answer);
      // 真值由 live query 到达；乐观值保留至下次渲染合流
    } catch (e) {
      setOptimistic((m) => {
        const next = new Map(m);
        next.delete(id);
        return next;
      });
      toast.error(t("decision.answerFail"), {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setBusyIds((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  if (rows.length === 0)
    return (
      <div className="animate-section-in flex flex-1 flex-col items-center justify-center gap-3 py-10">
        <CircleHelp className="size-7 text-muted-foreground/60" />
        <p className="text-center text-sm text-muted-foreground">{t("decision.empty")}</p>
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      <p className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        <CircleHelp className="size-3.5" />
        {t("decision.hint")}
      </p>
      {rows.map(({ it }) => (
        <DecisionCard
          key={it.id}
          item={it}
          optimistic={optimistic.get(it.id)}
          onAnswer={onAnswer}
          busy={busyIds.has(it.id)}
        />
      ))}
    </div>
  );
}
