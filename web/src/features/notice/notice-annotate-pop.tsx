// ─── 通知中心·划选标注浮框（2026-12-05 collector_8833a99b 用户需求「通知
//     弹窗（多通知卡）允许划选添注，然后单个或批量发送到原会话继续执行」）───
// 与单通知弹窗的 NoticeQuotePop（即时发送）同源异形：通知中心是**多卡列表**，
// 划选落在哪张卡（卡片正文容器带 data-nq-body="<itemId>"）就给那张卡标注。
// 动作语义按用户定案拆双钮：
// - 「标注」：**只存不发**——进暂存区（notice-drafts），
//   卡上即刻出现标注块，可继续划选标别的卡片；之后 footer「发送标注（N）」
//   批量派回各通知原会话；
// - 「发送」（⌘/Ctrl+Enter）：急用场景，标注完立即 resume 派回原会话（continueFromNotice
//   同通道：sid/key resume、仅项目路标开新会话、无路标落收集箱追问兜底——
//   诚实降级语义与「追问」链路一致）。
// 捕获/定位/滚动跟随/外点收起交互细则与 NoticeQuotePop 同款（共享纯函数
// 与 hook 在 quote-capture.ts）；2026-12-05 collector_db95bbf9 划选稳定
// 口径同步：拖选稳定后弹、浮框不抢焦点、copy 自动收起、指纹防重弹不清
// 选区（纯划选复制不冲突）、不自动聚焦输入框。
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookmarkPlus, Loader2, Send, X } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { toast } from "sonner";
import { isTouch } from "@/lib/platform";
import { isPrimarySubmit, PRIMARY_SUBMIT_KEY } from "@/lib/primary-submit";
import { useExitKeep } from "@/lib/enter-exit";
import { continueFromNotice, followUpFromNotice } from "@/features/notice/notice-action-writes";
import { addDraft } from "@/features/notice/notice-drafts";
import { useQuotePosition } from "./quote-position";
import { useNoticeInput } from "./notice-input";
import { useQuoteCapture, type QuoteSel } from "@/features/notice/quote-capture";
import { noticeContinueOf, type NoticeItem } from "@/lib/notice";

const QUOTE_SHOW = 90;

/** 捕获态：选区快照 + 归属的通知条目 id（划中的那张卡）。 */
interface AnnotateSel {
  itemId: string;
  sel: QuoteSel;
}

/** 通知中心多卡划选 → 标注浮框。挂 NoticeCenterHost（列表在开 + 非多选
 *  模式——多选下划选会与 checkbox 操作互扰，浮框不弹）；items = 宿主池
 *  （按捕获到的 itemId 解析条目本体，发送要 title/body/metadata 全量）。 */
