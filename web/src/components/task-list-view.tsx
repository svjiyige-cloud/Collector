/**
 * 待办 task 行列表（2026-10-19 从 item-card 抽出共享，先暂住 card-blocks
 * 后因行数守卫独立成文件）：checkbox 打钩 + 文本 + 单条复制——item-card
 * （truncate 截断）与待办浮窗（wrap 折行完整显示）共用同一份展示与交互。
 */
import { useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import { Checkbox } from "@unified-service/ui/components/checkbox";
import { cn } from "@unified-service/ui/lib/utils";
import type { TaskLine } from "@/lib/task-list";
import { isTouch } from "@/lib/platform";
import { CopyButton } from "./card-blocks";
import { useT } from "@/i18n";

/** 卡片待办列表渲染上限（2026-10-17）：全部项可打钩是主诉求，但列表里
 *  超长待办全展开会出巨卡——30 行封顶，超出底注计数（点开编辑看全部）。 */
export const MAX_TASK_ITEMS = 30;

/** 待办 task 行列表（checkbox 打钩 + 文本 + 行尾单条复制）——item-card 与
 *  待办浮窗共用同一份展示与交互（2026-10-19 抽出，用户定案「现有的显示和
 *  一些逻辑直接复用」）。wrap = 文本折行完整显示（浮窗形态，「移除走马灯
 *  让文本折行显示完全」）；默认 truncate + 截断检测（data-trunc 让复制按钮
 *  对省略行收近 2px）。onToggle 的行号来自 taskListExcerpt 的原始 body
 *  下标——渲染文本是清洗过的，不能反向匹配。泛型 item 透传给 onToggle
 *  （卡片传窄化 Pick、浮窗传完整 Item，toggleTaskLine/actions 同签名收宽）。 */
export function TaskListView<T>({
  item,
  tasks,
  onToggle,
  wrap = false,
  ulClass,
}: {
  item: T;
  tasks: TaskLine[];
  onToggle: (item: T, line: number) => void;
  wrap?: boolean;
  ulClass?: string;
}) {
  const { t } = useT();
  const ulRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (wrap) return; // 折行形态不截断，无需检测
    const ul = ulRef.current;
    if (!ul) return;
    for (const li of ul.children) {
      const span = (li as HTMLElement).querySelector("span.task-text");
      if (span)
        (li as HTMLElement).toggleAttribute(
          "data-trunc",
          span.scrollWidth > span.clientWidth + 1
        );
    }
  }, [tasks, wrap]);
  return (
    <ul ref={ulRef} className={cn("space-y-1.5 text-sm text-muted-foreground", ulClass)}>
      {tasks.slice(0, MAX_TASK_ITEMS).map((task) => (
        <li key={task.line} className="group/task flex items-start gap-2">
          {/* Checkbox 用 ui 组件（2026-10-17 用户点名「用 shadcn 的
              checkbox」）；外层 span 收 stopPropagation——Checkbox 是
              button 型，冒泡会触发卡片 onClick（编辑） */}
          <span onClick={(e) => e.stopPropagation()} className="mt-[2px]">
            <Checkbox
              checked={task.checked}
              onCheckedChange={() => onToggle(item, task.line)}
              aria-label={task.checked ? t("task.markUndone") : t("task.markDone")}
            />
          </span>
          {/* 文本不占满行宽（2026-10-18 用户反馈「复制按钮紧跟文本右侧，
              不要固定放到最右」）：去掉 flex-1，按钮跟随文本自然宽度。
              wrap 形态（2026-10-19 用户实锤「有换行的要放到换行那边的
              末尾」）：文本列 flex-1 + min-w-0（长连续文本才能正确
              break-words 折行——flex item 默认 min-width:auto 会撑破
              容器出横向滚动条），复制按钮**内嵌文本流末尾**（inline 跟
              随文字折行，停在最后一行文末），不再做独立 flex 项（那样
              会悬在多行文本块的右侧顶部） */}
          <span
            className={cn(
              "task-text min-w-0",
              // wrap 形态（2026-10-19 用户三轮收口「按钮紧贴文本，有换行
              // 放到换行那边的末尾」）：flex-1 + min-w-0 正确折行（长连续
              // 文本不撑破容器出横向滚动条）；未完成行用**前景色**（2026-
              // 10-19 用户实锤「没完成的条目也有点暗」——ul 底色 muted 是
              // 卡片摘要的配色，浮窗是主视图，待办该醒目；已勾才降暗划
              // 线形成对比）；复制按钮与**文本末两个字符绑成不可断组**
              //（nowrap）——行尾放得下就紧跟末字，放不下就带着末两字一起
              // 换行：按钮永远紧贴文字，既不独占一行也不固定最右
              wrap ? "flex-1 whitespace-normal break-words text-foreground" : "truncate",
              task.checked && "text-muted-foreground/50 line-through"
            )}
          >
            {(() => {
              if (!wrap) return task.text;
              // 码点安全切末两字符（emoji 代理对不劈半）
              const chars = Array.from(task.text);
              const head = chars.slice(0, -2).join("");
              const tail = chars.slice(-2).join("");
              return (
                <>
                  {head}
                  <span className="whitespace-nowrap">
                    {tail}
                    {/* 单条复制（2026-10-18 用户需求「hover 右侧显示复制
                        按钮」）：inline 嵌文本流紧贴末字；指针端 hover 行
                        浮现、触屏常显 */}
                    <CopyButton
                      label={t("task.copyLine")}
                      iconClass="size-3"
                      onCopy={() => {
                        void navigator.clipboard
                          ?.writeText(task.text)
                          .then(() => toast.success(t("imp.copied")))
                          .catch(() => toast.error(t("imp.copyFail")));
                      }}
                      className={cn(
                        "ml-0.5 inline-flex translate-y-[1px] rounded-md p-0.5 text-muted-foreground/50 transition-all hover:bg-muted hover:text-foreground",
                        isTouch ? "opacity-60" : "opacity-0 group-hover/task:opacity-100"
                      )}
                    />
                  </span>
                </>
              );
            })()}
          </span>
          {!wrap && (
            <CopyButton
              label={t("task.copyLine")}
              iconClass="size-3"
              onCopy={() => {
                void navigator.clipboard
                  ?.writeText(task.text)
                  .then(() => toast.success(t("imp.copied")))
                  .catch(() => toast.error(t("imp.copyFail")));
              }}
              className={cn(
                // 截断行再收 2px（省略号的视觉间距本来就大，data-trunc 由
                // 上面的 useLayoutEffect 测 scrollWidth 挂上）
                "-mr-1 -ml-1 mt-0.5 shrink-0 rounded-md p-1 text-muted-foreground/50 transition-all hover:bg-muted hover:text-foreground group-data-[trunc]/task:-ml-1.5",
                isTouch ? "opacity-60" : "opacity-0 group-hover/task:opacity-100"
              )}
            />
          )}
        </li>
      ))}
      {tasks.length > MAX_TASK_ITEMS && (
        <li className="pl-6 text-[10px] text-muted-foreground/70">
          {t("task.moreItems", { n: tasks.length })}
        </li>
      )}
    </ul>
  );
}
