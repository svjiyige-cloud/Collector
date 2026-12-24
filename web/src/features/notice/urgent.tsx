import { useT } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { claimSounds } from "@/lib/sound-claim";
import { isAndroidApp, isDesktop } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { currentScopeTag } from "@/lib/account-scope";
import { desktopUrgent, type UrgentSignal } from "./desktop-urgent";
import { playNoticeSound } from "@/lib/notice-sound";
import { Siren } from "lucide-react";
import { HandoffReport, handoffTitle } from "./HandoffReport";
import { NoticeContinueRow } from "./notice-continue";
import { useNoticeContinue } from "./notice-continue-state";
import { handoffReply } from "@/lib/handoff-reply";
import { noticeWantsReply, noticeOf, ownerHandoff } from "@/lib/notice";
import type { Item } from "@/lib/realtime";
// A version may be broadcast to several notices. A newer non-blocked version
// supersedes the old one even while individual rows are still syncing.
export function urgentQueue(items: Item[], uid: string | null) {
  const newest = new Map<string, {version: number; item: Item}>();
  for (const item of items) {
    if (!uid || item.ownerUid !== uid || item.shareToUid || ("projectId" in item && item.projectId) || !noticeOf(item)) continue;
    const event = item.metadata?.incident as {id: string; version: number} | undefined;
    if (!event?.id || typeof event.version !== "number") continue;
    const prev = newest.get(event.id);
    if (!prev || prev.version < event.version ||
        (prev.version === event.version && !ownerHandoff(prev.item)))
      newest.set(event.id, {version: event.version, item});
  }
  return [...newest.values()].flatMap(({item}) => {
    const event = ownerHandoff(item);
    return event ? [{item, event}] : [];
  });
}

export function UrgentGate({queue, onOpen, sound, suspend}: {
  queue: ReturnType<typeof urgentQueue>;
  onOpen: (item: Item) => void;
  sound: boolean;
  suspend: boolean;
}) {
  const { t } = useT();
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const ref = useRef<HTMLDialogElement>(null);
  const pending = queue.filter(({event}) => !opened.has(event.key));
  const current = suspend ? undefined : pending[0];
  const key = current?.event.key;
  const scope = isDesktop && sound ? currentScopeTag() : null;
  const desk = useRef<ReturnType<typeof desktopUrgent> | null>(null);
  useEffect(() => {
    if (!scope) return;
    const listener = desktopUrgent(scope);
    desk.current = listener;
    const unlisten = import("@tauri-apps/api/event").then(({ listen }) =>
      listen<UrgentSignal>("rt-urgent", ({ payload }) => {
        if (desk.current === listener) void listener.receive(payload, "stream");
      })
    ).catch(() => {
      logDiag("urgent-stream", "listener unavailable", "warn");
    });
    return () => {
      desk.current = null;
      listener.close();
      void unlisten.then(off => off?.()).catch(() => {});
    };
  }, [scope]);
  useEffect(() => {
    const reopen = () => {
      if (!document.hidden) setOpened(new Set());
    };
    document.addEventListener("visibilitychange", reopen);
    return () => document.removeEventListener("visibilitychange", reopen);
  }, []);
  useEffect(() => {
    if (!key || !ref.current) return;
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("#urgent-title")?.focus({ preventScroll: true });
    return () => dialog.close();
  }, [key]);
  useEffect(() => {
    if (!sound || !key) return;
    if (isDesktop) {
      if (!scope || !current || !desk.current) return;
      const listener = desk.current;
      const { id, version } = current.event;
      const signal = { scope, id, version, blocked: true };
      let active = true;
      queueMicrotask(() => { if (active) void listener.receive(signal, "dialog"); });
      return () => {
        active = false;
        void listener.receive({ ...signal, blocked: false }, "dialog");
      };
    }
    let active = true;
    let stop: (() => void) | undefined;
    const ring = () => {
      if (!active || (isAndroidApp && document.hidden)) return;
      document.removeEventListener("visibilitychange", ring);
      void claimSounds(["urgent:" + key]).then(won => {
        if (active && won.size) stop = playNoticeSound("urgent", true);
      });
    };
    // A hidden Android WebView leaves the first chance to the service.
    // On resume only ring if neither it nor another device claimed this version.
    if (isAndroidApp && document.hidden) document.addEventListener("visibilitychange", ring);
    else queueMicrotask(ring);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", ring);
      stop?.();
    };
  }, [key, sound, scope]);
  if (!current) return null;
  const {item, event} = current;
  const quick = noticeWantsReply(item) && handoffReply(event.note).choices.length > 0;
  const showNotice = () => {
    setOpened(prev => new Set(prev).add(event.key));
    onOpen(item);
  };
  return (
    <dialog ref={ref} role="alertdialog" aria-labelledby="urgent-title" aria-describedby="urgent-note"
      onCancel={e => e.preventDefault()} onKeyDown={e => e.stopPropagation()}
      className="handoff-gate m-auto max-h-[85dvh] w-[min(37rem,92vw)] rounded-2xl bg-background p-5 text-foreground shadow-2xl backdrop:bg-black/55">
      <div className="flex items-center gap-2 text-sm font-semibold text-red-600 dark:text-red-400">
        <Siren size={19} aria-hidden /> {t("urgent.title")}
        {pending.length > 1 && <span className="ml-auto">{t("urgent.more", { n: pending.length - 1 })}</span>}
      </div>
      <h2 id="urgent-title" tabIndex={-1} className="my-3 text-lg font-semibold break-words outline-none">
        {handoffTitle(item.title || t("urgent.decision")).heading}
      </h2>
      <div id="urgent-note">
        <HandoffReport note={event.note || t("urgent.hint")} quick={quick} title="" body="" />
      </div>
      {quick && <GateReplies key={event.key} item={item} showNotice={showNotice} />}
      <p className="mt-4 text-xs text-muted-foreground">{t("urgent.repeat")}</p>
      <button type="button" className="mt-4 w-full rounded-xl bg-muted px-4 py-3 text-sm font-semibold hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={showNotice}>{quick ? t("urgent.view") : t("urgent.now")}</button>
    </dialog>
  );
}

// 点击即停止响铃并进入原通知，回执和失败回滚由两个视图共享。
function GateReplies({item, showNotice}: {item: Item; showNotice: () => void}) {
  const { row } = useNoticeContinue(item);
  return <NoticeContinueRow {...row} open={false} toggleCustom={showNotice} onSent={showNotice} />;
}