export function NoticeAnnotatePop({ items }: { items: NoticeItem[] }) {
  const { t } = useT();
  const [got, setGot] = useState<AnnotateSel | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  // 本轮选区已提交/已收起标记（防重）：state 更新是异步的，同一事件循环里的
  // 重复触发（双击、事件重放）闭包里 got 都还活着——ref 同步置位拦住
  const doneRef = useRef(false);
  // 退场镜像（useExitKeep 200ms 内 got 已 null）：冻结末次引用供退场帧渲染
  const lastRef = useRef<AnnotateSel | null>(null);
  useEffect(() => {
    if (got) {
      lastRef.current = got;
      doneRef.current = false; // 新选区 = 新一轮可提交
    }
  }, [got]);
  const { visible, leaving } = useExitKeep(got !== null, 200);
  const taRef = useNoticeInput(visible, note);
  useQuotePosition(popRef, visible ? got?.sel ?? null : null);
  // 收起 latest-ref：外点 effect 依赖 [visible] 不随 got 重建，经 ref 取
  // 最新闭包（NoticeQuotePop 同款）
  const dismissRef = useRef<() => void>(() => {});

  // 划选稳定捕获（共享 hook，collector_db95bbf9）：拖选中不弹、copy 自动
  // 收起、指纹防重弹——match 按 [data-nq-body] 归属到划中的那张卡
  const { registerDismissed } = useQuoteCapture({
    match: (node) => {
      const el = node instanceof Element ? node : node.parentElement;
      return el?.closest("[data-nq-body]")?.getAttribute("data-nq-body") ?? null;
    },
    pop: popRef,
    onCapture: (g) => setGot({ itemId: g.key, sel: g.sel }),
    copyActive: () => visible,
    onCopyDismiss: () => dismissRef.current(),
  });

  const dismiss = () => {
    // 不清文档选区（collector_db95bbf9：纯划选复制不冲突）；改记选区指纹
    // 防「关了又弹」（NoticeQuotePop 同款）
    doneRef.current = true;
    const cur = got ?? lastRef.current;
    if (cur) registerDismissed(cur.sel);
    setGot(null);
    setNote("");
  };
  useEffect(() => {
    dismissRef.current = dismiss;
  });

  // 点浮框外任意处收起（外点 = 放弃，草稿随之清掉，与 ✕ 同语义——
  // collector_20f0bc4e 定案口径，NoticeQuotePop 同款）。拖选自身的
  // pointerdown 在浮框出现之前（划选稳定后才弹），不会误伤。
  useEffect(() => {
    if (!visible) return;
    const onDown = (e: PointerEvent) => {
      if (popRef.current?.contains(e.target as Node)) return;
      dismissRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [visible]);

  const snap = got ?? lastRef.current;

  /** 「标注」：只存不发——进暂存区，浮框收起继续标下一段。
   *  doneRef 防重（双击/同 tick 重复触发只落一条——state 异步更新窗口里
   *  闭包 got 恒活，ref 同步置位才是硬闸）。 */
  const annotate = () => {
    if (doneRef.current || !got || !note.trim()) return;
    doneRef.current = true;
    addDraft(got.itemId, got.sel.text, note);
    toast.success(t("notice.draft.saved"));
    dismiss();
  };

  /** 「发送」：急用立即派——乐观收起，失败回滚快照 + 草稿让浮框重现。 */
  const sendNow = () => {
    if (doneRef.current || busy || !got) return;
    const text = note.trim();
    if (!text) return;
    doneRef.current = true;
    const it = items.find((x) => x.id === got.itemId) ?? null;
    const snapGot = got;
    // 不清选区（collector_db95bbf9）：记指纹防收起后残留选区重弹
    registerDismissed(snapGot.sel);
    setBusy(true);
    setNote("");
    setGot(null);
    void (async () => {
      const ok = it
        ? await sendNoticeAnnotation(it, text, snapGot.sel.text)
        : false;
      setBusy(false);
      if (!ok) {
        setNote(text);
        setGot(snapGot);
      }
    })();
  };

  if (!visible || !snap) return null;
  const showText =
    snap.sel.text.length > QUOTE_SHOW ? snap.sel.text.slice(0, QUOTE_SHOW) + "…" : snap.sel.text;

  // Portal 到 body（NoticeQuotePop 同理——Dialog 的进场 transform 会劫持
  // fixed 包含块、正文区 overflow 裁浮框边缘）
  return createPortal(
    <div
      ref={popRef}
      data-nq-pop=""
      className={cn(
        "fixed z-50 overflow-y-auto rounded-xl border border-border bg-popover p-2 shadow-lg",
        leaving ? "pill-leave" : "animate-pill-in",
      )}
    >
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5 h-4 w-0.5 shrink-0 rounded-full bg-primary/70" />
        <p className="line-clamp-2 min-w-0 flex-1 text-xs leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{showText}</p>
        <button
          type="button"
          aria-label={t("notice.q.close")}
          onClick={dismiss}
          className="outline-hidden shrink-0 rounded-md p-0.5 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-1.5 rounded-lg border border-border bg-transparent p-1 pl-2.5 transition-colors focus-within:bg-muted/60">
        <textarea
          ref={taRef}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (!isPrimarySubmit(e)) return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) sendNow();
          }}
          placeholder={isTouch ? t("notice.draft.hintTouch") : t("notice.draft.hint", {
            key: PRIMARY_SUBMIT_KEY === "mod+Enter" ? "⌘ Enter" : "Ctrl Enter",
          })}
          className="notice-input w-full min-w-0 bg-transparent text-sm outline-none"
        />
        <div className="flex items-center justify-end gap-1.5 px-0.5 pb-0.5">
          <button
            type="button"
            disabled={busy || !note.trim()}
            onClick={annotate}
            title={t("notice.draft.annotateTitle")}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-foreground/10 hover:text-foreground disabled:opacity-50"
          >
            <BookmarkPlus className="size-3.5" />
            {t("notice.draft.annotate")}
          </button>
          <button
            type="button"
            disabled={busy || !note.trim()}
            onClick={sendNow}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            title={t("notice.draft.send")}
            className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            {t("notice.draft.send")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 单条标注发送（浮框「发送」与卡上标注块的发送钮共用）：有 continueSession
 *  留痕 resume 派回原会话；无留痕走「追问」兜底（落收集箱由路由派发——
 *  现有链路的诚实降级，2026-11-25 collector_6ba60ed7 直接派口径）。 */
export async function sendNoticeAnnotation(
  item: NoticeItem,
  note: string,
  quote: string,
): Promise<boolean> {
  const cont = noticeContinueOf(item);
  return cont
    ? continueFromNotice(item, note, cont, quote)
    : followUpFromNotice(item, note, quote);
}
