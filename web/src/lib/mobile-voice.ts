import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { startAsr, type AsrHandle } from "./asr";
import { logDiag } from "./diag";
import { hapticStop } from "./voice-feedback";
import { normalizeSpokenMentions } from "./voice-mention";

export type VoiceDraft = {
  text: string;
  raw: string;
  at: number;
  elapsed: number;
  since: number | null;
  phase: "starting" | "listening" | "finishing" | "review";
};
type Take = { handle: AsrHandle; finishing: boolean; review: (text: string) => void };

// 每段单独收尾。上一段的手改文字与识别原文分开保留，续录只追加新内容。
export function useMobileVoice(scope: unknown) {
  const { t } = useT();
  const [state, setState] = useState<VoiceDraft | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const session = useRef<Take | null>(null);
  const levels = useRef<number[]>([]);
  const cancel = () => {
    const take = session.current;
    session.current = null;
    take?.handle.abort();
    if (take) hapticStop();
    setDiscarding(false);
    setState(null);
  };
  const finish = () => {
    const take = session.current;
    if (!take || take.finishing) return;
    take.finishing = true;
    hapticStop();
    const now = Date.now();
    setState(prev => prev && { ...prev, phase: "finishing", since: null,
      elapsed: prev.elapsed + (prev.since ? now - prev.since : 0) });
    void take.handle.finish().then(take.review);
  };
  useEffect(() => {
    const background = () => { if (document.hidden) finish(); };
    document.addEventListener("visibilitychange", background);
    return () => {
      document.removeEventListener("visibilitychange", background);
      cancel();
    };
  }, [scope]);

  const start = () => {
    if (session.current || document.hidden) return;
    const prior = state ?? { at: Date.now(), elapsed: 0, text: "", raw: "" };
    levels.current = [];
    setState({ ...prior, phase: "starting", since: null });
    let partial = "";
    const review = (result: string, error?: Error) => {
      if (session.current?.handle !== handle) return;
      session.current = null;
      const segment = normalizeSpokenMentions(result);
      const now = Date.now();
      if (error) {
        logDiag("asr-voice", error.message);
        hapticStop();
        if (segment) toast.warning(t("vo.interrupted"));
        else toast.error(t(error.name === "NotAllowedError" ? "vo.denied" : "vo.failed"));
      } else if (!segment.trim()) toast(t("vo.empty"));
      setState(prev => prev && {
        ...prev, phase: "review", since: null,
        elapsed: prev.elapsed + (prev.since ? now - prev.since : 0),
        text: prior.text + segment, raw: prior.raw + segment,
      });
    };
    const handle = startAsr({
      onReady: () => {
        if (session.current?.handle !== handle || session.current.finishing) return;
        const since = Date.now();
        setState(prev => prev && { ...prev, since, phase: "listening" });
      },
      onLevel: level => {
        const bars = levels.current;
        bars.push(level);
        if (bars.length > 52) bars.shift();
      },
      onText: next => {
        if (session.current?.handle !== handle) return;
        partial = next;
        setState(prev => prev && { ...prev, text: prior.text + next });
      },
      onError: error => review(partial, error),
    });
    session.current = { handle, finishing: false, review: result => review(result || partial) };
  };
  // 返回键、蒙层点击优先停麦。只有明确放弃才丢掉已有转写。
  const discard = () => {
    if (!state?.text.trim() && state?.phase !== "finishing") return cancel();
    finish();
    setDiscarding(true);
  };
  const dismiss = () => {
    if (discarding) setDiscarding(false);
    else if (state?.phase === "review") discard();
    else finish();
  };
  const edit = (text: string) => setState(prev => prev && { ...prev, text });
  const last = useRef(state);
  useEffect(() => { if (state) last.current = state; }, [state]);
  return { state, preview: state ?? last.current, start, finish, cancel, edit, levels, discard, discarding, dismiss };
}
