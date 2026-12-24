// ─── 日/周/月总结：全屏弹窗 + 起床触发（2026-10-28 路由派发需求）───
// 逻辑单点在 lib/digest.ts（窗口数学/统计/prompt/行存取）；本文件是展示与
// 触发接线：
// - **DigestHost** 常驻 Main（同 NoticeCenterHost 模式）：持有 digest 行订阅
//   与弹窗开态，外部经 openDigest(scope) 打开（触发 hook 与将来回看入口）；
// - **触发**（useDigestTrigger，挂 Main——quick/overlay 不挂，同 useReminders）：
//   06:00 后水位到期即弹（月 > 周 > 日），弹过当天不再弹（本地标记）；
// - **展示**：全屏 Dialog + md 分区可折叠（DigestDoc，设置回看视图共用）；
//   首开无 AI md 先展示统计版骨架（生成中不阻塞读），AI 到位替换；离线/
//   失败保持统计版 + 重试。已读水位端级（collector_41dfea01「先打开谁谁就
//   先弹」）之上，**任何方式关闭 = 自动关云端开关 digestAuto**（2026-11-14
//   用户定案「不管我用什么方式关掉，只要关掉就别给我弹了」——日报每天
//   新窗口 + 水位端级，「当天不弹」挡不住每天每端各弹一次）：跨端压制，
//   想恢复每日弹出去设置打开。
// 弹层纪律同通知中心：单层不叠（触发时有弹层开着先让位，下轮再试）、
// guardDialogLeak 切 portal 冒泡、swallowGhostClick 吞幽灵点击、
// disablePointerDismissal 防拖选误关。
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { db, type Item } from "@/lib/realtime";
import {
  digestRangeLabel,
  digestStats,
  dueDigest,
  generateDigest,
  markDigestPrompted,
  parseDigestRows,
  pruneDigestRows,
  readDigestSeen,
  saveDigestRow,
  statsEmpty,
  statsMarkdown,
  wasDigestPrompted,
  writeDigestSeen,
  type DigestMetric,
  type DigestRowValue,
  type DigestScope,
  type DigestStats,
} from "@/lib/digest";
import { useMdLinkGuard } from "@/components/md-link-guard";
import { guardDialogLeak } from "@/lib/ui-events";
import { swallowGhostClick } from "@/components/voice-fix-badge";
import { registerFabViewer } from "@/lib/fab-viewer";
import { logDiag } from "@/lib/diag";
import { useSetting } from "@/lib/settings";
import { telemetryPrefixRangeQuery } from "@/lib/setting-keys";
import { settingRowId } from "@/lib/setting-scope";
import { useT } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";

// react-markdown 走 lazy 独立 chunk（ai-note-block 同款；fallback 纯文本）
const Markdown = lazy(() =>
  import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

import { cleanDataBody, isPlaceholderSection, splitSections } from "./digest-sections";
import { DigestMetricList, DigestStatTiles } from "./digest-metric";

/** 来源分布条形图（数据区可视化第二件，collector_6f7187d0「来源这里也可
 *  视化」——替代「来源：xxx 3 · yyy 2」文本行；计数从 stats.created 聚合
 *  （订阅全集恒准确，与磁贴同源），按量降序、最长条满宽、单条最低 8% 保
 *  可见）。
 *  Agent 来源不再分事件（2026-11-02 collector_d56e01dd 用户需求「Agent
 *  记录的全部汇总到一起，不要再分具体是什么事件」）：各 agent 自报名
 *  （agent:unified-collector / agent:cchive-session 这类）对用户就是碎粒度
 *  事件名，聚合为一行「Agent」；人写渠道（quick-pc/quick-droid…）保留区分。 */
function DigestSourceBars({ stats }: { stats: DigestStats }) {
  const { t } = useT();
  const counts = new Map<string, number>();
  for (const c of stats.created) {
    const key = c.agent ? "Agent" : (c.src || "—");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return null;
  const max = entries[0]![1];
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] text-muted-foreground">{t("digest.md.src")}</span>
      {entries.map(([src, n]) => (
        <div key={src} className="flex min-w-0 items-center gap-2">
          <span className="w-20 shrink-0 truncate text-[11px] text-muted-foreground">{src}</span>
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-foreground/55"
              style={{ width: `${Math.max((n / max) * 100, 8)}%` }}
            />
          </div>
          <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{n}</span>
        </div>
      ))}
    </div>
  );
}

