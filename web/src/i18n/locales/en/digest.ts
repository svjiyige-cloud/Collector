// English dictionary — key set must mirror zh/digest.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/digest";

const en = {
  // ─── Full-screen dialog ───
  "digest.title.daily": "Yesterday's digest",
  "digest.title.weekly": "Last week's report",
  "digest.title.monthly": "Last month's report",
  "digest.ack": "Got it",
  "digest.regenerate": "Regenerate",
  "digest.generating": "Summarizing with AI…",
  "digest.genFail": "AI generation failed; showing stats",
  "digest.statsOnly": "Stats only",
  "digest.empty": "No activity in this period",
  // ─── Stat tile click-to-filter (2026-11-16 collector_fa02d9f8) ───
  "digest.tile.filter": "Filter by \"{label}\"",
  "digest.tile.listTitle": "\"{label}\" items",
  "digest.tile.empty": "No items for this metric",
  "digest.tile.untitled": "(untitled)",
  // ─── Generated text (section titles / labels for prompt & stats md) ───
  "digest.kind.daily": "Daily digest",
  "digest.kind.weekly": "Weekly report",
  "digest.kind.monthly": "Monthly report",
  "digest.prompt.totals": "Period totals",
  "digest.md.overview.daily": "Today at a glance",
  "digest.md.overview.weekly": "This week at a glance",
  "digest.md.overview.monthly": "This month at a glance",
  "digest.md.agent": "Agent deliveries",
  "digest.md.todo": "Todos & reminders",
  "digest.md.data": "By the numbers",
  "digest.md.created": "New",
  "digest.md.done": "Done",
  "digest.md.categorized": "Filed",
  "digest.md.due": "Due",
  "digest.md.src": "Sources",
  "digest.md.none": "(none)",
  "digest.md.handled": "handled",
  "digest.md.open": "open",
  "digest.md.range.to": "to",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
