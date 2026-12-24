/**
 * quick 上方向键历史召回（2026-10-09 用户需求「按上下键切换显示之前从 quick
 * 记录的消息，上键召回继续编辑」）+ 多窗快录的按窗草稿。
 *
 * 历史候选三路合并（按时间倒序）：
 * - 未存草稿：多窗 quick（⌘N 派生窗）Esc 遗留的内容——键 `collector:draft-quick:
 *   <label>`，JSON {md, at}；主窗草稿键（无后缀）不在此列（它活在常驻窗里）。
 * - 本机 SDK 写队列：未同步的 quick 新建（2026-10-09 用户实锤「按上键拿不到
 *   刚记的那条」——quick 是被动实例，主窗藏托盘时 WKWebView 被 macOS 挂起
 *   不 drain，条目没上服务端、快照不更新，只读快照必漏）。队列与快照同在
 *   localStorage，枚举 realtime_mutations:* 键取 items 的 update ops；只认
 *   data.source 以 quick 开头的（quick 新建才带 source；编辑路径只送内容
 *   字段，原条目在快照里兜得住）。同 id 多条 ops 取最后一条（最新）。
 *   ⚠️ Tauri 桌面端此路恒空（2026-10-14 起 rt-bridge 写队列在 Rust WAL，
 *   localStorage 没有 realtime_mutations:*）——刚保存条目的召回可见性全系
 *   保存路径的 upsertIntoSnapshot 写穿透；写穿透的 localStorage 半边在存储
 *   层坏态时会静默失败（2026-10-26 quick 召回丢失事故），故快照读取一律走
 *   mergedSnapshot（localStorage 副本 ∪ IDB 主存兜底）。
 * - 已存记录：快照里 source 以 quick 开头的条目（含已解决/归档——「记录过
 *   什么」不是「待办什么」），body 重建 markdown：显式标题前置换回 `# ` 行。
 *
 * 召回后保存：已存条目 = 更新原条目（继续编辑语义，只送内容字段）；未存草稿 =
 * 正常新建 + 清该草稿键。quick 窗是被动实例（无 WS），数据源全走 localStorage。
 */
import { useRef, useState } from "react";
import type { Item } from "@/lib/realtime";
import type { Editor } from "@tiptap/react";
import { Selection } from "@tiptap/pm/state";
import { mergedSnapshot, refreshIdbCache } from "@/lib/snapshot";
import { logDiag } from "@/lib/diag";
import { normalizeFences } from "@/lib/quick-parse";

const DRAFT_PREFIX = "collector:draft-quick:";

export interface QuickHistEntry {
  key: string;
  md: string;
  at: number;
  /** 已存条目：召回保存 = 更新原条目。 */
  itemId?: string;
  /** 已存条目的原分类（2026-10-24 collector_631c5019：载入历史时 sheet 头
   *  的分类 chip 跟随显示该条目的 category，不再恒示收集箱）。 */
  category?: string | null;
  /** 未存草稿（多窗遗留）：召回保存 = 新建 + 清该草稿。 */
  draftLabel?: string;
  /** 已存条目的原 metadata（dueAt 保留/取消记忆判定用）。 */
  meta?: Record<string, unknown> | null;
}

/** 多窗 quick 的按窗草稿写入（label = 窗口 label）。 */
export function saveQuickDraftLabeled(label: string, md: string) {
  try {
    localStorage.setItem(DRAFT_PREFIX + label, JSON.stringify({ md, at: Date.now() }));
    pruneLabeledDrafts();
  } catch {
    /* 尽力而为 */
  }
}

export function clearQuickDraftLabeled(label: string) {
  try {
    localStorage.removeItem(DRAFT_PREFIX + label);
  } catch {
    /* 尽力而为 */
  }
}

/** 读取按窗草稿（2026-11-08 collector_f2eae621 草稿窗重开恢复）：无/坏值
 *  返回 null。草稿窗（label "quick-draft"）Esc 关窗内容已防抖落本键，重开
 *  时栈已空（进窗即消费过）就靠它接续。 */
export function readQuickDraftLabeled(label: string): string | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + label);
    if (!raw) return null;
    const j = JSON.parse(raw) as { md?: string };
    return typeof j?.md === "string" ? j.md : null;
  } catch {
    return null;
  }
}

