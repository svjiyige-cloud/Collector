// ─── 自动归类记录（2026-10-06 用户需求「留下归类记录，随时查看」）───
// 记录长在条目 metadata.autoCat 上（云端跨端持久——判断发生在哪台设备，
// 任何端都能查）：每行 = 一次判断——归入了哪个分类 / 留收集箱 + 置信度。
// 打开期间 live query 订阅最近条目，新判断实时出现；归入且未被手动改过的
// 行可一键撤销回收集箱（撤销同时清记录）。
// 行可点开看详情（2026-10-06 用户需求「允许我点开查看详情」——判断详情/
// 当前状态/内容预览；同日移动端显示修复：meta 信息不再与标题挤一行被截断）。
// ⚠️ 渲染为设置弹窗壳内的**视图**（不是独立 Dialog）——2026-10-06 用户
// 定规矩「每次最多看到一个弹窗」：壳内替换内容，不叠第二层。
import { useState } from "react";
import { db, type Item } from "@/lib/realtime";
import { cardTitle } from "@/lib/cards";
import { lastSeg } from "@/lib/cats";
import { forceLearnDesc, learnOnFixEnabled } from "@/lib/cat-learn";
import { useSetting } from "@/lib/settings";
import { useT } from "@/i18n";
import { toast } from "sonner";
import { ArrowRight, Check, ChevronDown, Inbox, Undo2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { Button } from "@unified-service/ui/components/button";
import { confirmClearAsk } from "@/features/items/actions";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";

/** metadata.autoCat 的形状（lib/auto-category.ts 写入）。 */
interface AutoCatMark {
  cat: string | null;
  conf: number;
  at: number;
  /** 模型处理耗时 ms（2026-10-06 用户要求「每次调用记录」带耗时；早期记录无）。 */
  ms?: number;
  /** 待审查（2026-10-07 pending 审查制：高置信建议待用户确认/忽略）。 */
  pending?: boolean;
}

function asMark(v: unknown): AutoCatMark | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  return typeof m.at === "number" && typeof m.conf === "number"
    ? (v as unknown as AutoCatMark)
    : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const fmtTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 记录列表（设置弹窗壳内的三级视图；标题/返回按钮由 SettingsEntry 提供）。 */
export function AutoCatLogView() {
  // 挂载即 live query、卸载即断：最近 500 条里筛带记录的
  const { data } = db.useQuery({
    items: { $: { order: { field: "createdAt", dir: "desc" }, limit: 500 } },
  } as const);
  const rows = ((data as Record<string, Item[]> | null)?.items ?? [])
    .map((it) => ({ it, mark: asMark((it.metadata as Record<string, unknown> | undefined)?.autoCat) }))
    .filter((r): r is { it: Item; mark: AutoCatMark } => r.mark !== null)
    .sort((a, b) => b.mark.at - a.mark.at);
  const [open, setOpen] = useState<string | null>(null);
  // 即时归类（2026-10-06 用户需求「没分类的话要能即时给予分类」）：留箱
  // 条目在详情里直接点 chip 归入。路径字典序展平（前缀排序 = 父类后紧跟
  // 子类，天然树序；buildCatTree 会按计数剪空分类，选择目标不适用）
  const [categories] = useSetting<string[]>("categories", []);
  // 阈值随设置走（2026-10-07 用户报「调成 90% 记录还显示 85%」）——留箱
  // 文案与置信度高亮线不再硬编码 0.85；历史记录按当前阈值近似展示
  const [threshold] = useSetting<number>("autoCatThreshold", 0.85);
  const thresholdPct = Math.round(threshold * 100);
  const { t } = useT();
  const catChips = [...new Set(categories)]
    .sort()
    .map((p) => ({ path: p, depth: p.split("/").length - 1 }));

  /** 撤销：条目回收集箱 + 清记录（metadata 去 autoCat 键，其他键保留）。
   *  带 AI 问答记录时同归类浮窗——先问要不要彻底清除（2026-10-07）。 */
  const undo = async (it: Item) => {
    const clear = await confirmClearAsk([it]);
    const meta = { ...(it.metadata ?? {}) } as Record<string, unknown>;
    delete meta.autoCat;
    delete meta.catOrigin;
    if (clear) delete meta.ask;
    db.transact(db.tx.items[it.id].update({ category: null, metadata: meta }));
    toast.success(t("settings.catLog.undone"), { duration: 2500 });
  };

  /** 即时归入（与归类浮窗同款写法：catOrigin manual + autoCat 判断档保留——
   *  留箱后补充归类 = cat-learn 的「补充样本」语料；pending 同清——手动
   *  归类即结束审查，2026-10-07 用户需求）。纠正即学（同日用户需求「拒绝
   *  后立即纠正描述」）：留箱被补充 = AI 漏判，立即 force 重学该分类。 */
  const assignCat = (it: Item, path: string) => {
    const meta = { ...(it.metadata ?? {}) } as Record<string, unknown>;
    const mark = meta.autoCat as Record<string, unknown> | undefined;
    if (mark && mark.pending === true) {
      const rest = { ...mark };
      delete rest.pending;
      meta.autoCat = rest;
    }
    db.transact(
      db.tx.items[it.id].update({
        category: path,
        metadata: { ...meta, catOrigin: { src: "manual", at: Date.now() } },
        // 归类 = 收纳，同步解除归档（2026-10-08——与归类浮窗/acceptAutoCat
        // 同口径，归入路径不留暂存态）
        ...(it.archived ? { archived: false } : {}),
      })
    );
    toast.success(t("settings.catLog.assigned", { cat: lastSeg(path) }), { duration: 2500 });
    if (learnOnFixEnabled()) void forceLearnDesc(path);
  };

  /** 移出到收集箱（2026-10-06 用户需求「已经归类的可以移出到收件箱」）：
   *  与归类浮窗「取消归类」同款——category null + 删 catOrigin，autoCat
   *  判断档保留（与撤销的区别：撤销否认判断清档，移出只回箱留历史）。 */
  const unassign = (it: Item) => {
    const meta = { ...(it.metadata ?? {}) } as Record<string, unknown>;
    delete meta.catOrigin;
    db.transact(db.tx.items[it.id].update({ category: null, metadata: meta }));
    toast.success(t("settings.catLog.moved"), { duration: 2500 });
  };

  // 批量删除记录（2026-10-07 用户需求）：多选 → 单事务清各条目的 autoCat
  // 键（metadata 其他键保留；条目本身不动）
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const shownIds = new Set(rows.slice(0, 100).map((r) => r.it.id)); // 全选基准（与渲染切片同口径）
  const toggleSel = (id: string) =>
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const deleteSelected = async () => {
    const targets = rows.filter((r) => sel.has(r.it.id));
    if (targets.length === 0) return;
    if (
      !(await confirmDialog({
        title: t("settings.catLog.delTitle", { n: targets.length }),
        description: t("settings.catLog.delDesc"),
        confirmText: t("settings.catLog.del"),
        destructive: true,
      }))
    )
      return;
    db.transact(
      targets.map((r) => {
        const meta = { ...(r.it.metadata ?? {}) } as Record<string, unknown>;
        delete meta.autoCat;
        return db.tx.items[r.it.id].update({ metadata: meta });
      })
    );
    toast.success(t("settings.catLog.delOk", { n: targets.length }));
    setSel(new Set());
    setSelecting(false);
  };

  return (
    <div key="catlog" className="flex min-h-0 flex-1 animate-in fade-in flex-col gap-4">
      <p className="-mt-3 text-xs leading-snug text-muted-foreground">
        {t("settings.catLog.desc", {
          hint: selecting ? t("settings.catLog.hintSelect") : t("settings.catLog.hintOpen"),
        })}
      </p>
      {/* 工具条（2026-10-07 用户定稿：独立一行不挤说明；全选删除；选择态
          做成一体化容器条——取消 | 居中计数 | 全选 + 删除，不再裸排散件） */}
      {selecting ? (
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => {
              setSelecting(false);
              setSel(new Set());
            }}
            className="shrink-0 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("settings.catLog.cancel")}
          </button>
          <span className="min-w-0 flex-1 text-center text-xs tabular-nums text-muted-foreground">
            {t("settings.catLog.count", { n: sel.size, total: shownIds.size })}
          </span>          <button
            type="button"
            onClick={() =>
              setSel((prev) =>
                prev.size === shownIds.size ? new Set() : new Set(shownIds)
              )
            }
            className="shrink-0 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {sel.size === shownIds.size && shownIds.size > 0
              ? t("settings.catLog.selectNone")
              : t("settings.catLog.selectAll")}
          </button>
          <Button
            variant="destructive"
            size="sm"
            className="h-7 shrink-0 rounded-lg px-2.5 text-xs"
            disabled={sel.size === 0}
            onClick={() => void deleteSelected()}
          >
            {t("settings.catLog.deleteSelected")}
          </Button>
        </div>
      ) : (
        rows.length > 0 && (
          <button
            type="button"
            onClick={() => setSelecting(true)}
            className="shrink-0 self-start rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("settings.catLog.batchDelete")}
          </button>
        )
      )}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {rows.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("settings.catLog.empty")}
          </p>        )}
        {rows.slice(0, 100).map(({ it, mark }) => {
          const cur = it.category ?? null;
          const on = sel.has(it.id);
          const applied = mark.cat !== null && cur === mark.cat;
          const changedLater = cur !== mark.cat; // 后来被手动归到别处 / 撤回了
          const meta = it.metadata as
            | { catOrigin?: { src?: unknown; at?: unknown } }
            | null
            | undefined;
          const manualAt =
            meta && typeof meta.catOrigin?.at === "number" ? meta.catOrigin.at : null;
          /** 手动纠正（AI 判此处、用户改到别处）——最高价值学习语料（cat-learn
           *  的 fixedFrom 采样，2026-10-06 用户定案「相当于指导学习」）。 */
          const corrected = changedLater && mark.cat !== null && cur !== null;
          const expanded = open === it.id;
          const confPct = Math.round(mark.conf * 100);
          return (
            <div key={it.id} className="rounded-lg border border-border/60 px-2.5 py-2">
              <button
                type="button"
                onClick={() => (selecting ? toggleSel(it.id) : setOpen(expanded ? null : it.id))}
                className="flex w-full items-center gap-2 text-left"
              >
                {selecting && (
                  <span
                    className={cn(
                      "flex size-4 shrink-0 items-center justify-center rounded-[0.3rem] border",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-foreground/25"
                    )}
                  >
                    {on && <Check className="size-3" />}
                  </span>
                )}
                <span className="shrink-0 font-mono text-[10px] leading-4 text-muted-foreground/70">
                  {fmtTime(mark.at)}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {cardTitle(it).trim() || t("settings.catLog.untitled")}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[11px] leading-4 text-muted-foreground">
                  {mark.cat ? (
                    <>
                      <ArrowRight className="size-3 shrink-0 text-primary" />
                      <span className="max-w-24 truncate">{lastSeg(mark.cat)}</span>
                      {/* 2026-10-07 pending 审查制：高置信不再直接归入——待用户
                          在收集箱卡片上确认/忽略 */}
                      {mark.pending && <span className="text-primary">{t("settings.catLog.pending")}</span>}
                    </>
                  ) : (
                    <>
                      <Inbox className="size-3 shrink-0" />
                      {t("settings.catLog.inbox")}
                    </>
                  )}
                  {corrected && <span className="text-primary">{t("settings.catLog.corrected")}</span>}
                </span>
                <ChevronDown
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground/60 transition-transform",
                    expanded && "rotate-180"
                  )}
                />
              </button>
              {expanded && (
                <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2 text-[11px] leading-4 text-muted-foreground">
                  <p>
                    {t("settings.catLog.judged")}
                    {mark.cat ? (
                      <>
                        {t("settings.catLog.judgedCat", { cat: lastSeg(mark.cat) })} ·{" "}
                        <span className={cn("tabular-nums", confPct >= thresholdPct && "text-primary")}>
                          {confPct}%
                        </span>
                      </>
                    ) : (
                      t("settings.catLog.judgedInbox", { pct: thresholdPct })
                    )}
                    {mark.ms ? (
                      <span className="tabular-nums opacity-70"> · {(mark.ms / 1000).toFixed(1)}s</span>
                    ) : null}
                  </p>
                  <p>
                    {t("settings.catLog.status")}
                    {applied
                      ? t("settings.catLog.applied")
                      : corrected
                        ? t("settings.catLog.correctedTo", {
                            cat: lastSeg(cur!),
                            at: manualAt ? ` (${fmtTime(manualAt)})` : "",
                          })
                        : cur === null
                          ? mark.cat
                            ? t("settings.catLog.backToInbox")
                            : t("settings.catLog.stillInbox")
                          : t("settings.catLog.nowIn", { cat: lastSeg(cur) })}
                  </p>
                  {/* 即时归类：条目还无分类时点 chip 直接归入（补充样本语料） */}
                  {cur === null && catChips.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {catChips.map((c) => (
                        <button
                          key={c.path}
                          type="button"
                          onClick={() => assignCat(it, c.path)}
                          style={{ marginLeft: c.depth * 8 }}
                          className="rounded-full border border-input px-2 py-0.5 text-[11px] leading-4 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          {lastSeg(c.path)}
                        </button>
                      ))}
                    </div>
                  )}
                  {/* 内容预览：截断不滚动（弹窗滚动条只留最外层一个） */}
                  <p className="line-clamp-4 whitespace-pre-wrap break-all rounded-md bg-muted/40 px-2 py-1.5 text-foreground/80">
                    {`${it.body ?? ""}`.trim() || cardTitle(it).trim() || t("settings.catLog.noContent")}
                  </p>
                  {applied ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => undo(it)}
                      className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Undo2 className="size-3" />
                      {t("settings.catLog.undo")}
                    </Button>
                  ) : cur !== null ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => unassign(it)}
                      className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Undo2 className="size-3" />
                      {t("settings.catLog.unassign")}
                    </Button>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
