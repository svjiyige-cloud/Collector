// English dictionary — key set must mirror zh/main.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/main";

const en = {
  // ── Top bar ──
  "topbar.logo.title": "Switch category (hold for archive)",
  "topbar.logo.altMe": "Me",
  "topbar.shared": "Shared with me",
  "topbar.sent": "Sent",
  "topbar.menu.home": "Home",
  "topbar.menu.accountHint": "Tap to edit your profile",
  // Quick-access menu (2026-10-28 collector_db1dbea9: former top-bar log button
  // upgraded into a menu — notices / digest / logs, each with an icon; the logo-menu
  // notice entry and the settings quick actions / log entry retired the same day)
  "topbar.quick.aria": "Quick access",
  "topbar.quick.notices": "System notices",
  // Agent Q&A history entry (2026-11-21: chat messages left the inbox —
  // the float owns live signals, this owns the archive)
  "topbar.quick.agentChat": "Agent Q&A",
  "topbar.quick.digest": "Digest",
  "topbar.quick.routerDaily": "Router daily",
  "topbar.quick.diag": "Logs",
  // Inbox-processing toggle row (2026-11-19 collector_b262c56f): the cloud
  // router's auto-sort switch (settings row routerAutoSort)
  "topbar.quick.autoSort": "Inbox processing",
  // View back/forward buttons (2026-11-02 collector_00df8868 desktop history
  // stack); mod = ⌘/Ctrl+ prefix from platform.ts modPrefix — no hardcoding
  "topbar.nav.back": "Back ({mod}[)",
  "topbar.nav.forward": "Forward ({mod}])",
  // Avatar-side switch/sign-out icon (2026-10-26 collector_f09eac3b)
  "topbar.account.switch": "Switch account",
  "topbar.account.signout": "Sign out",
  "topbar.account.add": "Add account",
  "topbar.account.added": "Added and switched to {email}",
  "topbar.account.switched": "Switched to {email}",
  "topbar.account.expired": "That account's session expired — sign in again",
  "topbar.account.notMember": "That account isn't a member of this app",
  "topbar.account.switchFail": "Switch failed, try again",
  "topbar.tree.collapse": "Collapse subcategories of {name}",
  "topbar.tree.expand": "Expand subcategories of {name}",
  "topbar.tree.edit": "Edit category {path}",
  "topbar.tree.idle": "No pending",
  "topbar.stale": "Offline snapshot",
  "topbar.stale.title": "Realtime connection not ready — showing the local snapshot; it refreshes once connected",
  "topbar.import": "Import",
  "topbar.import.title": "Paste text to split into items by separator",
  "topbar.new": "New",
  "window.pin": "Keep window on top",
  "window.unpin": "Stop keeping window on top",
  "window.pinFailed": "Couldn’t change the window’s pin setting. Try again.",
  "topbar.todoFloat": "Todo float",
  "window.resizeFailed": "Couldn’t resize the window. Try again.",
  "topbar.log.offline.title":
    "Realtime connection lost (everything still works locally; queued writes sync automatically) — opening the menu's Logs item reconnects first",

  "topbar.theme": "Toggle theme",
  "topbar.search": "Search...",

  // ── Main view ──
  "main.urlCopied": "Link copied · hold {mod} and click to open",
  "main.linkCopiedTouch": "Link copied",
  "main.loadMore.none": "No matches — try loading older items",
  "main.loadMore.resolved": "Load older completed items ({n} loaded)",
  "main.loadMore.items": "Load older items",
  // Subscription-level error (2026-11-24 collector_f095002a): the query was
  // rejected and there is no local data — the connection itself stays open and
  // writes keep working; don't render this as "this account is empty"
  "main.subError.title": "This query failed to load",
  "main.subError.desc": "The server rejected this query (the result may exceed the size limit). Saved data and other features still work; it will retry automatically.",
  // No-locate save toast (2026-11-08 collector_0a76a6c8): stay put on save,
  // "View" action jumps to the new item
  "main.savedToast": "Saved",
  "main.savedJump": "View",
  "main.sharedHint": "{n} items shared with me — logo menu to go back",
  // Sent view (2026-10-28 collector_b1534ce7 视图 + collector_1b50cca5 消息卡/预览):
  // items I sent out (@member / @team; agent dispatch stays in the work queue)
  "main.sentHint": "{n} sent — logo menu to go back",
  // Sent view recipient groups collapse (2026-10-29 collector_4e75ae96)
  "main.sentGroupCollapse": "Collapse this group",
  "main.sentGroupExpand": "Expand this group",
  "main.sent.prefix": "To",
  "main.sent.to": "Sent to {name}",
  "main.sent.theirTr": "What they see ({lang})",
  "main.sent.translated": "Translated for the recipient",
  "main.sent.trGenerating": "Generating translation for the recipient…",
  // Recipient hasn't set a preferred language (2026-11-02 collector_4b13a236):
  // no sender-side preview translation; their app translates by device language
  "main.sent.trNoLang":
    "Recipient hasn't set a preferred language — no preview translation; their app translates by device language",
  "main.sent.edit": "Edit",
  // Read receipt (2026-10-30 collector_deb184d9 — sender's view; the
  // recipient marks it read by opening the shared-in preview)
  "main.sent.read": "Read",
  "main.sent.unread": "Unread",
  "main.sent.readAt": "Read · {time}",
  "main.sent.readN": "{n} read",
  // Read-state tooltip roster (2026-11-02 collector_e77a534f): all-read
  // green double check, partial gray, none rendered; title joins with \n
  "main.sent.readNM": "{read}/{total} read",
  "main.sent.readStateAll": "All read ({n}): {names}",
  "main.sent.readStatePart": "Read ({read}/{total})",
  "main.sent.readList": "Read: {names}",
  "main.sent.unreadList": "Unread: {names}",
  // Processing status (2026-11-08 collector_5ebc340d): sent-view progress —
  // unread (silent) → read (double check) → in progress (claimed via Agent)
  // → handled (reply arrived); recipient banner uses the same key family
  "main.proc.claimed": "In progress",
  "main.proc.claimedTitle": "Handed to Agent · {time}",
  "main.proc.claimedAt": "In progress · {time}",
  "main.proc.done": "Handled",
  "main.proc.doneTitle": "Replied — open to view the thread",
  "main.proc.agentBanner": "Handed to Agent",
  "main.proc.agentBannerAt": "Handed to Agent · {time}",
  // Read roster popup (2026-11-05 collector_63cf87f2): per-member list shown
  // on tapping the double-check (mobile Popover) / hover (desktop Tooltip)
  "main.sent.rosterRead": "Read",
  "main.sent.rosterUnread": "Unread",
  "main.sent.rosterAll": "All read ({n})",
  // Sent card "View" action (2026-10-30 collector_1868b343: card click edits,
  // preview became an explicit action — recipient/time/translation/recall)
  "main.sent.view": "View",
  // Conversation thread (2026-10-30 collector_10904915): original share + every
  // reply laid out as one conversation
  "main.thread.title": "Conversation",
  "main.agentAutoReply": "Agent auto-reply",
  // Preview-header label for non-shared-agent agent sources
  "main.agentSentBy": "sent by Agent",
  "imp.banner": "Debugging as {email} · {v} min left",
  "imp.exit": "Exit",
  "main.thread.count": "{n} messages",
  "main.thread.readFold": "{n} read",
  "main.thread.empty": "These messages are no longer available",
  "main.thread.replyTo": "Replying to",
  // Root-message preview entry to the whole thread (2026-11-11 collector_5aee1568)
  "main.thread.viewFull": "View conversation",
  "main.thread.replies": "{n} replies",
  "main.thread.me": "Me",
  "main.thread.card": "Conversation",
  // In-preview thread navigation (2026-11-11 collector_bbd8103d)
  "main.thread.prev": "Previous message",
  "main.thread.next": "Next message",
  // Share-in banner (shared-banner, 2026-10-28): items newly shared to me
  "main.sharedBanner.n": "{n} new items shared with me",
  // Share-in banner with sender identity (2026-11-08 collector_4d42f868):
  // single sender / multiple senders; empty name falls back to the existing
  // main.sharedSenderFallback entry below
  "main.sharedBanner.from1": "{name} sent {n} message(s)",
  "main.sharedBanner.fromMulti": "{name} and others sent {n} message(s) ({k} senders)",
  "main.sharedBanner.tap": "Tap to view",
  "main.extraWinHint": "Inbox opened in a new window — drag it aside",
  // Message-updated banner (2026-11-02 collector_a656f14d): a message I already
  // read was edited by its sender — tap opens the preview with the diff expanded
  "main.sharedUpdBanner.n": "{n} message(s) updated",
  "main.sharedUpdBanner.tap": "Tap to see what changed",
  "main.preview.showOriginal": "Show original",
  "main.preview.hideOriginal": "Hide original",
  "main.preview.translating": "Translating…",
  // md body images (2026-11-07 collector_d0a09e4f): img-pending markers can't
  // resolve on the receiver (sender-side upload queue) — placeholder, not 0-height
  "main.preview.imgPending": "Image pending sync",
  // consecutive pending markers collapse into one line (2026-11-12
  // collector_f607d33c): N un-uploaded images merged into a single hint
  "main.preview.imgPendingN": "{n} images pending sync",
  // upload progress visibility (2026-11-15 collector_9ba4020f): pending
  // placeholders show live progress / failure state on the uploading device
  "main.preview.imgUploading": "Uploading {p}%",
  "main.preview.imgRetrySoon": "Upload failed — will retry automatically",
  // manual retry + remote heal (2026-11-19 collector_b49c6573): pending
  // placeholders are tappable — wake local retry / repair from cloud if the
  // file already made it / honest copy when it hasn't
  "main.preview.imgRetryTap": "Tap to retry",
  "main.preview.imgPendingLocal": "Image pending · tap to retry",
  "main.preview.imgProbing": "Checking cloud…",
  "main.preview.imgDeadLocal": "Local file lost",
  "main.preview.imgDeadHint": "Local file data is lost and can't be re-uploaded — please insert the file again",
  "main.preview.imgRetryQueued": "Retry triggered",
  "main.preview.imgRetryHealed": "File found in cloud — link repaired",
  "main.preview.imgRetryWaiting": "File hasn't reached the cloud yet — it's queued on the originating device; opening the app there will finish the upload",
  // Change diff fold (share-update, 2026-11-02 collector_a656f14d)
  "main.preview.diffAt": "Updated {time}",
  "main.preview.showDiff": "View changes",
  "main.preview.hideDiff": "Hide changes",
  "main.preview.emptyTitle": "(no title)",
  // Full-view toggle (2026-11-08 collector_003c773b: roomy view for long
  // reports; agent auto-replies start expanded)
  "main.preview.expand": "Full view",
  "main.preview.compact": "Compact view",
  "main.sharedSenderFallback": "Team member",
  // Recipient-side hide (2026-10-30 collector_jvgkrkik: hide instead of delete;
  // hidden items are collapsed by default and can be restored)
  "main.sharedHide": "Hide this message",
  "main.sharedHiddenTitle": "Hidden",
  "main.sharedHiddenToast": "Hidden — expand “Hidden” to restore",
  // Recipient-side group hide + multi-select batch hide (2026-11-08
  // collector_6f769457 — mirrors sender-side gKKWjVFU)
  "main.sharedHideGroup": "Hide this group",
  "main.sharedHideGroupConfirmTitle": "Hide {n} messages?",
  "main.sharedHideGroupConfirmDesc": "Hidden on your side only — the sender is unaffected. Restore from the “Hidden” section at the bottom.",
  "main.sharedHiddenNToast": "Hidden {n} — expand “Hidden” to restore",
  "main.sharedUnhide": "Show again",
  "main.sharedUnhiddenToast": "Restored to your shared inbox",
  // Recipient-side permanent removal (2026-11-07 collector_d3eef70a): unlike
  // hide, removed messages never enter the "Hidden" section and cannot be
  // restored; the sender's copy is untouched.
  "main.sharedRemove": "Remove this message",
  "main.sharedRemovedToast": "Removed",
  "main.sharedRemoveConfirmTitle": "Remove this message?",
  "main.sharedRemoveConfirmDesc":
    "It will be removed from “Shared with me” for good and cannot be restored. The sender keeps their copy.",
  "main.sharedRemoveConfirmYes": "Remove",
  "main.sharedUnread": "Unread",
  "main.sharedUnreadGroup": "{n} unread in this group",
  "main.sharedFrom": "From {name}",
  // Sender-side hide (2026-11-02 collector_c2a125f2: hide, not delete) +
  // recalled placement (collector_f606093c: recalled messages go to a
  // collapsed "Recalled" section, not the inbox)
  "main.sentHide": "Hide",
  "main.sentHiddenTitle": "Hidden",
  "main.sentHiddenToast": "Hidden — expand “Hidden” to restore",
  // Group-level hide + multi-select batch hide (2026-11-03 collector_2d96849a)
  "main.sentHideGroup": "Hide this group",
  "main.sentHideGroupConfirmTitle": "Hide {n} sent messages?",
  "main.sentHideGroupConfirmDesc": "Hidden on your side only — the recipient still sees them. Restore from the “Hidden” section at the bottom.",
  "main.sentHiddenNToast": "Hidden {n} — expand “Hidden” to restore",
  "main.sentUnhide": "Show again",
  "main.sentUnhiddenToast": "Shown again",
  "main.sentRecalledTitle": "Recalled",
  "main.sentResend": "Send again",
  "main.sentResendToast": "Sent again",
  "main.archiveHint": "{n} archived — logo menu to go back",
  "main.searchEmpty": "No matching items",
  "main.searchScopeAll": "All",
  "main.loading": "Loading this account's data…",
  "main.emptyCat": "No pending items in this category yet",
  "main.emptyInbox": "Your inbox is empty — jot down your first thought",

  // ── Decision view (DecisionView, cc question cards) ──
  "decision.hint": "Agent questions wait here for your call — tap an option to answer",
  "decision.waiting": "Waiting for your decision",
  "decision.answered": "Decided",
  "decision.timeout": "Wait timed out (you can still answer for the record)",
  "decision.answeredAt": "Decided at {time}",
  "decision.multiHint": "Multi-select — one tap submits the current choice",
  "decision.empty": "No pending decisions",
  "decision.answerFail": "Failed to answer, please retry",
  "decision.source": "From {src}",

  // ── Category view hint ──
  "catview.hint": "\"{cat}\" · {n} items — logo menu to switch views",
  "catview.subcats": "View subcategories",
  "catview.subcats.title": "View subcategories / switch view",
  "catview.deleteAria": "Delete category",
  "catview.deleteTitle": "Delete this category (subcategories and all items; confirm + trash)",
  "catview.archiveAria": "Archive whole category",
  "catview.archiveTitle": "Archive all items in this category (restore from Archive view)",

  // ── Resolved section ──
  "resolved.title": "Completed",
  "resolved.loading": "Loading…",
  // Date groups (2026-10-28 collector_2d9fe9c8): recent by day / older by week / oldest by month
  "resolved.group.today": "Today",
  "resolved.group.yesterday": "Yesterday",
  "resolved.group.day": "{mon} {d}",
  "resolved.group.week": "{mon1} {d1} – {mon2} {d2}",
  "resolved.group.month": "{mon}",
  "resolved.group.monthYear": "{mon} {y}",

  // ── Empty states ──
  "empty.shared.title": "Nothing shared with you yet",
  "empty.shared.desc": "Items members share with you via @send will appear here.",
  "empty.sent.title": "Nothing sent yet",
  "empty.sent.desc": "Items you @send to team members appear here — a message flow mirrored with shared-with-me.",
  "empty.archive.title": "No archived items",
  "empty.archive.desc": "Tap the archive button on a card — archived items live here.",
  "empty.cat.title": "Empty category",
  "empty.cat.desc": "Nothing under \"{cat}\" yet — categorize or long-press a card to move it in.",
  "empty.home.title": "Your inbox is empty",
  "empty.home.desc": "Jot down your first thought — use the button below to create one.",
  "empty.backHome": "Back to home",
  "empty.manualNew": "Create manually",

  // ── Onboarding hints ──
  "hint.nav.touch": "Tip: tap the logo to switch categories · hold the logo for archive · long-press a card to categorize",
  "hint.nav.pointer": "Tip: tap the logo to switch categories & archive · use the folder icon under a card to categorize",

  // ── Onboarding dialog: step titles/descriptions/buttons + preview fixtures ──
  "ob.title": "Getting started",
  "ob.next": "Next",
  "ob.start": "Start using",
  "ob.step1.title": "It all starts with the logo",
  "ob.step1.desc":
    "Tap the logo at the top-left to open the category menu — inbox, categories and archive all switch from here. On mobile, hold the logo to jump straight to the archive.",
  "ob.step2.title": "Tap the folder icon to file it",
  "ob.step2.desc":
    "Tap the folder icon on a card to open the category sheet (on desktop it's the button at the card's top-right on hover). Tap a category to file it — the item leaves the inbox automatically.",
  "ob.step3.title": "Hold to talk, release to save",
  "ob.step3.desc":
    "Hold the button at the bottom-right and speak — releasing saves it as an item (mobile). On desktop, a global shortcut brings up the quick window for instant capture.",
  "ob.step4.title": "Type / to file directly",
  "ob.step4.desc":
    "Type /category in quick capture to file on save; +new creates a category along the way. #tags and dates are recognized automatically.",
  "ob.demo.menuHome": "Home · Inbox",
  "ob.demo.cat": "Business",
  "ob.demo.voice": "Meeting at 3 PM",
  "ob.demo.slashTail": "log a purchase",
  "ob.demo.slashHint": "Will file under \"Business\"",

  // ── First-login profile setup (ProfileSetup) ──
  "ps.title": "Set up your profile",
  "ps.desc": "Pick an avatar, username and display name — teammates will see them (@send, member list, mention avatars).",
  "ps.username": "Username",
  "ps.usernameHint": "3-32 chars, lowercase letter first (letters/digits/hyphen) — used for @mentions, editable",
  "ps.usernameInvalid": "Username must be 3-32 chars starting with a lowercase letter (letters/digits/hyphens)",
  "ps.name": "Display name",
  "ps.nameHint": "Shown in the member list and cards; optional",
  "ps.email": "Email",
  "ps.emailHint": "Your login email (receives verification codes); can't be changed here yet",
  "ps.skip": "Later",
  // Custom avatar (2026-10-28 collector_ed5191da)
  "ps.avatarChange": "Set avatar (tap to pick an image)",
  "ps.avatarUpdated": "Avatar updated",
  "ps.imgFail": "Couldn't process that image — try another one",
  "ps.done": "Done",
  "ps.saved": "Profile saved",

  // ── FAB entry hints ──
  "fab.new": "New",
  "fab.new.title": "New · hold to dictate",
  "fab.new.beside": "New (beside dialog)",
  "fab.new.voice": "New (hold to dictate)",

  // ── Card: badges / due badge / tags / AI suggestion / action buttons ──
  "card.defer.label": "Later",
  "card.defer.title": "Skipped by the router — click to set a release time or release it (long-press or right-click for more)",
  // Timed release (2026-11-26 collector_a14db82e): badge shows the release time / due state
  "card.defer.until": "Later · {when}",
  "card.defer.titleUntil": "Skipped by the router — auto-release at {when}; click to adjust or release (long-press or right-click for more)",
  "card.defer.expired": "Later · due",
  "card.defer.titleExpired": "Auto-release time reached — the router picks it up on its next sweep; click to adjust or release",
  // "Later until…" dialog (components/defer-time-dialog)
  "card.defer.dialogTitle": "Later until…",
  "card.defer.dialogDesc": "The Later mark auto-releases at this time and the item re-enters auto-sorting. You can also release it right away.",
  "card.defer.release": "Release Later",
  "card.defer.dialogDate": "Date",
  "card.defer.dialogTime": "Time",
  "card.defer.pick.h1": "In 1 hour",
  "card.defer.pick.h4": "In 4 hours",
  "card.defer.pick.midnight": "Today 24:00",
  "card.defer.pick.tomorrow": "Tomorrow {hm}",
  "card.defer.pick.d3": "In 3 days",
  "card.defer.apply": "Set as Later",
  "card.defer.applyUpdate": "Update release time",
  "card.defer.untilHint": "Auto-releases at {when}, then the item re-enters auto-sorting.",
  // Resume-note inline line (2026-10-29 collector_d15cffcf): the continuation
  // directive the user left, shown on the card
  "card.resumeNote.title": "Your note",
  "card.resumeNote.hint": "View your follow-up instructions",
  "card.resumeNote.at": "given {time}",
  "card.sentBadge.to": "To {name}",
  "card.sentBadge.team": "To whole team",
  "card.sentBadge.plain": "Sent",
  "card.sentBadge.title": "Sent item — tap to edit (recipient / translation check via 'View' in Sent)",
  // Share-in badge (2026-10-30 collector_deb184d9): who sent it
  "card.fromBadge.from": "From {name}",
  "card.fromBadge.plain": "From a team member",
  "card.doneBy.title": "Marked done by {name}",
  "card.fromBadge.title": "Shared with you — tap to view (sender / time / translation); opening marks it read",
  // Updated badge (2026-11-02 collector_a656f14d)
  "card.editedBadge.label": "Updated",
  // Read/unread badge (2026-11-05 collector_da60c1a4): per-message read state
  "card.unreadBadge.label": "Unread",
  "card.unreadBadge.title": "You haven't opened this message yet — open it to mark as read",
  "card.readBadge.label": "Read",
  "card.readBadge.title": "You've read this message",
  "card.editedBadge.title": "The sender updated this message — open it to view the diff",
  "card.editedBadge.titleAt": "Content updated · {time}",
  // Reply badge (2026-10-30 collector_10904915): which message this replies to
  "card.replyTo": "Reply to",
  "card.replyToTitle": "This is a reply — tap to view the whole conversation",
  // ── Route badge (2026-10-26 collector_17cfb158): agent left it unrouted → manual assign ──
  "card.route.badgeHint": "Router agent looked but couldn't decide — tap to assign a project",
  "card.route.badgePending": "Manually assigned to {project}, dispatch unfinished — tap to retry",
  "card.route.assignAria": "Assign routing project",
  "card.route.title": "Assign routing project",
  "card.route.agentLeft": "Router agent: {reason}",
  "card.route.pendingHint": "Assigned to {project} but dispatch didn't finish (offline or channel error) — retry or pick another",
  "card.route.lastError": "Last dispatch failed: {msg}",
  "card.route.tagPrefill": "Prefilled from the item's tag \"{project}\" — dispatch as-is, or change it",
  "card.route.inputPh": "Project name, e.g. cchive",
  "card.route.assign": "Assign & dispatch",
  "card.route.invalid": "Invalid project name (non-empty, no slashes or spaces)",
  "card.route.footHint": "Assigning tags the item and dispatches an agent session to that project; if dispatch fails the tag stays and that project's sessions still see it.",
  "card.aiAnswer": "AI answered",
  // Today-exec badge (collector_fe774c39, search results todo group)
  "card.todayBadge": "Today",
  // Agent explore badge + report dialog (collector_9371ff4d)
  "card.explore": "Agent research",
  "card.explore.viewAria": "View agent research report",
  "card.explore.badgeHint": "Researched by a cloud agent — click to view the report",
  "card.explore.running": "Researching",
  "card.explore.pending": "Queued",
  "card.explore.failed": "Research failed",
  "card.explore.cancelled": "Research cancelled",
  // Manual trigger (collector_4bdb52a6): idle = never triggered (badge is the
  // trigger button); requested = user asked, waiting for the router
  "card.explore.idle": "Start research",
  "card.explore.idleAria": "Dispatch an agent to research this item",
  "card.explore.idleHint": "Click to dispatch an agent (not triggered automatically)",
  "card.explore.requested": "Research requested",
  "explore.title": "Agent research report",
  "explore.copy": "Copy report",
  // Session locator (collector_9fbc952f) — footer copy button only (collector_934ee3cb: meta-line prefix removed)
  "explore.copySession": "Copy session ID",
  "explore.retry": "Retry research",
  "explore.empty": "The cloud agent has not written a report yet.",
  "explore.runningHint": "The cloud agent is researching; the report will appear here when done.",
  "explore.pendingHint": "Research requested — waiting for the router to dispatch (runs when the Mac is idle).",
  "explore.failedHint": "This research did not finish. Tap \"Retry research\" to try again.",
  "explore.cancelledHint": "Research task cancelled (item moved out of the Research category).",
  "explore.at": "Written {time}",
  "card.voice": "Voice input",
  "card.agent": "Agent written",
  "card.agent.from": "Agent written ({name})",
  // Labeled agent-sent pill (2026-11-08): recipient-side agent-written cards
  "card.agentSent": "Sent by Agent",
  "card.agentSentFrom": "Sent by Agent · {name}",
  "card.due.from": "Recognized from \"{text}\"",
  "card.due.rec": "Recurring · {label}",
  "card.due.recFrom": "Recurring · {label} · recognized from \"{text}\"",
  "card.due.ended": "Ended",
  "card.due.endedHint": "Reminder ended at {when}",
  "card.due.cancelRec": "Cancel recurring reminder",
  "card.due.cancel": "Cancel date recognition",
  "card.due.cancelHint": "Not a date? Click to cancel",
  "card.tag.remove": "Remove tag {tag}",
  "card.tag.removeTitle": "Remove \"{tag}\"",
  "card.autoCat.suggest": "AI suggests \"{cat}\"",
  "card.autoCat.accept": "Accept",
  "card.autoCat.dismiss": "Dismiss",
  "card.autoCat.dismissTitle": "Dismiss (keep in inbox)",
  "card.reopen": "Reopen",
  "card.resolve": "Mark done",
  "card.reopen.title": "Reopen — back to pending",
  "card.resolve.title": "Mark done (moves to the Completed group)",
  "card.markReviewed": "Mark completed",
  "card.markReviewed.title": "I've read it — mark completed (leave review)",
  "card.markReviewed.fromOpen": "Done reading — mark completed (closes the task)",
  "card.copy.title": "Copy this item (plain text, emphasis marks stripped) · {mod}-click to include tags · on mobile, long-press to copy text & image",
  "card.categorize": "Categorize",
  "card.categorize.title": "Categorize (move to a category)",
  "card.todoGroup": "Assign to group",
  "card.todoGroup.title": "Assign to a todo group",
  "card.restore": "Restore",
  "card.archive": "Archive",
  "card.restore.title": "Restore to home",
  "card.archive.title": "Archive (hidden from home; switch views via the logo menu)",
  "card.todoFloat.title": "Todo float (pinned to the top-right corner, hides the main window)",
  "card.delete.title": "Delete this item",

  // ── Meta info spot ──
  "meta.source": "Source",
  "meta.agent.from": "Agent written · {name}",
  "meta.src.quick-droid": "Quick type · Android",
  "meta.src.quick-voice": "Quick voice · Android",
  "meta.src.quick-pc": "Quick window · Desktop",
  "meta.src.quick-overlay": "Overlay quick capture · Android",
  "meta.src.desktop": "Main window · Desktop",
  "meta.src.web": "Main window · Web",
  "meta.src.import": "Bulk import",
  "meta.src.mcp": "MCP · agent",
  "meta.process": "Processed",
  "meta.process.done": "AI processed · {time}",
  "meta.category": "Category",
  "meta.manualCat": "Manually categorized · {cat}",
  "meta.aiCat": "AI categorized{conf} · {cat}",
  "meta.aiCat.reverted": "AI once suggested \"{cat}\" — returned to inbox",
  "meta.created": "Created",
  "meta.edited": "Edited",
  "meta.resolved": "Resolved",
  "meta.relSuffix": " ({rel})",
  "meta.idCopied": "ID copied",
  "meta.copyId": "Copy item ID",
  "meta.view": "View item metadata",

  // ── Time formatting ──
  "time.now": "just now",
  "time.minAgo": "{n}m ago",
  "time.hourAgo": "{n}h ago",
  "time.dayAgo": "{n}d ago",
  "time.today": "Today {hm}",
  "time.tomorrow": "Tomorrow {hm}",
  "time.thisYear": "{md}, {hm}",
  "time.crossYear": "{md}, {y}",

  // ── Recurring labels ──
  "rec.monthly": "Monthly on the {dom}",
  "rec.quarterly": "Quarterly on day {dom}",
  "rec.quarterlyBare": "Quarterly",
  "rec.monthsSuffix": " (months {months})",
  "rec.weekly": "Weekly on {wd}",
  "rec.yearly": "Yearly on {mon} {d}",
  "rec.yearlyFest": "Yearly · {fest}",
  "rec.daily": "Daily",
  "rec.everyDays": "Every {n} days",
  "rec.hourly": "Hourly",
  "rec.everyHours": "Every {n} hours",
  "rec.everyMinutes": "Every {n} minutes",
  "rec.generic": "Recurring",
  "rec.weeklyBare": "Weekly",
  "rec.monthlyBare": "Monthly",
  "rec.yearlyBare": "Yearly",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
