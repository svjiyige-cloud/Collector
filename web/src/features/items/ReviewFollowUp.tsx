import { memo } from "react";
import { ChevronDown, CornerDownRight } from "lucide-react";
import { ReportBody } from "@/components/report-details";
import { NoticeIdInline } from "@/features/notice/notice-actions";
import { useT } from "@/i18n";
import type { reviewFollowUp } from "@/lib/review-follow-up";

export const ReviewFollowUp = memo(function ReviewFollowUp({
  followUp,
}: { followUp: NonNullable<ReturnType<typeof reviewFollowUp>> }) {
  const { t } = useT();
  const { reply, message, excerpt, id, background, extra } = followUp;
  return (
    <section className="space-y-2.5 px-1 py-1 [overflow-wrap:anywhere]">
      <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-sky-700 dark:text-sky-300">
        <CornerDownRight className="size-4" />
        {t(reply ? "actions.review.reply" : "actions.review.ask")}
      </h3>
      {excerpt && (
        <blockquote className="whitespace-pre-wrap border-l-2 border-sky-500/50 pl-3 text-sm leading-relaxed text-muted-foreground">
          {excerpt}
        </blockquote>
      )}
      <ReportBody text={message} />
      <details className="group pt-1">
        <summary className="-mx-1.5 flex w-fit cursor-pointer list-none items-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronDown className="size-3.5 -rotate-90 group-open:rotate-0" />
          {t("actions.review.original")}
        </summary>
        <div className="mt-2 space-y-2 border-l-2 border-border pl-3">
          {background && <ReportBody text={background} />}
          <NoticeIdInline id={id} />
          {extra && <ReportBody text={extra} />}
        </div>
      </details>
    </section>
  );
});
