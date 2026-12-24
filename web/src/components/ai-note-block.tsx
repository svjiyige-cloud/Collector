import { currentLocale } from "@unified-service/i18n";
// ─── AI 备注块（2026-10-11 用户需求「AI 备注/笔记放专门字段，点开条目能
//     看到，但不能出现在编辑器里——编辑器里是我自己的内容」）───
// 数据在 metadata.aiNote（agent 经 MCP update_items 的 ai_note 参数写，agent
//     自管理）；只在编辑弹窗（Editor）/快录 sheet（QuickSheet）里渲染，绝不
//     混进编辑器文档、保存路径或卡片摘要——编辑保存只送内容字段，与此块
//     零交集。删除 = 只删 metadata.aiNote 键（读-改-写保留其他键）。
// 轻量无 TipTap 依赖：Editor 在主包静态引入，QuickSheet 在 lazy chunk 里
// 静态引入都不影响分包。
// 移动端（触屏，2026-10-11 用户真机反馈「AI 备注把输入框挤扁了」）：不铺
// 展全文——单行提示条只标「有 AI 备注」，点开小弹窗看全文/删除，把 sheet
// 空间留给输入框；桌面/web 展开块**限高滚动**（2026-10-13 用户反馈「桌面端
// 的 AI 备注也会把编辑框挤扁」——agent 写的备注可达数千字，max-h 内滚、
// 编辑框不再被压扁，展开可读性保留）。
import { type ReactNode, Suspense, lazy, useEffect, useState } from "react";
import { CheckCheck, CornerDownRight, Sparkles, StickyNote, Trash2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { AgentLogo } from "./agent-logo";
import { modelLabel, noteExecution, reviewPlan } from "@/lib/agent-execution";
import { reportTimes, noteTimeLabel } from "@/lib/report-time";
import { ReportBody } from "./report-details";
import { fullNoteBody } from "@/lib/notice-body";
import { isTouch } from "@/lib/platform";
import { useT } from "@/i18n";
import { markReviewed, removeAiNote, resolveAsReviewed } from "@/features/items/actions";
import { isSentItem } from "@/features/items/sent";
import { isScheduleItem } from "@/lib/schedule";
import { reviewPendingOf } from "@/lib/task-zones";
import "./ai-note-reader.css";
// 待阅「指定下一步继续」三件套（2026-10-31 collector_10999e7a 引入，同日
// 拆至 review-continue-ui.tsx——本文件被其撑过 550 行守卫；语义注释在彼处）
import { ReviewContinueButton, ReviewContinueInput, useReviewContinue } from "@/components/review-continue-ui";
import { SessionIdRow, claimSidOf } from "@/components/session-id-row";
import { useMdLinkGuard } from "@/components/md-link-guard";
import { CopyButton } from "@/components/card-blocks";
import { registerFabViewer } from "@/lib/fab-viewer";
import { ViewerDialog } from "@/components/viewer-dialog";
import { MdBodySkeleton } from "@/components/md-body-skeleton";
import type { Item } from "@/lib/realtime";

// AI 备注正文 markdown 渲染（2026-10-24 collector_b00815f9 用户需求「备注
// 用 md 写 + 渲染跟进」）：ai-note-block 在主包（卡片徽标），react-markdown
// 走 lazy 独立 chunk 不进主 bundle——加载完成前 MdBodySkeleton 骨架
// （2026-11-01 collector_0b029a86：纯文本→md 的排版跳变即「漂移感」已换
// 骨架 + 淡入；chunk 亦在 use-main-boot 空闲预取）。⚠️ 在 lazy chunk 里
// 动态 import("sonner") 的坑不适用（Markdown 是具名导出组件）。
const Markdown = lazy(() =>
  import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);
// 备注 md 排版口径（2026-10-24 collector_3760242a 用户定案推翻同日早间
// rp8HXIIE 的「全部折行」）：**允许横滚但不出滚动条**——pre 恢复
// whitespace-pre + overflow-x-auto（触屏滑动可滚、长代码不再难读折行），
// 滚动条双通道隐藏（触屏全局隐藏之外，桌面 scrollbar-width:none + webkit
// 伪元素）；表格保持 table-fixed 收列宽（表格横滚需求低、折列可读）。
// 桌面内嵌块沿用 text-sm 灰字速览口径（内嵌在编辑器里是辅助信息）；
// 弹窗场景（Badge/QuickSheet 触屏）2026-10-29 collector_43ddd685 起迁
// ViewerBody（15px 正常前景色，与「已发送」预览统一）。

/** 读条目的 AI 备注（非空串才算有）。入参收窄为结构类型（2026-10-24）：
 *  卡片列表的 item 是 Pick/Partial 组合，只读 metadata 不需要完整 Item。
 *  2026-11-21 collector_a942a131 分轮保留起 = 轮次数组的**最新轮**文本
 *  （判定面/摘要面的口径不变，多轮展示用 aiNotesOf）。 */
export function aiNoteOf(it: { metadata?: unknown }): string | null {
  const rounds = aiNotesOf(it);
  return rounds.length > 0 ? rounds[rounds.length - 1].text : null;
}

// ─── AI 备注分轮保留（2026-11-21 collector_a942a131 用户需求「这 AI 备注也是
//     分轮次的，每一轮的都要保留」）───
// MCP 写侧（src/ai-note-rounds.ts）每轮备注留档 metadata.aiNotes =
// [{text,at,sid}]（旧→新，轮次按写备注的会话划分——同会话修订当轮、跨会话
// 追加新轮），aiNote 单值恒为最新轮：判定面（待阅/徽标）读单值
// 零改动。存量无数组条目回退单值单轮（不硬造时间）。
export type AiNoteRound = { text: string; at?: number; sid?: string | null; execution?: unknown };

/** 读全部分轮（形态不信任——metadata 是 REST 可直写的自由面，坏行滤除；
 *  数组空/缺失回退单值 aiNote 一轮；两者皆无返回 []）。 */
export function aiNotesOf(it: { metadata?: unknown }): AiNoteRound[] {
  const m = it.metadata as { aiNote?: unknown; aiNotes?: unknown } | null | undefined;
  const v = m?.aiNotes;
  if (Array.isArray(v)) {
    const rounds = v.filter(
      (r): r is AiNoteRound =>
        typeof r === "object" &&
        r !== null &&
        typeof (r as { text?: unknown }).text === "string" &&
        (r as { text: string }).text !== "",
    );
    if (rounds.length > 0) return rounds;
  }
  const single = typeof m?.aiNote === "string" && m.aiNote ? m.aiNote : null;
  return single ? [{ text: single }] : [];
}

/** 读用户给过的每轮指示（resumeNotes 全史——continueFromReview 追加的协作
 *  记录，语义同为「用户给 Agent 的指示」；2026-11-21 自
 *  review-continue-ui.tsx 移入——轮次时间线的数据源，原单点展示组件
 *  ReviewDirectives 由时间线取代）。数组优先，存量单键 resumeNote 回退。 */
export function reviewDirectivesOf(item: { metadata?: unknown }): Array<{ text: string; at: number }> {
  const meta = (item.metadata as Record<string, unknown> | null | undefined) ?? {};
  const valid = (e: unknown): e is { text: string; at: number } =>
    !!e && typeof (e as { text?: unknown }).text === "string";
  if (Array.isArray(meta.resumeNotes)) {
    const arr = (meta.resumeNotes as unknown[]).filter(valid);
    if (arr.length > 0) return arr;
  }
  const single = meta.resumeNote;
  return valid(single) ? [single] : [];
}

/** 复制口径（多轮弹窗/内嵌块共用）：单轮 = 原文；多轮 = 新→旧每轮前缀
 *  「【N · 本地时间】」拼接（与展示排序一致——最新在上，2026-11-21
 *  collector_a942a131 用户定案「最新的要放在上边」；at 缺失的存量收编轮
 *  标「—」）。 */
export function aiNoteCopyText(it: { metadata?: unknown }): string {
  const rounds = [...aiNotesOf(it)].reverse();
  if (rounds.length <= 1) return fullNoteBody(rounds[0]?.text ?? "");
  return rounds
    .map((r, i) => `【${i + 1} · ${r.at ? new Date(r.at).toLocaleString(currentLocale()) : "—"}】\n\n${fullNoteBody(r.text)}`)
    .join("\n\n");
}

/** 先按写入顺序匹配执行记录，再由各个阅读入口决定排序和是否展示指示。 */
function noteRounds(item: { metadata?: unknown }) {
  const rounds = aiNotesOf(item);
  return rounds.map((r, i) => {
    const sid = typeof r.sid === "string" && r.sid ? r.sid : i === rounds.length - 1 ? noteSidOf(item) : null;
    const execution = noteExecution(item.metadata, { ...r, sid }, rounds[i - 1]);
    return { kind: "ai" as const, text: r.text, at: r.at, sid, execution };
  });
}

// 备注与指示按时间归并；先用旧→新顺序匹配派发记录，再倒序展示。
export function AiNoteTimeline({ item, actions }: {
  item: { metadata?: unknown };
  actions?: ReactNode;
}) {
  const { t } = useT();
  const entries = [
    ...noteRounds(item),
    ...reviewDirectivesOf(item).map((d) => ({ kind: "directive" as const, text: d.text, at: d.at })),
  ];
  if (!entries.length) return null;
  entries.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {entries.map((e, i) => {
        const run = e.kind === "ai" && e.execution;
        return (
          <div key={`${e.kind}-${e.at ?? 0}-${i}`} className={i > 0 ? "border-t border-border/60 pt-3" : ""}>
            <div className="mb-2 flex items-start gap-2">
              <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {run ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                      <AgentLogo agent={run.agent} className="size-4 shrink-0" />
                      {run.agent === "codex" ? "Codex" : "Claude Code"}
                    </span>
                    <span className="max-w-full rounded-md bg-background/80 px-1.5 py-0.5 font-medium text-foreground/85 ring-1 ring-inset ring-border/70 [overflow-wrap:anywhere]">
                      {run.model ? modelLabel(run.agent, run.model) : t("run.defaultModel")}
                    </span>
                  </>
                ) : e.kind === "ai" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Sparkles className="size-3.5" />{t("ed.aiNote.timeline.ai")}
                    </span>
                    <span>{t("ed.aiNote.noExecution")}</span>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-300">
                    <CornerDownRight className="size-3.5" />{t("ed.aiNote.timeline.directive")}
                  </span>
                )}
                <span className="text-[11px] tabular-nums">{e.at ? <NoteTime at={e.at} /> : t("ed.aiNote.earlier")}</span>
              </div>
              {i === 0 && actions}
            </div>
            {e.kind === "ai" ? (
              <>
                <ReportBody text={e.text} />
                {actions && e.sid && (
                  <div className="mt-2">
                    <SessionIdRow sid={e.sid} label={t("ed.aiNote.session", { sid: e.sid })} copyTitle={t(e.execution?.agent === "codex" ? "ed.aiNote.codexSessionTitle" : "ed.aiNote.sessionTitle")} />
                  </div>
                )}
              </>
            ) : (
              <p className="whitespace-pre-wrap border-l-2 border-sky-500/30 pl-3 text-sm leading-relaxed [overflow-wrap:anywhere]">{e.text}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 写备注的会话 id（MCP update_items 写 ai_note 时随备注落 metadata.noteSid，
 *  2026-11-02 collector_184543b8）。旧备注无此键返回 null（无从考证不硬猜）。
 *  2026-11-08 collector_ade724fd 起导出——待阅预览（ReviewPreview）的备注块
 *  会话行同源复用。 */
export function noteSidOf(it: { metadata?: unknown }): string | null {
  const v = (it.metadata as { noteSid?: unknown } | null | undefined)?.noteSid;
  return typeof v === "string" && v ? v : null;
}

/** AI 备注弹窗底部的会话 id 行（2026-11-02 collector_184543b8「AI 备注弹窗
 *  附会话 id＋复制按钮，方便快速找到对应的会话」）：复制去 CCHive 检索直达
 *  写这条备注的 agent 会话。2026-11-03 collector_8a3ac040 起 MCP 写的是完整
 *  CC 会话 id（uuid，36 字符窄屏放不下会 truncate——title 挂 sid 本身悬停见
 *  全貌，复制恒完整值）；旧备注的 s-xxx 短 id 照常显示。无 noteSid 的存量
 *  备注不渲染。2026-11-05 collector_d58fe23b 起行本体泛化至 SessionIdRow
 *  （session-id-row.tsx，与 claimSid 行共用），这里只留语义壳。 */
function NoteSidRow({ item }: { item: { metadata?: unknown } }) {
  const { t } = useT();
  const sid = noteSidOf(item);
  return (
    <SessionIdRow
      sid={sid}
      label={sid ? t("ed.aiNote.session", { sid }) : ""}
      copyTitle={t(reviewPlan(item.metadata as Record<string, unknown>).origin?.agent === "codex" ? "ed.aiNote.codexSessionTitle" : "ed.aiNote.sessionTitle")}
    />
  );
}

// ─── AI 备注弹窗 FAB 提层（2026-10-24 collector_7582a56b 用户需求「AI 备注
//     弹窗出来的时候 fab 按钮也要有，方便快速记录」）：两处 Dialog（卡片
//     AiNoteBadge 弹窗 + QuickSheet 内嵌块弹窗）的 open 态经 lib/fab-viewer
//     注册——2026-10-28 collector_a68efd75 起该通道通用化（查看类弹窗统一
//     注册：通知中心/探索成果/分享预览/总结同款），QuickEntry 订阅后把 FAB
//     提到弹窗之上（z-60 > Dialog 50，同 ask 面板 fabAbove 先例）；点 FAB
//     经 closeOpenFabViewer 先关弹窗（弹窗单显）再开快录 ───

/** 删除共用（即时消失 + 只删键 + toast 兜底）。窄化入参（2026-10-24）：
 *  AiNoteBadge 也接（卡片 item 的 Pick 组合，removeAiNote 只要 id+metadata）。
 *  撤销（2026-10-30 collector_c8f7bec7「删除 AI 备注后，允许撤回」）：toast
 *  的「撤销」经 onUndo 抬手即复位本地隐藏标记——块/徽标不等 live 推送回来
 *  就重现（推送到达后 item 引用变化也会再复位一次，幂等）。 */
function useRemoveNote(item: Pick<Item, "id" | "metadata">) {
  const [removed, setRemoved] = useState(false);
  useEffect(() => {
    setRemoved(false);
  }, [item]);
  const remove = () => {
    // 先把 item 快照传进删除（撤回写回的是删除前的整份 metadata）
    removeAiNote(item, () => setRemoved(false));
    setRemoved(true);
  };
  return { removed, remove };
}

/** 弹窗内的「标记已完成」（2026-10-29 collector_eee93c0d 用户需求「待阅里
 *  边的 AI 备注，看完后，要能直接在弹窗内标记为已完成」；2026-10-29
 *  collector_bfe125ed 扩到在途条目「AI 备注弹窗那边，应该要允许直接
 *  标记为已完成」）——读报告与销账同一动作收口，两种形态：
 *  - 待阅（reviewPendingOf 单点口径：resolved + 有 AI 备注 + 未 reviewedAt）
 *    → markReviewed 写 reviewedAt，退出待阅进已完成；
 *  - 未解决在途（includeUnresolved，2026-10-30 collector_66cf36f8「Agent
 *    条目预览弹窗底部加标记已完成」）：AgentPreview 的主体场景——agent
 *    条目挂在收集箱/看板，用户在预览里
 *    读完直接销账，走 resolveAsReviewed（resolve + reviewedAt 单事务直接
 *    销账跳过待阅——查阅动作就在这个弹窗里发生了）。
 *  其余条目（普通已解决已阅）不渲染，按钮位不常驻噪音。
 *  iconOnly 变体（2026-10-30 collector_e92414d2 用户需求「如果有继续按钮
 *  的话，那标记已完成就改成图标按钮，放复制按钮右侧」）：与「继续」并排
 *  时右组放不下两个文本主操作——iconOnly 只渲染 CheckCheck（title/
 *  aria-label 保留提示，样式对齐左组图标按钮但保 primary 语义色），由
 *  调用方放进左组复制按钮右侧；待阅态（无「继续」）仍走文本主操作。 */
export function ReviewDoneButton({
  item,
  onDone,
  iconOnly = false,
  includeUnresolved = false,
}: {
  item: {
    id: string;
    // metadata 收窄为对象形态（2026-11-14）：isSentItem 等单点都按
    // Record 判定，unknown 会在调用处炸类型（存量类型债，与本文件语义一致）
    metadata?: Record<string, unknown> | null;
    resolved?: boolean | null;
    ownerUid?: string | null;
    shareToUid?: string | null;
  };
  onDone?: () => void;
  iconOnly?: boolean;
  /** 未解决在途也渲染（AgentPreview 场景），动作走 resolveAsReviewed。 */
  includeUnresolved?: boolean;
}) {
  const { t } = useT();
  // 未解决在途——仅 includeUnresolved 的调用方（AgentPreview）
  const openInFlight = includeUnresolved && item.resolved !== true;
  // hooks 之后判定（Rules of Hooks；本组件自己入栈，父组件早 return 不受影响）
  // ⚠️ 发送物没有完成语义（2026-11-02 collector_ed28a1c8「我自己发的，标已
  // 完成干啥」）：agent 代发/自己 @发送的条目（isSentItem，含 AgentPreview
  // 点开的 agent 写回复——openItem 的 isAgentSource 分流先于 sent 编辑路径）
  // 不渲染销账钮——单点收口，所有弹窗面统一；通知条目（routerAlert，无
  // shareToUid）不受影响，销账钮保留。
  if (isSentItem(item)) return null;
  // 定时/循环任务没有完成语义（2026-11-07 collector_f0234458 用户实锤
  // 「定时任务这边的预览弹窗你加『标记已完成』干啥？不要哪个都加啊！」）：
  // 循环任务每轮由调度器自动滚动、一次性任务由调度器收档——手动销账会被
  // 下一轮派发覆盖成脏值。单点收口（所有弹窗面/徽标入口统一不渲染）。
  if (isScheduleItem(item)) return null;
  if (!reviewPendingOf(item) && !openInFlight) return null;
  // 在途是「读完直接销账」；待阅是「退出待阅」
  const done = openInFlight;
  const hint = openInFlight ? t("card.markReviewed.fromOpen") : t("card.markReviewed.title");
  return (
    <button
      type="button"
      title={hint}
      aria-label={hint}
      onClick={() => {
        onDone?.();
        if (done) resolveAsReviewed(item as Pick<Item, "id" | "metadata">);
        else markReviewed(item as Pick<Item, "id" | "metadata">);
      }}
      className={
        iconOnly
          ? "outline-hidden flex items-center rounded-md px-2 py-1.5 text-primary hover:bg-primary/10"
          : "outline-hidden flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1.5 text-sm font-medium text-primary hover:bg-primary/20"
      }
    >
      <CheckCheck className="size-3.5" />
      {!iconOnly && t("card.markReviewed")}
    </button>
  );
}

/** AI 备注只读展示块 + 右上角删除（小操作不确认，toast 兜底）。
 *  dedupeClaimSid（2026-11-12 collector_9f7ad65c 用户实锤「ai 备注底下的
 *  会话 id 和弹窗内的 id 重复了」）：调用方弹窗内已另有 ClaimSessionRow
 *  （claimSid 行，Editor 同款布局）时传 true——noteSid 与 claimSid 相同
 *  （同一会话领取+写备注的常见情形）则块尾会话行不渲染，id 只显示一次。
 *  不同（换会话写的备注）各有信息量，两行都保留；quick-sheet 等没有
 *  claimSid 行的面不传（行是弹窗内唯一的会话 id 入口，藏了就没了）。 */
export function AiNoteBlock({
  item,
  dedupeClaimSid = false,
}: {
  item: Item;
  dedupeClaimSid?: boolean;
}) {
  const { t, locale } = useT();
  const note = aiNoteOf(item);
  const rounds = aiNotesOf(item);
  // 删除的即时反馈：editing.item 是弹窗打开时捕获的引用，live query 推送
  // 不会换掉它——本地标记让块当场消失；item 引用变化（重开/切条目）即复位。
  const { removed, remove } = useRemoveNote(item);
  const [dlgOpen, setDlgOpen] = useState(false);
  // 弹窗 open 态注册 FAB 提层（fab-viewer，effect 驱动——badge onClick 直
  // setOpen(true) 不经 Dialog 的 onOpenChange，state 监听才覆盖全部开/关
  // 路径；卸载 cleanup 防 flag 残留）
  useEffect(() => {
    if (!dlgOpen) return;
    return registerFabViewer("ai-note", () => setDlgOpen(false));
  }, [dlgOpen]);
  // 桌面展开块的外链守卫（同 ReportBody，2026-10-25）。⚠️ 必须放在下方早退
  // 之前（2026-10-30 collector_c8f7bec7 实锤）：useMdLinkGuard 内部是
  // useT + useCallback，属 hooks——放在 `if (!note || removed) return
  // null` 后面，删除备注那一次重渲染就会「Rendered fewer hooks than expected」
  // 当场抛错（dev 崩整根、生产静默 hook 错位）。
  const mdLink = useMdLinkGuard();
  // 待阅继续（2026-10-31 collector_10999e7a）：触屏弹窗同款能力——移动端
  // 是待阅的主使用面，保留输入和派发能力。
  const cont = useReviewContinue(item, () => setDlgOpen(false));
  if (!note || removed) return null;
  if (isTouch) {
    // 触屏：单行提示条 + 点开弹窗（QuickSheet/移动 web 空间紧，全文进弹窗）
    return (
      <>
        <button
          type="button"
          onClick={() => setDlgOpen(true)}
          className="outline-hidden flex shrink-0 items-center gap-1.5 px-1 py-1 text-xs text-muted-foreground"
        >
          <Sparkles className="size-3 shrink-0" />
          <span>{t("ed.aiNote.title")}</span>
          <span className="min-w-0 flex-1 truncate text-left opacity-60">{note}</span>
        </button>
        {/* 触屏弹窗走查看壳（2026-10-29 collector_43ddd685「类似的都像那个
            靠齐」）：吞幽灵点击/禁外点误关/guardDialogLeak 切 portal 冒泡
            （冒泡会回 QuickSheet 的下滑关闭手势）都在壳内收口 */}
        <ViewerDialog
          open={dlgOpen}
          icon={Sparkles}
          title={t("ed.aiNote.title")}
          onClose={() => setDlgOpen(false)}
          footer={
            // 待阅且能推断项目时显示续做输入，其余维持平铺动作条。
            cont.project && reviewPendingOf(item) ? (
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <ReviewContinueInput cont={cont} />
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <CopyButton
                      label={t("ed.aiNote.copy")}
                      title={t("ed.aiNote.copy")}
                      onCopy={() => navigator.clipboard.writeText(aiNoteCopyText(item))}
                      className="rounded-md px-2 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    />
                    <button
                      type="button"
                      aria-label={t("ed.aiNote.deleteAria")}
                      title={t("ed.aiNote.deleteAria")}
                      onClick={() => {
                        setDlgOpen(false);
                        remove();
                      }}
                      className="outline-hidden flex items-center rounded-md px-2 py-1.5 text-destructive hover:bg-muted"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                    {/* 有「继续」在右组，「标记已完成」转图标化进左组
                        （collector_e92414d2 同款口径） */}
                    <ReviewDoneButton item={item} onDone={() => setDlgOpen(false)} iconOnly />
                  </div>
                  <ReviewContinueButton cont={cont} />
                </div>
                {/* 会话 id 行（2026-11-02 collector_184543b8）：同主弹窗 */}
                <NoteSidRow item={item} />
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex items-center justify-end gap-1">
                  {/* 删除/复制图标化（2026-10-29 collector_bfe125ed，与 AiNoteBadge
                      弹窗同款口径——按钮位紧凑同口径） */}
                  <CopyButton
                    label={t("ed.aiNote.copy")}
                    title={t("ed.aiNote.copy")}
                    onCopy={() => navigator.clipboard.writeText(aiNoteCopyText(item))}
                    className="rounded-md px-2 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  />
                  <button
                    type="button"
                    aria-label={t("ed.aiNote.deleteAria")}
                    title={t("ed.aiNote.deleteAria")}
                    onClick={() => {
                      setDlgOpen(false);
                      remove();
                    }}
                    className="outline-hidden flex items-center rounded-md px-2 py-1.5 text-destructive hover:bg-muted"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                  <ReviewDoneButton item={item} onDone={() => setDlgOpen(false)} />
                </div>
                {/* 会话 id 行（2026-11-02 collector_184543b8）：底部附写备注的
                    会话 id + 复制——CCHive 检索直达 */}
                <NoteSidRow item={item} />
              </div>
            )
          }
        >
          <AiNoteTimeline item={item} />
        </ViewerDialog>
      </>
    );
  }

  return (
    <div className="group relative shrink-0 rounded-lg bg-muted/50 py-2 pr-8 pl-3">
      <div className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
        <Sparkles className="size-3 shrink-0" />
        {t("ed.aiNote.title")}
      </div>
      {/* 限高内滚（2026-10-13）：长备注不再把编辑框挤扁；备注是辅助信息
          上限不超过编辑框基线高度（max-h-40 = 160px），细滚动条；正文 md
          渲染（2026-10-24 collector_b00815f9）；横向滚动禁绝（同日
          collector_8c442545，NoteBody 同款折行配方）。分轮渲染（2026-11-21
          collector_a942a131）：多轮 = 每轮时间头 + border-t 分隔，**新→旧**
          （用户定案「最新的要放在上边」，与弹窗时间线同序）；单轮外观与
          从前一致 */}
      <div onClick={mdLink} className="thin-sb mt-1 max-h-40 overflow-x-hidden overflow-y-auto">
        {/* 加载态骨架 + 淡入（2026-11-01 collector_0b029a86——纯文本
            fallback→md 排版跳变同病，弹窗路径（ViewerBody）同批已改） */}
        <Suspense fallback={<MdBodySkeleton />}>
          <div className="animate-section-in">
            {[...rounds].reverse().map((r, i) => (
              <div key={i} className={i > 0 ? "mt-2 border-t border-border/50 pt-2" : ""}>
                {rounds.length > 1 && (
                  <div className="mb-0.5 text-[11px] text-muted-foreground/70">
                    {r.at ? <NoteTime at={r.at} /> : t("ed.aiNote.earlier")}
                  </div>
                )}
                <Markdown remarkTimePlugin={reportTimes(locale)}
                  className="text-sm text-muted-foreground [&_pre]:whitespace-pre [&_pre]:overflow-x-auto [&_pre]:[scrollbar-width:none] [&_pre::-webkit-scrollbar]:hidden"
                >
                  {fullNoteBody(r.text)}
                </Markdown>
              </div>
            ))}
          </div>
        </Suspense>
      </div>
      {/* 写备注的会话 id 行（2026-11-05 collector_d58fe23b 用户实锤「有 AI
          备注的也不行啊」——桌面内联块此前只有弹窗面带这行，Editor 里直接
          看备注的路径看不到会话）：noteSid 空整行不渲染（NoteSidRow 自理）。
          同一 id 去重（2026-11-12 collector_9f7ad65c）：Editor 里块下方紧跟
          ClaimSessionRow，noteSid === claimSid 时两行同一 uuid 重复——弹窗
          已有的就不再显示这里这个，换会话写的备注（两 id 不同）照常两行 */}
      <div className="mt-1.5 empty:hidden">
        {!dedupeClaimSid || noteSidOf(item) !== claimSidOf(item) ? (
          <NoteSidRow item={item} />
        ) : null}
      </div>
      {/* 复制（2026-10-14 用户需求「AI 备注要能 copy」）：与删除同排右上，
          hover 浮现同款；CopyButton 自带绿勾反馈 */}
      <CopyButton
        label={t("ed.aiNote.copy")}
        title={t("ed.aiNote.copy")}
        onCopy={() => navigator.clipboard.writeText(aiNoteCopyText(item))}
        className={cn(
          "absolute top-1.5 right-8 rounded-md p-1 text-muted-foreground/60 transition-opacity hover:bg-muted hover:text-foreground",
          isTouch ? "opacity-60" : "opacity-0 group-hover:opacity-100"
        )}
      />
      <button
        type="button"
        aria-label={t("ed.aiNote.deleteAria")}
        title={t("ed.aiNote.deleteAria")}
        onClick={remove}
        className={cn(
          "outline-hidden absolute top-1.5 right-1.5 rounded-md p-1 text-muted-foreground/60 transition-opacity hover:bg-muted hover:text-foreground",
          isTouch ? "opacity-60" : "opacity-0 group-hover:opacity-100"
        )}
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

function NoteTime({ at }: { at?: number }) {
  const { locale } = useT();
  if (!at || !Number.isFinite(at)) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString(locale)} className="note-time">
      {noteTimeLabel(date)}
    </time>
  );
}

/** 条目徽标独立阅读入口，只展示备注。续做、指示历史与完成操作留在待阅。 */
export function AiNoteViewDialog({
  item, open, onClose, onRemove,
}: {
  item: Pick<Item, "id" | "metadata">;
  open: boolean;
  onClose: () => void;
  onRemove?: () => void;
}) {
  const { t } = useT();
  const rounds = noteRounds(item).reverse();
  if (!rounds.length) return null;
  const multi = rounds.length > 1;
  return (
    <ViewerDialog
      open={open}
      onClose={onClose}
      className="ai-note-reader"
      icon={StickyNote}
      iconCls="note-emblem"
      title={
        <span className="note-heading">
          {t("ed.aiNote.title")}
          {multi ? <span className="note-count">{rounds.length}</span> : <NoteTime at={rounds[0].at} />}
        </span>
      }
      headerExtra={
        <div className="note-tools">
          <CopyButton
            label={t("ed.aiNote.copy")}
            iconClass="size-4"
            onCopy={() => navigator.clipboard.writeText(aiNoteCopyText(item))}
          />
          {onRemove && (
            <button type="button" className="note-remove"
              aria-label={t("ed.aiNote.deleteAria")}
              title={t("ed.aiNote.deleteAria")}
              onClick={() => { onClose(); onRemove(); }}>
              <Trash2 size={16} />
            </button>
          )}
        </div>
      }
    >
      {rounds.map(({ text, sid, execution: run, at }, i) => (
        <article key={`${at ?? 0}-${rounds.length - i}`} className="note-round">
          {(multi || run) && (
            <div className="note-byline">
              {multi && <span className="note-index">#{rounds.length - i}</span>}
              {run && (
                <span className="note-agent">
                  <AgentLogo agent={run.agent} className="size-4 shrink-0" />
                  {run.agent === "codex" ? "Codex" : "Claude Code"}
                </span>
              )}
              {run?.model && <span className="note-model">{modelLabel(run.agent, run.model)}</span>}
              {multi && <NoteTime at={at} />}
            </div>
          )}
          <ReportBody text={text} />
          {sid && (
            <div className="note-session">
              <SessionIdRow sid={sid} label={t("ed.aiNote.session", { sid })}
                copyTitle={t(run?.agent === "codex" ? "ed.aiNote.codexSessionTitle" : "ed.aiNote.sessionTitle")} />
            </div>
          )}
        </article>
      ))}
    </ViewerDialog>
  );
}

/** AI 备注徽标（卡片标签行，2026-10-13 引入 + collector_cbab5fac 2026-10-24
 *  可点直达）：点 StickyNote 圆圈直接弹窗看备注全文——不再只是提示「点开
 *  条目查看」，列表到内容一步直达、不进编辑 sheet。速览 + 复制 + **直接删除**
 *  （2026-10-24 collector_2f51df13 用户需求「弹窗要支持直接删除当前备注」——
 *  推翻早间「删除留在编辑弹窗」的取舍，同 AiNoteBlock 的小操作不确认 +
 *  toast 兜底）。正文 md 渲染（2026-10-24 collector_b00815f9）。交互沿用
 *  VoiceFixBadge 先例：触发按钮 stopPropagation 不触发卡片 onClick，
 *  DialogContent 层 stopPropagation 切断 portal 冒泡，关闭吞幽灵点击
 *  （swallowGhostClick）。触屏/指针同权（button + click，无 label 双发坑）。 */
export function AiNoteBadge({
  item,
  children,
  inlineAnswer,
}: {
  inlineAnswer?: string;
  children?: ReactNode;
  item: Pick<Item, "id" | "metadata">;
}) {
  const { t } = useT();
  // 旧追问有时只在正文中保存答复。只读展示，不替正文生成可删除的备注。
  const displayItem = inlineAnswer ? { id: item.id, metadata: { aiNote: inlineAnswer } } : item;
  const note = aiNoteOf(displayItem);
  const { removed, remove } = useRemoveNote(item);
  const [open, setOpen] = useState(false);
  // 弹窗 open 态注册 FAB 提层（fab-viewer，AiNoteBlock 同款——badge onClick
  // 直 setOpen(true) 不经 onOpenChange，state 监听覆盖全部路径 + 卸载防残留）
  useEffect(() => {
    if (!open) return;
    return registerFabViewer("ai-note", () => setOpen(false));
  }, [open]);
  // hooks 之后 return（Rules of Hooks，AiNoteBlock 同款）
  if (!note || removed) return null;
  return (
    <>
      <button
        type="button"
        aria-label={t("ed.aiNote.viewAria")}
        title={t("ed.aiNote.badgeHint")}
        onClick={(e) => {
          e.stopPropagation(); // 不触发卡片 onClick（编辑/选择）
          setOpen(true);
        }}
        className={children
          ? "-mx-[3px] -my-0.5 grid size-[26px] place-items-center self-start rounded-lg hover:bg-sky-500/15 focus-visible:outline-2 focus-visible:outline-ring"
          : "outline-hidden inline-flex size-5 items-center justify-center rounded-full border border-border/70 bg-muted/40 text-muted-foreground/70"}
      >
        {children ?? <StickyNote className="size-3" />}
      </button>
      <AiNoteViewDialog
        item={displayItem}
        open={open}
        onClose={() => setOpen(false)}
        onRemove={inlineAnswer ? undefined : remove}
      />
    </>
  );
}