function scanLabeled(): { label: string; md: string; at: number }[] {
  const out: { label: string; md: string; at: number }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(DRAFT_PREFIX)) continue;
      const label = k.slice(DRAFT_PREFIX.length);
      const raw = localStorage.getItem(k) ?? "";
      let md = raw;
      let at = 0;
      try {
        const j = JSON.parse(raw) as { md?: string; at?: number };
        if (typeof j?.md === "string") {
          md = j.md;
          at = j.at ?? 0;
        }
      } catch {
        /* 旧格式裸串按 md 处理 */
      }
      if (md.trim()) out.push({ label, md, at });
    }
  } catch {
    /* 尽力而为 */
  }
  return out.sort((a, b) => b.at - a.at);
}

/** 遗留草稿上限（从未召回的也不至于无限堆积）。 */
function pruneLabeledDrafts(keep = 10) {
  for (const e of scanLabeled().slice(keep)) {
    try {
      localStorage.removeItem(DRAFT_PREFIX + e.label);
    } catch {
      /* 尽力而为 */
    }
  }
}

/**
 * 召回 md 的换行防御（2026-10-10 用户实锤「召回历史换行没了」；2026-10-20
 * 根因收口——curl 续行符实锤）：quick 的 ⏎ 语义就是新段落（序列化应为
 * `\n\n`），但 md 里一旦混进**单换行**（粘贴折叠残留 / 语音整理 LLM 输出 /
 * bash 续行 `\`+换行 / 任何回归），breaks:false 的 markdown 解析把无标记的
 * 单换行折叠成空格——召回即丢行。这里把「非结构上下文」的单换行归一成
 * `\n\n`：fence 代码块内原样保留；列表/引用/表格等块标记行不动（与相邻行
 * 的单换行是结构语义）；其余相邻非空行间补成空行。对正常 `\n\n` 存储是 no-op。
 *
 * ⚠️ 块标记判定必须要求标记后跟空白（2026-10-20 实锤：`-H`/`--data` 等
 * curl 参数行以 `-` 开头被误判块标记豁免补行 → 续行 `\`+单换行渲染成
 * `<br>` → quick 编辑器（当时）无 hardBreak 节点静默丢弃 → 整条命令糊成
 * 一行。`#tag` 行同理——`#` 后无空格不是 ATX 标题，是标签行）。
 *
 * 行尾单 `\`（markdown hard break 语法，也是 bash 续行符）的行**不补行**：
 * 它走 markdown-it hardbreak → 编辑器 hardBreak 节点 → 序列化还原 `\`+换行
 * （2026-10-20 起三编辑器启用 hardBreak，该通道完全保真）；补行反而把 `\`
 * 留成段落末字面残迹。行尾 2+ 空格（hard break 另一形态）同待遇。
 */
/** 表格分隔行（`|---|---|` 形态）：整行仅 | : - 空白且含 - 与 |（普通文本几乎
 * 不可能撞上；表格语法要求表头行紧贴分隔行、体行连续，任何被补进去的
 * 空行都会打断表格——2026-10-21 矩阵验证实锤 `| a | b |` 与 `|---|` 间
 * 被补行后 markdown-it 不再认表，整个表格散成段落）。
 * ⚠️ 必须含 |（2026-11-12 collector_834159c8 召回丢换行四报根因实锤）：
 * 纯 `---`/`- - -` 是 hr（thematic break）不是分隔行——曾把它们误判进表体
 * 状态机，`---` 之后所有行间的单换行全部豁免补行，装载时 markdown-it 按
 * hr+段落解析出 softbreak，PM DOMParser 把 `\n` 物理折叠成空格（保存即
 * 固化糊行，全量 1943 条量化出 5 条真丢行全是 `---\n来自：X\n**说明**`
 * 转发格式）。GFM 分隔行必含管道符。 */
const isTableSep = (l: string) => /^[\s|:-]+$/.test(l) && l.includes("-") && l.includes("|");
/** 表格行：| 开头，或行内含 " | " 分列（markdown 表格的宽松形态）。 */
const isTableRow = (l: string) => l.trimStart().startsWith("|") || l.includes(" | ");

