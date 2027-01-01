// ─── 通知「下一步指令」UI 两件套（2026-11-10 collector_8a66aa32 用户需求
//     「系统通知这边也要允许下一步指令，发回原会话，继续执行。点击按钮再
//     展开下一步指令的输入」）─── 从 notice-actions.tsx 拆出（行数守卫）。
// 数据面：metadata.continueSession 留痕（router 侧会话型通知写入，lib/notice
//     的 noticeContinueOf 解析）——与 notice.actions 数组独立，互不依赖
//     （actions 空、留痕在的通知也出 chip；反之亦然）。
// 交互：chip 点击 → 卡内 grid-rows 0fr↔1fr 展开输入行（周期输入行/调试授权
//     行同款形态——不弹第二层 Dialog，弹窗单显纪律）；textarea 多行
//     （ReviewContinueInput 同款：Enter 换行、⌘/Ctrl+Enter 发送、高度自增
//     封顶内滚）；「继续」emerald 绿（待阅「继续」同语义色一脉）。
// 提交：continueFromNotice（notice-action-writes.ts）——resume 派回产生本
//     通知的执行会话，sid 定位失败回落新会话（toast 如实区分），成功收起。
// 回复形态（2026-12-22 collector_f2c39629「像这种需要决策的反馈，为什么不
//     直接在 collector 那边提供输入入口呢？方便我直接回复啊！」）：通知在等
//     用户回复/决定时（noticeWantsReply），同一套 chip + 输入行换回复语义
//     ——chip 文案「回复」、占位「输入决定或回复…」、发送钮纸飞机；联动
//     状态（默认摊开/不抢焦点）在 notice-continue-state 的 useNoticeContinue。
import { useEffect, useRef, useState } from "react";
import { Check, MessageCircleQuestion, Play, Reply, Send } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { continuationTarget, originalExecution } from "@/lib/agent-execution";
import { useNoticeInput } from "./notice-input";
import { ExecutionOverride } from "@/components/agent-execution";
import { useT } from "@/i18n";
import { isTouch } from "@/lib/platform";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { continueFromNotice, followUpFromNotice, routeBySource } from "@/features/notice/notice-action-writes";
import { noticeContinueDraftOf, saveNoticeContinueDraft } from "@/features/notice/notice-continue-draft";
import { markNoticeContinueSent, submitNoticeDispatch } from "@/features/notice/notice-continue-state";
import { useHandoffReceipts } from "./handoff-receipts";
import { feedbackInstruction } from "./feedback-instruction";
import { noticeOf, ownerHandoff, noticeContinueOf, type NoticeContinue, type NoticeItem } from "@/lib/notice";

/** 「下一步指令」chip（挂 NoticeActionRow 的 chip 行——独立于 actions 数组）。
 * ask = 无会话可回的通知（HTTP 通知类）的「追问」形态（2026-11-23
 * collector_ea1562f4「像这种通知可以加上下一步指令嘛，方便我直接追问」）：
 * 同一交互语言（chip 展开 + AI 聊天输入行）。2026-11-25 collector_6ba60ed7
 * 起 ask 只是形态区别（图标/文案），交付全是**直接派**——仅项目路标的通知
 * 开新会话派到该项目（continueFromNotice），无路标的落收集箱由路由派发。
 * reply = 回复形态（等用户决定/回复的通知）：文案换「回复」，常态就是
 * 主色淡底的行动入口（data-reply，样式在 css/notices.css）——灰字「追问」
 * 没被认出是入口是本条的起因。 */
export function NoticeContinueChip({
  onClick,
  open,
  ask = false,
  sent = false,
  submitted = false,
  reply = false,
}: {
  onClick: () => void;
  open: boolean;
  ask?: boolean;
  /** 已发送过指令（2026-11-25 collector_a7364f0a）：图标换勾、文案「已发送」、
   *  灰态——点击仍可展开继续给下一条指令（下一步指令不是一次性动作，
   *  confirm 那种禁用语义不适用）。 */
  sent?: boolean;
  submitted?: boolean;
  /** 回复形态（等用户决定/回复的通知）。 */
  reply?: boolean;
}) {
  const { t } = useT();
  const label = submitted ? t("notice.nextStep.submitted") : sent
    ? t("notice.nextStep.sent")
    : t(reply ? "notice.nextStep.replyChip" : ask ? "notice.nextStep.askChip" : "notice.nextStep.chip");
  return (
    <button
      type="button"
      disabled={submitted}
      onClick={onClick}
      title={label}
      aria-expanded={open}
      data-reply={reply || undefined}
      data-sent={sent || undefined}
      className={cn(
        "notice-follow",
        "outline-hidden inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        open
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : sent
            ? "border-border bg-transparent text-muted-foreground hover:bg-muted"
            : reply
              ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
              : "border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400",
      )}
    >
      {submitted ? <Send className="size-3" /> : sent ? (
        <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
      ) : reply ? (
        <Reply className="size-3" />
      ) : ask ? (
        <MessageCircleQuestion className="size-3" />
      ) : (
        <Play className="size-3" />
      )}
      {label}
    </button>
  );
}

