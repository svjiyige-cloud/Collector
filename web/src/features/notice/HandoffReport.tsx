import { memo, useMemo, useState } from "react";
import { ReportDetails } from "@/components/report-details";
import { ViewerBody } from "@/components/viewer-dialog";
import { reportTimeText } from "@/lib/report-time";
import { fullNoteBody } from "@/lib/notice-body";
import { feedbackTargetOf, hasWallFileRef, rewriteWallFiles } from "@/lib/notice-attach";
import { handoffReply } from "@/lib/handoff-reply";
import { useNoticeTranslation } from "@/features/notice/notice-translate";

export function handoffTitle(title: string) {
  const parts = /^(AL-[\w-]+)\s*[｜|]\s*([^：\n]+)(?:：.*)?$/u.exec(title);
  return { ref: parts?.[1], heading: parts?.[2] || title };
}

/** attachTitle = 通知标题原文：正文里的反馈墙附件拿不到正文内的反馈页链接时，
 *  用标题里的公开编号兜底（NoticeReport 同口径，2026-12-24 collector_7dbeeac2）。 */
export const HandoffReport = memo(function HandoffReport({ note, title, body, quick, attachTitle }: {
  note: string; title: string; body: string; quick: boolean; attachTitle?: string | null;
}) {
  const { context, question } = quick ? handoffReply(reportTimeText(note)) : { context: reportTimeText(note), question: "" };
  const rawDetail = useMemo(() => {
    const full = fullNoteBody(body);
    return [handoffTitle(title).heading !== title && title, full].filter(Boolean).join("\n\n");
  }, [title, body]);
  const attachTarget = useMemo(
    () => (hasWallFileRef(rawDetail) ? feedbackTargetOf(rawDetail, attachTitle) : null),
    [rawDetail, attachTitle]
  );
  // 详情默认收起：展开后才翻里面的外文块（NoticeReport 同口径）
  const [detailOpen, setDetailOpen] = useState(false);
  const tr = useNoticeTranslation({ detail: rawDetail || null }, detailOpen ? ["detail"] : []);
  const detail = tr.detail ? rewriteWallFiles(tr.detail, attachTarget) : "";
  return <div className="notice-report handoff-report">
    {context.split(/(?<=[。；\n])\s*(?=(?:状态|影响|进展|原因|需要[你您]?(?:定|决定|确认|拍板))[:：])/u).map((line, i) => {
      const tag = /^(状态|影响|进展|原因)[:：]\s*/u.exec(line);
      return line && <p key={i}>{tag && <strong>{tag[1]}</strong>}{line.slice(tag?.[0].length || 0)}</p>;
    })}
    <ReportDetails detail={detail || null} replace={false} onOpenChange={setDetailOpen}
      render={() => <ViewerBody report text={detail} />}>{null}</ReportDetails>
    {question && <h3>{question}</h3>}
  </div>;
});
