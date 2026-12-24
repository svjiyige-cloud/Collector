// ─── 已读名单弹层（2026-11-05 collector_63cf87f2「点发给团队的消息条目里边
//     的双勾，要 tooltip 显示哪些成员读了，哪些没读」）───
// 旧实现是原生 title（\n 拼串）——触屏端没有 hover，原生 title 根本不显示，
// 移动端用户看不到名单。meta-spot 同款双形态改造：移动端点击 Popover、
// 桌面 hover Tooltip，内容升级为逐行结构（已读带时刻、未读降透明分节）。
// 数据同源 shareReadStateOf（readReceipt live 推送——弹层开着也自动跟随）。
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@unified-service/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@unified-service/ui/components/tooltip";
import { isTouch } from "@/lib/platform";
import { useT } from "@/i18n";
import { currentLang } from "./share";
import type { ShareReadState } from "./share-read";

/** 已读时刻短格式（本地时区）：今天 HH:mm，更早 M月D日 HH:mm——SentCard
 *  消息时间戳同口径。 */
function readWhen(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hm = new Intl.DateTimeFormat(currentLang(), { hour: "2-digit", minute: "2-digit" }).format(d);
  if (sameDay) return hm;
  const md = new Intl.DateTimeFormat(currentLang(), { month: "numeric", day: "numeric" }).format(d);
  return `${md} ${hm}`;
}

/**
 * 已读名单触发器包裹（SentCard 双勾消费）：children = 原图标/标签，本组件
 * 只负责挂交互（触屏点击 / 桌面 hover）与弹层。trigger 是 button——卡片
 * onClick（点开编辑）由内部 stopPropagation 隔离，点击只弹名单。
 * fallbackCount = 成员表缺失（unknown 降级）时的已读人数。
 */
export function ReadRosterSpot({
  state,
  fallbackCount = 0,
  children,
}: {
  state: ShareReadState;
  fallbackCount?: number;
  children: ReactNode;
}) {
  const { t } = useT();
  const single = state.total === 1 && state.readers.length === 1;
  const headline =
    state.status === "unknown"
      ? t("main.sent.readN", { n: fallbackCount })
      : single
        ? t("main.sent.readAt", { time: readWhen(state.readers[0].at) })
        : state.status === "all"
          ? t("main.sent.rosterAll", { n: state.total })
          : t("main.sent.readStatePart", { read: state.readers.length, total: state.total });
  const roster = (
    <div className="flex min-w-40 flex-col gap-1.5">
      <p className="font-medium">{headline}</p>
      {state.readers.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {state.readers.length > 1 && (
            <span className="opacity-55">{t("main.sent.rosterRead")}</span>
          )}
          {state.readers.map((r) => (
            <span key={r.uid} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">{r.name}</span>
              {!single && <span className="shrink-0 tabular-nums opacity-60">{readWhen(r.at)}</span>}
            </span>
          ))}
        </div>
      )}
      {state.pending.length > 0 && (
        <div className="flex flex-col gap-0.5 opacity-55">
          <span>{t("main.sent.rosterUnread")}</span>
          {state.pending.map((p) => (
            <span key={p.uid} className="min-w-0 truncate">
              {p.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
  // 移动端点击浮窗（hover 不存在）；桌面 hover Tooltip——meta-spot 同款分流
  if (isTouch) {
    return (
      <Popover>
        <PopoverTrigger
          render={(props) => (
            <button
              type="button"
              {...props}
              onClick={(e) => {
                e.stopPropagation(); // 不让卡片 onClick（编辑）接管
                props.onClick?.(e);
              }}
              className="inline-flex shrink-0 outline-hidden"
            >
              {children}
            </button>
          )}
        />
        {/* 深色气泡与 meta-spot 桌面 Tooltip 同款（反白底上 opacity 层次依旧） */}
        <PopoverContent
          align="start"
          className="w-56 rounded-xl bg-foreground px-3 py-2 text-xs text-background ring-0"
        >
          {roster}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={(props) => (
          <button
            type="button"
            {...props}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex shrink-0 outline-hidden"
          >
            {children}
          </button>
        )}
      />
      <TooltipContent side="top" align="start" arrow={false} className="max-w-64">
        {roster}
      </TooltipContent>
    </Tooltip>
  );
}
