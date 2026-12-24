// ─── 通知卡·暂存标注块（2026-12-05 collector_8833a99b「仅标注，后边批量发」
//     的卡片内呈现）─── 通知中心/已读回看卡正文下的内嵌块：引用片段缩略 +
// 用户批注 + 单条发送/移除。发送语义 = 该标注 resume 派回通知原会话
// （sendNoticeAnnotation：continueSession 链,无留痕落收集箱追问兜底）。
// 动画纪律：进场轻落淡入（animate-section-in）；移除/发送成功原位收拢淡出
// （grid-rows 0fr↔1fr 可插值高度,通知卡退场同款先例;标注块无 outset ring,
// 裁剪层贴齐不损失绘制——呼吸位配方涉及的是卡片壳 ring 场景）。退场时序
// 由本组件的幽灵行机制驱动：draft 从 store 消失即 unmount 来不及播动画,
// diff 出消失行挂 ghost 集（已读区 readExit 插回同思路）EXIT_MS 后真摘。
import { useEffect, useRef, useState } from "react";
import { SendHorizontal, X } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import type { NoticeDraft } from "@/features/notice/notice-drafts";

const EXIT_MS = 200;
/** 引用缩略截断（完整引用已进暂存区，发送带全文）。 */
const QUOTE_SHOW = 60;

/** 单条标注行（leaving = 退场中——父层幽灵行机制控制,播完即摘）。发送钮
 *  乐观语义（2026-12-09 collector_e093193b「怎么一直在转…要乐观更新嘛」）：
 *  点击即触发、无 busy 转圈——onSend 当帧把 draft 移出暂存区（本行随收拢
 *  退场消失）,派发后台跑,失败原对象放回（进场动画照播）+ 错误 toast。
 *  退场动画窗口里幽灵行按钮仍可点,由 notice.tsx 的 in-flight 集合拦双派。 */
function DraftRow({
  draft,
  onSend,
  onRemove,
  leaving = false,
}: {
  draft: NoticeDraft;
  onSend: (d: NoticeDraft) => Promise<boolean>;
  onRemove: (d: NoticeDraft) => void;
  leaving?: boolean;
}) {
  const { t } = useT();
  const quote =
    draft.quote.length > QUOTE_SHOW ? draft.quote.slice(0, QUOTE_SHOW) + "…" : draft.quote;
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity,margin-bottom] duration-200 ease-out",
        !leaving && "animate-section-in",
        leaving && "grid-rows-[0fr] opacity-0 -mb-1.5",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex items-start gap-1.5 rounded-lg border border-border/70 bg-background/60 px-2 py-1.5">
          <span className="mt-0.5 h-6 w-0.5 shrink-0 rounded-full bg-emerald-500/50" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] leading-snug text-muted-foreground/80">“{quote}”</p>
            <p className="mt-0.5 text-xs leading-snug text-foreground/90">{draft.note}</p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => void onSend(draft)}
              title={t("notice.draft.sendOne")}
              aria-label={t("notice.draft.sendOne")}
              className="outline-hidden rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <SendHorizontal className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onRemove(draft)}
              title={t("notice.draft.remove")}
              aria-label={t("notice.draft.remove")}
              className="outline-hidden rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 卡上暂存标注列表（renderNoticeCard 内挂正文后；drafts = 该卡的暂存标注,
 *  引用需稳定——父层按 itemId useMemo 派生,数组身份每帧变会误判幽灵行）。 */
export function NoticeDraftBlock({
  drafts,
  onSend,
  onRemove,
}: {
  drafts: NoticeDraft[];
  onSend: (d: NoticeDraft) => Promise<boolean>;
  onRemove: (d: NoticeDraft) => void;
}) {
  // 幽灵行：上一帧有、本帧没有的 draft（removeDraft/发送成功即从 store 消失）
  const [ghost, setGhost] = useState<NoticeDraft[]>([]);
  const prevRef = useRef(drafts);
  useEffect(() => {
    const gone = prevRef.current.filter((p) => !drafts.some((d) => d.id === p.id));
    prevRef.current = drafts;
    if (gone.length === 0) return;
    setGhost((g) => [...g, ...gone]);
    const t = window.setTimeout(
      () => setGhost((g) => g.filter((x) => !gone.some((y) => y.id === x.id))),
      EXIT_MS,
    );
    return () => window.clearTimeout(t);
  }, [drafts]);
  if (drafts.length === 0 && ghost.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {drafts.map((d) => (
        <DraftRow key={d.id} draft={d} onSend={onSend} onRemove={onRemove} />
      ))}
      {ghost.map((d) => (
        <DraftRow key={`ghost-${d.id}`} draft={d} onSend={onSend} onRemove={onRemove} leaving />
      ))}
    </div>
  );
}
