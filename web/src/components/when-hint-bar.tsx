import { useEditorState } from "@tiptap/react";
import { Bot, CalendarClock, Repeat } from "lucide-react";
import { currentWhenToken, currentCatToken } from "@/lib/quick-extensions";
import { formatWhen, recurringLabel } from "@/lib/when-parse";
import { scheduleIntentOf, parseDelayToken } from "@/lib/schedule-intent";
import { cancelledDelayOf } from "@/lib/delay-deco";
import { parseLoopCommand } from "@/lib/loop-command";
import { readLocalProjectNames } from "@/lib/local-projects";
import { cancelledWhenOf } from "@/lib/quick-when";
import { SCHEDULE_CAT } from "@/lib/cats";
import { hasAgentIntent } from "@/features/items/mention-targets";
import { useT } from "@/i18n";

/**
 * 输入框下方时间提示行（2026-10-21 用户需求「quick 窗识别到日期或时间就
 * 自动高亮，输入框下边提示，可点击取消」——CatHintBar 同款形态）：开头
 * 识别出日期/时间表达时显示一行 muted 文案「将设为提醒 · 今天 15:00」并
 * 告知点击高亮处取消；无匹配不渲染（quick 面板高度自适应跟随时自然收放）。
 * 数据源与装饰/保存过滤同源（quick-extensions 的 scanWhenToken + 取消
 * 集合），useEditorState selector 随 doc 变化重算；成对引号内的日期不命中
 * （2026-10-22「引号里边的日期和时间不要识别」——matchWhen 内 maskQuoted
 * 掩蔽，装饰/提示/保存三层同源零漂移）；active 与 QuickWhen 装饰的 active
 * 门同口径（编辑/召回已存条目态不显示——装饰关着，提示「点击高亮处取消」
 * 无处可点会误导）。
 *
 * 定时意图优先（2026-11-02 用户实锤「@agent 整理…每周执行一次，为什么每周
 * 没有高亮？下边要有触发定时 agent 的提示」）：**定时上下文**（@ 派活意图，
 * 或 `/定时` 触发词——currentCatToken 命中 SCHEDULE_CAT）里识别到将来时间/
 * 循环表达 → 提示行显示「将登记定时任务」（提醒语义的提示让位——那条路
 * 保存时不会设提醒，预告提醒才是误导；装饰层高亮在 @ 场景仍让位，@agent 的
 * 定时反馈由本行承担）。
 */
export function WhenHintBar({
  editor,
  active = true,
  cats = [],
}: {
  editor: Parameters<typeof useEditorState>[0]["editor"];
  active?: boolean;
  /** 词表（`/定时` 触发词的实时 cat token 判定——与 CatHintBar 同数据源） */
  cats?: string[];
}) {
  const { t } = useT();
  // `/loop <interval> <prompt>` 循环指令预告（2026-11-14 collector_8ed05682）：
  // 命中即最高优先（互斥——sched/when 两路预告都让位：loop 登记不写顶层
  // dueAt、prompt 里的时间词是内容不是提醒）；skip = 点击取消的 cat token
  //（`/loop` 既是分类触发词也是命令触发词，点掉即取消命令）
  const loop = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || !e.view) return null;
      return parseLoopCommand(
        e.state.doc.textBetween(0, e.state.doc.content.size, "\n", ""),
        readLocalProjectNames(),
        (e.storage as { quickCat?: { cancelled?: Set<string> } } | undefined)?.quickCat?.cancelled
      );
    },
  });
  const sched = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || !e.view) return null;
      const text = e.state.doc.textBetween(0, e.state.doc.content.size, "\n", "");
      const viaToken = cats.length > 0 && currentCatToken(e, cats)?.hit === SCHEDULE_CAT;
      const viaDelay = !!parseDelayToken(text, undefined, cancelledDelayOf(e)); // `~HH:MM`（独立指令通道）
      // 定时上下文门只看 **@agent** 派活意图（2026-11-14 collector_f5dfae31：
      // 这里此前用 hasMentionIntent，@ 成员发送也预告「将登记定时任务」，
      // 而装饰层对 @ 人类收件人短路（无可点取消目标）→ 提示出现却取消不了。
      // 保存侧定时分流也只走 dispatchAgent，提示与保存同门零漂移）
      if (!viaToken && !viaDelay && !hasAgentIntent(text)) return null;
      // 装饰点击取消的触发词不再预告登记（取消闭环，2026-11-12
      // collector_402c201a——高亮与提示行与保存三域同一把取消尺；`~HH:MM`
      // 的取消集是 QuickDelay 的 storage，与 QuickWhen 分开传）
      return scheduleIntentOf(text, {
        cancelled: cancelledWhenOf(e),
        delayCancelled: cancelledDelayOf(e),
      });
    },
  });
  const tok = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? currentWhenToken(e) : null),
  });
  if (!active) return null;
  if (loop) {
    return (
      <div className="animate-section-in flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
        <Repeat className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>
          {t("ed.hint.loopSet", {
            label: recurringLabel("interval", `min:${loop.minutes}`),
            when: formatWhen(Date.now() + loop.minutes * 60_000),
            // 落点反馈：》项目 命中报项目名，否则默认工作区（短形态）
            where: loop.project ? loop.project : `~/.collector/loop/${loop.dirSeg}`,
          })}
        </span>
      </div>
    );
  }
  if (sched) {
    return (
      <div className="animate-section-in flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
        <Bot className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>
          {t("ed.hint.schedSet", {
            label: sched.recurring ? recurringLabel(sched.recurring.kind, sched.recurring.anchor) : sched.delayLabel ?? "",
            when: formatWhen(sched.dueAt),
          })}
          {sched.anchorDefaulted ? (
            <span className="opacity-60"> · {t("ed.hint.schedAnchorDefaulted")}</span>
          ) : null}
        </span>
      </div>
    );
  }
  if (!tok) return null;
  return (
    <div className="animate-section-in flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
      <CalendarClock className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
      <span>
        {/* 循环表达可见化（2026-11-01 collector_db55fb8e）：识别到「每两天」类
            循环词时提示行直接报出来——识别在移动端没有任何可见反馈会被当成
            「没处理」，上色即保存的契约由 whenSetRec 同口径保持 */}
        {tok.rec
          ? t("ed.hint.whenSetRec", { label: recurringLabel(tok.rec.recurring, tok.rec.anchor), when: formatWhen(tok.ms) })
          : t("ed.hint.whenSet", { when: formatWhen(tok.ms) })}
        {/* 无高亮区间（每(隔) N 天无钟点的独立循环提示，2026-11-05）没有可点
            的取消目标——「点击高亮处取消」不适用（取消走保存后卡片 badge ✕） */}
        {tok.ranges.length > 0 && (
          <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
        )}
      </span>
    </div>
  );
}
