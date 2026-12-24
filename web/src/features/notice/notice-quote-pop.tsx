// ─── 单通知弹窗：选中文本追加指令（2026-11-23 collector_1bc72435 用户
//     需求「单通知弹窗那边，要支持选中文本，然后在旁边的 pop 框内追加
//     指令。这个追加的指令会连同选中（引用）的文本，一同放到同一会话
//     下继续推进」）───
// 形态：正文里拖选一段 → 选区旁浮出小 pop（pill 进场），框内带引用预览
// + 指令输入 + 发送钮（NoticeContinueRow 的 AI 聊天输入框同款内嵌圆形
// 发送钮）；提交走 continueFromNotice(item, 指令, cont, 引用)——resume 派回
// 产生本通知的原会话，指令与引用片段一起进任务书（notice-action-writes
// 的 brief 引用段）。与 NoticeActionRow 的「下一步指令」chip 同通道共存：
// chip 是通读后主动续做，本组件是「指着这段话说」的快捷路径。
// 交互细则（2026-12-05 collector_db95bbf9 划选稳定口径收口）：
// - 划选稳定后弹：拖选（pointer 按住）期间不弹，pointerup 后 settle 一拍
//   再捕获；键盘选区退化为长防抖——共享 hook useQuoteCapture；
// - 纯划选复制不冲突：浮框不抢焦点（文档选区不塌，⌘C/右键拷贝照常），
//   copy 命中即自动收起；收起不清文档选区，改走选区指纹防重弹（残留
//   选区再触发 selectionchange 不重开，重新拖选边界变化照常弹）；
// - 不自动聚焦输入框（撤销 collector_3f9707db）：点入输入才聚焦；
// - 捕获后引用冻结（选区随后塌掉不影响已捕获内容），新选区覆盖旧引用；
// - 弹窗正文滚动时锚点 Range 跟随重算（fixed 定位不脱节）；Range 失效
//   （内容卸载）保持末次坐标；
// - 不是第二层 Dialog——锚定浮层（复制按钮/水滴手柄同族），弹窗单显
//   规矩不涉及；进出场 pill-in/pill-leave（fixed 元素动画纪律）。
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Play, X } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { isTouch } from "@/lib/platform";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { useExitKeep } from "@/lib/enter-exit";
import { continueFromNotice, followUpFromNotice } from "@/features/notice/notice-action-writes";
import { markNoticeContinueSent } from "@/features/notice/notice-continue-state";
import { useQuotePosition } from "./quote-position";
import { useNoticeInput } from "./notice-input";
import { useQuoteCapture, type QuoteSel } from "@/features/notice/quote-capture";
import type { NoticeContinue, NoticeItem } from "@/lib/notice";

/** 引用正文展示截断（90 字封顶；完整引用进任务书，上限 1500 在共享模块）。 */
const QUOTE_SHOW = 90;

/** 选区旁的追加指令浮框（仅单通知弹窗挂载；cont 为 null = 无续做留痕的
 * 通知走「追问」：提交落收集箱由路由派发，2026-11-23 collector_ea1562f4）。 */
