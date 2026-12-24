import { currentScopeTag } from "@/lib/account-scope";
import { logDiag } from "@/lib/diag";
import { playNoticeSound } from "@/lib/notice-sound";
import { claimSounds } from "@/lib/sound-claim";

export type UrgentSignal = { scope: string; id: string; version: number; blocked: boolean };

// The fast stream can precede the dialog by seconds. Both sources must
// share one claim, including while it is pending or the gateway is down.
export function desktopUrgent(scope: string) {
  const recent = new Map<string, { version: number; stop?: () => void }>();
  const receive = async (event: UrgentSignal, source: "stream" | "dialog") => {
    if (scope !== event.scope || currentScopeTag() !== scope) return;
    const { id, version, blocked } = event;
    const prev = recent.get(id);
    if (prev && (prev.version > version || (prev.version === version && blocked))) return;
    prev?.stop?.();
    const entry: { version: number; stop?: () => void } = { version };
    recent.delete(id);
    recent.set(id, entry);
    if (recent.size > 200) recent.delete(recent.keys().next().value!);
    if (!blocked) return;

    const key = "urgent:" + id + ":" + version;
    const started = performance.now();
    let reason = "";
    const won = await claimSounds([key], status => { reason = status; });
    if (recent.get(id) !== entry || currentScopeTag() !== scope) return;
    const ms = Math.round(performance.now() - started);
    logDiag("urgent-claim", `${source} v${version} ${reason || (won.has(key) ? "won" : "already-claimed")} ${ms}ms`);
    if (won.has(key)) {
      entry.stop = playNoticeSound("urgent", true, status => logDiag("urgent-audio", status));
    }
  };
  return {
    receive,
    close() {
      for (const entry of recent.values()) entry.stop?.();
      recent.clear();
    },
  };
}
