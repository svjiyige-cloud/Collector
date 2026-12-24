// Read-only sharing (2026-11-20): share codes / read-only identity / banner / settings.
// Key set mirrors zh/share.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/share";

const share = {
	"settings.index.readonlyShare": "Read-only sharing",
	"settings.index.readonlyShare.kw": "share code temporary read-only guest link",

	"share.settings.title": "Read-only sharing",
	"share.settings.hint": "Guests can enter a temporary code in the account menu to view this library. Their edits stay on their device.",
	"share.settings.ttl": "Valid for",
	"share.settings.signIn": "Sign in to create and manage codes.",
	"share.settings.hour": "1 hour",
	"share.settings.day": "1 day",
	"share.settings.days": "{n} days",
	"share.settings.generate": "Create code",
	"share.settings.created": "Share code created and switch link copied",
	"share.settings.copied": "Switch link copied",
	"share.settings.copyFail": "Copy failed — copy it manually",
	"share.settings.active": "Active codes",
	"share.settings.loading": "Loading…",
	"share.settings.empty": "No active share codes",
	"share.settings.expiresAt": "Expires {time}",
	"share.settings.copyLink": "Copy link",
	"share.settings.revoke": "Revoke",
	"share.settings.revokeTitle": "Revoke this share code?",
	"share.settings.revokeDesc": "It can no longer be used to sign in; existing read-only sessions end when their token expires.",
	"share.settings.revoked": "Revoked",

	"share.codeLogin.entry": "Sign in with code",
	"share.codeLogin.title": "Sign in with a share code",
	"share.codeLogin.hint": "Enter the read-only share code you were given. You will view their library read-only and can switch back to your own account anytime.",
	"share.codeLogin.label": "Share code",
	"share.codeLogin.placeholder": "Enter share code",
	"share.codeLogin.submit": "Sign in",
	"share.codeExpired": "This share code has expired — enter a new one",
	"share.switched": "Now viewing {name}'s library read-only",

	"share.switch.title": "Read-only view",
	"share.switch.checking": "Checking the share code…",
	"share.switch.confirm": "View {name}'s library read-only?",
	"share.switch.confirmBtn": "Enter read-only",
	"share.readonlyHint": "You can type, edit and save, but changes stay on this device and never affect their cloud data.",
	"share.cancel": "Cancel",
	"share.close": "Close",
	"share.back": "Back",

	"share.readonly": "read-only",
	"share.readonlyBadge": "Read-only identity",
	"share.someone": "them",

	"share.banner": "Read-only view of {name}'s library",
	"share.banner.local": "· your edits stay on this device and never affect them",
	"share.banner.expired": "Read-only access expired at {time} — connection lost",
	"share.banner.reenter": "Enter a new code",
} satisfies Record<keyof typeof zh, string> as Dict;

export default share;