/** 展开的指令输入行（挂 NoticeActionRow 的行区，周期输入行同款 grid-rows
 * 收拢形态；DOM 常驻保输入态，收拢 invisible 不可聚焦；收起走 chip 再点
 * 一次——2026-11-20 collector_24a46ba4 起输入框为 AI 聊天形态，无独立
 * 取消钮）。cont 为 null = 无续做留痕的通知：提交走 followUpFromNotice
 * 落收集箱由路由派发（「追问」，2026-11-23 collector_ea1562f4），同一
 * 输入行交互。 */
export function NoticeContinueRow({
  item,
  cont,
  open,
  submission,
  onSubmitted,
  onDone,
  onSent,
  onFail,
  reply = false,
  choices = [], sent, selected, toggleCustom,
  quietMount = false,
}: {
  item: NoticeItem;
  cont: NoticeContinue | null;
  open: boolean;
  submission?: Promise<boolean>;
  onSubmitted?: (request: Promise<boolean>) => void;
  /** 派发**成功**后收尾（兼容旧调用方：与 onSent 二选一传）。 */
  onDone?: () => void;
  /** 定向派发拿到回执后才标记已发送，路由写入沿用乐观反馈。 */
  onSent?: () => void;
  /** 派发失败回滚（重新展开输入行；草稿已保留在本组件 state）。 */
  onFail?: () => void;
  /** 回复形态（等用户决定/回复的通知）：占位与发送钮换回复语义，提交带
   *  reply 标记——任务书把文本交代成「用户对待决定事项的答复」。 */
  reply?: boolean;
  choices?: { label: string; hint: string }[];
  sent?: boolean;
  selected?: string;
  toggleCustom?: () => void;
  /** 默认展开时不抢焦点，避免用户阅读时弹出键盘。 */
  quietMount?: boolean;
}) {
  const { t } = useT();
  // 草稿持久化（2026-12-13 collector_eaa96948「弹窗关掉就没了，害我又要
  // 重输」）：通知中心弹窗关闭会卸载整棵卡树（openList 快照），state 草稿
  // 随之蒸发——初始值从 localStorage 恢复、onChange 同步落盘，发送成功/
  // 清空即摘除。受控真源仍是本 state（乐观清空当帧生效），localStorage
  // 只是往返载体。
  const [draft, setDraft] = useState(() => noticeContinueDraftOf(item.id));
  const { text: next, execution } = draft;
  const split = noticeOf(item)?.kind === "feedback-pipeline" &&
    /^反馈(?:需要决策|需人工核实)(?:\s|·|$)/.test(item.title ?? "");
  const customer = split ? draft.customer.trim() : "";
  const customerRef = useNoticeInput(open && split, draft.customer);
  const [review, setReview] = useState(false);
  const message = split ? feedbackInstruction(next, customer) : next.trim();
  const overflow = split && message.length > 1500;
  const sendLabel = split ? t(customer ? "notice.nextStep.reviewCustomer" : "notice.nextStep.agentOnly")
    : t(reply ? "notice.nextStep.replySend" : "notice.nextStep.go");
  const origin = originalExecution(item.metadata);
  const receipts = useHandoffReceipts();
  const event = ownerHandoff(item);
  const route = !cont || routeBySource(cont) ? t("notice.nextStep.viaRouter")
    : (cont.sid || cont.key) && continuationTarget(execution ?? origin, origin, cont.where).canResume
      ? t("notice.nextStep.viaOrigin", { project: cont.project })
      : t("notice.nextStep.viaProject", { project: cont.project });
  const updateDraft = (value: typeof draft) => {
    setReview(false);
    setDraft({ ...value, unconfirmed: false });
    saveNoticeContinueDraft(item.id, value.text, value.execution, false, value.customer);
  };
  const [busy, setBusy] = useState(false);
  const ref = useNoticeInput(open, next);
  const rowRef = useRef<HTMLDivElement>(null);

  // 展开时聚焦输入并滚动让输入行可见（collector_b2a1478b「点击展开输入框时，
  // 要让输入框聚焦，并滚动到底部」）：不能在 effect 里立即 focus——点击后
  // 首帧样式重算前 computed visibility 仍是 hidden（收拢过渡未翻转），对
  // hidden 元素 focus 静默失败（通知中心已读区巨量卡片渲染时实测撞上）；
  // 统一放到展开过渡（200ms）完成后先滚后聚焦，此刻可见性/占位都已坐实。
  // 滚整行（rowRef：textarea+按钮行）而非单 textarea，「继续」按钮一起进
  // 视野；block:nearest 最小滚动＝长正文通知卡的输入行在视口外时滚到贴底
  // 可见，已在视口不動；smooth 服从 prefers-reduced-motion（项目动画纪律）。
  // 默认摊开的那一次（quietMount，回复形态）跳过聚焦与滚动，只摘标记。
  const skipFocus = useRef(quietMount && open);
  useEffect(() => {
    if (!open) return;
    if (skipFocus.current) {
      skipFocus.current = false;
      return;
    }
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t1 = window.setTimeout(() => {
      rowRef.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
      ref.current?.focus();
    }, 220);
    return () => window.clearTimeout(t1);
  }, [open]);
  // 定向派发的收起与回执分开。重开通知时也能接收原请求的结果。
  useEffect(() => {
    if (!submission) return;
    let active = true;
    const settle = (ok: boolean) => {
      if (!active) return;
      if (ok) {
        setDraft(noticeContinueDraftOf(item.id));
        (onSent ?? onDone)?.();
      } else {
        setDraft(prev => ({ ...prev, unconfirmed: true }));
        onFail?.();
      }
    };
    submission.then(settle, () => settle(false));
    return () => { active = false; };
  }, [submission, item.id, onSent, onDone, onFail]);

  const submit = (choice?: string, confirmed = false) => {
    if (busy || submission || (choice && sent)) return;
    if (!choice && (!open || overflow || (!next.trim() && !customer))) return;
    if (!choice && customer && !confirmed) return setReview(true);
    setReview(false);
    const text = choice || message;
    if (!text) return;
    const send = () => cont
      ? continueFromNotice(item, text, cont, undefined, { execution, reply })
      : followUpFromNotice(item, text, undefined, { execution, reply });
    if (cont && !routeBySource(cont) && !choice && !event && onSubmitted) {
      onSubmitted(submitNoticeDispatch(item, draft, send));
      return;
    }
    const track = event && receipts && !sent;
    if (track && !receipts.begin(event.key, choices.findIndex(c => c.label === choice))) return;
    setBusy(true);
    if (!choice) updateDraft({ text: "", customer: "", execution: undefined, unconfirmed: false });
    onSent?.();
    void (async () => {
      const ok = await send();
      if (track) receipts.finish(event.key, ok);
      setBusy(false);
      if (ok) {
        markNoticeContinueSent(item);
        onDone?.();
      } else {
        if (!choice) updateDraft(draft);
        onFail?.();
      }
    })();
  };

  return <>
    {choices.length > 0 && <div className="handoff-replies">
      {sent ? <p role="status"><Check size={16}/>{selected ? t("notice.nextStep.picked", { label: selected }) : t("notice.nextStep.sent")}</p> :
        <div className="handoff-options">
          {choices.map(({ label, hint }) => <button type="button" key={label} disabled={busy}
            onClick={() => submit(label)} aria-label={t("notice.nextStep.replyWith", { label })}>
            <strong>{label}<Send size={15} aria-hidden /></strong>
            {hint && <span>{hint}</span>}
          </button>)}
        </div>}
      <div className="handoff-tools">
        <span>{route}</span>
        <button type="button" aria-expanded={open} onClick={toggleCustom}>
          <Reply size={14}/>{t(open ? "notice.nextStep.collapse" : "notice.nextStep.custom")}
        </button>
      </div>
    </div>}
    <div
      className={cn(
        "grid motion-reduce:transition-none transition-[grid-template-rows,opacity,visibility] duration-200 ease-out",
        open ? "grid-rows-[1fr] visible opacity-100" : "grid-rows-[0fr] invisible opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        {/* AI 聊天输入框形态（2026-11-20 collector_24a46ba4「把继续按钮放到
            输入框中，做成常见的 AI 聊天输入框的形式」）：圆角容器框 +
            无边框 textarea + 框内右下角内嵌圆形发送钮（ChatGPT/Claude 同款
            布局——聚焦时底色高亮，按钮随内容有无亮起；收起走 chip
            再点一次，独立取消钮撤掉）。 */}
        <div
          ref={rowRef}
          className="notice-composer @container rounded-xl bg-muted/60 p-1.5 transition-colors focus-within:bg-muted"
        >
          {!choices.length && open && <div className="notice-route">{route}</div>}
          {draft.unconfirmed && !busy && <p role="status" className="px-1.5 py-1 text-xs text-amber-700 dark:text-amber-400">{t("notice.nextStep.noReceipt")}</p>}
          {split && <div className="px-1.5 pt-1 text-xs font-medium">{t("notice.nextStep.internal")}</div>}
          <textarea
            readOnly={busy || !!submission}
            aria-label={t(split ? "notice.nextStep.internal" : reply ? "notice.nextStep.replyChip" : "notice.nextStep.chip")}
            ref={ref}
            rows={split ? 2 : 3}
            value={next}
            onChange={(e) => updateDraft({ ...draft, text: e.target.value })}
            onKeyDown={(e) => {
              // ⌘/Ctrl+Enter 发送（Enter 让给换行——指令常是多步叙述），
              // 判定收敛 lib/primary-submit 单点（IME 组合态回车不触发）
              if (!isPrimarySubmit(e)) return;
              e.preventDefault();
              void submit();
            }}
            placeholder={split ? t("notice.nextStep.internalHint") :
              reply
                ? t("notice.nextStep.replyHint")
                : cont?.sid || cont?.key
                  ? t(isTouch ? "notice.nextStep.hintTouch" : "notice.nextStep.hint")
                  : t("notice.nextStep.askHint")
            }
            className="notice-input w-full bg-transparent px-1.5 text-sm outline-none"
          />
          {split && <>
            <div className="px-1.5 pt-1 text-xs font-medium">{t("notice.nextStep.customer")}</div>
            <textarea ref={customerRef} rows={2} readOnly={busy || !!submission}
              className="notice-input w-full bg-transparent px-1.5 text-sm outline-none"
              aria-label={t("notice.nextStep.customer")} placeholder={t("notice.nextStep.customerHint")}
              value={draft.customer} onChange={e => updateDraft({ ...draft, customer: e.target.value })}
              onKeyDown={e => { if (isPrimarySubmit(e)) { e.preventDefault(); submit(); } }} />
            {overflow && <p role="alert" className="px-1.5 text-xs text-destructive">{t("notice.nextStep.overflow", { n: message.length - 1500 })}</p>}
          </>}
          {review && customer ? <div className="rounded-lg bg-background p-2 text-sm">
            <p className="text-xs font-medium">{t("notice.nextStep.confirmHint")}</p>
            <p className="my-2 whitespace-pre-wrap break-words">{customer}</p>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setReview(false)}>{t("notice.nextStep.editReply")}</button>
              <button type="button" className="rounded-lg bg-emerald-700 px-3 py-2 text-white" onClick={() => submit(undefined, true)}>{t("notice.nextStep.confirmReply")}</button>
            </div>
          </div> : <div className="flex flex-wrap items-center justify-between gap-1">
            {open && <fieldset disabled={busy} className="contents"><ExecutionOverride origin={origin} value={execution ?? origin} onChange={(execution) => updateDraft({ ...draft, execution })} /></fieldset>}
            <button
              type="button"
              disabled={(!next.trim() && !customer) || overflow || busy || !!submission}
              onClick={() => void submit()}
              title={sendLabel}
              aria-label={sendLabel}
              className={split ? "ml-auto rounded-lg bg-emerald-700 px-3 py-2 text-xs text-white disabled:opacity-50" : "outline-hidden ml-auto flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white transition-colors hover:bg-emerald-600 disabled:bg-muted disabled:text-muted-foreground/60"}
            >
              {split ? sendLabel : reply ? <Send className="size-4" /> : <Play className="size-4" />}
            </button>
          </div>}
        </div>
      </div>
    </div>
  </>;
}

/** 便捷判定：通知有「下一步指令」留痕（resume 通道可用）。 */
export function hasNoticeContinue(item: NoticeItem): boolean {
  return noticeContinueOf(item) !== null;
}
