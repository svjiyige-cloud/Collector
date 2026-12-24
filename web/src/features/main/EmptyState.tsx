// ─── 空态（首页无内容 / 分类空 / 归档空 三态文案）───
import { FileText, Plus } from "lucide-react";
import { EmptyInboxIllustration } from "@/components/empty-inbox-illustration";
import { Button } from "@unified-service/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@unified-service/ui/components/empty";
import { useT } from "@/i18n";

export function EmptyState({
  viewArchive,
  viewShared,
  viewSent,
  viewCategory,
  onBackHome,
  onNew,
}: {
  viewArchive: boolean;
  /** 发给我的视图（2026-10-25）：空态文案独立，不套归档文案。 */
  viewShared?: boolean;
  /** 已发送视图（2026-10-28 collector_b1534ce7/collector_1b50cca5）：空态文案独立。 */
  viewSent?: boolean;
  viewCategory: string | null;
  onBackHome: () => void;
  onNew: () => void;
}) {
  const { t } = useT(); // i18n 分片 A：三态空态文案
  // 收集箱（未分类首页）空态用插图占位（2026-11-21 collector_33ba0000
  // 「收集箱没有条目不要一片空白，加上插图占位」）；分类/归档/发送等视图
  // 保持原有小图标形态，不动其他视图文案。
  const inboxEmpty = !viewArchive && !viewShared && !viewSent && viewCategory === null;
  return (
    <Empty className="animate-section-in py-24">
      <EmptyHeader>
        {inboxEmpty ? (
          <EmptyInboxIllustration className="mb-2 w-40 sm:w-44" />
        ) : (
          <EmptyMedia variant="icon">
            <FileText className="size-8" />
          </EmptyMedia>
        )}
        <EmptyTitle>
          {viewShared
            ? t("empty.shared.title")
            : viewSent
              ? t("empty.sent.title")
              : viewArchive
                ? t("empty.archive.title")
                : viewCategory !== null
                  ? t("empty.cat.title")
                  : t("empty.home.title")}
        </EmptyTitle>
        <EmptyDescription>
          {viewShared
            ? t("empty.shared.desc")
            : viewSent
              ? t("empty.sent.desc")
              : viewArchive
                ? t("empty.archive.desc")
                : viewCategory !== null
                  ? t("empty.cat.desc", { cat: viewCategory })
                  : t("empty.home.desc")}
        </EmptyDescription>
      </EmptyHeader>
      {(viewArchive || viewShared || viewSent || viewCategory !== null) && (
        <EmptyContent>
          {/* 按压缩放反馈（2026-10-25 collector_e2993d65「点了没反馈像在点
              webview」）：active 态缩一档，FAB active:scale-90 同族——空态的
              outline 文字按钮轻微些用 95；transition 用任意值组保住 vendor 的
              colors 过渡（transition-transform 会被 twMerge 顶掉它） */}
          <Button
            variant="outline"
            onClick={onBackHome}
            className="transition-[colors,transform] active:scale-95"
          >
            {t("empty.backHome")}
          </Button>
        </EmptyContent>
      )}
      {!viewArchive && !viewShared && !viewSent && viewCategory === null && (
        <EmptyContent>
          <Button
            variant="outline"
            onClick={onNew}
            className="transition-[colors,transform] active:scale-95"
          >
            <Plus className="h-4 w-4" /> {t("empty.manualNew")}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
