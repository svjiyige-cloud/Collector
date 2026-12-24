import { CollectorLogo } from "./collector-logo";
import { useEffect, useState } from "react";
import { Bot, FolderGit2, Plus } from "lucide-react";
import type { MentionCandidate } from "@/features/items/mention-targets";
import { myUid } from "@/lib/platform-auth";
import { currentTeamProfile, fetchTeams, TEAMS_CACHE_EVENT } from "@/lib/platform-teams";
import { MemberAvatar } from "./member-avatar";

type LogoProps = { className?: string };

// The quick window can open before Main has warmed the team cache. Avoid
// issuing repeated requests while typing a prefix or switching suggestion lists.
let warming: { uid: string; request: Promise<void> } | undefined;
function warmProfile(uid: string) {
  if (warming?.uid === uid) return warming.request;
  const request = fetchTeams().then(() => {}, () => {}).finally(() => {
    if (warming?.request === request) warming = undefined;
  });
  warming = { uid, request };
  return request;
}

export function TeamLogo({ className }: LogoProps) {
  const [profile, setProfile] = useState(currentTeamProfile);
  const uid = myUid();
  const [pending, setPending] = useState(!!uid && !profile);
  useEffect(() => {
    const update = () => setProfile(currentTeamProfile());
    const storage = (e: StorageEvent) => {
      if (e.key === null || e.key === "collector:app" || e.key === "collector:teams-cache:" + uid) update();
    };
    window.addEventListener(TEAMS_CACHE_EVENT, update);
    window.addEventListener("storage", storage);
    let mounted = true;
    if (uid && !currentTeamProfile()) {
      void warmProfile(uid).then(() => {
        if (mounted) { update(); setPending(false); }
      });
    }
    return () => {
      mounted = false;
      window.removeEventListener(TEAMS_CACHE_EVENT, update);
      window.removeEventListener("storage", storage);
    };
  }, [uid]);
  if (pending && !profile) return <span aria-hidden className={`img-shimmer shrink-0 rounded-full ${className ?? "size-4"}`} />;
  return <MemberAvatar name={profile?.name || "Team"} avatarUrl={profile?.logo} className={className} />;
}

export { CollectorLogo };

export function MentionIcon({ candidate: c, className = "size-4" }: LogoProps & { candidate: MentionCandidate }) {
  if (c.kind === "team") return <TeamLogo className={className} />;
  if (c.collector) return <CollectorLogo className={className} />;
  if (c.kind === "member") return <MemberAvatar name={c.name || c.token} avatarUrl={c.avatarUrl} className={className} />;
  const Icon = c.kind === "project" ? (c.create ? Plus : FolderGit2) : Bot;
  return <Icon className={`shrink-0 ${className}`} />;
}
