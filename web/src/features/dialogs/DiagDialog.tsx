// ─── 日志弹层（2026-10-07 通用化：连接/换票/auto-cat/item-ask 等全域事件）+ 一键复制 ───
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { db } from "@/lib/realtime";
import {
  clearDiag,
  dumpDiag,
  formatLogTime,
  levelOf,
  localizedDetail,
  markDiagSeen,
  readDiag,
  subscribeDiag,
} from "@/lib/diag";
import { Button } from "@unified-service/ui/components/button";
import { localTzLabel } from "@/lib/local-time";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";

export function DiagDialog({ pending, onClose }: { pending: number; onClose: () => void }) {
  // 每次打开重读（{diagOpen && <DiagDialog/>} 条件渲染 = 挂载即读最新）
  const [entries, setEntries] = useState(readDiag);
  const { t } = useT();
  // 打开即已读（顶栏/设置入口红点熄灭）；面板打开期间新日志实时追加并保持已读
  //（2026-10-26 collector_1h2vw774）
  useEffect(() => {
    const unsub = subscribeDiag(() => {
      setEntries(readDiag());
      markDiagSeen();
    });
    markDiagSeen();
    return unsub;
  }, []);
  // 列表行 key 稳定化（2026-11-08 collector_8e8c5d38 用户实锤「查看日志的
  // 时候不要太自动滚，影响查看」）：最新在顶 + 实时追加本来靠浏览器滚动
  // 锚定（overflow-anchor，容器上显式声明）就能稳住视口，但旧 key={i} 是
  // 索引 key——新日志 prepend 后所有行 key 平移，React 全量重建 DOM，锚点
  // 失效 = 正在看的历史内容整体跳位（日志刷屏期每秒跳几次没法看）。改为
  // 内容 key：新日志只在头部新增节点、旧行 DOM 复用，锚定接住视口；用户
  // 在顶部（看最新）时 scrollTop=0 天然显示新行。同 (ts,kind) 重复条目按
  // 出现序号区分——新条目 ts 更大不会混入旧组，组内序号跨帧稳定。
  const reversed = useMemo(() => {
    const seen = new Map<string, number>();
    return entries
      .slice()
      .reverse()
      .map((e) => {
        const base = `${e.ts}:${e.kind}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        return { e, k: `${base}#${n}` };
      });
  }, [entries]);
  const copy = async () => {
    const text = dumpDiag(db.pendingMutations(), db.getStatus());
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("settings.diag.copied"));
      onClose(); // 复制成功即关弹窗（2026-10-07 用户需求——复制完留着无意义）
    } catch {
      // WebView clipboard API 不可用时的兜底（execCommand 仍是同步可用路径）
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      toast[ok ? "success" : "error"](
        ok ? t("settings.diag.copied") : t("settings.diag.copyFail")
      );
      if (ok) onClose();
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[80svh] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("settings.diag.title")} <span className="font-mono text-xs font-normal text-muted-foreground">{__BUILD_VER__}</span></DialogTitle>
        </DialogHeader>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.diag.empty")}
          </p>
        ) : (
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-md bg-muted/50 p-3 font-mono text-xs leading-5 [overflow-anchor:auto]">
            {reversed.map(({ e, k }) => (
                <div key={k} className="break-all">
                  <span className="text-muted-foreground">
                    {/* 本地时区口径（2026-10-26 collector_997d6d9a）：各端按自己
                        的时区显示同一事件的钟点；跨天条目带 MM-DD 前缀 */}
                    {formatLogTime(e.ts)}
                  </span>{" "}
                  <span
                    className={
                      levelOf(e) === "error"
                        ? "text-destructive"
                        : levelOf(e) === "warn"
                          ? "text-amber-600 dark:text-amber-400"
                          : ""
                    }
                  >
                    {e.kind}
                  </span>{" "}
                  {/* 读侧翻译：切到英文后，历史中文条目同样显示英文
                      （2026-10-26 collector_1c1286b6） */}
                  <span>{localizedDetail(e.detail)}</span>
                </div>
              ))}
          </div>
        )}
        <div className="mt-5 flex items-center justify-between gap-2">
          {/* 同步计数放状态下一行（2026-10-07 用户需求）：点号分隔挤右侧按钮，
              窄屏会折行——两行堆叠各自独立 */}
          <span className="flex flex-col text-xs text-muted-foreground">
            <span>{t("settings.diag.status", { status: db.getStatus() })}</span>
            <span>{t("settings.diag.pending", { n: pending })}</span>
            {/* 时区口径标注（2026-10-26 collector_997d6d9a）：日志时间跟随
                本设备时区——同一份日志不同用户看到各自的本地钟点 */}
            <span>{t("settings.diag.tz", { tz: localTzLabel() })}</span>
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                clearDiag();
                toast.success(t("settings.diag.cleared"));
                onClose();
              }}
            >
              {t("settings.diag.clear")}
            </Button>
            <Button size="sm" onClick={copy}>
              {t("settings.diag.copy")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
