import type { Dict } from "../../types";

export default {
  // Attachment and md-link copy (moved out of main.ts on 2026-12-24
  // collector_7dbeeac2: that file hit the line guard; keys unchanged)
  // Attachment/media link routing (2026-11-14 collector_5d8e5f4d): readable
  // hints for unopenable links instead of crash
  "main.attach.pendingTag": "Pending",
  "main.attach.uploading": "Uploading {p}%",
  "main.attach.retryTag": "Failed · retrying",
  "main.attach.lostTag": "Local file lost",
  "main.attach.tooLargeTag": "File too large",
  "main.attach.pendingHint": "Attachment is still uploading on the sender's device; it will recover once synced",
  "main.attach.lostHint": "Local file data was lost; please attach the file again",
  "main.attach.deadTag": "Expired",
  "main.attach.deadHint": "Local temporary link has expired",
  "main.attach.deadImg": "Local image expired",
  "main.attach.fullscreen": "Fullscreen",
  "main.attach.videoFail": "Video failed to load (network or unsupported format)",
  // Feedback-wall attachments + unopenable links (2026-12-24 collector_7dbeeac2)
  "main.attach.wallHint": "View on the feedback page",
  "main.attach.wallNoneHint": "View on the feedback page",
  "main.attach.wallNoTarget": "This attachment lives on the feedback wall; open the feedback page to view it (this content carries no feedback link)",
  "main.attach.unopenableTag": "Can't open",
  "main.attach.unopenableHint": "This link isn't a full URL, so it can't be opened in the app",
  // Machine translation of foreign blocks in notice bodies
  "main.noticeTr.label": "Machine translation",
} satisfies Dict;
