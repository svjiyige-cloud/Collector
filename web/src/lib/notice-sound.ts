import { isAndroidApp } from "./platform";
import { noticeOf, type NoticeItem, type NoticeLevel } from "./notice";

// Static paths let Vite fingerprint exactly the files that Android packages.
const sounds: Record<NoticeLevel, string> = {
  urgent: new URL("../../../desktop/src-tauri/gen/android/app/src/main/res/raw/collector_urgent.wav", import.meta.url).href,
  error: new URL("../../../desktop/src-tauri/gen/android/app/src/main/res/raw/collector_error.wav", import.meta.url).href,
  warn: new URL("../../../desktop/src-tauri/gen/android/app/src/main/res/raw/collector_warn.wav", import.meta.url).href,
  info: new URL("../../../desktop/src-tauri/gen/android/app/src/main/res/raw/collector_info.wav", import.meta.url).href,
};
const rank = { info: 0, warn: 1, error: 2, urgent: 3 };

export function batchNoticeLevel(items: readonly NoticeItem[]): NoticeLevel {
  let level: NoticeLevel = "info";
  for (const item of items) {
    const next = noticeOf(item)?.level;
    if (next && rank[next] > rank[level]) level = next;
  }
  return level;
}

let playing: { audio: HTMLAudioElement; level: NoticeLevel } | undefined;

// One sound per burst. Allow a more serious event to interrupt a softer chime.
export function playNoticeSound(level: NoticeLevel, retryOnGesture = false, report?: (status: string) => void) {
  if (playing && rank[playing.level] >= rank[level]) return;
  playing?.audio.pause();
  const audio = new Audio(sounds[level]);
  playing = { audio, level };
  let active = true;
  const clear = () => {
    document.removeEventListener("pointerdown", play, true);
    document.removeEventListener("keydown", play, true);
    document.removeEventListener("visibilitychange", play);
  };
  const stop = () => {
    active = false;
    clear();
    audio.pause();
    if (playing?.audio === audio) playing = undefined;
  };
  function play() {
    if (!active || playing?.audio !== audio || (retryOnGesture && isAndroidApp && document.hidden)) return;
    clear();
    void audio.play().catch((err) => {
      if (!active) return;
      report?.(err.name);
      if (retryOnGesture && err.name === "NotAllowedError") {
        document.addEventListener("pointerdown", play, true);
        document.addEventListener("keydown", play, true);
      } else stop();
    });
  }
  audio.onended = stop;
  audio.onplaying = () => report?.("playing");
  audio.onerror = () => {
    report?.("media-error " + audio.error?.code);
    stop();
  };
  if (retryOnGesture && isAndroidApp && document.hidden) document.addEventListener("visibilitychange", play);
  else play();
  return stop;
}
