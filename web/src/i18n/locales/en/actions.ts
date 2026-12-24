// English dictionary — key set must mirror zh/actions.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/actions";

const en = {
  // ── Delete / trash ──
  "actions.untitled": "Untitled",
  "actions.nItems": "{n} items",
  "actions.deleteLabelOne": "\"{title}\"",
  "actions.deleteConfirmTitle": "Delete {label}?",
  "actions.deleteConfirmDesc":
    "You can restore it for 30 days from Settings → Data → Recently deleted.",
  "actions.deletedToast": "Deleted {n} items",
  "actions.deleteFailed": "Couldn’t delete the selected items. They were kept.",
  "actions.undo": "Undo",
  // Delete-toast undo (2026-11-24 collector_df491305: every delete must support undo)
  "actions.restoreDone": "Restored {n} items",
  "actions.restoreFail": "Restore failed — the item is no longer in the trash (30-day / 200-item cap evicts old entries)",
  // Write guard (2026-10-27 collector_d280dd4d): member account editing rows it does not own
  "actions.readOnlyOther": "This item belongs to another account and is read-only. Send it to your Agent if you want it handled.",
  // Delete guard (2026-10-28 collector_48cb0c06): only the creator can delete their item
  "actions.deleteOwnerOnly": "Only the creator of this item can delete it",

  // ── State transitions ──
  "actions.archived": "Archived",
  "actions.resolved": "Resolved",
  "actions.resolvedMany": "Resolved {n} items",
  "actions.reviewDone": "Completed",
  // Manual explore trigger (collector_4bdb52a6): requestExplore toast
  "actions.exploreRequested": "Research requested",
  "actions.exploreRequestedDesc": "The router will dispatch an agent (runs when the Mac is idle)",
  "actions.convertedToTasks": "Converted to a checklist",
  // All tasks checked → auto resolve (collector_ec49ab2e): toast for toggleTaskLine / editor save
  "actions.todoAutoDone": "All tasks done — item marked complete",
  "actions.todoSet": "Moved to todos",
  "actions.todoUnset": "Moved back to inbox",
  "actions.todaySet": "Added to Today",
  "actions.todayUnset": "Removed from Today",
  "actions.groupSet": "Assigned to group ({n} items)",
  "actions.groupSetNamed": "Assigned to “{name}”",
  "actions.groupUnset": "Removed from group ({n} items)",
  "actions.todaySetMany": "Added {n} to Today",
  "actions.todayUnsetMany": "Removed {n} from Today",
  "actions.imageRemoved": "Image removed",
  "actions.aiNoteRemoved": "AI note deleted",
  "actions.route.dispatched": "Dispatched to {project} ({where})",
  "actions.route.dispatchFailed": "Dispatch failed: {msg} (project tag kept — that project's sessions still see it)",
  "actions.route.retry": "Retry",
  // Review-queue "continue with next step" (2026-10-31 collector_10999e7a)
  "actions.review.sourceAsk": "Notification follow-up",
  "actions.review.sourceReply": "Notification reply",
  "actions.review.ask": "My follow-up",
  "actions.review.reply": "My reply",
  "actions.review.original": "Original notification",
  "actions.review.quote": "Quote and comment",
  "actions.review.remove": "Remove quote",
  "actions.review.comment": "Comment on this passage…",
  "actions.review.send": "Send comment and continue",
  "actions.reviewContinue.hint": "Next step — instructions for the agent to continue",
  "actions.reviewContinue.hintTouch": "Next step",
  "actions.copyOriginal": "Copy original",
  "actions.reviewContinue.directives": "My next-step instructions ({n})",
  "actions.reviewContinue.go": "Continue",
  "actions.reviewContinue.dispatched": "Continue dispatched to {project} ({where})",
  "actions.reviewContinue.dispatchedFresh": "Continue started a NEW session in {project} ({where}, no original-session trace found)",
  "actions.reviewContinue.dispatchedFallback": "Original-session resume failed ({msg}); continue started a new session in {project} ({where})",
  "actions.reviewContinue.resumed": "Continue sent back to the original session for {project} ({where}, prior context preserved)",
  "actions.reviewContinue.dispatchFailed": "Continue dispatch failed: {msg} (item reopened & claimed by the project — agents still see it)",
  "actions.categorized": "Moved to \"{cat}\"",

  // ── Back to Inbox · AI Q&A confirm ──
  "actions.clearAskTitleMany": "{n} items moving back to Inbox have AI Q&A history — delete it?",
  "actions.clearAskTitleOne": "Delete this item's AI Q&A history when moving it to Inbox?",
  "actions.clearAskDesc":
    "Deleting removes the history permanently. Keep it and it stays on the item — recategorize as \"{questionCat}\" to view it again.",
  "actions.clearAskConfirm": "Delete",
  "actions.clearAskKeep": "Keep",

  // ── Path / link opening ──
  "actions.openPathFail": "Failed to open path: {err}",
  "actions.pathCopied": "Path copied — paste it on this machine to open",
  "actions.openLinkFail": "Failed to open link: {err}",

  // ── Copy ──
  "actions.copyPlain": "Copied — {mod}-click to include tags",
  "actions.copyWithTags": "Copied (with tags)",
  "actions.copyBatchDone": "Copied {n} items",
  "actions.copyFail": "Copy failed",
  "actions.copyFallbackNote": "{why} — copied as plain text",
  "actions.copyRichUnsupported": "Image copy isn't supported in this environment",
  "actions.copyRichNoImages": "This item has no images",
  "actions.copyRichFail": "Couldn't fetch or write the image",
  "actions.copyRichDone": "Copied text + image — the image pastes as a file",
  "actions.copyImageOnly": "Copied the image (text not included)",

  // ── Time recognition dismiss ──
  "actions.dueDismissed": "Time recognition cleared",
  "actions.recurDismissed": "Recurring reminder cleared",
  "actions.snoozed": "Snoozed to {when}",

  // ── Card menu (right-click / long-press; copy & delete reuse common.*) ──
  "actions.menu.aiOptimize": "AI layout polish",
  "actions.menu.clearAiLayout": "Clear AI layout",
  // Undo (collector_7f610be5): shown instead of Clear when a pre-optimize
  // snapshot exists — restores the previous layout
  "actions.menu.undoAiLayout": "Undo AI layout",
  "actions.menu.toChecklist": "Convert to checklist",
  "actions.menu.toTodo": "Move to todos",
  "actions.menu.markDefer": "Later (skip auto-sorting)",
  "actions.menu.markDeferUntil": "Later until… (auto-release)",
  "actions.menu.releaseDefer": "Release from Later (auto-sort again)",
  "actions.menu.setDeferUntil": "Set auto-release time…",
  "actions.menu.editDeferUntil": "Change auto-release ({when})",
  "actions.deferSet": "Marked as Later: skipped by the router",
  "actions.deferUntilSet": "Marked as Later: auto-release at {when}",
  "actions.deferReleased": "Released: picked up by the router on its next sweep (long-press or right-click to put back)",
  "actions.deferInvalid": "Pick a time in the future",
  "actions.menu.markRouteNow": "Hand to routing agent (auto-sort)",
  "actions.menu.releaseRouteNow": "Withdraw from routing",
  "actions.routeNowSet": "Handed to the routing agent: being sorted (picked up in seconds)",
  "actions.routeNowReleased": "Withdrawn: the item stays in the inbox, not handed to the router",
  "actions.menu.undoTodo": "Back to inbox",
  "actions.menu.toToday": "Add to Today",
  "actions.menu.outToday": "Remove from Today",
  "actions.menu.sendTo": "Send to…",
  "actions.menu.sendToProject": "Send to project…",

  // ── Category system names (storage stays Chinese; display-layer mapping) ──
  "cat.inbox": "Inbox",
  "cat.archive": "Archive",
  "cat.todo": "To-dos",
  "cat.system.remind": "Reminders",
  "cat.system.question": "Questions",
  "cat.system.link": "Links",
  "cat.system.explore": "Explore",
  "cat.system.todo": "To-dos",
  "cat.system.decision": "Decisions",
  "cat.system.schedule": "Agent schedule",
  // ── Categorize popover ──
  "cat.dialogAria": "Categorize",
  "cat.searchOrCreate": "Search or create a category…",
  "cat.newBtn": "New",
  "cat.newWithName": "Create \"{name}\"",
  "cat.emptyHint": "No categories yet — type below to create one",
  "cat.subHint": "Subcategory of {parent}",
  "cat.topHint": "Top-level category",
  "cat.asSubAria": "As subcategory",
  "cat.view": "View",
  // ── Categorize result toasts ──
  "cat.movedInboxOne": "Moved back to Inbox",
  "cat.movedInboxMany": "Moved {n} items to Inbox",
  "cat.movedCatOne": "Moved to \"{cat}\"",
  "cat.movedCatMany": "Moved {n} items to \"{cat}\"",
  "cat.movedCatSuffix": " — from Inbox into the category",

  // ── Category edit sheet ──
  "catEdit.title": "Edit category",
  "catEdit.descInfo": "\"{cat}\" · {n} items",
  "catEdit.namePlaceholder": "Category name",
  "catEdit.dupName": "A category named \"{name}\" already exists",
  "catEdit.renamed": "Renamed \"{from}\" → \"{to}\"",
  "catEdit.dissolveBtn": "Dissolve category",
  "catEdit.dissolveHintUnder": "Merge {n} items into \"{parent}\"; subcategories move under it",
  "catEdit.dissolveHintTop": "{n} items back to Inbox; subcategories promoted to top level",
  "catEdit.dissolveHintEmpty": "Empty category — removes just the category node",
  "catEdit.deleteAllBtn": "Delete all content",
  "catEdit.deleteHint":
    "Deletes {n} items along with subcategories; recoverable for 30 days in Recently deleted",
  "catEdit.deleteHintEmpty": "No items — removes the category and subcategory nodes",
  "catEdit.confirmTitle": "Delete \"{name}\" {scope}?",
  "catEdit.scopeSub": "and its subcategories ({kids}) — {n} items",
  "catEdit.scopeOnly": "— {n} items",
  "catEdit.kidsSep": ", ",
  "catEdit.moreKids": "…",
  "catEdit.confirmDesc":
    "All items in this subtree will be deleted. You can restore them for 30 days from Settings → Data → Recently deleted.",
  "catEdit.confirmBtn": "Delete all",
  "catEdit.deletedLiftUnder": "Deleted \"{name}\" — {n} items merged into \"{parent}\"",
  "catEdit.deletedLiftTop": "Deleted \"{cat}\" — {n} items back to Inbox, subcategories promoted",
  "catEdit.deletedLiftEmpty": "Deleted \"{name}\"",
  "catEdit.deletedAll": "Deleted the \"{cat}\" subtree ({n} items) — recoverable from Recently deleted",
  "catEdit.archiveEmpty": "Nothing to archive under \"{name}\"",
  "catEdit.archiveConfirmTitle": "Archive all items of \"{name}\" ({n})?",
  "catEdit.archiveConfirmDesc": "The category stays; its items all move to Archive — restorable one by one from the Archive view.",
  "catEdit.archiveConfirmBtn": "Archive all",
  "catEdit.archivedAll": "Archived {n} items — restore from the Archive view",
  "catEdit.moveBtn": "Move category",
  "catEdit.moveHint": "Move {n} items (incl. subcategories) under another category",
  "catEdit.moveHintEmpty": "No items — moves the category node only",
  "catEdit.moveTargetHint": "\"{cat}\" and its subcategories will move under the selected category",
  "catEdit.moveTargetEmpty": "No available target category",
  "catEdit.moved": "Moved \"{from}\" to \"{to}\" ({n} items)",

  // ── Todo float ──
  "todo.title": "To-dos",
  "todo.openInMain": "Click to open this item in the main window",
  "todo.backToMain": "Back to main window",
  "todo.collapseBall": "Shrink to a ball",
  "todo.expandBall": "Expand the to-do panel",
  "todo.closeFloat": "Close the floating panel",
  "todo.connecting": "Connecting…",
  "todo.empty": "No to-dos",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