export function NoticeQuotePop({
  item,
  cont,
  bodyRef,
}: {
  item: NoticeItem;
  cont: NoticeContinue | null;
  /** 单通知弹窗正文容器 ref（选区判定边界）。 */
  bodyRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useT();
  const [sel, setSel] = useState<QuoteSel | null>(null);
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  // 退场镜像（useExitKeep 200ms 内 sel 已 null）：冻结末次引用供退场帧渲染
  const lastSelRef = useRef<QuoteSel | null>(null);
  useEffect(() => {
    if (sel) lastSelRef.current = sel;
  }, [sel]);
  const { visible, leaving } = useExitKeep(sel !== null, 200);
  const taRef = useNoticeInput(visible, next);
  useQuotePosition(popRef, visible ? sel : null);
  // 收起 latest-ref：外点 effect 依赖 [visible] 不随 sel 重建，经 ref 取
  // 最新闭包（旧闭包里的 sel 是旧值，指纹会记错）
  const dismissRef = useRef<() => void>(() => {});

  // 划选稳定捕获（共享 hook，collector_db95bbf9）：拖选中不弹、copy 自动
  // 收起、指纹防重弹——细则见 quote-capture.ts
  const { registerDismissed } = useQuoteCapture({
    match: (node) => (bodyRef.current?.contains(node) ? "single" : null),
    pop: popRef,
    onCapture: (got) => setSel(got.sel),
    copyActive: () => visible,
    onCopyDismiss: () => dismissRef.current(),
  });

  const dismiss = () => {
    // 不清文档选区（collector_db95bbf9：纯划选复制不冲突——✕ 收起后
    // ⌘C/右键拷贝仍可用）；改记选区指纹防「关了又弹」（残留选区再触发
    // selectionchange 指纹相同不重开，重新拖选边界变化照常弹）
    const cur = sel ?? lastSelRef.current;
    if (cur) registerDismissed(cur);
    setSel(null);
    setNext("");
  };
  useEffect(() => {
    dismissRef.current = dismiss;
  });

  // 点浮框外任意处收起（2026-11-28 collector_20f0bc4e「点弹窗的其他地方，
  // 这个 pop 还不会消失了」）：外点 = 放弃，草稿随之清掉（与 ✕ 同语义）。
  // 拖选自身的 pointerdown 在浮框出现之前（划选稳定后才弹），不会误伤；
  // 浮框内部点击（输入/发送）contains 短路。
  useEffect(() => {
    if (!visible) return;
    const onDown = (e: PointerEvent) => {
      if (popRef.current?.contains(e.target as Node)) return;
      dismissRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [visible]);

  // 乐观提交（2026-11-25 collector_a7364f0a「点击发送 UI 要立即变化」）：
  // 点击当帧收起浮框（清选区），派发后台跑；失败回滚引用快照 + 草稿让浮框
  // 重新出现（错误 toast 已在 writes 侧发）。
  const submit = () => {
    if (busy || !sel) return;
    const text = next.trim();
    if (!text) return;
    const snapSel = sel;
    // 不清选区（collector_db95bbf9）：记指纹防收起后残留选区重弹
    registerDismissed(snapSel);
    setBusy(true);
    setNext("");
    setSel(null);
    void (async () => {
      const ok = cont
        ? await continueFromNotice(item, text, cont, snapSel.text)
        : await followUpFromNotice(item, text, snapSel.text);
      setBusy(false);
      if (ok) {
        markNoticeContinueSent(item);
      } else {
        setNext(text);
        setSel(snapSel);
      }
    })();
  };

  const snap = sel ?? lastSelRef.current;
  if (!visible || !snap) return null;
  const showText =
    snap.text.length > QUOTE_SHOW ? snap.text.slice(0, QUOTE_SHOW) + "…" : snap.text;

  // Portal 到 body（2026-11-28 collector_20f0bc4e「pop 右侧被弹窗截断」）：
  // 原挂在 ViewerDialog 内容树里——Dialog 的进场 transform 会把 fixed 的
  // 包含块劫持到弹窗元素、正文区 overflow 一并裁剪浮框右缘。锚点坐标本就
  // 是 viewport 坐标（place 用 getBoundingClientRect），portal 后定位不变、
  // 裁剪解除；z-50 低于 Dialog 层级也没关系——portal 后 DOM 序在最后，
  // 同 z 下后来居上。
  return createPortal(
    <div
      ref={popRef}
      data-nq-pop=""
      // fixed 浮框：锚选区坐标；pill 进出场（motions.css）
      className={cn(
        "fixed z-50 overflow-y-auto rounded-xl border border-border bg-popover p-2 shadow-lg",
        leaving ? "pill-leave" : "animate-pill-in",
      )}
    >
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5 h-4 w-0.5 shrink-0 rounded-full bg-emerald-500/60" />
        <p className="line-clamp-2 min-w-0 flex-1 text-xs leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">
          {showText}
        </p>
        <button
          type="button"
          aria-label={t("notice.q.close")}
          onClick={dismiss}
          className="outline-hidden shrink-0 rounded-md p-0.5 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-1.5 flex items-end gap-1.5 rounded-lg border border-border bg-transparent p-1 pl-2.5 transition-colors focus-within:bg-muted/60">
        <textarea
          ref={taRef}
          rows={3}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          onKeyDown={(e) => {
            // ⌘/Ctrl+Enter 发送（Enter 换行——同 NoticeContinueRow 口径）
            if (!isPrimarySubmit(e)) return;
            e.preventDefault();
            void submit();
          }}
          placeholder={t(isTouch ? "notice.q.hintTouch" : "notice.q.hint")}
          className="notice-input w-full flex-1 min-w-0 bg-transparent text-sm outline-none"
        />
        <button
          type="button"
          disabled={!next.trim() || busy}
          onClick={() => void submit()}
          title={t(cont?.sid || cont?.key ? "notice.q.go" : "notice.q.send")}
          aria-label={t(cont?.sid || cont?.key ? "notice.q.go" : "notice.q.send")}
          className="outline-hidden flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white transition-colors hover:bg-emerald-600 disabled:bg-muted disabled:text-muted-foreground/60"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
        </button>
      </div>
    </div>,
    document.body,
  );
}
