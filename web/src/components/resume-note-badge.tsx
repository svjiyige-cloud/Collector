// ─── 用户指示行内条 + 查看弹窗（2026-10-29 collector_d15cffcf 用户需求
//     「我给的下一步指示在卡片上看不到了」）───
// 场景链路：用户给 Agent 留继续指示（待阅「继续」写 metadata.resumeNote =
// { text, at }，actions.ts continueFromReview）。此前该说明只有 MCP 行级
// resumed_note 可见（Agent 读得到），**卡片上完全不显示**——用户给的指示
// 自己反而看不到。本组件把它定制化呈现：标题下 emerald 行内条直显内容
// （line-clamp-2，不是只给个徽标——用户要看到指示本身），点击弹
// ViewerDialog 看全文（查看壳统一形态 collector_43ddd685）。
// 时效语义沿用 actions.ts 既有口径：resumeNote 只描述「本轮继续指示」
// ——resolve 会删（前端 resolveItem 与 MCP resolve 同口径），存在即有效；
// 空串（没写指示正文）不显示。
// 交互纪律 AiNoteBadge/ExploreBadge 同款：行内条 stopPropagation 不进卡片
// onClick、查看弹窗 FAB 提层注册（边看边记 collector_a68efd75）。
import { useEffect, useState } from "react";
import { MessageSquareQuote } from "lucide-react";
import { useT } from "@/i18n";
import { formatDate } from "@/lib/cards";
import { registerFabViewer } from "@/lib/fab-viewer";
import { ViewerBody, ViewerDialog } from "@/components/viewer-dialog";

/** 弹窗入参条目（结构窄化——ItemCardView 的 item 是 Pick/Partial 组合）。 */
export type ResumeNoteItem = {
  metadata?: unknown;
  resolved?: boolean | null;
};

/** 读用户继续指示（非空 text 才算有）。内联防循环 import。 */
export function resumeNoteOf(meta: unknown): { text: string; at: number } | null {
  const v = (meta as { resumeNote?: unknown } | null | undefined)?.resumeNote as
    | { text?: unknown; at?: unknown }
    | null
    | undefined;
  if (!v || typeof v.text !== "string" || !v.text) return null;
  return { text: v.text, at: typeof v.at === "number" ? v.at : 0 };
}

export function ResumeNoteBadge({ item, preview }: { item: ResumeNoteItem; preview?: string }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  // 查看类弹窗 FAB 提层注册（AiNoteBadge/ExploreBadge 同款）：看指示时
  // 可能顺手记点什么，FAB 沉右缘不被盖
  useEffect(() => {
    if (!open) return;
    return registerFabViewer("resume-note", () => setOpen(false));
  }, [open]);
  // hooks 之后 return（Rules of Hooks，ExploreBadge 同款）。resolve 已清
  // resumeNote（前端/MCP 双路），resolved 条目仍带 = 旁路写入的脏数据，
  // 防御不显示
  const note = item.resolved === true ? null : resumeNoteOf(item.metadata);
  if (!note) return null;
  return (
    <>
      {/* 标题下独立行内条（collector_d15cffcf「卡片上应该要有显示的」）：
          emerald = 活跃指示语义（与进行中徽标同族色，区别于
          探索 sky/AI primary）；正文正常前景色，只有图标/边框/底着色——
          彩色正文可读性差（AI 摘要 highlight 槽位同口径）。进场轻落淡入
          （UI 一律动画化 collector_70f721df），退场随卡片整体转场 */}
      <button
        type="button"
        title={t("card.resumeNote.hint")}
        onClick={(e) => {
          e.stopPropagation(); // 不触发卡片 onClick（编辑/选择）
          setOpen(true);
        }}
        className={preview
          ? "rounded text-left text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          : "animate-section-in outline-hidden flex w-full items-start gap-1.5 rounded-lg border border-emerald-600/25 bg-emerald-500/[0.06] px-2 py-1.5 text-left text-sm leading-relaxed transition-colors hover:bg-emerald-500/[0.12]"}
      >
        {!preview && <MessageSquareQuote className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />}
        <span className="min-w-0 line-clamp-2 [overflow-wrap:anywhere]">{preview || note.text}</span>
      </button>
      {/* 查看壳（2026-10-29 collector_43ddd685 统一形态）：头部 meta 给
          恢复时刻（「这条指示是什么时候给的」），正文 md 渲染兜底（说明
          是纯文本 textarea 写入，md 下原样显示）；无底部动作条 */}
      <ViewerDialog
        open={open}
        icon={MessageSquareQuote}
        iconCls="text-emerald-600 dark:text-emerald-400"
        title={t("card.resumeNote.title")}
        meta={note.at ? t("card.resumeNote.at", { time: formatDate(note.at, locale) }) : undefined}
        onClose={() => setOpen(false)}
      >
        <ViewerBody text={note.text} />
      </ViewerDialog>
    </>
  );
}
