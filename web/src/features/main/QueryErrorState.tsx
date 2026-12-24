// ─── 订阅级错误态（2026-11-24 collector_f095002a）───
// 查询被服务端拒绝（snapshot-too-large / bad-query 等）且没有本地数据时
// 的整页状态。crate 已把订阅级错误与连接解耦（连接保持 open、写路径照常），
// 所以这里必须与「离线/连不上」和「账号没有数据」两条空态区分开——
// 否则失败订阅只会表现为一片空白。
import { CloudOff } from "lucide-react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@unified-service/ui/components/empty";
import { useT } from "@/i18n";

export function QueryErrorState({ error }: { error: Error }) {
  const { t } = useT();
  return (
    <Empty className="animate-section-in py-24">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CloudOff className="size-8" />
        </EmptyMedia>
        <EmptyTitle>{t("main.subError.title")}</EmptyTitle>
        <EmptyDescription>{t("main.subError.desc")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <p className="max-w-md truncate font-mono text-[11px] text-muted-foreground/70">
          {error.message}
        </p>
      </EmptyContent>
    </Empty>
  );
}
