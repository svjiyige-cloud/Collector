// ─── 通知「下一步指令」已发送状态（2026-11-25 collector_a7364f0a 用户实锤
//     「点击发送 UI 要立即变化，乐观更新嘛」）───
// 点击即收起输入行。直派显示「已提交」，收到派发键后转「已发送」。
// 只有成功才落 metadata.noticeContinueSent，失败恢复输入行与草稿。
// 单独成文件而不是塞进 notice-action-writes：那个文件贴着 550 行守卫。
import { useMemo, useState } from "react";
import type { Item } from "@/lib/realtime";
import { blockedWrite } from "@/lib/write-guard";
import { queueMetaPatch } from "@/lib/meta-patch";
import { useHandoffReceipts } from "./handoff-receipts";
import { handoffReply } from "@/lib/handoff-reply";
import { ownerHandoff, noticeContinueOf, noticeContinueSentOf, noticeWantsReply, type NoticeItem } from "@/lib/notice";
import { hasNoticeContinueDraft, noticeContinueDraftOf, saveNoticeContinueDraft } from "@/features/notice/notice-continue-draft";

/** 落库已发送留痕（幂等；行级权限不通过时静默——本地乐观态已在）。只提交
 *  本次要置的键，由 lib/meta-patch 按服务端最新行合并写回——不再拿手里的
 *  metadata 整列覆盖：回复紧急提醒时客户端手里的 incident 可能停在上一版
 *  （「等你决定」），整列写回会把值守台刚写的后续状态盖旧（2026-12-24
 *  collector_85e6ae4c：已关提醒的状态被回复时整列回写盖回「等你决定」）。 */
export function markNoticeContinueSent(item: NoticeItem): void {
  if (ownerHandoff(item) || blockedWrite([item as Item])) return;
  if (noticeContinueSentOf(item) !== null) return;
  queueMetaPatch(item.id, { set: { noticeContinueSent: Date.now() } });
}

// 关闭弹窗会卸载卡片。重开时接回同一请求，避免把待确认原文当成新草稿重发。
// 仅在当前页面持有 Promise，刷新后仍按未确认草稿恢复，不自动重试。
const dispatches = new Map<string, Promise<boolean>>();

export function submitNoticeDispatch(item: NoticeItem, draft: ReturnType<typeof noticeContinueDraftOf>, send: () => Promise<boolean>) {
  const pending = dispatches.get(item.id);
  if (pending) return pending;
  saveNoticeContinueDraft(item.id, draft.text, draft.execution, true, draft.customer);
  const request = Promise.resolve().then(send).catch(() => false).then(ok => {
    if (ok) {
      const saved = noticeContinueDraftOf(item.id);
      if (saved.unconfirmed && saved.text === draft.text && saved.customer === draft.customer) saveNoticeContinueDraft(item.id, "");
      markNoticeContinueSent(item);
    }
    return ok;
  }).finally(() => dispatches.delete(item.id));
  dispatches.set(item.id, request);
  return request;
}

/** 已发送态 hook（NoticeActionRow 用）：stored = 行级持久标记，local = 本
 *  轮乐观态（派发成功但不方便等广播落地时的弥合窗同款）。 */
export function useNoticeContinueSent(item: NoticeItem) {
  const stored = useMemo(() => noticeContinueSentOf(item) !== null, [item]);
  const [local, setLocal] = useState(false);
  return {
    sent: stored || local,
    markLocal: () => setLocal(true),
    clearLocal: () => setLocal(false),
  };
}

/** 「下一步指令 / 追问 / 回复」chip 与输入行的联动状态（NoticeActionRow 消费；
 *  2026-12-22 collector_f2c39629 从 notice-actions.tsx 收拢到这儿——那个文件
 *  贴着 550 行守卫，回复形态的判定也一并归口本文件）。
 *  - cont：续做留痕（noticeContinueOf）——resume 原会话 / 仅项目路标开新会话；
 *  - reply：通知在等用户回复/决定（noticeWantsReply）——chip 换「回复」语义，
 *    输入行**默认摊开**（未读且没回复过）：读完就能原地回，不用先找 chip；
 *  - open 初值 = 本机有草稿（弹窗重开草稿行自动展开，collector_eaa96948）
 *    ∪ 回复形态默认摊开；
 *  - quiet：本次展开是默认摊开（不是用户点的 chip）——输入行挂载首帧不抢
 *    焦点不滚动。通知中心一开就弹软键盘、把正在读的列表滚走，是打扰不是
 *    方便；用户点 chip 展开照常聚焦（NoticeContinueRow 既有行为）。 */
export function useNoticeContinue(item: NoticeItem, read = false) {
  const cont = useMemo(() => noticeContinueOf(item), [item]);
  const reply = useMemo(() => noticeWantsReply(item), [item]);
  const sent = useNoticeContinueSent(item);
  const handoff = ownerHandoff(item);
  const receipts = useHandoffReceipts();
  const receipt = handoff && receipts?.get(handoff.key);
  const answered = !!receipt || sent.sent;
  // 定时任务的周期、停用等操作可与快捷回复并存。只有 confirm 已经提供了答复入口。
  const note = handoff?.note;
  const choices = useMemo(() => reply && note ? handoffReply(note).choices : [], [reply, note]);
  const [submission, setSubmission] = useState(() => dispatches.get(item.id));
  const [init] = useState(() => {
    const draft = hasNoticeContinueDraft(item.id);
    const auto = reply && !choices.length && !read && !answered;
    return { open: !submission && (draft || auto), quiet: auto && !draft };
  });
  const [open, setOpen] = useState(init.open);
  const [quiet, setQuiet] = useState(init.quiet);
  const ask = !(cont && (cont.sid || cont.key));
  return {
    cont,
    reply,
    chip: {
      ask,
      open,
      submitted: !!submission,
      sent: answered && !open && !submission,
      reply,
      onClick: () => {
        setQuiet(false);
        setOpen((v) => !v);
      },
    },
    row: {
      item,
      cont,
      open,
      reply,
      choices,
      sent: answered,
      selected: receipt ? choices[receipt.choice]?.label : undefined,
      toggleCustom: () => { setQuiet(false); setOpen(v => !v); },
      quietMount: quiet,
      submission,
      onSubmitted: (request: Promise<boolean>) => {
        setSubmission(request);
        setOpen(false);
      },
      onSent: () => {
        setSubmission(undefined);
        setOpen(false);
        sent.markLocal();
      },
      onFail: () => {
        setSubmission(undefined);
        sent.clearLocal();
        setOpen(true);
      },
    },
  };
}
