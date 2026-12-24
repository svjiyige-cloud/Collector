// ─── 最近删除（2026-10-06 误删事故后的系统恢复方案）───
// 回收站视图（设置弹窗壳内三级视图）：所有 UI 删除都会先把完整条目存进
// 本地回收站（30 天 / 200 条 FIFO，lib/trash.ts）——这里按时间倒序列出，
// 可单条恢复（原 id/字段 upsert）或彻底遗忘。⚠️ 只覆盖本端的删除操作
//（删除发生在哪台设备，哪台能恢复）。
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FolderClosed, RotateCcw, Trash2 } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import { listTrash, restoreTrashItem, dropTrashItem, clearTrash } from "@/lib/trash";
import { cardTitle } from "@/lib/cards";
import { lastSeg } from "@/lib/cats";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";

const pad = (n: number) => String(n).padStart(2, "0");
const fmtTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function TrashView() {
  // 本地 localStorage 即时读写（无 live query——回收站是本端数据）
  const [nonce, setNonce] = useState(0);
  const rows = useMemo(() => listTrash(), [nonce]);
  const { t } = useT();

  const restore = (id: string) => {
    const it = restoreTrashItem(id);
    if (it) toast.success(t("settings.trash.restored"), { duration: 2500 });
    setNonce((n) => n + 1);
  };

  return (
    <div key="trash" className="flex min-h-0 flex-1 animate-in fade-in flex-col gap-4">
      <p className="-mt-3 mb-2 text-xs leading-snug text-muted-foreground">
        {t("settings.trash.desc")}
      </p>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {rows.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("settings.trash.empty")}
          </p>
        )}
        {rows.map(({ item, at }) => (
          <div
            key={item.id}
            className="flex items-center gap-2 rounded-lg border border-border/60 px-2.5 py-2"
          >
            <span className="shrink-0 font-mono text-[10px] leading-4 text-muted-foreground/70">
              {fmtTime(at)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">{cardTitle(item).trim() || t("settings.trash.untitled")}</p>
              {item.category ? (
                <p className="mt-0.5 flex items-center gap-1 text-[11px] leading-4 text-muted-foreground">
                  <FolderClosed className="size-3 shrink-0" />
                  <span className="truncate">
                    {t("settings.trash.origin", { cat: lastSeg(item.category) })}
                  </span>
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => restore(item.id)}
              className="h-7 shrink-0 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3" />
              {t("settings.trash.restore")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t("settings.trash.drop")}
              onClick={() => {
                dropTrashItem(item.id);
                setNonce((n) => n + 1);
              }}
              className="h-7 shrink-0 rounded-md px-2 text-xs text-muted-foreground/60 hover:text-destructive"
            >
              <Trash2 className="size-3" />
            </Button>
          </div>
        ))}
      </div>
      {rows.length > 1 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="mt-1 w-fit self-end text-xs text-muted-foreground/60 hover:text-destructive"
          onClick={async () => {
            const ok = await confirmDialog({
              title: t("settings.trash.clearTitle", { n: rows.length }),
              description: t("settings.trash.clearDesc"),
              confirmText: t("settings.trash.clear"),
              destructive: true,
            });
            if (!ok) return;
            clearTrash();
            setNonce((n) => n + 1);
          }}
        >
          {t("settings.trash.clearBtn")}
        </Button>
      )}
    </div>
  );
}
