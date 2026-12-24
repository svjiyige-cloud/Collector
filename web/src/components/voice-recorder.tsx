import { useEffect, useRef, useState } from "react";
import { AudioLines, Check, Mic, Pause, PencilLine, Trash2 } from "lucide-react";
import { Sheet, SheetContent } from "@unified-service/ui/components/sheet";
import { cn } from "@unified-service/ui/lib/utils";
import { hasMentionIntent } from "@/features/items/mention-targets";
import { useT } from "@/i18n";
import type { useMobileVoice, VoiceDraft } from "@/lib/mobile-voice";

type Recorder = ReturnType<typeof useMobileVoice>;
type Props = { onExpand?: (draft: VoiceDraft) => void; voice: Recorder; onConfirm: (draft: VoiceDraft) => void };

function Timeline({ draft, levels }: { draft: VoiceDraft; levels: Recorder["levels"] }) {
  const bars = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!draft.since) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [draft.since]);
  useEffect(() => {
    if (!draft.since) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (motion.matches || !bars.current) return;
      const samples = levels.current;
      const nodes = bars.current.children;
      for (let i = 0; i < nodes.length; i++) {
        const amplitude = samples[i + samples.length - nodes.length] ?? 0;
        (nodes[i] as HTMLElement).style.transform = 'scaleY(' + (0.09 + 0.91 * amplitude) + ')';
      }
    }, 64);
    return () => clearInterval(timer);
  }, [draft.since, levels]);
  const seconds = Math.floor((draft.elapsed + (draft.since ? Math.max(0, now - draft.since) : 0)) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return <>
    <span className="font-medium tabular-nums text-foreground/80">{pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}</span>
    {draft.phase !== "review" && <div className="recorder-levels" ref={bars} aria-hidden>
      {Array.from({ length: 52 }, (_, i) => <i key={i} />)}
    </div>}
  </>;
}

export function VoiceRecorder({ voice, onConfirm, onExpand, compact = false }: Props & { compact?: boolean }) {
  const { t } = useT();
  const draft = voice.preview;
  const transcript = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = transcript.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [draft?.text]);
  if (!draft) return null;
  const review = draft.phase === "review";
  const pending = draft.phase === "finishing";
  const status = review ? "vo.review" : pending ? "vo.finishing" : draft.phase === "starting" ? "vo.starting" : "vo.listening";
  const copyClass = cn("block w-full resize-none overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground",
    compact ? "h-20 text-base leading-6" : "h-[clamp(6rem,20svh,14rem)] text-xl leading-relaxed");
  return <section aria-label={t("vo.title")} inert={!voice.state} data-no-shrink
    className={cn("flex flex-col", compact ? "recorder-compact gap-3 rounded-2xl bg-muted/55 p-3" : "gap-6")}>
    <div className="recorder-header">
      <span className="flex items-center gap-2 font-medium" role="status">
        {review ? <PencilLine className="size-4" /> : <AudioLines className="size-5 recorder-accent" />}
        {t(status)}
      </span>
      {review && onExpand ?
        <button className="h-8 recorder-accent" type="button" disabled={!draft.text.trim() || voice.discarding} onClick={() => onExpand(draft)}>{t("vo.expand")}</button> :
        <Timeline draft={draft} levels={voice.levels} />}
    </div>
    {review ? <textarea readOnly={voice.discarding} className={cn(copyClass, "rounded-xl bg-muted/50 px-3 py-2 outline-none focus-visible:ring-1 focus-visible:ring-foreground/20")}
      aria-label={t("vo.transcript")} placeholder={t("vo.type")} value={draft.text}
      onChange={e => voice.edit(e.target.value)} /> :
      <div className={copyClass} ref={transcript}>
        {draft.text || <span className="text-muted-foreground/75">{t(draft.phase === "listening" ? "vo.startSpeak" : status)}</span>}
      </div>}
    <div className={cn("flex items-center gap-2 text-sm font-medium [&_button]:inline-flex [&_button]:items-center [&_button]:justify-center [&_button]:gap-1.5 [&_button]:rounded-full [&_button]:disabled:opacity-45 [&_svg]:size-4",
      compact ? "[&_button]:h-10" : "[&_button]:h-12")}>
      {voice.discarding ? <>
        <button type="button" className="flex-1 bg-muted" onClick={voice.dismiss}>{t("vo.keep")}</button>
        <button type="button" className="flex-1 bg-destructive text-white" onClick={voice.cancel}>{t("vo.confirmDiscard")}</button>
      </> : <>
      <button type="button" aria-label={t("vo.discard")} className="aspect-square bg-muted text-muted-foreground" onClick={voice.discard}>
        <Trash2 />
      </button>
      {review ? <>
        <button type="button" onClick={voice.start} className="flex-1 bg-muted"><Mic />{t("vo.resume")}</button>
        <button type="button" disabled={!draft.text.trim()} onClick={() => onConfirm(draft)}
          className="flex-1 bg-foreground text-background"><Check />{t(compact ? "vo.insert" : hasMentionIntent(draft.text) ? "common.send" : "common.save")}</button>
      </> : <button type="button" disabled={pending} onClick={voice.finish} className="flex-1 bg-foreground text-background">
        <Pause fill="currentColor" />{t(pending ? "vo.finishing" : "vo.pause")}
      </button>}
      </>}
    </div>
  </section>;
}

export function VoiceSheet({ voice, onConfirm, onExpand }: Props) {
  const { t } = useT();
  return <Sheet open={!!voice.state} onOpenChange={open => {
    if (!open) voice.dismiss();
  }}>
    <SheetContent side="bottom" showCloseButton={false} initialFocus={false} aria-label={t("vo.title")}
      className="z-[70] max-h-[90svh] overflow-y-auto rounded-t-[28px] px-6 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] data-[side=bottom]:border-t-0">
      <VoiceRecorder voice={voice} onConfirm={onConfirm} onExpand={onExpand} />
    </SheetContent>
  </Sheet>;
}
