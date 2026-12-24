// English dictionary — key set must mirror zh/team.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/team";

const team = {
  // ─── Settings directory group ───
  "settings.group.team.label": "Teams",
  "settings.group.team.desc": "Switch / create / members",

  // ─── Settings search index ───
  "settings.index.team": "Teams",
  "settings.index.team.kw":
    "team, workspace, switch team, multi-tenant, data space, create team, members",

  // ─── Team panel ───
  "settings.team.label": "My teams",
  "settings.team.desc":
    "Each team is a separate data space (items, categories, members and API keys are not shared). The app reloads after switching.",
  "settings.team.loading": "Loading teams…",
  "settings.team.current": "Current",
  "settings.team.switch": "Switch",
  "settings.team.switchConfirmTitle": "Switch to “{name}”?",
  "settings.team.switchConfirmDesc":
    "The app will reload into that team's data space. Nothing in the current team is deleted — you can switch back anytime.",
  "settings.team.switchFail": "Switch failed, please try again",
  "settings.team.createLabel": "New team",
  "settings.team.createPlaceholder": "Team name, e.g. “Design”",
  "settings.team.create": "Create",
  "settings.team.created": "Team “{name}” created — switch to it from the list above",
  "settings.team.rename": "Rename team",
  "settings.team.renameSave": "Save",
  "settings.team.renameCancel": "Cancel",
  "settings.team.renamed": "Team renamed",

  // ─── Team logo (2026-10-29 collector_4278a0d5 custom team icon) ───
  "settings.team.logo": "Change logo",
  "settings.team.logoDone": "Team logo updated",
  "settings.team.logoRemove": "Remove logo",
  "settings.team.logoRemoveTitle": "Remove team logo?",
  "settings.team.logoRemoveDesc": "The icon will fall back to the team's initial.",
  "settings.team.logoRemoved": "Restored the default icon",
  "settings.team.roleOwner": "Owner",
  "settings.team.roleAdmin": "Admin",
  "settings.team.roleCollaborator": "Member",

  // ─── Invite / migrate members (inline; owner/admin only) ───
  "settings.team.invite": "Invite members",
  "settings.team.inviteDesc":
    "Add emails to this team in bulk: accounts that already exist join immediately (use this to migrate members — their existing team membership is untouched), the rest get an invite email.",
  "settings.team.invitePlaceholder": "Emails — separated by commas, spaces or new lines",
  "settings.team.inviteSend": "Invite",
  "settings.team.inviteSending": "Sending…",
  "settings.team.inviteClose": "Close",
  "settings.team.inviteCount": "{n} email(s)",
  "settings.team.inviteTooMany": "Up to {max} emails per batch — please split them up",
  "settings.team.inviteAdded": "{n} added",
  "settings.team.inviteInvited": "{n} invited",
  "settings.team.inviteSkipped": "{n} skipped",
  "settings.team.inviteNothing": "Nobody new to add",
  "settings.team.skipInvalid": "invalid email",
  "settings.team.skipSelf": "that's you",
  "settings.team.skipMember": "already a member",
  "settings.team.skipOther": "skipped",

  // ─── Team member roster (2026-10-28 collector_b4d122dc: read-only for everyone; management stays superadmin) ───
  "settings.team.rosterTitle": "Team members",
  "settings.team.rosterTitleNamed": "Members of “{name}”",
  "settings.team.rosterCount": "{n}",
  "settings.team.rosterYou": "you",
  "settings.team.rosterLoading": "Loading members…",
  "settings.team.rosterEmpty": "No members yet",
  "settings.team.rosterFail": "Failed to load members — reopen settings to retry",

  "settings.team.hint":
    "A new team clones the default team's schema and permissions, and you switch into it right after creating it. Use the row's “Invite members” button to add or migrate members in bulk.",

  // ─── Team shared agent (2026-11-03 collector_9ba8eb90) ───
  "settings.team.agentToggle": "Team shared agent (@team-agent)",
  "settings.team.agentDesc":
    "When enabled, team members can dispatch work with @team-agent — tasks run on the team agent (local first). Off by default.",
  "settings.team.agentToggle.kw": "shared agent, team agent, team-agent, dispatch",
} satisfies Record<keyof typeof zh, string> as Dict;

export default team;
