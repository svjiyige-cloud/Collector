// Shared by the router deadline and the card. A follow-up starts its own clock.
export const TWO_HOURS = 2 * 3600_000;
export function activeTask(item) {
  const m = item?.metadata || {};
  return !!(
    item?.id &&
    !item.projectId &&
    !m.project &&
    (!item.shareToUid || (/^agent:/.test(item.shareToUid) && m.agentDispatch)) &&
    !item.resolved &&
    !item.archived &&
    !item.deletedAt &&
    !m.notice &&
    !m.routerAlert &&
    !m.schedule &&
    !m.explore &&
    !m.decision &&
    (item.claimed === true || Object.values(m.claimedBy || {}).some(Boolean))
  );
}
export function time(v) {
  const n = typeof v === "string" ? Number(v) || Date.parse(v) : v;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
export function roundOf(item) {
  const m = item.metadata || {};
  return Math.max(time(m.resumeNote?.at), Array.isArray(m.resumeNotes) ? time(m.resumeNotes.at(-1)?.at) : 0);
}
export function sinceOf(item) {
  const m = item.metadata || {};
  return (
    roundOf(item) ||
    [m.router?.at, m.agentDispatch?.at, m.heldBy?.at, m.claimedAt]
      .map(time)
      .filter(Boolean)
      .sort((a, b) => a - b)[0] ||
    time(item.updated_at) ||
    time(item.createdAt)
  );
}

// Once duty has acknowledged the round, prefer the recorded start. A
// metadata write also advances updated_at on rows with no dispatch timestamp.
export function statusSince(item) {
  const review = item.metadata?.taskReview;
  return (review?.round === roundOf(item) && time(review.since)) || sinceOf(item);
}

export function taskStatus(item, now) {
  if (!activeTask(item)) return null;
  const m = item.metadata || {};
  const round = roundOf(item);
  const review = m.taskReview?.round === round ? m.taskReview : null;
  const since = statusSince(item);
  if (review && ["blocked", "handling", "waiting", "dispatching"].includes(review.phase)) {
    const detail = review.phase === "blocked" && typeof review.detail === "string" ? review.detail : "";
    return { phase: review.phase, since, detail };
  }
  if (m.needsHuman === true) return { phase: "decision", since };
  if (round && m.resumeUnconfirmedAt === round) return { phase: "unconfirmed", since };
  if (!round && m.router?.status === "manual" && m.router.error) return { phase: "unconfirmed", since };
  if (since && now - since >= TWO_HOURS) return { phase: "overdue", since };
  return null;
}