export function normalizeRecallMd(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  let inFence = false;
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    // 表体状态机：分隔行后进入表体，空行退出——表内行间不补行
    if (inTable) {
      out.push(line);
      if (!line.trim()) inTable = false;
      continue;
    }
    out.push(line);
    const next = lines[i + 1];
    if (next === undefined || inFence) continue;
    // 表头紧贴分隔行的交界：下一行是分隔行且当前行是表格行 → 不补
    if (isTableSep(next) && isTableRow(line)) continue;
    if (isTableSep(line)) {
      inTable = true;
      continue;
    }
    // 当前行尾是 hard break 形态（单 `\` / 2+ 空格）→ 交给 hardbreak 通道保真
    if (/(?<!\\)\\$|[ \t]{2,}$/.test(line)) continue;
    // 相邻两非空行、下一行不是块标记开头（标记后须空白，见上）→ 单换行补成段落分隔
    if (line.trim() && next.trim() && !/^\s*(-|\*|\+|\d+\.|>|#|\||```|~~~)(\s|$)/.test(next)) {
      out.push("");
    }
  }
  return out.join("\n");
}

/** 本机 SDK 写队列里的未同步 quick 条目（见文件头注释）。两遍扫描（2026-10-12
 * 修「召回显示旧版」）：编辑保存只送内容字段（title/body/tags，不带 source），
 * 第一遍只认 source 的旧写法会把「召回后改完再存」的编辑 op 漏掉——同 id
 * 的旧新建 op 胜出，召回看到的是改前版本（用户实锤「多行条目只剩一行、
 * 看不到新增部分」）。第一遍收集 quick 条目 id 集（队列内带 source 的 op ∪
 * 快照里 quick 来源的条目），第二遍 id 命中且带 body 的 op 一律收录——
 * 后覆盖前 = 队列里最新版本。编辑 op 无 createdAt，at 用外层 entry 的
 * 入队时间戳（晚于原 createdAt，排序更准）。 */
function scanQueued(): { itemId: string; md: string; at: number; meta: Record<string, unknown> | null }[] {
  const byId = new Map<string, { itemId: string; md: string; at: number; meta: Record<string, unknown> | null }>();
  try {
    // id 集：快照里 quick 来源的条目（编辑 op 的归属判定依据——op 本身无
    // source；数据源含 IDB 主存兜底，见 mergedSnapshot）
    const quickIds = new Set(
      mergedSnapshot()
        .filter((it) => typeof it.source === "string" && it.source.startsWith("quick"))
        .map((it) => it.id)
    );
    const entriesAll: { at: number; ops: unknown[] }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith("realtime_mutations:")) continue;
      let entries: unknown;
      try {
        entries = JSON.parse(localStorage.getItem(k) ?? "[]");
      } catch {
        continue;
      }
      if (!Array.isArray(entries)) continue;
      for (const e of entries) {
        const ops = (e as { ops?: unknown }).ops;
        if (!Array.isArray(ops)) continue;
        const at = typeof (e as { at?: unknown }).at === "number" ? ((e as { at: number }).at) : 0;
        entriesAll.push({ at, ops });
        // 第一遍：带 source 的新建 op 直接进 id 集
        for (const op of ops) {
          const d = (op as { data?: Record<string, unknown> }).data;
          if (typeof d?.source === "string" && d.source.startsWith("quick")) {
            const id = (op as { id?: string }).id;
            if (id) quickIds.add(id);
          }
        }
      }
    }
    // 第二遍：id 命中且带 body 的 op 收录（新建 + 编辑都算）
    for (const { at, ops } of entriesAll) {
      for (const op of ops) {
        const o = op as {
          op?: string;
          entity?: string;
          id?: string;
          data?: Record<string, unknown>;
        };
        if (o.op !== "update" || o.entity !== "items" || !o.id) continue;
        if (!quickIds.has(o.id)) continue;
        const d = o.data ?? {};
        if (typeof d.body !== "string" || !d.body.trim()) continue;
        // 同 id 后一条覆盖前一条（多次编辑时队列里最新版本）
        byId.set(o.id, {
          itemId: o.id,
          md: (typeof d.title === "string" && d.title ? `# ${d.title}\n` : "") + d.body,
          at: typeof d.createdAt === "number" ? d.createdAt : at,
          meta: (d.metadata ?? null) as Record<string, unknown> | null,
        });
      }
    }
  } catch {
    /* 尽力而为 */
  }
  return [...byId.values()];
}

