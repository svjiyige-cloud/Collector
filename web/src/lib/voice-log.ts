import { useEffect, useMemo } from "react";
import { db } from "@/lib/realtime";
import { localRows } from "./local-rows";
import { logOp, trimLog, useEventLog } from "./event-log";

export interface VoiceLogEntry {
  at: number;
  /** 关联条目 id（2026-10-07 用户需求「最终保存的之后也可能手动编辑，要
   *  展示 + diff」——视图按它查条目现状，diff(保存快照 → 当前 body)；
   *  旧记录无此字段则无「条目现状」段）。 */
  itemId?: string;
  /** ASR 原始转写（尾包全量，LLM 整理前）。 */
  raw: string;
  /** LLM 整理结果（未开整理 / 未返回 / 无改动 = null——改动与否前端只认
   *  fixed 标记，fixed 且文本未变也记 null，复制时看 raw 即可对比）。 */
  ai: string | null;
  /** 最终入库文本。 */
  final: string;
  /** direct = 松手直存；edit = 进编辑器改完保存（2026-10-07 用户定案
   *  「每条只整理一次」——编辑过程不整理，保存那一刻才对改完的文本整理）。 */
  path: "direct" | "edit";
  /** AI 整理耗时（毫秒，未跑 = null）。 */
  ms: number | null;
}

const MIRROR_KEY = "collector:setting:voiceLog";

type Stored = VoiceLogEntry & { removed?: boolean };
const local = localRows<Stored>(MIRROR_KEY, (r) => String(r.at));
let cache: Stored[] | undefined;
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key == null || e.key.startsWith(MIRROR_KEY)) cache = undefined;
  });
function mirror(rows: Stored[]) {
  try {
    const existing = local.all();
    for (const row of rows) {
      const prev = existing.get(String(row.at));
      if (
        prev === row ||
        (prev &&
          prev.raw === row.raw &&
          prev.ai === row.ai &&
          prev.final === row.final &&
          prev.itemId === row.itemId &&
          prev.ms === row.ms &&
          prev.removed === row.removed &&
          prev.path === row.path)
      )
        continue;
      local.put(row);
      cache = undefined;
    }
    if (existing.size > 50) {
      const keys = [...existing.keys()].sort((a, b) => Number(a) - Number(b));
      for (const key of keys.slice(0, -50)) local.remove(key);
      cache = undefined;
    }
  } catch {}
}
export function useVoiceLog() {
  const rows = useEventLog<Stored>("voiceLog", 50);
  useEffect(() => mirror(rows), [rows]);
  return useMemo(() => rows.filter((e) => !e.removed), [rows]);
}
export function readVoiceLogCached(): VoiceLogEntry[] {
  try {
    return (cache ??= [...local.all().values()].filter((e) => !e.removed).sort((a, b) => a.at - b.at));
  } catch {
    return [];
  }
}
export const readVoiceLog = readVoiceLogCached;
export async function appendVoiceLog(row: VoiceLogEntry) {
  mirror([row]);
  await db.transact(logOp("voiceLog", row));
  void trimLog("voiceLog", 50);
}
export async function patchVoiceLog(at: number, patch: Partial<Pick<VoiceLogEntry, "ai" | "final" | "ms">>) {
  const prev = readVoiceLogCached().find((e) => e.at === at);
  if (!prev) return;
  const row = { ...prev, ...patch };
  mirror([row]);
  await db.transact(logOp("voiceLog", row));
}
async function removeTimes(times: number[]) {
  if (!times.length) return;
  const rows = times.map((at) => ({ at, removed: true }));
  mirror(rows as Stored[]);
  await db.transact(rows.map((row) => logOp("voiceLog", row)));
}
export const removeVoiceLog = (at: number) => removeTimes([at]);
export function removeVoiceLogByItems(ids: string[]) {
  const targets = new Set(ids);
  return removeTimes(
    readVoiceLogCached()
      .filter((e) => e.itemId && targets.has(e.itemId))
      .map((e) => e.at),
  );
}
export const VOICE_LOG_KEY = "voiceLog";
