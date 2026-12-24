import { currentLocale } from "@unified-service/i18n";
// ─── 「AI 整理」徽标 + 即时 diff 弹窗（2026-10-08 用户需求「点击条目的
//     闪亮图标，即时弹窗查看原始识别结果与 AI 整理结果的 diff 对比」）───
// 徽标本身沿用原样式（amber 圆圈 Sparkles，2026-10-07 三轮定案），可点开
// 弹窗：原始 ASR → AI 整理的红删绿增 diff + 整理耗时。数据源 = voiceLog
//（settings 行，按 itemId 匹配）读 localStorage 镜像——镜像由 Main 哑订阅
// 焐热跨端跟随云端（use-data-backfills），本端写入时同步双写，足够新。
// 编辑即就地（2026-10-08 用户定案「直接在 diff 视图里编辑，不要关掉弹
// 窗 / 不走 sheet」）：弹窗内「编辑这条」把 diff 区换成 textarea，保存只
// 送 body。
import { useEffect, useState } from "react";
import { Pencil, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@unified-service/ui/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { appendVoiceLog, readVoiceLogCached } from "@/lib/voice-log";
import { applyVoiceFix, fixTranscript, isPlausibleFix } from "@/lib/voice-fix";
import { db } from "@/lib/realtime";
import { DiffBlock } from "@/components/diff-block";
import { CopyButton } from "@/components/card-blocks";
import { InlineEditBody } from "@/components/voice-inline-edit";
import { markOverlayClosed, guardDialogLeak } from "@/lib/ui-events";
import { tCurrent, useT } from "@/i18n";

/** 手动跑一次整理（2026-10-08 用户需求「整理没触发要能手动触发」；失败态
 *  X 徽标的「重试」同逻辑共用）。成功 → applyVoiceFix（清 voiceFixErr）+
 *  返回结果（调用方自动弹 diff 对比——用户实锤「图标亮了内容看着没变」：
 *  标点级微调在卡片摘要上不可见，红绿对比直接可见）；失败 → 错误写进
 *  metadata.voiceFixErr（卡片 X 图标同键驱动，跨端可见）返回 null。 */
async function runManualVoiceFix(
  item: { id: string; body: string; metadata?: unknown },
  setBusy: (b: boolean) => void
): Promise<{ raw: string; ai: string; ms: number } | null> {
  setBusy(true);
  const t0 = Date.now();
  try {
    toast(tCurrent("vf.working"), { duration: 2600 });
    const raw = item.body ?? "";
    const fixed = await fixTranscript(raw);
    const ms = Date.now() - t0;
    if (fixed !== raw && isPlausibleFix(raw, fixed)) {
      applyVoiceFix(item.id, fixed, (item.metadata ?? {}) as Record<string, unknown>);
      void appendVoiceLog({ at: Date.now(), raw, ai: fixed, final: fixed, path: "direct", ms, itemId: item.id });
      toast.success(tCurrent("vf.doneToast"), { duration: 2200 });
      return { raw, ai: fixed, ms };
    }
    if (fixed === raw) {
      // 结果与原文一致（2026-10-08 用户定案）：写绿色 noop 标记——「整理过
      // 且本来就干净」，图标转绿而不是永远暗着
      const meta = { ...((item.metadata ?? {}) as Record<string, unknown>) };
      delete meta.voiceFixErr;
      db.transact(
        db.tx.items[item.id].update({
          metadata: { ...meta, voiceFix: { at: Date.now(), noop: true } },
        })
      );
      // 同步落 voiceLog（itemId 关联——徽标的 noop/edited 判断与点开查看
      // 都按它匹配，漏记会让绿色图标点开报「没找到整理记录」）
      void appendVoiceLog({
        at: Date.now(),
        raw,
        ai: null,
        final: raw,
        path: "direct",
        ms,
        itemId: item.id,
      });
      toast(tCurrent("vf.clean"), { duration: 2200 });
      return { raw, ai: fixed, ms };
    }
    toast(tCurrent("vf.nothingToFix"), { duration: 2200 });
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    db.transact(
      db.tx.items[item.id].update({
        metadata: {
          ...((item.metadata ?? {}) as Record<string, unknown>),
          voiceFixErr: { msg, at: Date.now() },
        },
      })
    );
    toast.error(tCurrent("vf.failToast", { msg }), { duration: 3000 });
    return null;
  } finally {
    setBusy(false);
  }
}

/** 失败态 X 徽标（2026-10-08 用户需求「出问题把闪亮图标换成 X，点击查看
 *  详情」）：metadata.voiceFixErr 驱动——弹窗给错误信息与发生时间，可就地
 *  重试（成功后 X 自动消失换回亮闪亮；2026-10-08 用户定案「重试的话不要
 *  弹编辑框」——成功只 toast，不再自动弹 diff 对比）。 */
export function VoiceFixErrorBadge({
  item,
}: {
  item: { id: string; body: string; metadata?: unknown };
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const err = ((item.metadata ?? {}) as { voiceFixErr?: { msgKey?: string; msg?: string; at?: number } })
    .voiceFixErr;
  const message = err?.msgKey === "ui.voiceTimeout" || err?.msgKey === "ui.voiceRejected" ? t(err.msgKey) : err?.msg;
  return (
    <>
      <button
        type="button"
        aria-label={t("vf.errAria")}
        title={t("vf.errBadgeTitle")}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className="outline-hidden inline-flex size-5 items-center justify-center rounded-full border border-destructive/30 bg-destructive/10 text-destructive"
      >
        <X className="size-3" />
      </button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) swallowGhostClick();
          setOpen(v);
        }}
      >
        <DialogContent className="gap-3 sm:max-w-sm" {...guardDialogLeak}>
          <DialogHeader>
            <DialogTitle>{t("vf.errTitle")}</DialogTitle>
            <DialogDescription>{t("vf.errDesc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
                {message ?? t("vf.unknownErr")}
              </pre>
              {/* 错误文本一键复制（2026-11-25 collector_85ce0a75 用户实锤「长按
                  想 copy 错误」——长按文本选择在 WebView/ROM 上不稳，显式按钮
                  直达；guardDialogLeak 已把长按还给系统选择菜单，两路都通） */}
              <CopyButton
                onCopy={() => void navigator.clipboard?.writeText(message ?? "")}
                className="mt-0.5 size-5 shrink-0 rounded-md text-muted-foreground/60 hover:text-foreground"
                iconClass="size-3"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t("vf.errMeta", { t: err?.at ? new Date(err.at).toLocaleString(currentLocale()) : "?" })}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            disabled={busy}
            onClick={() => {
              void runManualVoiceFix(item, setBusy).then((ok) => {
                if (ok) setOpen(false); // 成功即收（X 徽标随之消失换亮闪亮），不弹对比
              });
            }}
          >
            <Sparkles className="size-4" />
            {busy ? t("vf.retryBusy") : t("vf.retryBtn")}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 暗闪亮徽标（未整理态）：手动触发整理。 */
export function VoiceFixTrigger({ item }: { item: { id: string; body: string; metadata?: unknown } }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ raw: string; ai: string; ms: number } | null>(null);
  return (
    <>
      <button
        type="button"
        aria-label={t("vf.manualAria")}
        title={t("vf.manualTitle")}
        onClick={(e) => {
          e.stopPropagation(); // 不触发卡片 onClick（编辑/Q&A）
          void runManualVoiceFix(item, setBusy).then((r) => {
            if (r) setResult(r); // 成功即弹对比——微调改动在卡片上看不出来（2026-10-08 用户实锤），红绿直接可见
          });
        }}
        className="outline-hidden inline-flex size-5 items-center justify-center rounded-full border border-border/70 bg-muted/30 text-muted-foreground/50"
      >
        <Sparkles className={cn("size-2.5", busy && "animate-pulse")} />
      </button>
      {result && (
        <VoiceFixDiffDialog
          open
          onOpenChange={(v) => {
            if (!v) setResult(null);
          }}
          raw={result.raw}
          ai={result.ai}
          ms={result.ms}
          itemId={item.id}
        />
      )}
    </>
  );
}

/** 关闭弹窗后吞掉幽灵点击（2026-10-08 用户两轮实锤「取消弹窗时编辑 sheet
 *  弹出来」「还是没修复」）：触屏 tap 的事件链 = pointerdown → touchstart
 *  → pointerup → touchend → mousedown → mouseup → click——Base UI 蒙层
 *  在 pointerdown 就关弹窗，同一次 tap 的 **mouse 兼容序列**（mousedown/
 *  click）会落到底下坐标处的卡片上，被当成「点卡片进编辑」。首版只吞
 *  关闭后第一个 click（capture once 150ms）真机仍漏：窗口内可能先来一
 *  个无关 mousedown 把 once 名额吃掉、或低端机时序更散。加强为吞窗口
 *  内**所有** mousedown + click（350ms 自清）——人手下一次真实 tap 与关
 *  闭的间隔远大于此，误吞可忽略；桌面 mouse 点击本来就不透传不受影响。
 *  export（2026-10-24 collector_cbab5fac）：卡片徽标点开的弹窗（AiNoteBadge）
 *  同场景复用。 */
export const swallowGhostClick = () => {
  markOverlayClosed(); // 组件树冒泡中的「当前这个 click」靠卡片入口过滤拦（见 lib/ui-events）
  // FAB 豁免（2026-10-24 collector_2500eb9b「弹窗那边的 fab 点一次不生效第二次
  // 才生效」）：弹窗开着时 FAB 提层（z-60 > Dialog）可点，tap 的 pointerdown
  // 先触发 Dialog 外点 dismiss → swallow 挂上 → **同一次 tap 的 click 被
  // 吞**——FAB 是提层的主动按钮，tap 意图明确，放行（吞的本意是防幽灵
  // 点击误触底下内容）
  const eat = (e: Event) => {
    const t = e.target as HTMLElement | null;
    if (t?.closest?.("[data-fab]")) return;
    e.stopPropagation();
    e.preventDefault();
  };
  document.addEventListener("mousedown", eat, true);
  document.addEventListener("click", eat, true);
  setTimeout(() => {
    document.removeEventListener("mousedown", eat, true);
    document.removeEventListener("click", eat, true);
  }, 350);
};

/** diff 对比弹窗（2026-10-08 抽出共用）：亮徽标点开、手动整理成功后的
 *  自动弹出（用户实锤「图标点亮了但内容看着没变」——那条改动全是标点级
 *  微调，卡片摘要看不出来；弹对比红绿直接可见）。
 *  「编辑这条」就地展开（2026-10-08 用户定案）：diff 区换 textarea，保存
 *  只送 body，不关弹窗不弹 sheet；保存后 diff 以 cur 重算即时反映。
 *  edited 双 diff（2026-10-08 用户定案「要呈现两种：AI 优化后的 + 我手动
 *  编辑后的」）：铅笔点开 = 块A「原始识别 → AI 整理」+ 块B「保存时 →
 *  现在内容」两段并列——AI 改了什么、自己后来改了什么一次看全。 */
export function VoiceFixDiffDialog({
  open,
  onOpenChange,
  raw,
  ai,
  current,
  savedFrom,
  ms,
  path,
  itemId,
  noop,
  edited,
  meta,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 块A from：原始 ASR 识别。 */
  raw: string;
  /** 块A to：AI 整理结果（noop 时 = raw，DiffBlock 无高亮自然呈现无改动）。 */
  ai: string;
  /** 条目当前 body（edited 模式：块B to + 就地编辑初始值）。 */
  current?: string;
  /** 当时保存的文本（edited 模式：块B from = voiceLog.final）。 */
  savedFrom?: string;
  ms?: number | null;
  path?: "direct" | "edit";
  /** 有它才出「编辑这条」（就地编辑保存目标）；手动整理成功后的自动弹出
   *  也带 item.id，编辑入口同权。 */
  itemId?: string;
  noop?: boolean;
  /** 保存后手动改过 → 双 diff 视图（块A + 块B）。 */
  edited?: boolean;
  /** 条目 metadata（就地编辑保存的 merge 基线 + 手动编辑打标，见
   *  InlineEditBody/voiceEditedMeta——2026-10-31 collector_89ac2640）。 */
  meta?: unknown;
}) {
  // cur = 块B 的 to 侧当前文本（就地编辑保存后更新，diff 即时重算）
  const { t } = useT();
  const [cur, setCur] = useState(current ?? ai);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (open) {
      setCur(current ?? ai);
      setEditing(false);
    }
  }, [open, ai, current]);
  const dual = !!(edited && savedFrom != null);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) swallowGhostClick();
        onOpenChange(v);
      }}
    >
      <DialogContent
        className="max-h-[85vh] gap-3 overflow-y-auto sm:max-w-lg"
        // React portal 事件沿组件树冒泡（Dialog 渲染在卡片的 VoiceFixBadge
        // 内，弹窗里的点击会冒到卡片 onClick = 打开编辑——「编辑这条」
        // 之外的按钮/textarea 全中招）：容器层一刀切断。
        // guardDialogLeak（2026-11-25 collector_85ce0a75 补齐 touch/contextmenu
        // 两族）：原只切 click，touchstart 仍冒到卡片长按计时器——弹窗内长按
        // diff 文本/textarea 会弹卡片操作菜单（「转为待办/加入今日执行」），
        // contextmenu 冒回卡片被 preventDefault 连系统文本选择菜单一起吞。
        {...guardDialogLeak}
      >
        <DialogHeader>
          <DialogTitle>
            {edited ? t("vf.diffEdited") : noop ? t("vf.diffNoop") : t("vf.diffTitle")}
          </DialogTitle>
          <DialogDescription>
            {edited
              ? t("vf.diffDesc3")
              : noop
                ? t("vf.diffDescNoop")
                : t("vf.diffDescAi")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground">
            {path === "edit" ? t("vf.pathEdit") : t("vf.pathDirect")}
            {ms ? t("vf.tookMs", { s: (ms / 1000).toFixed(1) }) : ""}
          </p>
          {/* 块A：AI 整理对比（单/双 diff 共用；noop 时无高亮 + label 注明） */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
                {t("vf.rawToAi")}
                {raw === ai && t("vf.noChange")}
              </p>
              {!dual && (
                <CopyButton
                  onCopy={() => void navigator.clipboard?.writeText(cur)}
                  className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                  iconClass="size-3"
                />
              )}
            </div>
            {editing && itemId && !dual ? (
              <InlineEditBody
                itemId={itemId}
                initial={cur}
                baseMeta={meta as Record<string, unknown> | null | undefined}
                onDone={(saved, next) => {
                  setEditing(false);
                  if (saved) setCur(next);
                }}
              />
            ) : (
              <DiffBlock from={raw} to={ai} />
            )}
          </div>
          {/* 块B：保存后手动编辑（铅笔徽标专属——current body 与保存快照的
              差异；就地编辑的目标也在这里） */}
          {dual && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
                  {t("vf.savedToNow")}
                </p>
                <CopyButton
                  onCopy={() => void navigator.clipboard?.writeText(cur)}
                  className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                  iconClass="size-3"
                />
              </div>
              {editing && itemId ? (
                <InlineEditBody
                  itemId={itemId}
                  initial={cur}
                  baseMeta={meta as Record<string, unknown> | null | undefined}
                  onDone={(saved, next) => {
                    setEditing(false);
                    if (saved) setCur(next);
                  }}
                />
              ) : (
                <DiffBlock from={savedFrom} to={cur} />
              )}
            </div>
          )}
        </div>
        {itemId && !editing && (
          <Button variant="outline" size="sm" className="w-full" onClick={() => setEditing(true)}>
            <Pencil className="size-4" />
            {t("vf.editThis")}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function VoiceFixBadge({
  itemId,
  body,
  noop,
  meta,
}: {
  itemId: string;
  /** 条目当前 body（渲染态判断「保存后手动改过」）。 */
  body?: string;
  /** 整理结果与原文一致（voiceFix.noop，2026-10-08 用户定案「一致换绿色」）：
   *  绿色 = 整理过且本来就干净；琥珀 = 整理过且有改动；保存后又手动改过
   *  = 蓝色铅笔（2026-10-08 用户定案「手动修改过的都变铅笔」——手动编辑
   *  优先于整理态展示）。 */
  noop?: boolean;
  /** 条目 metadata（2026-10-31 collector_89ac2640 铅笔改显式标记制）：edited
   *  只认 metadata.voiceEdited（编辑保存路径打标）——原「body ≠ voiceLog
   *  快照」推断会把 AI 的后续改写（quick-sheet 异步二次整理等未同步快照的
   *  路径）误判成手动，用户实锤「我没手动改过呀」。 */
  meta?: unknown;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  // 渲染态读镜像（readVoiceLogCached 按原始字符串缓存，卡片列表多实例
  // 无感；非订阅——挂 live query 太重）
  const entry = readVoiceLogCached().find((e) => e.itemId === itemId);
  // 手动修改优先于一切整理态（2026-10-08 用户定案「只要是我手动修改过的
  // 识别结果都要变成铅笔图标」）——判定改**显式标记制**（2026-10-31
  // collector_89ac2640）：voiceEdited 是编辑保存路径打的标（正文变化才带），
  // body 参数保留给 diff 弹窗的「现状」对照；AI 后续改写不经过编辑保存，
  // 不会再被「body ≠ 保存快照」推断误伤（存量已手改但无标记的条目退回
  // 整理态显示——误显绿的代价远小于误显铅笔，且 diff 弹窗仍可对照现状）
  const edited = !!(entry && (meta as { voiceEdited?: unknown } | null | undefined)?.voiceEdited);
  return (
    <>
      <button
        type="button"
        aria-label={edited ? t("vf.badgeAriaEdited") : t("vf.badgeAria")}
        title={
          edited
            ? t("vf.badgeTitleEdited")
            : noop
              ? t("vf.badgeTitleNoop")
              : t("vf.badgeTitle")
        }
        onClick={(e) => {
          e.stopPropagation(); // 不触发卡片 onClick（编辑/Q&A）
          setOpen(true);
        }}
        className={cn(
          // outline-hidden：徽标不画 UA 聚焦圈（2026-10-13 用户需求）
          "outline-hidden inline-flex size-5 items-center justify-center rounded-full border",
          edited
            ? "border-sky-500/25 bg-sky-500/10 text-sky-600/80 dark:text-sky-400/80"
            : noop
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600/80 dark:text-emerald-400/80"
              : "border-amber-500/25 bg-amber-500/10 text-amber-600/80 dark:text-amber-400/80"
        )}
      >
        {edited ? <Pencil className="size-2.5" /> : <Sparkles className="size-2.5" />}
      </button>
      {entry ? (
        <VoiceFixDiffDialog
          open={open}
          onOpenChange={setOpen}
          raw={entry.raw}
          ai={entry.ai ?? entry.final}
          // edited 模式块B 的 from（「保存时」文本）与徽标基准同口径：整理过
          // 的以 ai 为保存时文本（final 存量可能是整理前文本，见上）
          savedFrom={entry.ai ?? entry.final}
          current={body}
          ms={entry.ms}
          path={entry.path}
          itemId={itemId}
          noop={noop && !edited}
          edited={edited}
          meta={meta}
        />
      ) : (
        <Dialog
          open={open}
          onOpenChange={(v) => {
            if (!v) swallowGhostClick();
            setOpen(v);
          }}
        >
          <DialogContent className="sm:max-w-sm" {...guardDialogLeak}>
            <DialogHeader>
              <DialogTitle>{t("vf.diffTitle")}</DialogTitle>
            </DialogHeader>
            <p className="py-4 text-center text-sm text-muted-foreground">
              {t("vf.noRecord")}
            </p>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
