// ─── 变更记录（2026-10-13「拍摄条目被洗回收集箱 + settings 31 行静默丢失」
// 事故整改的查看入口）───
// 数据源 = settings 行 auditLog（MCP 写工具的意图审计：谁/by、哪个工具、
// 改了哪些条目哪些字段、写前旧值——FIFO 500 / 云端 7 天滚动）。服务端
// DataDO 的 _audit 表（所有端所有写的完整痕迹）走 MCP audit_log 工具查，
// 本视图覆盖日常「agent 干了什么」的快速回看。
// 渲染为设置弹窗壳内的**视图**（单显规矩——壳内替换不叠弹层）。
import { useMemo, useState } from "react";
import { useEventLog } from "@/lib/event-log";
import { useT } from "@/i18n";
import { ChevronDown } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";

interface AuditEntry {
  at: number;
  by: string;
  tool?: string;
  note?: string;
  ops?: { op: string; id?: string; entity?: string; data?: Record<string, unknown> }[];
  from?: Record<string, { category?: unknown; resolved?: unknown; archived?: unknown }>;
}

const pad = (n: number) => String(n).padStart(2, "0");
const fmtTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/** 行摘要：工具/来源 + 条目数 + 关键字段变化（category 旧→新 最常溯源） */
function entrySummary(e: AuditEntry, t: (k: string, p?: Record<string, unknown>) => string): string {
  const parts: string[] = [];
  const n = e.ops?.length ?? 0;
  if (e.tool) parts.push(e.tool);
  if (n > 0) parts.push(t("settings.audit.rows", { n }));
  // 首个 op 的字段与 category 变化（最常见溯源目标一眼可见）
  const first = e.ops?.[0];
  if (first?.data) {
    const fields = Object.keys(first.data).filter((k) => k !== "metadata");
    if (fields.length > 0) parts.push(fields.join("/"));
    const catFrom = e.from?.[first.id ?? ""]?.category;
    if ("category" in first.data)
      parts.push(
        t("settings.audit.category", {
          from: catFrom == null ? t("settings.audit.none") : String(catFrom),
          to: first.data.category == null ? t("settings.audit.none") : String(first.data.category),
        })
      );
  }
  if (e.note) parts.push(e.note);
  return parts.join(" · ") || t("settings.audit.none");
}

export function AuditLogView() {
  const log = useEventLog<AuditEntry>("auditLog", 100);
  const [openAt, setOpenAt] = useState<number | null>(null);
  const { t } = useT();
  const rows = useMemo(
    () => (Array.isArray(log) ? [...log].reverse() : []), // 新在前（写入是 append）
    [log]
  );

  if (rows.length === 0)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <p className="text-fg/50 text-sm">
          {t("settings.audit.empty")}
        </p>
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <p className="text-fg/50 text-sm">
        {t("settings.audit.desc", { n: rows.length })}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-2">
          {rows.map((e, i) => {
            const open = openAt === e.at;
            return (
              <div key={`${e.at}-${i}`} className="bg-fg/[0.03] rounded-2xl border border-transparent px-4 py-3">
                <button
                  className="flex w-full items-center gap-3 text-left"
                  onClick={() => setOpenAt(open ? null : e.at)}
                >
                  <span className="text-fg/50 shrink-0 font-mono text-xs tabular-nums">
                    {fmtTime(e.at)}
                  </span>
                  <span className="bg-primary/10 text-primary shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px]">
                    {e.by}
                  </span>
                  <span className="text-fg/70 min-w-0 flex-1 truncate text-sm">
                    {entrySummary(e, t)}
                  </span>
                  <ChevronDown
                    className={cn("text-fg/40 size-4 shrink-0 transition-transform", open && "rotate-180")}
                  />
                </button>
                {open && (
                  <pre className="bg-fg/[0.04] text-fg/70 mt-3 max-h-64 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
                    {JSON.stringify(e, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