/** 召回历史列表（最近的在前）。 */
export function readQuickHistory(limit = 30): QuickHistEntry[] {
  // 兜底层保鲜（2026-10-28）：quick 常驻窗的 IDB 兜底此前停在 boot 时刻——
  // 主窗写 IDB 后这里拉新（5s 节流），本次读 LS 优先、下次读兜底已跟上
  refreshIdbCache();
  const drafts = scanLabeled().map((d) => ({
    key: "draft:" + d.label,
    md: d.md,
    at: d.at,
    draftLabel: d.label,
  }));
  // 队列里的未同步条目优先于快照同 id 行（那是它还没发出去的最新版）
  const queued = scanQueued();
  const queuedIds = new Set(queued.map((q) => q.itemId));
  const items = mergedSnapshot()
    .filter(
      (it) =>
        typeof it.source === "string" &&
        it.source.startsWith("quick") &&
        typeof it.body === "string" &&
        (it.body ?? "").trim()
    )
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, limit)
    .filter((it) => !queuedIds.has(it.id))
    .map((it) => ({
      key: "item:" + it.id,
      md: (it.title ? `# ${it.title}\n` : "") + (it.body ?? ""),
      at: it.createdAt ?? 0,
      itemId: it.id,
      category: (it.category as string | null | undefined) ?? null,
      meta: (it.metadata ?? null) as Record<string, unknown> | null,
    }));
  // 三路统一过换行防御（fence 归一 + 单换行归一——见 normalizeRecallMd）：
  // fence 归一在前——存量转义形态 \`\`\`lang 不剥掉，markdown-it 认不出代码
  // 块，内部多行进不了 codeBlock 节点（保真通道），补行状态机也会错乱
  const all = [...drafts, ...queued.map((q) => ({ key: "q:" + q.itemId, ...q })), ...items];
  for (const e of all) e.md = normalizeRecallMd(normalizeFences(e.md));
  return all.sort((a, b) => b.at - a.at).slice(0, limit);
}

/**
 * 历史导航 hook（quick-capture 消费，行数守卫抽出）：
 * - 未进入历史时仅**空文档**的 ↑ 进入（有内容时 ↑ 是光标移动——用户定案
 *   保持此语义，唤起残留旧草稿时清空后再 ↑）；
 * - 历史中 ↑/↓ 随处翻页（速记都短，翻页优先于光标移动）；
 * - ↓ 越过最新一条 = 退出历史，恢复进入前的原文；
 * - 召回态绑定（itemId/draftLabel）暴露给保存路径决定「更新原条目」还是
 *   「新建 + 清草稿」。
 */
