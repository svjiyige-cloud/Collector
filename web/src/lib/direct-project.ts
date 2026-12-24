import type { Item } from "./realtime";

export function projectName(raw: string): string {
  if (typeof raw !== "string") return "";
  const name = raw.trim();
  if (!/^[\w-][\w.-]{0,63}$/.test(name) || name.includes("..") || name in Object.prototype) return "";
  return name.toLowerCase() === "collector-router" ? "unified-collector" : name;
}

type Row = Partial<Item>;

/** A judge can temporarily mark a project as claimed before starting a worker. */
export function canDirect(row?: Row | null) {
  if (!row) return true;
  const m = row.metadata;
  const mark = m?.router as { status?: string; project?: string } | undefined;
  const claims = Object.keys((m?.claimedBy ?? {}) as object);
  return !row.archived && !row.resolved && !row.shareToUid && !m?.agentDispatch &&
    !m?.schedule && !m?.notice && !m?.decision && (m?.autoRun as { status?: string })?.status !== "dispatched" && !m?.project &&
    (!mark || mark.status === "unrouted") &&
    !m?.heldBy &&
    ((!row.claimed && !claims.length) || m?.routeNow === true);
}

/** Detach the judge's provisional assignment. Never resurrect it on failure. */
export function directBase(row: Row) {
  const meta = { ...row.metadata };
  for (const key of ["routeNow", "directFailed", "router", "routeGroup", "routeSolo", "routeTitle", "dispatchTo", "deferRoute", "deferUntil",
    "claimedBy", "heldBy", "needsHuman"]) delete meta[key];
  return meta;
}
