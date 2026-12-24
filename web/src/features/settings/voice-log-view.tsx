// ─── 语音优化记录（2026-10-07 用户需求「ASR 原文 / LLM 整理 / 手动纠正
//     三份都存下来，我能 copy 整个过程给你优化系统提示词」；同日二轮
//     「用代码 DIFF 红绿呈现」+ 三轮定案「每条只整理一次」）───
// 记录长在 settings 行 voiceLog（FIFO 50，lib/voice-log.ts 写入）。语义：
// raw = ASR 原文；final = 用户确认保存的文本（直存 = raw，编辑 = 改完的
// body）；ai = 保存后那一次 AI 整理的输出（= 最终条目内容）。展开三段：
// 原始转写（纯文本）→ 手动修改（edit 且有差异时 diff 红绿）→ AI 整理
//（对基线 = 用户保存版的 diff 红绿）。
import { useMemo, useState } from "react";
import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";

import { db, type Item } from "@/lib/realtime";
import { useVoiceLog, removeVoiceLog, type VoiceLogEntry } from "@/lib/voice-log";
import { CopyButton } from "@/components/card-blocks";
import { DiffBlock } from "@/components/diff-block";
import { InlineEditBody } from "@/components/voice-inline-edit";

const pad = (n: number) => String(n).padStart(2, "0");
const fmtTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const firstLine = (s: string) => {
  const ln = s.split("\n").find((l) => l.trim());
  return ln && ln.length > 42 ? `${ln.slice(0, 42)}…` : (ln ?? "");
};
/** AI 整理的对比基线（每条只整理一次：direct 对 raw、edit 对用户保存版）。 */
const aiBase = (e: VoiceLogEntry) => (e.path === "edit" ? e.final : e.raw);
/** 拼给 agent 的全过程文本（用户 copy 优化的原始材料，纯文本不带 diff 标记）。 */
const fullText = (e: VoiceLogEntry, t: (k: string, p?: Record<string, unknown>) => string) =>
  [
    `${t("settings.voiceLog.copyHeaderRaw")}\n${e.raw}`,
    ...(e.path === "edit" && e.final !== e.raw
      ? [`${t("settings.voiceLog.copyHeaderEdit")}\n${e.final}`]
      : []),
    e.ai != null
      ? `${
          e.ms
            ? t("settings.voiceLog.copyHeaderAiMs", { s: (e.ms / 1000).toFixed(1) })
            : t("settings.voiceLog.copyHeaderAi")
        }\n${e.ai}`
      : `${t("settings.voiceLog.copyHeaderAi")}\n${t("settings.voiceLog.copyNoAi")}`,
  ].join("\n\n");

/** 对比段（diff 红绿）已抽至 components/diff-block.tsx 共用。 */

