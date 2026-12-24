// ─── 最近删除入口块（设置「数据」组；视图本体在 trash-view.tsx）───
import { Trash2 } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import { Label } from "@unified-service/ui/components/label";
import { listTrash } from "@/lib/trash";

export function TrashSetting({ onOpenTrash }: { onOpenTrash: () => void }) {
  const n = listTrash().length;
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.data.trash.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.data.trash.desc")}
      </p>
      <Button variant="outline" size="sm" className="mt-1 w-fit" onClick={onOpenTrash}>
        <Trash2 className="h-4 w-4" />
        {t("settings.data.trash.open")}
        {n > 0 ? ` (${n})` : ""}
      </Button>
    </div>
  );
}
