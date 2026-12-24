// ─── 待阅预览的底部动作条（2026-11-22 用户定案「统一起来嘛，抽出来复用
//     嘛」——原与暂停预览共用，暂停态已随暂停中体系退役 2026-11-23）───
// 形态固定两段：上排「复制原文 + 标记已完成」成组靠右，最底一行输入框
// （ReviewContinueComposer，AI 聊天形态）。输入的**语义**经 composer
// 传入；不传 = 只有按钮排。
// - 待阅：输入 = 续做指示，写回原会话派发（useReviewContinue，项目推不出
//   则整块不出——错项目派发比不派更伤）。
// 标记已完成按条目状态自行分流（ReviewDoneButton）：待阅 = 已阅销账。
import type { ReactNode } from "react";
import { CopyButton } from "@/components/card-blocks";
import { ReviewDoneButton } from "@/components/ai-note-block";
import { useT } from "@/i18n";
import { copyItem } from "./copy";
import type { Item } from "@/lib/realtime";

export function ReviewActionFooter({
  item,
  onDone,
  composer,
}: {
  item: Item;
  onDone: () => void;
  composer?: ReactNode;
}) {
  const { t } = useT();
  return (
    <div className="flex w-full flex-col gap-2.5">
      <div className="flex w-full items-center justify-end gap-1">
        <CopyButton
          label={t("actions.copyOriginal")}
          title={t("actions.copyOriginal")}
          text={t("actions.copyOriginal")}
          onCopy={() => copyItem(item)}
          iconClass="size-3.5"
          className="rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        />
        <ReviewDoneButton item={item} onDone={onDone} />
      </div>
      {composer}
    </div>
  );
}
