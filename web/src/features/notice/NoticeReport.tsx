import { memo, useMemo, useState } from "react";
import { ReportDetails } from "@/components/report-details";
import { ViewerBody } from "@/components/viewer-dialog";
import { noticeReport } from "@/lib/notice-body";
import { feedbackTargetOf, hasWallFileRef, rewriteWallFiles } from "@/lib/notice-attach";
import { useNoticeTranslation } from "@/features/notice/notice-translate";
import { useT } from "@/i18n";

/** 通知正文：按报告结构拆出关注点 / 摘要 / 详情（noticeReport），再叠两层
 *  渲染前处理（都只动渲染输入，不写库）——
 *  - 反馈墙附件（2026-12-24 collector_7dbeeac2「附件我都预览不了！点击后还报错
 *    了！」）：`[附件](wall-file-…)` 结构引用改写成带去向的附件标记，去向取
 *    正文里的反馈页链接，没有就用标题里的公开编号（lib/notice-attach.ts）；
 *  - 外文块译文（同条「英文我咋看？还是要翻译成中文啊！」）：详情收起时只翻
 *    屏上看得见的段落，展开后才翻详情（不为看不见的内容花 AI 调用）。
 *  title = 通知标题原文（附件去向的兜底依据）。 */
export const NoticeReport = memo(function NoticeReport({ text, title }: { text: string; title?: string | null }) {
  const { t } = useT();
  const report = useMemo(() => noticeReport(text), [text]);
  const attachTarget = useMemo(
    () => (hasWallFileRef(text) ? feedbackTargetOf(text, title) : null),
    [text, title]
  );
  const [detailOpen, setDetailOpen] = useState(false);
  const parts = useMemo(
    () => ({ focus: report.focus || null, summary: report.summary || null, detail: report.detail || null }),
    [report]
  );
  const shown = useMemo(() => {
    if (!parts.detail || !detailOpen) return ["focus", "summary"];
    // 整篇替换模式展开后首屏摘要让位，屏上只有详情
    return report.replace ? ["detail"] : ["focus", "summary", "detail"];
  }, [parts.detail, detailOpen, report.replace]);
  const tr = useNoticeTranslation(parts, shown);
  const view = (s: string) => rewriteWallFiles(s, attachTarget);
  const preview = (
    <>
      {tr.focus && (
        <div className="notice-focus">
          <span>{t(report.decision ? "workspace.decision" : "workspace.attention")}</span>
          <ViewerBody report text={view(tr.focus)} />
        </div>
      )}
      {tr.summary && <div className="notice-summary"><ViewerBody report text={view(tr.summary)} /></div>}
    </>
  );
  return (
    <div className="notice-report">
      <ReportDetails
        detail={report.detail}
        replace={report.replace}
        onOpenChange={setDetailOpen}
        render={() => (tr.detail ? <ViewerBody report text={view(tr.detail)} /> : null)}
      >
        {preview}
      </ReportDetails>
    </div>
  );
});
