// English dictionary — key set must mirror zh/router-daily.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/router-daily";

const routerDaily = {
  "routerDaily.title": "Router daily",
  "routerDaily.desc": "Daily routing summary: dispatches per project, redispatches, unassigned items, and stage latencies.",
  "routerDaily.empty": "No router report for this day",
  "routerDaily.emptyHint": "The router summarizes yesterday's ledger after 06:00 daily; first deploy backfills the last 7 days.",
  "routerDaily.prev": "Previous day",
  "routerDaily.next": "Next day",
  "routerDaily.close": "Close",
  "routerDaily.tile.created": "Created",
  "routerDaily.tile.dispatched": "Dispatched",
  "routerDaily.tile.redispatch": "Redispatched",
  "routerDaily.tile.unrouted": "Unassigned",
  "routerDaily.tile.resolved": "Completed",
  "routerDaily.projects": "Dispatches per project",
  "routerDaily.projects.empty": "No dispatches this day",
  "routerDaily.projects.redispatch": "redispatch {n}",
  "routerDaily.projects.resolved": "done {n}",
  "routerDaily.latency": "Stage latencies",
  "routerDaily.latency.dispatch": "Accepted → routed",
  "routerDaily.latency.completion": "Routed → completed",
  "routerDaily.latency.total": "Accepted → completed",
  "routerDaily.latency.avg": "Avg",
  "routerDaily.latency.p50": "Median",
  "routerDaily.latency.p95": "P95",
  "routerDaily.latency.n": "{n} samples",
  "routerDaily.latency.none": "No completed samples this day",
  "routerDaily.redispatch": "Redispatched items",
  "routerDaily.redispatch.empty": "No redispatches this day",
  "routerDaily.unrouted": "Unassigned items",
  "routerDaily.unrouted.empty": "No unassigned items this day",
  "routerDaily.badge.unrouted": "Inbox",
  "routerDaily.aux": "Questions {q} · Todos {t} · Explore {e} · Dispatch failed {f}",
  "routerDaily.generatedAt": "Generated {time}",
} satisfies Record<keyof typeof zh, string>;

const out: Dict = routerDaily;
export default out;
