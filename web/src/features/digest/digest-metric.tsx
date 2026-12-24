// ─── 总结「数据一览」的可视化 + 点击筛选（2026-11-16 collector_fa02d9f8）───
// 从 digest-dialog.tsx 抽出（行数守卫 550）：DigestStatTiles 指标磁贴点击
// 即筛选，DigestMetricList 在磁贴下方就地展开命中条目——不叠第二层弹窗
// （弹窗单显规矩），计数与 digestStats 同源（lib/digest 的 metricHit 单点）。
import { useMemo } from "react";
import { cn } from "@unified-service/ui/lib/utils";
import {
  digestMetricRows,
  type DigestMetric,
  type DigestScope,
  type DigestStats,
} from "@/lib/digest";
import { cardTitle } from "@/lib/cards";
import type { Item } from "@/lib/realtime";
import { useT } from "@/i18n";

export const DIGEST_METRIC_LABEL_KEYS: Record<DigestMetric, string> = {
  created: "digest.md.created",
  agent: "digest.md.agent",
  done: "digest.md.done",
  cat: "digest.md.categorized",
  due: "digest.md.due",
};

/** 数据一览的指标磁贴（替代裸 Markdown 表格：GFM 表格在无样式的 markdown
 *  容器里数字挤成一团，被用户点名「非常难看」——黑白极简风格下改用对齐的
 *  计数磁贴，零值为弱化色）。磁贴是按钮：点一下按该指标筛选条目，再点取消。 */
export function DigestStatTiles({
  stats,
  active,
  onPick,
}: {
  stats: DigestStats;
  active: DigestMetric | null;
  onPick: (m: DigestMetric) => void;
}) {
  const { t } = useT();
  const nOf: Record<DigestMetric, number> = {
    created: stats.created.length,
    agent: stats.agentDone.length,
    done: stats.userDone.length,
    cat: stats.categorized.length,
    due: stats.due.length,
  };
  return (
    <div className="grid grid-cols-5 gap-1.5">
      {(Object.keys(DIGEST_METRIC_LABEL_KEYS) as DigestMetric[]).map((key) => {
        const label = t(DIGEST_METRIC_LABEL_KEYS[key]);
        const n = nOf[key];
        const on = active === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onPick(key)}
            aria-pressed={on}
            aria-label={t("digest.tile.filter", { label })}
            className={cn(
              "flex min-w-0 flex-col items-center gap-0.5 rounded-lg border px-1 py-2 text-center transition-colors",
              on
                ? "border-foreground/25 bg-foreground/[0.06]"
                : "border-border/60 bg-muted/30 hover:bg-muted/60"
            )}
          >
            <span
              className={cn(
                "text-base font-semibold tabular-nums",
                n === 0 && "text-muted-foreground/50"
              )}
            >
              {n}
            </span>
            <span className="text-[11px] leading-tight break-words text-muted-foreground">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 磁贴筛选结果（就地展开）：grid-rows 0fr↔1fr 可插值收拢
 *  （CLAUDE.md「收拢裁剪层必须带呼吸位」——-mx-2 px-2 打在裁剪层本身），
 *  列表自身限高滚动，避免长窗口把弹窗撑爆。 */
export function DigestMetricList({
  items,
  scope,
  metric,
}: {
  items: Item[];
  scope: DigestScope;
  metric: DigestMetric | null;
}) {
  const { t } = useT();
  const rows = useMemo(
    () => (metric ? digestMetricRows(items, scope.start, scope.end, metric) : []),
    [items, scope, metric]
  );
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[240ms] [transition-timing-function:cubic-bezier(0.22,1,0.36,1)]",
        metric ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      )}
      aria-hidden={!metric}
    >
      {/* 裁剪层呼吸位：outset ring / 阴影不被左右裁掉 */}
      <div className="-mx-2 min-h-0 overflow-hidden px-2">
        {metric && (
          <div className="mt-1 mb-1 rounded-lg border border-border/60 bg-card/50">
            <div className="flex items-center gap-1.5 border-b border-border/50 px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {t("digest.tile.listTitle", { label: t(DIGEST_METRIC_LABEL_KEYS[metric]) })}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {rows.length}
              </span>
            </div>
            <div className="thin-sb max-h-64 overflow-y-auto">
              {rows.length === 0 ? (
                <p className="px-2.5 py-3 text-xs text-muted-foreground">{t("digest.tile.empty")}</p>
              ) : (
                <ul className="divide-y divide-border/40">
                  {rows.map(({ it, sub }) => (
                    <li key={it.id} className="flex min-w-0 items-baseline gap-2 px-2.5 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-xs text-foreground/90">
                        {cardTitle(it).trim() || t("digest.tile.untitled")}
                      </span>
                      {sub && (
                        <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">
                          {sub}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