export function useQuickHistory(
  editorRef: React.RefObject<Editor | null>,
  getMd: (ed: Editor) => string
) {
  const [info, setInfo] = useState<{ i: number; n: number } | null>(null);
  // 切换历史瞬间藏 caret 一拍（2026-10-19 用户需求「切换历史时光标不要
  // 马上显示，等一会儿再放到文本末尾——否则有从原位置切换到末尾的卡顿
  // 感」）：setContent 全量替换 + focus("end") 时 WebKit 的 caret 重绘滞后
  // 于 DOM 文本更新（同语音聆听期 voice-caret-off 的先例），可感的正是
  // 「光标从原位置飞跳到新文本末尾」。藏 250ms：selection 仍立即落末尾
  //（隐藏期间打字照常追加），class 摘除后 caret 直接在末尾复现——切换
  // 瞬间看不到任何光标跳动。快速连按 ↑↓ 时重置计时，不闪半截。
  const [caretOff, setCaretOff] = useState(false);
  const caretTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const blinkCaretOff = () => {
    if (caretTimer.current) clearTimeout(caretTimer.current);
    setCaretOff(true);
    caretTimer.current = setTimeout(() => setCaretOff(false), 250);
  };
  const st = useRef<{ list: QuickHistEntry[]; idx: number; base: string | null }>({
    list: [],
    idx: -1,
    base: null,
  });
  const binding = useRef<{
    itemId?: string;
    draftLabel?: string;
    meta?: Record<string, unknown> | null;
    searchRow?: Item;
    initialMd: string;
  } | null>(null);

  const move = (dir: 1 | -1): boolean => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return false;
    const s = st.current;
    if (dir === 1) {
      if (!s.list.length) s.list = readQuickHistory();
      if (!s.list.length) return false;
      if (s.idx === -1) s.base = getMd(ed);
      s.idx = Math.min(s.idx + 1, s.list.length - 1);
    } else {
      if (s.idx === -1) return false;
      s.idx -= 1;
      if (s.idx === -1) {
        blinkCaretOff();
        ed.commands.setContent(s.base ?? "");
        queueMicrotask(() => ed.commands.focus("end"));
        binding.current = null;
        setInfo(null);
        return true;
      }
    }
    return load(ed, s.list[s.idx]!, { i: s.idx, n: s.list.length });
  };

  const load = (ed: Editor, e: QuickHistEntry, position: { i: number; n: number }, searchRow?: Item) => {
    binding.current = { itemId: e.itemId, draftLabel: e.draftLabel, meta: e.meta, searchRow, initialMd: e.md };
    blinkCaretOff();
    ed.commands.setContent(e.md);
    // 黑匣子对账（2026-10-30 collector_eapbomb0「召回丢换行」三报未复现）：
    // dev 全链验证保真（引擎 roundtrip 七形态 / quick 全扩展集 / 真实快照
    // 60 条多行条目零丢失），丢失只可能出在测不到的环境变量上——召回后
    // 留一拍对比「召回 md 非空行数 vs 编辑器实际非空行数」，丢失即上报
    // 诊断日志（deviceLog 云端可见）：真机再现时现场自动留下（条目 id +
    // 两侧行数 + md 头部），一次定位，不再靠猜
    const expectLines = e.md.split("\n").filter((l) => l.trim()).length;
    setTimeout(() => {
      if (ed.isDestroyed) return;
      const got = ed.getText().split("\n").filter((l) => l.trim()).length;
      if (got < expectLines) {
        logDiag(
          "recall-line-loss",
          `召回行数丢失 id=${e.itemId ?? e.draftLabel ?? "?"} 期望${expectLines}行实际${got}行 md头=${JSON.stringify(e.md.slice(0, 100))}`,
          "warn"
        );
      }
    }, 250);
    if (searchRow) {
      // WebKit 从搜索框切回时，TipTap focus 的下一帧同步之前第一键可能写到标题。
      // 先定位文末，再由 ProseMirror 同步 DOM 选区，首个输入事件即可追加。
      const { view } = ed;
      view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)).scrollIntoView());
      view.focus();
    } else {
      queueMicrotask(() => ed.commands.focus("end"));
    }
    binding.current.initialMd = getMd(ed);
    setInfo(position);
    return true;
  };

  // 搜索只载入选中的一条，↑↓ 留给正文光标，不在编辑中切换条目。
  const pickSearch = (row: Item) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;
    st.current = { list: [], idx: -1, base: null };
    if (binding.current?.itemId === row.id) {
      binding.current.searchRow = row;
      setInfo({ i: 0, n: 1 });
      ed.view.focus();
      return;
    }
    const md = (row.title ? `# ${row.title}\n` : "") + row.body;
    load(ed, {
      key: "item:" + row.id, itemId: row.id, at: row.createdAt ?? 0,
      md: normalizeRecallMd(normalizeFences(md)), meta: row.metadata,
    }, { i: 0, n: 1 }, row);
  };

  /** 键盘拦截入口（handleKeyDown 里先于其他逻辑调用）。 */
  const onKey = (event: { key: string }): boolean => {
    if (binding.current?.searchRow) return false;
    if (event.key === "ArrowUp") {
      if (st.current.idx === -1) {
        const ed = editorRef.current;
        if (!ed || ed.isDestroyed || ed.getText().trim()) return false;
      }
      return move(1);
    }
    if (event.key === "ArrowDown") return move(-1);
    return false;
  };

  /** 保存后/清空后复位（藏 caret 计时一并收尾——退出历史即正常显示光标）。 */
  const reset = () => {
    st.current = { list: [], idx: -1, base: null };
    binding.current = null;
    if (caretTimer.current) clearTimeout(caretTimer.current);
    setCaretOff(false);
    setInfo(null);
  };

  return { onKey, info, binding, reset, caretOff, pickSearch };
}
