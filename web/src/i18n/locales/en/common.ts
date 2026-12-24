// English dictionary — key set must mirror zh/common.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/common";

const en = {
  "auth.title": "Sign in / Sign up with email",
  "auth.codeSent": "Code sent to {email}",
  "auth.emailPlaceholder": "Email address",
  "auth.sendCode": "Send code",
  "auth.sending": "Sending…",
  "auth.codePlaceholder": "6-digit code",
  "auth.showCode": "Show code",
  "auth.hideCode": "Hide code",
  "auth.enter": "Continue",
  "auth.verifying": "Verifying…",
  "auth.changeEmail": "Use another email",
  "auth.resend": "Resend",
  "auth.sendFail": "Failed to send — check your network and retry",
  "auth.notMember":
    "Signed in, but not a member of \"Collector\" yet — ask an admin to invite your email, then retry",
  "auth.codeWrong": "Code is wrong or expired",
  "auth.disabled": "Account disabled",
  "auth.netError": "Network error — check your connection and retry",
  "auth.joinedTeams": "Joined new team(s): {names} — switch to them in Settings → Team",

  "common.save": "Save",
  "common.send": "Send",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.copy": "Copy",
  "common.emailCopied": "Email copied: {email}",
  "common.edit": "Edit",
  "common.close": "Close",
  "common.confirm": "Confirm",
  "common.back": "Back",
  "common.done": "Done",
  "common.retry": "Retry",
  "common.settings": "Settings",
  "common.search": "Search",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
