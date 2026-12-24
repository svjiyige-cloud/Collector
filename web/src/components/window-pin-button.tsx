import { useSyncExternalStore } from "react";
import { Pin } from "lucide-react";
import { toast } from "sonner";
import { tCurrent, useT } from "@/i18n";
import { isDesktopMain } from "@/lib/platform";

// 一个 WebView 对应一个原生窗口。顶栏和回复弹窗共享状态，副本各自独立。
const listeners = new Set<() => void>();
let pinned: boolean | null = null;
let writing = false;

function publish(value: boolean) {
  pinned = value;
  for (const notify of listeners) notify();
}

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

function subscribe(notify: () => void) {
  // WebView 重载后原生窗口可能仍然置顶。只读一次，避免弹窗开合覆盖正在写入的状态。
  if (pinned === null && !listeners.size) {
    void currentWindow().then(win => win.isAlwaysOnTop()).catch(() => false)
      .then(value => { if (pinned === null) publish(value); });
  }
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

async function toggle() {
  if (pinned === null) return;
  let confirmed = pinned;
  publish(!pinned);
  if (writing) return;
  writing = true;
  try {
    const win = await currentWindow();
    // 连点时只追到最近一次意图，原生调用不并发。
    while (confirmed !== pinned) {
      const next = pinned;
      await win.setAlwaysOnTop(next);
      confirmed = next;
    }
  } catch {
    if (confirmed !== pinned) {
      publish(confirmed);
      toast.error(tCurrent("window.pinFailed"));
    }
  } finally {
    writing = false;
  }
}

const getSnapshot = () => pinned;

export function WindowPinButton() {
  return isDesktopMain ? <PinToggle /> : null;
}

function PinToggle() {
  const { t } = useT();
  const active = useSyncExternalStore(subscribe, getSnapshot);
  return (
    <button
      type="button"
      disabled={active === null}
      aria-label={t("window.pin")}
      aria-pressed={active === true}
      title={t(active ? "window.unpin" : "window.pin")}
      onMouseDown={event => event.preventDefault()}
      onClick={toggle}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-primary! focus-visible:text-primary-foreground! aria-pressed:bg-primary/10 aria-pressed:text-primary motion-safe:transition-colors"
    >
      <Pin aria-hidden className="size-4" fill={active ? "currentColor" : "none"} />
    </button>
  );
}
