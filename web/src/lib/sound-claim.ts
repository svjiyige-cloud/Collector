// Each delivery competes by event, never by batch. The Android service uses
// these same keys while the WebView is suspended. Visual alerts stay local.
import { currentScopeTag } from "./account-scope";
import { currentAppId } from "./app-scope";
import { isAndroidApp, isDesktop, isIOSApp } from "./platform";
import { gwFreshToken, isReadonly } from "./platform-auth";
import { GW_URL, ticketEndpoint } from "./relay";

export async function claimSounds(keys: string[], report?: (status: string) => void): Promise<Set<string>> {
  const scope = currentScopeTag();
  const none = new Set<string>();
  if (!keys.length || isReadonly()) return none;
  if (isDesktop) {
    const screenOn = await import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<boolean>("notification_screen_on"))
      .catch(() => null);
    if (!screenOn) {
      report?.(screenOn === null ? "screen-check-error" : "display-off-or-lid-closed");
      return none;
    }
  }
  const client = isDesktop ? "desktop" : isAndroidApp || isIOSApp ? "mobile" : "browser";
  const won = new Set<string>();
  const base = GW_URL ? ticketEndpoint(GW_URL) : "";
  try {
    const token = await gwFreshToken();
    if (currentScopeTag() !== scope) return none;
    if (!token) throw new Error("No session");
    for (let i = 0; i < keys.length; i += 300) {
      const batch = keys.slice(i, i + 300);
      const res = await fetch(base + "/api/sound-claim", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ keys: batch, app: currentAppId(), client, attempt: crypto.randomUUID() }),
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) throw new Error(String(res.status));
      const result = await res.json() as { won: string[] };
      for (const key of result.won) won.add(key);
    }
  } catch {
    report?.("gateway-fallback");
    // A gateway outage should not swallow critical alerts. Keep the local
    // sound as a fallback, still respecting lid state and account changes.
    if (currentScopeTag() === scope && client !== "browser") return new Set(keys);
  }
  return currentScopeTag() === scope ? won : none;
}
