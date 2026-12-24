// English dictionary — key set must mirror zh/diag.ts (same {var} layout).
// The zh file doubles as the message-template catalog for lib/diag.ts; keep the
// placeholder order identical so extracted params line up.
import type { Dict } from "../../types";
import zh from "../zh/diag";

const en = {
  // ─── Quick window / FAB / editor ───
  "diag.msg.fabOpenNew": "openNew: opening quick sheet (cat={cat})",
  "diag.msg.fabOpenNewVoice": "openNew: opening quick sheet (cat={cat} voice)",
  "diag.msg.asrVoiceStartFail": "Voice start failed: {msg}",
  "diag.msg.fabTouchendNoVoice":
    "touchend: long-press didn't start voice, swallowing trailing click",
  "diag.msg.fabStaleVoice": "{src}: finishing stale voice session",
  "diag.msg.fabTapOpenNew": "{src}: tap -> openNew (askFloat={flag})",
  "diag.msg.fabClickGuarded": "click: already handled by touch (guard swallowed)",
  "diag.msg.autoReady": "New-item dialog onReady",

  // ─── Image outbox / attachments ───
  "diag.msg.imgBlobPersistFail": "Blob persist failed (this image can't be retried): {msg}",
  "diag.msg.imgDeletedDequeue":
    "Image deleted, dequeued (removed from editor and no longer referenced)",
  "diag.msg.imgGiveUpInvisible": "Giving up backfill: item never became visible ({url})",
  "diag.msg.imgWaitVisible":
    "Uploaded, waiting for the item to become visible before backfill (round {n})",
  "diag.msg.imgRetryOk": "Retry succeeded → {url} (backfilled {n} items)",
  "diag.msg.imgGiveUpBlob":
    "Giving up: blob missing for {n} rounds (image data unrecoverable, dequeued)",
  "diag.msg.imgDefer": "Deferred: {msg}",
  "diag.msg.imgBackfillRereadFail": "Re-read before write failed ({id}): {msg}",
  "diag.msg.imgBackfillLocal": "Server re-read failed — backfilled from the latest local body ({id}): {msg}",
  "diag.msg.attachInserted": "{label} ({type}, {kb}KB) → placeholder inserted",
  "diag.msg.attachInsertFail": "{label} ({type}, {kb}KB) → insert failed (not in document)",
  "diag.msg.uploadOk": "Success → {url}",
  "diag.msg.uploadQueued":
    "Failed, queued (offline-first, auto-retry on reconnect): {msg}",
  "diag.msg.uploadCosDirect":
    "Over the single-request limit ({mb}MB) → uploading directly to COS",
  "diag.msg.imgDeadBlobMissing":
    "Blob missing for {n} rounds: local file data lost, marked unrecoverable",
  "diag.msg.replicaSkipOversize":
    "Skipping mirror: {mb}MB exceeds the 48MB copy limit",

  // ─── AI categorization / ask ───
  "diag.msg.classifyFail": "classify failed: {msg}",
  "diag.msg.classifyFailHintServer":
    "classify failed: {msg} (same-origin GET OK → likely a server error masked by CORS, not the local network)",
  "diag.msg.classifyFailHintHttp": "classify failed: {msg} (same-origin GET HTTP {status})",
  "diag.msg.classifyFailHintNetwork":
    "classify failed: {msg} (same-origin GET also unreachable → local network down)",
  "diag.msg.askFail": "ask failed: {msg}",
  "diag.msg.askFailHintServer":
    "ask failed: {msg} (same-origin GET OK → likely a server error masked by CORS, not the local network)",
  "diag.msg.askFailHintHttp": "ask failed: {msg} (same-origin GET HTTP {status})",
  "diag.msg.askFailHintNetwork":
    "ask failed: {msg} (same-origin GET also unreachable → local network down)",
  "diag.msg.askQuickDone": "quick ask {id} took {ms}ms",
  "diag.msg.askQuickFail": "quick ask failed (falling back to main window): {msg}",
  "diag.msg.askQuickFailHintServer":
    "quick ask failed (falling back to main window): {msg} (same-origin GET OK → likely a server error masked by CORS, not the local network)",
  "diag.msg.askQuickFailHintHttp":
    "quick ask failed (falling back to main window): {msg} (same-origin GET HTTP {status})",
  "diag.msg.askQuickFailHintNetwork":
    "quick ask failed (falling back to main window): {msg} (same-origin GET also unreachable → local network down)",
  "diag.msg.catLearned": "Learned '{name}' ({n} samples {ms}ms)",
  "diag.msg.catLearnFail": "Learning '{name}' failed: {msg}",
  "diag.msg.catCrossFail": "Cross-validation failed: {msg}",
  "diag.msg.autoRunDispatched":
    "Dispatched {id} (category '{cat}' → {cwd}, landed {where})",
  "diag.msg.autoRunDispatchedDevice":
    "Dispatched {id} (category '{cat}' → {cwd} @{device}, landed {where})",
  "diag.msg.autoRunFail": "Dispatch failed {id}: {msg} (retry in 10 min)",
  // Manual routing (2026-10-26)
  "diag.msg.routeManualOk": "Manual route dispatched {id} → {cwd} (landed {where})",
  "diag.msg.routeManualFail": "Manual route dispatch failed {id} → {cwd}: {msg}",

  // ─── Image migration / upload ───
  "diag.msg.relocateFail": "Kept original link after failure {url}: {msg}",
  "diag.msg.cosMigrateDone": "Migration complete ({n} images total)",
  "diag.msg.cosMigrateFail": "Kept R2 after failure {url}: {msg}",
  "diag.msg.cosMigrateSkip": "Item {id} deleted, skipping backfill (object already in COS)",
  "diag.msg.cosPutHttp": "PUT COS HTTP {status} {body}",
  "diag.msg.imgInserted": "Placeholder inserted {url}",
  "diag.msg.imgFastPathFallback": "Fast path unavailable, falling back to plugin chain",
  "diag.msg.imgReadOk": "readImage succeeded {w}x{h}",
  "diag.msg.imgReadFail": "No image or failed: {msg}",
  "diag.msg.clipPngUnavailable": "read_clipboard_png unavailable",
  "diag.msg.clipReadFail": "readText failed: {msg}",
  "diag.msg.clipText": "Clipboard text: {text}",
  "diag.msg.clipLinkStale": "Clipboard link is stale ({mins} min ago), skipping auto-paste",
  // Auto-paste decision branches (2026-10-26)
  "diag.msg.clipNotLink": "Clipboard content isn't a link, skipping auto-paste",
  "diag.msg.clipEmpty": "Clipboard is empty, skipping auto-paste",
  "diag.msg.clipLinkFound": "Clipboard link: {url}",
  "diag.msg.clipStaleNoRecord":
    "Clipboard content is stale, skipping auto-paste (no landing record — present before startup)",
  "diag.msg.clipStaleMinutes":
    "Clipboard content is stale, skipping auto-paste ({mins} min ago)",
  "diag.msg.pasteCounts":
    "files={files} items={items} imgs={imgs} atts={atts} text={text} chars",
  "diag.msg.pasteFallback":
    "clipboardData has no image or text → falling back to native clipboard",

  // ─── Local snapshot write self-heal / anti-downgrade (2026-10-26) ───
  "diag.msg.snapWriteFail": "{what} write failed ({msg}), clearing snapshot key and retrying",
  "diag.msg.snapWriteHealed": "{what} written successfully after self-heal",
  "diag.msg.snapWriteDead":
    "{what} still failing after self-heal ({msg}) — localStorage appears corrupted; restart the app and clear WebsiteData/LocalStorage to recover",
  "diag.msg.snapStaleReject":
    "Snapshot anti-downgrade write rejected #{n} (candidate {cand} vs existing {cur} items, latest timestamp regressed sharply — data source looks stale)",
  "diag.msg.snapStaleLimit":
    "Consecutive rejections hit the limit, allowing this round (keeps a legitimate drop, e.g. account switch, from being locked out forever)",

  // ─── Account / invites / ticketing ───
  "diag.msg.inviteAccepted": "Invitation accepted {id}",
  "diag.msg.inviteGiveUp": "Accept failed, giving up: {msg}",
  "diag.msg.inviteRetry": "Accept failed (network, will retry): {msg}",
  "diag.msg.inviteAutoAccepted": "Auto-accepted invitation on login {id}",
  "diag.msg.inviteAutoFail": "Auto-accept failed: {msg}",
  "diag.msg.appTicketFail": "app-ticket failed: {msg}",
  "diag.msg.refreshOk": "Platform token refreshed",
  "diag.msg.refreshFailCleared": "Failure cleared login state: {msg}",
  "diag.msg.refreshNetKeep": "Network error, kept login state: {msg}",
  "diag.msg.ticketStaged": "Consumed relay ticket from login gate",
  "diag.msg.ticketOk": "app-ticket → 200 ({ms}ms)",
  "diag.msg.ticketOkRenew": "app-ticket → 200 ({ms}ms, background renewal)",
  "diag.msg.ticketFailRenew": "app-ticket failed (renewal): {msg}",
  // Account switching (2026-10-26)
  "diag.msg.platformSwitched": "Switched account {email}",
  "diag.msg.platformSwitchRefreshFail": "refresh failed (network): {msg}",

  // ─── Update check ───
  "diag.msg.updCheckGet": "Checking GET {url} (current v{ver})",
  "diag.msg.updManifestHttp": "manifest HTTP {status} ({ms}ms)",
  "diag.msg.updManifestHas": "manifest v{ver} ({ms}ms, android artifact yes)",
  "diag.msg.updManifestNo": "manifest v{ver} ({ms}ms, android artifact no)",
  "diag.msg.updFoundAndroid": "New version v{ver} found (Android)",
  "diag.msg.updLatest": "Already up to date",
  "diag.msg.updPreDownloadDefer": "Pre-download deferred: {msg}",
  "diag.msg.updCheckFailDetail": "Check failed ({ms}ms) [{name}] {msg}",
  "diag.msg.updFetchRetry": "First fetch failed ({ms}ms) [{name}] {msg}, retrying silently",
  "diag.msg.updDownloadApk": "Downloading APK {url}…",
  "diag.msg.updApkDownloaded": "APK pre-downloaded ({ver})",
  "diag.msg.updInstallerRequested": "System installer requested",
  "diag.msg.updFoundBackground": "New version v{ver} found (downloading in background)",
  "diag.msg.updCheckFail": "Check failed: {msg}",
  "diag.msg.updDownloadedReady": "New version downloaded (waiting for user to install)",
  "diag.msg.updInstallFail":
    "Install failed ({msg}), discarding bad instance and retrying",
  // Desktop install/restart tail (2026-10-26: previously untemplated)
  "diag.msg.updInstalledRestart": "Update installed (bundle replaced), restarting app",
  "diag.msg.updRestartFail": "Auto-restart failed: {msg}",
  "diag.msg.updInPlaceWaitingRestart":
    "Update swapped in place (bundle replaced), waiting for the process to restart",
  "diag.msg.updSelfHealOkWaitingRestart":
    "Self-healed install succeeded (bundle replaced), waiting for the process to restart",
  // Windows install path (2026-10-26 Windows support)
  "diag.msg.updWinInstaller":
    "Windows update: launching the installer, app restarts after the process exits",
  "diag.msg.updWinInstallerLaunch":
    "Windows: launching the installer (this process exits and the installer restarts the app)",

  // ─── Export / voice / connection ───
  "diag.msg.exportWeb": "web download {name} {bytes}B",
  "diag.msg.exportPath": "Wrote {path} {bytes}B",
  "diag.msg.asrWarm": "Channel warmed up",
  "diag.msg.asrMicReady": "Microphone ready {ms}ms",
  "diag.msg.asrFirstText": "First text on screen {ms}ms",
  "diag.msg.asrReady": "ASR channel ready {ms}ms",
  "diag.msg.asrTimeout": "ASR connection timed out {ms}ms (first-connect stall, retrying once)",
  "diag.msg.asrAudioReady": "Audio pipeline ready {ms}ms (ctx={ctx})",
  "diag.msg.voiceFail": "Voice failed: {msg}",
  "diag.msg.voiceFinishFail": "Finish failed: {msg}",
  "diag.msg.relayOn": "→ CN relay",
  "diag.msg.relayOff": "→ CF direct",
  "diag.msg.wsConnClient":
    "Client disconnected (code {code}) · this connection {dur} · 24h average {avg} ({n} times)",
  "diag.msg.wsConnServer":
    "Server disconnected (code {code}) · this connection {dur} · 24h average {avg} ({n} times)",
  "diag.msg.wsConnNetwork":
    "Network interrupted (code {code}) · this connection {dur} · 24h average {avg} ({n} times)",
  "diag.msg.wsUnreachableRelay": "WS keeps failing (currently relay), user notified",
  "diag.msg.wsUnreachableDirect": "WS keeps failing (currently direct), user notified",
  "diag.msg.rtMigrate": "Legacy JS SDK write queue merged into Rust WAL: {n}",
  "diag.msg.rtWriteStuck":
    "Sync temporarily stalled: your recent change is safely queued on this device (nothing is lost); other devices will catch up a bit later. If it stays unsynced, restart the app once the network is stable to retry",
  "diag.msg.rtTicketOk": "Ticket supplied ({via})",
  "diag.msg.rtTicketFail": "rt ticket supply failed ({via}): {msg}",

  // ─── dumpDiag (copied diagnostics text) ───
  "diag.dump.title": "== Collector Connection Diagnostics ==",
  "diag.dump.version": "Version: {ver}",
  "diag.dump.time": "Time: {time}",
  "diag.dump.platform": "Platform: {platform}",
  "diag.dump.ua": "UA: {ua}",
  "diag.dump.online": "Online (onLine): {online}",
  "diag.dump.status": "Connection status: {status}",
  "diag.dump.pending": "Pending sync: {n}",
  "diag.dump.events": "== Events (new → old) ==",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
