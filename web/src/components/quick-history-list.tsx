// ─── 快录历史列表（移动端「切换记录」，2026-10-24 collector_914f3abf）───
// 桌面 quick 窗有「↑↓ 历史召回」，移动端无键盘——以列表入口替代：quick-sheet
// 头部历史按钮打开本视图（同 sheet 内切换视图，弹窗单显规矩不叠二层弹层；
// 返回键/蒙层经 Sheet onOpenChange 拦截只关列表），点条目载入编辑器——已存
// 条目 = 召回编辑（保存更新原条目只送内容字段）、遗留草稿 = 新建，语义与
// 桌面 useQuickHistory 的 binding 完全一致。数据源复用 lib/quick-history 的
// readQuickHistory（多窗草稿 ∪ 本机 SDK 写队列 ∪ 快照 quick* 条目，含已
// 解决/归档——「记录过什么」不是「待办什么」），勿平行实现。
import { Fragment, useEffect, useState } from "react";
import { History, StickyNote, X } from "lucide-react";
import { readQuickHistory, normalizeRecallMd, type QuickHistEntry } from "@/lib/quick-history";
import { normalizeFences } from "@/lib/quick-parse";
import { db } from "@/lib/realtime";
import type { Item } from "@/lib/realtime";
import { scopeItems } from "@/lib/item-scope";
import { useT } from "@/i18n";

/** 服务端/他端合并的订阅查询：全库最近 40 条（客户端滤 quick 源——source
 *  无前缀算子，quick-droid/quick-overlay/quick-voice 靠 startsWith 过滤）。 */
const HIST_QUERY = {
  items: { $: { order: { field: "createdAt", dir: "desc" }, limit: 40 } },
} as const;

/** 时间显示：今天只给时刻、昨天带「昨天」、同年 M月D日、跨年带年份。 */
function fmtAt(at: number, t: (k: string, p?: Record<string, unknown>) => string): string {
  const d = new Date(at);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t("ed.history.yesterday", { time: hm });
  return d.getFullYear() === now.getFullYear()
    ? t("ed.history.monthDay", { m: d.getMonth() + 1, d: d.getDate(), time: hm })
    : t("ed.history.yearMonthDay", { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() });
}

/** 摘要（类 cardTitle 的轻量版，md 已是 `# 标题\n正文` 组装形态）：显式
 *  标题行提作标题，否则首个非空行；预览 = 其后首个非空行（截 60 字，
 *  markdown 原文直显够用——卡片级清洗在 cards.ts，这里够看即可）。 */
function summarize(md: string): { title: string; rest: string } {
  const lines = md.split("\n");
  const ti = lines.findIndex((l) => l.trim());
  if (ti < 0) return { title: "", rest: "" };
  let title = lines[ti]!.trim();
  if (title.startsWith("# ")) title = title.slice(2).trim();
  let rest = "";
  for (let i = ti + 1; i < lines.length; i++) {
    if (lines[i]!.trim()) {
      rest = lines[i]!.trim().slice(0, 60);
      break;
    }
  }
  return { title: title.slice(0, 60), rest };
}

export function QuickHistoryList({
  onPick,
  onClose,
}: {
  onPick: (e: QuickHistEntry) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  // 打开即读一次（挂载态 = 列表开着；localStorage 三路合并——quick-sheet
  // 保存路径的写穿透快照保证「刚记的条目」同步即得，见 submit）。限量 6 条
  // （2026-10-24 collector_86d111ae 用户定案「越少越好，方便快速回退」——
  // 放弃输入的 sheet 草稿置顶 + 最近几条已保存，不再是 30 条全量翻找）
  const [list, setList] = useState<QuickHistEntry[]>(() => readQuickHistory(6));
  // 服务端/他端合并（2026-10-24 collector_520c4c2d 三修）：挂载期 live 订阅
  //（列表开着才订阅、关列表即退订——「订阅只在必要的时候」纪律，voice-log
  // 同款）。⚠️ 勿回退 db.queryOnce：**桥接后端（Android app / 桌面 Tauri 的
  // db）没有该方法**（RtBridgeDb 接口无 queryOnce）——第二轮的 queryOnce
  // 合并在该后端必抛 TypeError 且被 catch 静默吞掉，正是真机「刚记的条目
  // 历史里找不到」两轮修不好的根因之一。useQuery 两后端都有：SDK 走 WS
  // 订阅（本地写经 write-through 行缓存立即合并），桥接走 rt_sub（Rust
  // 订阅缓存 + applyLocalPatch 乐观合并——本窗刚保存的条目不等服务端往返
  // 就出现在开着的列表里）。离线/无帧静默回落本地（保存路径的写穿透已保底）
  const remote = db.useQuery(HIST_QUERY);
  // 账户数据域裁剪（2026-10-27 collector_92a8c438）：历史召回只含本账户条目
  const rows = scopeItems(
    (remote.data as Record<string, Item[] | undefined>)?.items ?? []
  );
  useEffect(() => {
    const quick = rows
      .filter(
        (it) =>
          typeof it.source === "string" &&
          it.source.startsWith("quick") &&
          typeof it.body === "string" &&
          it.body.trim()
      )
      .slice(0, 8);
    if (quick.length === 0) return;
    setList((prev) => {
      // 同 id 不重复（本地写穿透/队列的条目优先——那是未上网/刚写的最新版）
      const have = new Set(prev.filter((e) => e.itemId).map((e) => e.itemId as string));
      const add = quick
        .filter((it) => !have.has(it.id))
        .map((it) => ({
          key: "srv:" + it.id,
          md: normalizeRecallMd(normalizeFences((it.title ? `# ${it.title}\n` : "") + it.body)),
          at: it.createdAt ?? 0,
          itemId: it.id,
          category: (it.category as string | null | undefined) ?? null,
          meta: (it.metadata ?? null) as Record<string, unknown> | null,
        }));
      if (add.length === 0) return prev;
      return [...prev, ...add].sort((a, b) => b.at - a.at).slice(0, 6);
    });
  }, [rows]);
  return (
    <Fragment>
      {/* 头部行：占据 QuickSheetHeader 的位置（Fragment 展开进面板列容器，
          gap-2.5 承接间距）——标题 + 关闭返回编辑 */}
      <div className="flex items-center gap-2 px-1 py-1 text-xs text-muted-foreground">
        <History className="size-3.5 text-primary" />
        <span className="font-medium">{t("ed.history.title")}</span>
        <span className="text-[11px] opacity-70">{t("ed.history.subtitle")}</span>
        <button
          type="button"
          aria-label={t("ed.history.backAria")}
          onClick={onClose}
          className="ml-auto flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      {list.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">{t("ed.history.empty")}</p>
      ) : (
        <div className="-mx-1 flex max-h-[52svh] flex-col gap-1 overflow-y-auto px-1">
          {list.map((e) => {
            const s = summarize(e.md);
            return (
              <button
                key={e.key}
                type="button"
                onClick={() => onPick(e)}
                className="rounded-xl border border-border/60 bg-background/50 px-3 py-2.5 text-left transition-colors active:bg-muted [@media(hover:hover)]:hover:bg-muted"
              >
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {s.title || t("ed.history.noTitle")}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {fmtAt(e.at, t)}
                  </span>
                </div>
                {(s.rest || e.draftLabel) && (
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    {e.draftLabel && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-[10px]">
                        <StickyNote className="size-2.5" />
                        {t("ed.history.draft")}
                      </span>
                    )}
                    {s.rest && <span className="min-w-0 flex-1 truncate">{s.rest}</span>}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </Fragment>
  );
}