export function VoiceLogView() {
  const log = useVoiceLog();
  // 条目现状（2026-10-07 用户需求「最终保存的之后也可能手动编辑，要展示 +
  // diff」）：按 voiceLog 记录的 itemId 定点查询（InstaQL id $in，上限 50
  // ——voiceLog 本身 FIFO 50），替代旧的全量 { items: {} } 订阅（条目多时的
  // 隐藏大户，2026-10-14 改定点；面板需要的 title/body 字段不变）
  const ids = useMemo(
    () => [...new Set(log.flatMap((e) => (e.itemId ? [e.itemId] : [])))].slice(0, 50),
    [log]
  );
  const itemsQuery = useMemo(
    () => ({ items: { $: { where: { id: { $in: ids } } } } }),
    [ids]
  );
  const { data } = db.useQuery(itemsQuery);
  const byId = new Map(
    (((data as Record<string, Item[]> | undefined)?.items) ?? []).map((i) => [i.id, i] as const)
  );
  const rows = [...log].reverse(); // 新的在前
  const [open, setOpen] = useState<string | null>(null);
  // 就地编辑中的行（voiceLog at）：条目现状段 diff ↔ textarea 互换
  const [editAt, setEditAt] = useState<number | null>(null);
  const { t } = useT();
  return (
    <div key="voicelog" className="flex min-h-0 flex-1 animate-in fade-in flex-col gap-4">
      <p className="-mt-3 mb-2 text-xs leading-snug text-muted-foreground">
        {t("settings.voiceLog.desc")}
      </p>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {rows.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("settings.voiceLog.empty")}
          </p>
        )}
        {rows.map((e) => {
          const key = String(e.at);
          const expanded = open === key;
          // 行内不设「手动纠正」徽标（2026-10-07 用户定：编辑路径本身就是
          // 手动纠正，badge 冗余）——展开里的「手动修改后保存」diff 段仍在
          const corrected = e.path === "edit" && e.final !== e.raw;
          const cur = e.itemId ? byId.get(e.itemId) : undefined;
          const editing = expanded && editAt === e.at;
          // 保存后手动改过（2026-10-08 用户需求「AI 整理后手动修改过要标记，
          // 不用重复打开检查」）：当前 body ≠ 保存时刻内容（ai ?? final）=
          // 条目后来被改过——行内铅笔标记（与卡片 noop 蓝铅笔同语义），扫一眼
          // 即知哪些记录值得展开再看
          const editedAfter = !!cur && (cur.body ?? "") !== (e.ai ?? e.final);
          return (
            <div key={key} className="rounded-lg border border-border/60 px-2.5 py-2">
              <button
                type="button"
                onClick={() => {
                  // 收起即退出就地编辑（展开态切换）
                  if (expanded) setEditAt(null);
                  setOpen(expanded ? null : key);
                }}
                className="flex w-full items-center gap-2 text-left"
              >
                <span className="shrink-0 font-mono text-[10px] leading-4 text-muted-foreground/70">
                  {fmtTime(e.at)}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">{firstLine(e.raw)}</span>
                <span className="flex shrink-0 items-center gap-1 text-[11px] leading-4 text-muted-foreground">
                  {e.path === "direct" ? t("settings.voiceLog.direct") : t("settings.voiceLog.edit")}
                  {e.ai ? ` · ${t("settings.voiceLog.aiDone")}` : ""}
                  {editedAfter && (
                    <Pencil
                      className="size-3 text-sky-600 dark:text-sky-400"
                      aria-label={t("settings.voiceLog.editedAria")}
                    />
                  )}
                </span>
                <ChevronDown
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground/60 transition-transform",
                    expanded && "rotate-180"
                  )}
                />
              </button>
              {expanded && (
                <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
                  {/* 原始 ASR（基准，纯文本）；手动修改 = raw→final diff（仅
                      编辑路径有差异时）；AI 整理 = 基线→ai diff */}
                  <div>
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">{t("settings.voiceLog.raw")}</p>
                      <CopyButton
                        onCopy={() => void navigator.clipboard?.writeText(e.raw)}
                        className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                        iconClass="size-3"
                      />
                    </div>
                    <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
                      {e.raw}
                    </pre>
                  </div>
                  {corrected && (
                    <div>
                      <div className="flex items-center justify-between">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">{t("settings.voiceLog.manual")}</p>
                        <CopyButton
                          onCopy={() => void navigator.clipboard?.writeText(e.final)}
                          className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                          iconClass="size-3"
                        />
                      </div>
                      <DiffBlock from={e.raw} to={e.final} />
                    </div>
                  )}
                  {e.ai != null && (
                    <div>
                      <div className="flex items-center justify-between">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
                          {t("settings.voiceLog.ai")}{e.ms ? ` · ${(e.ms / 1000).toFixed(1)}s` : ""}
                        </p>
                        <CopyButton
                          onCopy={() => void navigator.clipboard?.writeText(e.ai ?? "")}
                          className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                          iconClass="size-3"
                        />
                      </div>
                      <DiffBlock from={aiBase(e)} to={e.ai} />
                    </div>
                  )}
                  {/* 条目现状（用户后续手动编辑可见）：保存快照 → 当前 body
                      的 diff；条目已删则标注。就地编辑（2026-10-08 用户定案
                      「直接把最终条目变成可编辑框，弹软键盘」）：diff 换
                      textarea，不弹 sheet 不关弹窗；保存后 live query 推回
                      cur.body，diff 即时重算 */}
                  {e.itemId &&
                    (cur ? (
                      <div>
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">{t("settings.voiceLog.current")}</p>
                          {!editing && (
                            <CopyButton
                              onCopy={() => void navigator.clipboard?.writeText(cur.body ?? "")}
                              className="size-5 rounded-md text-muted-foreground/60 hover:text-foreground"
                              iconClass="size-3"
                            />
                          )}
                        </div>
                        {editing ? (
                          <InlineEditBody
                            itemId={e.itemId}
                            initial={cur.body ?? ""}
                            baseMeta={cur.metadata as Record<string, unknown> | null | undefined}
                            onDone={() => setEditAt(null)}
                          />
                        ) : (
                          <DiffBlock from={e.ai ?? e.final} to={cur.body ?? ""} />
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-muted-foreground/60">{t("settings.voiceLog.deleted")}</p>
                    ))}
                  {/* 按钮组（2026-10-08 用户定案：编辑条目不放复制按钮右边，
                      统一收进这行） */}
                  <div className="flex justify-end gap-2 pt-1">
                    {cur && !editing && e.itemId && (
                      <button
                        type="button"
                        onClick={() => setEditAt(e.at)}
                        className="flex items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="size-3" />
                        {t("settings.voiceLog.editItem")}
                      </button>
                    )}
                    <CopyButton
                      onCopy={() => void navigator.clipboard?.writeText(fullText(e, t))}
                      label={t("settings.voiceLog.copyAll")}
                      text={t("settings.voiceLog.copyAll")}
                      className="flex items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                    />
                    {/* 删除本条记录（2026-10-08 用户需求）——只动日志，条目不
                        受影响；同步收起展开态 */}
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(null);
                        setEditAt(null);
                        void removeVoiceLog(e.at);
                      }}
                      className="flex items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                      {t("settings.voiceLog.delete")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
