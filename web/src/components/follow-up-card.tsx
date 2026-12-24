import { memo, useId } from "react";
import { useT } from "@/i18n";
import { cardExcerpt, displayLine } from "@/lib/cards";
import { stripKeyTokens } from "@/lib/card-secret";
import { reviewInstructionText } from "@/lib/review-continue";
import type { Item } from "@/lib/realtime";
import type { reviewFollowUp } from "@/lib/review-follow-up";
import { reportTimeText } from "@/lib/report-time";
import { noticeReport } from "@/lib/notice-body";
import { ResumeNoteBadge, resumeNoteOf } from "./resume-note-badge";
import { AiNoteBadge, aiNoteOf, reviewDirectivesOf } from "./ai-note-block";

export const FollowUpThread = memo(function FollowUpThread({ item, followUp }: {
  item: Pick<Item, "id" | "metadata" | "resolved">;
  followUp: NonNullable<ReturnType<typeof reviewFollowUp>>;
}) {
  const { t } = useT();
  const replyGradient = useId();
  // 续做时 aiNotes 仍保留历史轮次，aiNote 被清空。不能把上轮报告当成本轮答复。
  const inlineAnswer = item.resolved && !item.metadata?.aiNote && !item.metadata?.aiNotes ? followUp.answer : undefined;
  const note = item.metadata?.aiNote ? aiNoteOf(item) : inlineAnswer;
  const active = !item.resolved && resumeNoteOf(item.metadata);
  const directive = item.resolved ? reviewDirectivesOf(item).at(-1)?.text : active && active.text;
  const message = directive ? reviewInstructionText(directive) : followUp.message;
  const preview = displayLine(stripKeyTokens(message)) || "••••••";
  const report = note && noticeReport(note);
  const answer = report && cardExcerpt({
    title: t("workspace.agent"),
    body: reportTimeText((report.focus || report.summary).split("\n").map(stripKeyTokens).join("\n")),
  });
  const label = t(followUp.reply && !directive ? "notice.nextStep.replyChip" : "notice.nextStep.askChip");
  return (
    <div className="my-0.5 grid grid-cols-[20px_minmax(0,1fr)] gap-x-2 gap-y-[9px] text-sm text-pretty leading-[22px] [overflow-wrap:anywhere]">
      <span className="grid h-[22px] place-items-center text-muted-foreground/90" title={label}>
        <span className="sr-only">{label}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[17px] fill-current">
          <path d="M2 15C2 9.8 4.2 6 9.2 4L10.4 6.3C7 8 5.8 9.7 5.5 12H9a1 1 0 0 1 1 1v5.25a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Zm11 0c0-5.2 2.2-9 7.2-11l1.2 2.3C18 8 16.8 9.7 16.5 12H20a1 1 0 0 1 1 1v5.25a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1Z" />
        </svg>
      </span>
      {active ? <ResumeNoteBadge item={item} preview={preview} /> : (
        <p className="line-clamp-2 text-muted-foreground">{preview}</p>
      )}
      {note && (
        <>
          <AiNoteBadge item={item} inlineAnswer={inlineAnswer}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px]" fill={`url(#${replyGradient})`}>
              <defs>
                <linearGradient id={replyGradient} x1="10%" y1="0%" x2="90%" y2="100%">
                  <stop offset="12%" stopColor="currentColor" className="text-[#288edf] dark:text-[#94e3ff]" />
                  <stop offset="53%" stopColor="currentColor" className="text-[#3476d6] dark:text-[#67c3ff]" />
                  <stop offset="94%" stopColor="currentColor" className="text-[#405ecc] dark:text-[#879aff]" />
                </linearGradient>
              </defs>
              <path d="M9.7 4.3C10.2 3.84 11 4.2 11 4.9v3.65c6.93.33 10.32 3.6 10.8 10.21.05.75-.86 1.01-1.29.5-2.45-3.25-5.01-4.68-9.51-4.7v3.54c0 .7-.8 1.06-1.3.6l-7.42-6.5a.93.93 0 0 1 0-1.4Z" />
            </svg>
          </AiNoteBadge>
          <p className="col-start-2 line-clamp-3">{answer || t("ed.aiNote.title")}</p>
        </>
      )}
    </div>
  );
});
