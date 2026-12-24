// English dictionary — key set must mirror zh/errors.ts (satisfies → 漏译编译报错).
// Server error codes (`err.<CODE>`) → user-facing text; see zh/errors.ts header
// for the cross-repo contract. Unknown codes fall back to the server's own
// message text (see lib/api-error.ts + apiErrorText()).
import type { Dict } from "../../types";
import zh from "../zh/errors";

const errors = {
	"err.NETWORK": "Network error — check your connection and retry",
	"err.UNKNOWN": "Something went wrong — please try again",
	"err.BAD_REQUEST": "Invalid request parameters",
	"err.NOT_FOUND": "The requested resource does not exist",
	"err.INTERNAL_ERROR": "Server error — please try again later",
	"err.RATE_LIMITED": "Too many requests — please wait a moment",
	"err.NOT_CONFIGURED": "This feature is not configured on the server",
	"err.COS_NOT_CONFIGURED": "Object storage is not configured on the server",
	"err.R2_NOT_CONFIGURED": "Overseas file storage (R2) is not configured on the server",
	"err.UPSTREAM_FAILED": "Upstream service is temporarily unavailable — please retry",
	"err.EMPTY_RESULT": "The AI returned nothing — please retry",

	"err.AUTH_REQUIRED": "Your session has expired — please sign in again",
	"err.FORBIDDEN": "Super admin (operator account) only",
	"err.AUTH_CODE_REQUIRED": "Please fill in all sign-in details",
	"err.AUTH_CODE_INVALID": "The code is wrong or has expired",
	"err.AUTH_ACCOUNT_DISABLED": "This account is disabled",
	"err.AUTH_REFRESH_INVALID": "Your session has expired — please sign in again",
	"err.NOT_A_MEMBER":
		"You are not a member of this app yet — ask an admin to invite your email",
	"err.INSUFFICIENT_ROLE": "Not allowed — this action requires a higher role",

	"err.PROFILE_NAME_TOO_LONG": "Display name is too long (max 64 characters)",
	"err.PROFILE_USERNAME_INVALID":
		"Username must be 3-32 chars, starting with a lowercase letter (letters/digits/hyphen)",
	"err.PROFILE_AVATAR_INVALID": "Avatar URL must be an https link",
	"err.PROFILE_LANG_INVALID": "Language must be Chinese or English",
	"err.PROFILE_USERNAME_TAKEN": "That username is already taken",

	"err.API_KEY_LIMIT":
		"API key limit reached (10) — revoke one you no longer use",

	"err.INVITE_NOT_FOUND": "This invite does not exist or was deleted",
	"err.INVITE_NOT_PENDING": "This invite was already handled",
	"err.INVITE_EXPIRED": "This invite has expired — ask an admin to invite you again",
	"err.INVITE_MISMATCH": "Invite code or email does not match",
	"err.INVITE_PENDING_EXISTS": "There is already a pending invite for this email",

	"err.MEMBER_NOT_FOUND": "Member not found",
	"err.OWNER_NOT_REMOVABLE": "The team owner cannot be removed",
	"err.ADMIN_REMOVE_FORBIDDEN": "Admins can only remove regular members",
	"err.OWNER_PROFILE_LOCKED": "The team owner's username is managed by themselves",
	"err.ADMIN_EDIT_FORBIDDEN": "Admins can only change regular members' usernames",
	"err.APP_NOT_FOUND": "App not found",
	"err.EMAIL_INVALID": "Invalid email address",
	"err.ROLE_INVALID": "Invalid role",

	"err.TEAM_NAME_INVALID": "Team name must be 1-40 characters",
	"err.TEAM_QUOTA_EXCEEDED": "Team limit reached (max 5 owned teams per account)",
	"err.TEAM_SLUG_TAKEN": "That team name is taken — try another",
	"err.TEAM_TEMPLATE_MISSING": "The template app is unavailable — please try again later",
	"err.TEAM_DEF_INVALID": "Invalid team configuration — please try again later",
	"err.TEAM_BOOTSTRAP_FAILED": "Team creation failed — please try again",
	"err.TEAM_LOGO_INVALID": "Logo must be a valid image URL",
	"err.MEMBERS_BATCH_INVALID": "Up to 20 emails per batch — please split them up",
} satisfies Record<keyof typeof zh, string> as Dict;

export default errors;
