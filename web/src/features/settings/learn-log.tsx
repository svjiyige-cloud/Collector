// ─── 学习调用记录（2026-10-06 用户需求「每次调用记录都要记下来，输入、
//     输出、耗时等等」）───
// 每轮分类描述学习（/api/cat-learn → glm 家族）记一条：时间、模型、耗时、
// 输入规模（分类/样本数/字符量）、输出（各分类描述全文）。日志长在 settings
// 行 learnLog（FIFO 50，云端跨端同步），由 lib/cat-learn.ts 与描述写回同事务
// 追加。渲染为设置弹窗壳内的三级视图（同归类记录——不叠第二层弹窗）；
// LearnLogList 本体也被分类描述横幅的「查看学习记录」弹窗复用。
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";
import { useEventLog } from "@/lib/event-log";
import type { LearnLogEntry } from "@/lib/cat-learn";
import { CopyButton } from "@/components/card-blocks";

const pad = (n: number) => String(n).padStart(2, "0");
const fmtTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtModel = (id: string) => id.replace(/^z-ai\//, "");

/** 学习记录列表（设置弹窗壳内的三级视图）。 */
export function LearnLogView() {
  const { t } = useT();
  return (
    <div key="learnlog" className="flex min-h-0 flex-1 animate-in fade-in flex-col gap-4">
      <p className="-mt-3 mb-2 text-xs leading-snug text-muted-foreground">
        {t("settings.learnLog.desc")}
      </p>
      <LearnLogList />
    </div>
  );
}

/** 记录列表本体（行可展开看原始过程）——设置三级视图与分类描述横幅的
 *  「查看学习记录」弹窗共用（2026-10-06 用户需求：描述右下加图标按钮，
 *  显示当前描述输出的原始过程）。filterCat 给定时只列参与该分类的轮次，
 *  并默认展开最新一条（「当前描述的原始过程」直达）；按 cats + out 双源
 *  匹配（out 键 = 实际产出描述的分类）。 */
export function LearnLogList({ filterCat }: { filterCat?: string }) {
  const log = useEventLog<LearnLogEntry>("learnLog", 30);
  const rows = [...log].reverse(); // 新的在前
  const filtered = filterCat
    ? rows.filter((e) => e.cats.includes(filterCat) || filterCat in (e.out ?? {}))
    : rows;
  const [open, setOpen] = useState<string | null>(
    filtered[0] ? String(filtered[0].at) : null
  ); // `${at}` 展开键；过滤场景默认展开最新一条
  const { t } = useT();

  return (
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
      {filtered.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {filterCat
            ? t("settings.learnLog.emptyCat")
            : t("settings.learnLog.empty")}
        </p>
      )}
      {filtered.map((e) => {
        const key = String(e.at);
        const expanded = open === key;
        return (
          <div key={key} className="rounded-lg border border-border/60 px-2.5 py-2">
            <button
              type="button"
              onClick={() => setOpen(expanded ? null : key)}
              className="flex w-full items-center gap-2 text-left"
            >
              <span className="shrink-0 font-mono text-[10px] leading-4 text-muted-foreground/70">
                {fmtTime(e.at)}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">
                {t("settings.learnLog.row", { cats: e.cats.length, samples: e.nSamples })}
              </span>
              <span className="shrink-0 text-[11px] leading-4 text-muted-foreground">
                {e.model ? fmtModel(e.model) : t("settings.learnLog.crossCheck")} · <span className="tabular-nums">{(e.ms / 1000).toFixed(1)}s</span>
              </span>
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground/60 transition-transform",
                  expanded && "rotate-180"
                )}
              />
            </button>
            {expanded && (
              <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
                {/* 交叉验证结果（独立信息，不在原始过程里） */}
                {e.check && (
                  <div className="rounded-md bg-muted/40 px-2 py-1.5">
                    <p className="text-[11px] text-muted-foreground">
                      {t("settings.learnLog.check", { n: e.check.n })}{" "}
                      {e.check.mismatch.length === 0 ? (
                        <span className="text-primary">{t("settings.learnLog.allMatch")}</span>
                      ) : (
                        <span>{t("settings.learnLog.mismatch", { n: e.check.mismatch.length })}</span>
                      )}
                    </p>
                    {e.check.mismatch.map((m, i) => (
                      <p key={i} className="mt-0.5 truncate text-[11px] leading-4">
                        {t("settings.learnLog.mismatchRow", {
                          title: m.title,
                          from: m.from,
                          to: m.to,
                          pct: Math.round(m.conf * 100),
                        })}
                      </p>
                    ))}
                  </div>
                )}
                {/* 原始过程（2026-10-06 用户定案：展开只看全部过程——输入/输出
                    摘要与原始上下文重复，删；system/user/raw 三段即全量） */}
                {e.echo?.map((ec) => (
                  <div key={ec.name} className="mt-1.5 space-y-1">
                    {(
                      [
                        ["system", ec.system, false],
                        [t("settings.learnLog.tagInput"), ec.user, true],
                        [t("settings.learnLog.tagRaw"), ec.raw, false],
                      ] as Array<[string, string, boolean]>
                    ).map(([tag, val, structured]) =>
                      val ? (
                        <div key={tag}>
                          <div className="flex items-center justify-between">
                            <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
                              {tag}
                            </p>
                            <CopyButton
                              onCopy={() => void navigator.clipboard?.writeText(val)}
                              className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                              iconClass="size-3"
                            />
                          </div>
                          {structured ? (
                            /* 输入段结构化渲染（2026-10-06 用户需求「格式化
                                明晰」）：## 标题行加重、- 列表缩进、-- 样本
                                分隔线弱化为水平线 */
                            <div className="max-h-40 space-y-px overflow-y-auto rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4">
                              {val.split("\n").map((ln, i) =>
                                ln === "--" ? (
                                  <hr key={i} className="my-1 border-border/70" />
                                ) : ln.startsWith("## ") ? (
                                  <p key={i} className="font-medium text-foreground">
                                    {ln}
                                  </p>
                                ) : ln.startsWith("- ") ? (
                                  <p key={i} className="pl-2 text-muted-foreground/70">
                                    {ln}
                                  </p>
                                ) : (
                                  <p key={i} className="whitespace-pre-wrap text-muted-foreground">
                                    {ln || " "}
                                  </p>
                                )
                              )}
                            </div>
                          ) : (
                            <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
                              {val}
                            </pre>
                          )}
                        </div>
                      ) : null
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
