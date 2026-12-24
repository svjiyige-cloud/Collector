// English dictionary — key set must mirror zh/misc.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/misc";

const en = {
  "misc.exported": "Exported {name} ({kb}KB)",
  "misc.exportedPath": "Exported: {path}",
  "misc.exportedPathCopied": "Exported (path copied for adb pull): {path}",
  "misc.exportedCopied": "Export content copied ({name}, {kb}KB) — paste to keep",
  "misc.exportFail": "Export failed: {msg}",

  "misc.tagRemoved": "Removed \"{tag}\"",
  "misc.tagNoHit": "No items tagged \"{tag}\"",
  "misc.tagRemovedAll": "Removed tag \"{tag}\" ({n} items)",

  "misc.saved": "Saved",
  "misc.saveFail": "Save failed",

  "misc.jumpBack": "Jump back",

  "net.saveFail": "Save failed: {msg}",
  "net.saveDenied":
    "Save failed: permission denied (this item isn't yours, or your sign-in changed). Refresh and try again; if it persists, ask the workspace owner",
  "net.connFailRelay":
    "Connection failed: relay retries exhausted. Try again later, or temporarily switch to \"Direct (proxy required)\" in settings",
  "net.connFailDirect":
    "Connection failed: direct Cloudflare retries exhausted (usually needs a proxy). Enable the relay in settings, or check your proxy and retry",
  "net.wsStuck":
    "The realtime service isn't responding after repeated auto-resets — please restart the app (no data loss; queued writes flush on restart)",

  "misc.dispatchQueuedWhere": "Mac is offline — queued to run once it's back online",
  "misc.dispatchQueuedWhereMin":
    "Mac is offline — queued to run once it's back online; moves to hong1 if still offline after {min} min",

  "upd.noUpdate": "No update available",
  "upd.downloadTimeout": "Download timed out (no progress for 60s)",
  "upd.noAndroid": "manifest missing the android build",
  "upd.needInstallPerm":
    "Allow \"Install unknown apps\" first — the consent page is now open. Allow it, then tap Update again",
  "upd.installUnfinished":
    "The last update didn't install (cancelled or not permitted) — tap Update again to retry",
  "upd.switchedLatest": "v{version} is already out — installing the latest version instead",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
