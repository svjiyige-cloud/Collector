import { MemberAvatar } from "./member-avatar";

export function CollectorLogo({ className }: { className?: string }) {
  return <MemberAvatar name="Collector" avatarUrl="/favicon.svg" shape="app" className={className} />;
}
