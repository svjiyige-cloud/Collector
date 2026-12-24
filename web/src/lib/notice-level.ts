// ─── 通知中心级别筛选（2026-12-22 collector_c6d7c49c「给 collector 的系统通知
//     增加筛选，能快速筛出不同层级的通知」）───
// 级别 = lib/notice.ts 的 noticeOf 归一出的 level（info / warn / error / urgent；存量
// routerAlert 按标题语义推断的那套口径原样沿用——筛选只消费归一结果，不另判，
// 横幅/卡片/筛选三处看到的级别恒一致）。
//
// 纯函数提取供 components/notice.tsx 与 .cmp-test/notice-level.mjs 共用
// （notice-select / notice-queue 同款单测先例）。几条语义锁死在这里：
// - **筛选只管「看得见什么」，不管「还剩几条未读」**：未读清零关窗、标题
//   「N 条未读」、横幅计数都走全量未读，被筛掉的未读不算消失；
// - **「全部知道了」在级别筛选下只确认看得见的**：时间水位是「≤ 某时刻全
//   部已读」的口径，会连带盖住被筛掉的其他级别未读——级别筛选下必须逐条
//   走例外集（levelAckTarget 给目标集）；
// - 多选同理：目标集 = 当前级别下的未读，隐去的卡不参与全选与批量删除。
import { noticeOf, type NoticeItem, type NoticeLevel, type NoticeMeta } from "./notice";

/** 筛选档位：「全部」+ 四个级别。 */
export type NoticeLevelFilter = "all" | NoticeLevel;

/** 筛选项呈现序（严重级降序：全部 → 紧急 → 异常 → 警告 → 提示）。 */
export const NOTICE_LEVEL_FILTERS: readonly NoticeLevelFilter[] = ["all", "urgent", "error", "warn", "info"];

/** 档位文案（展示层单点：筛选条与「没有某级别的通知」空态同用）。 */
export const NOTICE_LEVEL_FILTER_LABEL: Record<NoticeLevelFilter, string> = {
	all: "notice.level.all",
	urgent: "notice.level.urgent",
	error: "notice.level.error",
	warn: "notice.level.warn",
	info: "notice.level.info",
};

const EMPTY_IDS: ReadonlySet<string> = new Set();

export function noticeLevelMatch(level: NoticeLevel, filter: NoticeLevelFilter): boolean {
  return filter === "all" || level === filter;
}

/** 行级判定（级别来自 noticeOf 单点）：非通知行恒不匹配。 */
export function noticeItemMatchesLevel(item: NoticeItem, filter: NoticeLevelFilter): boolean {
  const n = noticeOf(item);
  return n !== null && noticeLevelMatch(n.level, filter);
}

/** 未读计数（筛选条徽标与「全部」合计）：rows = 面板未读（不含退出中）∪
 *  排队新到——与标题「N 条未读」同源，四个级别之和恒等于 all。 */
export function countUnreadByLevel<T extends NoticeItem>(
  rows: readonly T[]
): Record<NoticeLevelFilter, number> {
  const out: Record<NoticeLevelFilter, number> = { all: 0, urgent: 0, error: 0, warn: 0, info: 0 };
  for (const it of rows) {
    const n = noticeOf(it);
    if (!n) continue;
    out.all++;
    out[n.level]++;
  }
  return out;
}

/** 「全部知道了」/ 多选可见池的目标集：当前筛选档位下展示的未读（exclude =
 *  退出中的卡——正在消失的不算「看得见」）。filter = "all" 即全部未读。 */
export function levelAckTarget<T extends NoticeItem>(
  rows: readonly T[],
  filter: NoticeLevelFilter,
  exclude: ReadonlySet<string> = EMPTY_IDS
): T[] {
  return rows.filter((it) => !exclude.has(it.id) && noticeItemMatchesLevel(it, filter));
}

/** 带级别的最小行形状（未读行/已读回看行都归到它，组件侧做适配）。 */
export interface LeveledRow {
  id: string;
  notice: NoticeMeta | null;
}

export interface LevelSwitchPlan<T> {
  /** 新档位下展示的（原序）。 */
  shown: T[];
  /** shown 里的新面孔（切换前不在屏上）→ 进场动画。 */
  entering: T[];
  /** 切换前在屏上、新档位下隐去的 → 原位收拢退场；index = 它在新列表里的
   *  插入位（它前面的存活条数），退场期间按这个位次插回列表。 */
  leaving: { row: T; index: number }[];
}

/** 切换档位时的进退场清单。wasShown = 切换前这一行在不在屏上（未读区按
 *  「匹配旧档位 ∪ 上一轮还在退场中」，已读区按「折叠区已挂载的那一段」——
 *  调用方给口径，本函数只算）。连点（上一轮 240ms 还没走完又切）自然收敛：
 *  还在退场里的行算「在屏上」——新档位要它就原地展回去，不要就继续收拢。 */
export function planLevelSwitch<T extends LeveledRow>(
  rows: readonly T[],
  next: NoticeLevelFilter,
  wasShown: (row: T) => boolean
): LevelSwitchPlan<T> {
  const shown: T[] = [];
  const entering: T[] = [];
  const leaving: { row: T; index: number }[] = [];
  for (const row of rows) {
    if (!row.notice) continue;
    if (noticeLevelMatch(row.notice.level, next)) {
      shown.push(row);
      if (!wasShown(row)) entering.push(row);
    } else if (wasShown(row)) {
      leaving.push({ row, index: shown.length });
    }
  }
  return { shown, entering, leaving };
}
