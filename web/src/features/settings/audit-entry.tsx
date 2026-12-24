// ─── 变更记录入口块（设置「数据」组；视图本体在 audit-log.tsx）───
// 2026-10-13 数据事故整改：agent 写操作留痕（MCP 意图审计 settings 行
// auditLog + 服务端 _audit 全端写审计），此处是日常查看入口。
import { ScrollText } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import { Label } from "@unified-service/ui/components/label";

export function AuditSetting({ onOpenAudit }: { onOpenAudit: () => void }) {
  const { t } = useT();
  return (
    <div id="set-auditLog" className="flex flex-col gap-2">
      <Label>{t("settings.data.audit.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.data.audit.desc")}
      </p>
      <Button variant="outline" size="sm" className="mt-1 w-fit" onClick={onOpenAudit}>
        <ScrollText className="h-4 w-4" />
        {t("settings.data.audit.open")}
      </Button>
    </div>
  );
}