/** 总结正文：分区可折叠（默认展开首区、其余折叠；手风琴单开）。
 *  stats 有值时「数据一览」不再渲染 AI 的 Markdown 表格，改用指标磁贴 +
 *  来源分布条（计数取自订阅全集、恒准确；表格与来源/日期文本行只作生成
 *  底稿被摘掉——collector_6f7187d0：日期头部已有，来源走条形可视化）。 */
export function DigestDoc({
  md,
  className,
  stats,
  items,
  scope,
}: {
  md: string;
  className?: string;
  stats?: DigestStats;
  /** 磁贴点击筛选的数据源（digest 弹窗传入；缺省时磁贴只展示计数）。 */
  items?: Item[];
  scope?: DigestScope;
}) {
  const { t } = useT();
  const dataTitle = t("digest.md.data");
  // 空分区过滤（collector_4075362a / collector_a0cf2455）：占位区整块不渲染；
  // 数据区例外——磁贴永远有内容（AI 那版正文可能只有一张空表）。
  const secsRaw = useMemo(
    () =>
      splitSections(md).filter(
        (s) => !isPlaceholderSection(s) || (!!stats && s.title === dataTitle)
      ),
    [md, stats, dataTitle]
  );
  // 数据一览置顶（2026-11-23 collector_84af66db「优先显示数据一览，其他的
  // 一会儿再看」）：展示层重排对存量总结也生效（AI 正文的段落顺序随
  // digestPrompt 同步改，新生成的天然有序；这里兜住历史已生成的）。
  // firstTitled 随之 = 数据区 → 默认展开的就是数字，其余折叠「一会儿再看」。
  const secs = useMemo(() => {
    const isData = (s: { title?: string | null }) => !!stats && s.title === dataTitle;
    return [...secsRaw.filter(isData), ...secsRaw.filter((s) => !isData(s))];
  }, [secsRaw, stats, dataTitle]);
  const mdLink = useMdLinkGuard();
  const firstTitled = useMemo(() => secs.findIndex((s) => s.title), [secs]);
  const [openIdx, setOpenIdx] = useState(-1);
  // 磁贴筛选的当前指标（再点同一块取消；换窗口 = 组件重挂，自然复位）
  const [metric, setMetric] = useState<DigestMetric | null>(null);
  useEffect(() => {
    setOpenIdx(firstTitled);
  }, [firstTitled]);
  // 切 scope 时清筛选（DigestInner 用 key 重挂兜底；这里防外部直接换 props）
  const scopeId = scope?.id;
  useEffect(() => {
    setMetric(null);
  }, [scopeId]);
  if (secs.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      {secs.map((s, i) => {
        const mdLinkProps = { onClick: mdLink };
        if (!s.title) {
          return (
            <div key={i} {...mdLinkProps}>
              <Suspense
                fallback={
                  <p className="text-sm whitespace-pre-wrap text-foreground/90">{s.body.trim()}</p>
                }
              >
                <Markdown className="text-foreground/90">{s.body.trim()}</Markdown>
              </Suspense>
            </div>
          );
        }
        // 数据一览：磁贴 + 来源分布条 + 摘掉表格/来源/日期行后的剩余正文
        const isData = !!stats && s.title === dataTitle;
        const body = isData ? cleanDataBody(s.body, t("digest.md.src")) : s.body.trim();
        return (
          <div key={i} className="rounded-xl border border-border/60 bg-card/40">
            <button
              type="button"
              onClick={() => setOpenIdx(openIdx === i ? -1 : i)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left outline-hidden transition-colors hover:bg-muted/40"
              aria-expanded={openIdx === i}
            >
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform",
                  openIdx !== i && "-rotate-90"
                )}
              />
              <span className="min-w-0 flex-1 text-sm font-medium">{s.title}</span>
            </button>
            {openIdx === i && (
              <div {...mdLinkProps} className="px-3 pb-3">
                {isData && stats && (
                  <div className={cn("flex flex-col gap-2.5", body && "mb-2.5")}>
                    <DigestStatTiles
                      stats={stats}
                      active={metric}
                      onPick={(m) => setMetric((cur) => (cur === m ? null : m))}
                    />
                    {items && scope && (
                      <DigestMetricList items={items} scope={scope} metric={metric} />
                    )}
                    <DigestSourceBars stats={stats} />
                  </div>
                )}
                {body && (
                  <Suspense
                    fallback={
                      <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground/90">
                        {body}
                      </p>
                    }
                  >
                    <Markdown className="text-foreground/90">{body}</Markdown>
                  </Suspense>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// 外部打开通道（触发 hook 用；DigestHost 常驻 Main 注册先于触发检查）
let openDigestExternal: ((s: DigestScope) => void) | null = null;
/** 弹层是否开着（触发 hook 的单显让位判据之一）。 */
let digestOpen = false;
export function openDigest(scope: DigestScope): void {
  digestOpen = true;
  openDigestExternal?.(scope);
}

/** 弹窗本体（DigestHost 内部）。items = 订阅全集；rows = digest 行缓存。 */
function DigestInner({
  scope,
  items,
  rows,
  onAck,
}: {
  scope: DigestScope;
  items: Item[];
  rows: Map<string, DigestRowValue>;
  onAck: () => void;
}) {
  const { t, locale } = useT();
  const stats = useMemo(() => digestStats(items, scope.start, scope.end), [items, scope]);
  const stored = rows.get(scope.id);
  const [local, setLocal] = useState<{ md: string; model?: string } | null>(null);
  const [gen, setGen] = useState<"idle" | "running" | "failed">("idle");
  const md = local?.md ?? stored?.md ?? "";
  const hasMd = md.trim().length > 0;
  // 空窗（无活动且无存档）：不生成、只提示——触发 hook 本就不会为空窗弹，
  // 这里兜设置回看等直开路径
  const empty = !hasMd && statsEmpty(stats);
  const run = useCallback(async () => {
    if (statsEmpty(stats) && !stored?.md) return; // 空窗不烧 AI
    setGen("running");
    setLocal(null);
    try {
      const r = await generateDigest(scope, items, rows, locale);
      setLocal({ md: r.md, model: r.model });
      saveDigestRow(scope, r.md, r.model, stats);
      setGen("idle");
    } catch (e) {
      // 失败原因进运行日志（collector_dc716b62「总是失败」排查时无任何线索
      // 可看——裸 catch 吞错）；统计版照旧兜底可重试
      logDiag("digest", `生成失败（${scope.id}）：${String((e as Error)?.message || e).slice(0, 160)}`, "warn");
      setGen("failed");
    }
  }, [scope, items, rows, locale, stats, stored]);
  // 首开自动生成一次（有 md 直接读档不生成）
  useEffect(() => {
    if (!hasMd && gen === "idle") void run();
    // 仅随 scope 变化触发（gen 状态流转不重入）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope.id]);

  if (empty) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-center">
        <p className="text-sm text-muted-foreground">{t("digest.empty")}</p>
      </div>
    );
  }
  return (
    <>
      <div className="thin-sb -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {/* AI md 到位前先展示统计版（生成期间不阻塞读；到位后无缝替换） */}
        <DigestDoc
          md={hasMd ? md : statsMarkdown(stats, scope.kind, locale)}
          stats={stats}
          items={items}
          scope={scope}
        />
      </div>
      <div className="mt-5 flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {gen === "running" && (
            <>
              <Loader2 className="size-3.5 shrink-0 animate-spin" />
              {t("digest.generating")}
            </>
          )}
          {gen === "failed" && (
            <span className="truncate text-amber-600 dark:text-amber-400">{t("digest.genFail")}</span>
          )}
          {gen === "idle" && !hasMd && <span className="truncate">{t("digest.statsOnly")}</span>}
          {gen === "idle" && hasMd && local?.model && (
            <span className="truncate opacity-70">{local.model}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void run()}
            disabled={gen === "running"}
            className="outline-hidden flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn("size-3.5", gen === "running" && "animate-spin")} />
            {t("digest.regenerate")}
          </button>
          <button
            type="button"
            onClick={onAck}
            className="outline-hidden rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground transition-opacity hover:opacity-90"
          >
            {t("digest.ack")}
          </button>
        </div>
      </div>
    </>
  );
}

/** 常驻 Main 的总结弹窗宿主：digest 行订阅 + 90 天滚动清理 + 开态持有。
 *  订阅 = digest 前缀范围（2026-12-05 collector_69cca5ac：不再全表订
 *  settings——digest 行单行 40-77KB、全表 1.14MB 会毒化常驻管道拖慢已读
 *  水位同步；范围订阅 delta-eligible，新增/删除 digest 行增量直达）。 */
export function DigestHost({ items }: { items: Item[] }) {
  const { t, locale } = useT();
  const q = useMemo(() => telemetryPrefixRangeQuery(settingRowId("digest:")), []);
  const { data } = db.useQuery(q);
  const rows = useMemo(() => parseDigestRows(data), [data]);
  const [, setDigestAuto] = useSetting<boolean>("digestAuto", true);
  const [scope, setScope] = useState<DigestScope | null>(null);
  // 查看类弹窗 FAB 提层注册（fab-viewer，collector_a68efd75）：总结是阅读
  // 场景，边看边记同 AI 备注/通知。float 形态（2026-10-28 collector_4075362a
  // 用户定案「月报 fab 放屏幕右侧居中、隐入一部分，像 AI 解答弹窗那边的
  // fab 一样」）：FAB 右缘中点沉入、点 FAB 不关弹窗 sheet 叠上。scope 换值
  // 不重注册（开闭门控）
  useEffect(() => {
    if (!scope) return;
    // FAB 收起也是「关闭」——同走 close（关开关跨端压制，2026-11-14）
    return registerFabViewer("digest", () => closeRef.current(), true);
  }, [scope != null]);
  // 已看水位端级化（collector_41dfea01）：「知道了」只推进本端，云端行退役
  // useSetting import 随之退役（本组件已无其他 settings 偏好）
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // 滚动清理（幂等：删掉的行下轮 rows 不再含）
  useEffect(() => {
    pruneDigestRows(rows);
  }, [rows]);
  // 外部打开通道注册（每渲染重注册保闭包常新；卸载清空）
  useEffect(() => {
    openDigestExternal = (s) => setScope(s);
    return () => {
      openDigestExternal = null;
    };
  });
  const close = () => {
    digestOpen = false;
    setScope(null);
    // 任何方式关闭 = 不再自动弹（2026-11-14 用户定案「不管我用什么方式关掉，
    // 只要关掉就别给我弹了」，升级 2026-11-07 collector_66a41b28 的「当天不
    // 弹」）：关云端开关 digestAuto **跨端压制**——日报每天新窗口、水位端级，
    // 当天不弹挡不住「每天每端各弹一次」的连环骚扰；关闭这个动作本身就是
    // 「看过了别再烦我」的表达。恢复走设置开关；回看入口设置首页/顶栏菜单
    // 随时可看。水位照推（重开开关后今天已看过的不补弹）。
    setDigestAuto(false);
    writeDigestSeen(Date.now());
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  if (!scope) return null;
  const sp = scope;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) {
          swallowGhostClick();
          close();
        }
      }}
      // 禁外点关闭：阅读场景防误触（关闭走 ✕ / Esc / 知道了）
      disablePointerDismissal
    >
      <DialogContent
        // 全屏：移动端整屏、桌面近全屏（max-w-2xl / 88dvh）。edge-to-edge 下
        // 100dvh 顶/底边 = 屏幕物理边，内容与 ✕ 都要给状态栏/手势条让位
        //（quick-sheet 全屏模式同款 safe-area 让位，2026-10-28 collector_50ad4431
        // 用户实锤「文字溢出到状态栏」）
        className="flex h-[100dvh] max-h-none w-full max-w-2xl flex-col gap-3 p-4 max-sm:rounded-none max-sm:border-0 max-sm:pt-[calc(1rem+env(safe-area-inset-top))] max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] max-sm:[&_[data-slot=dialog-close]]:top-[calc(1rem+env(safe-area-inset-top))] sm:h-[88dvh] sm:p-6"
        {...guardDialogLeak}
      >
        <DialogHeader className="pb-0">
          <DialogTitle className="flex items-center gap-1.5 text-base">
            <Sparkles className="size-4 shrink-0 text-primary" />
            {t(`digest.title.${sp.kind}`)}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            {digestRangeLabel(sp.kind, sp.start, sp.end, locale)}
          </p>
        </DialogHeader>
        <DigestInner
          key={sp.id}
          scope={sp}
          items={itemsRef.current}
          rows={rows}
          onAck={() => close()}
        />
      </DialogContent>
    </Dialog>
  );
}

/** 起床触发（挂 Main，quick/overlay 不挂）：ready = 订阅全集就绪（权威帧或
 *  本地有快照——firstLoading 落定）。信号：启动 4s（等设置水位帧落定）、
 *  60s 轮询（桌面常开跨过 06:00）、visibilitychange/focus（起床打开）。
 *  云端开关 digestAuto（2026-11-14 用户定案「关掉就别再弹」——任何方式
 *  关闭弹窗即自动关，跨端压制；设置里重新打开，次日起照常弹）。 */
export function useDigestTrigger(items: Item[], ready: boolean): void {
  const [autoOn] = useSetting<boolean>("digestAuto", true);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => {
    if (!ready || !autoOn) return;
    let stopped = false;
    const check = () => {
      if (stopped || digestOpen) return;
      if (document.visibilityState !== "visible") return; // 后台不弹（会被漏看）
      if (wasDigestPrompted()) return; // 今天弹过了
      // 弹窗单显规矩：任一弹层开着先让位（下轮信号再试——不记已弹）
      if (document.querySelector('[data-slot="dialog-content"], [data-slot="sheet-content"]')) return;
      // 水位端级现读（collector_41dfea01）：「知道了」后同页面轮询立即可见
      const scope = dueDigest(Date.now(), readDigestSeen());
      if (!scope) return;
      const st = digestStats(itemsRef.current, scope.start, scope.end);
      if (statsEmpty(st)) return; // 空窗不弹也不记（数据晚到当日仍可弹）
      markDigestPrompted();
      openDigest(scope);
    };
    const t0 = window.setTimeout(check, 4000);
    // 12s 二次重试：4s 首查可能撞上启动瞬态（更新/指引弹层未落定、快照
    // 未灌）被守卫让位——补一拍再试，长尾交给 60s 轮询与 focus/visibility
    const t1 = window.setTimeout(check, 12_000);
    const iv = window.setInterval(check, 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      window.clearTimeout(t0);
      window.clearTimeout(t1);
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", check);
    };
  }, [ready, autoOn]);
}
