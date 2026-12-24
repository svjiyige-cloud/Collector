// ─── 多选操作条：底部居中悬浮短条（避开 Android 手势条）───
// 选中卡片 checkbox（hover 浮现/触屏常显）即进入选择模式，无独立顶栏入口。
// recallOnly 模式（2026-10-29 collector_1986aefd 已发送视图多选；2026-10-30
// collector_20476c75「只需要撤回，不需要删除」；2026-11-08 collector_80f3b47d
// 撤回恢复 + collector_6f769457「删除功能是要的」批量删除恢复（非消息视图），
// 同条 4GyyTFWV 起「发给我的」多选接通同款）：消息场景只留 计数/全选/
// 撤回（已发送）/隐藏/退出——「解决/归类」是条目工作流动作，不套在消息
// 流上；撤回/隐藏都非破坏性（可恢复），不用 destructive 红钮。
import { CalendarCheck, CalendarX, Check, ClipboardCheck, Copy, EyeOff, FolderClosed, FolderKanban, Send, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { useT } from "@/i18n";

export function SelectToolbar({
  count,
  allSelected,
  onToggleAll,
  onResolve,
  onCategorize,
  onCopy,
  onCopyResolve,
  onPushToInbox,
  onDispatchProject,
  onToday,
  todayAll,
  onDelete,
  onRecall,
  onHide,
  onExit,
  recallOnly,
}: {
  count: number;
  allSelected: boolean;
  onToggleAll: () => void;
  onResolve?: () => void;
  onCategorize?: (anchor: HTMLElement) => void;
  /** 批量复制（2026-11-14 用户需求「多选复制」）：所选逐条单条口径以
   *  `--` 分隔拼一段进剪贴板。只读无损——消息视图（recallOnly）同挂
   *  （复制所见内容无工作流语义），复制后不退出多选。 */
  onCopy?: () => void;
  /** 批量「复制并完成」（2026-11-14 用户追加）：复制 + 批量 resolve 一气
   *  呵成（收尾同批量「已解决」：摘焦点防 IME + 退出多选）。resolve 是
   *  条目工作流终态——与 onResolve 同门，仅非消息视图挂载。 */
  onCopyResolve?: () => void;
  onPushToInbox?: (anchor: HTMLElement) => void;
  /** 批量「发项目」（2026-11-14 用户需求「多选条目一并发给某个项目处理」
   *  +「本地 agent」「立即处理」）：所选合成一份任务书派给 Mac 本机项目
   *  会话。仅桌面端 + owner（Main 侧 localProjectMentionsEnabled 门），非
   *  消息视图（recallOnly）挂载；anchor = 工具条按钮（项目菜单弹层锚点）。 */
  onDispatchProject?: (anchor: HTMLElement) => void;
  /** 批量加入/移出「今日执行」（2026-11-05 collector_6c4110af 用户需求
   *  「可以多选条目放到这个分组」）：只在待办视图由 Main 挂载（分组属于
   *  待办视图的每日计划位）。 */
  onToday?: () => void;
  /** 双态判据：选中全已在组内 → 按钮翻转为「移出今日」。 */
  todayAll?: boolean;
  onDelete?: () => void;
  /** 批量撤回（recallOnly 模式的主动作）：单事务一次收回所选
   *  （2026-11-08 collector_80f3b47d 恢复）。 */
  onRecall?: () => void;
  /** 批量隐藏（2026-11-03 collector_2d96849a「也要支持多选隐藏」）：
   *  已发送/发给我的视图多选的「隐藏」——所选整批收进「已隐藏」折叠分组
   *  （视线收纳非破坏，toast 撤销兜底不弹确认）。 */
  onHide?: () => void;
  onExit: () => void;
  /** 消息流场景（已发送/发给我的视图）：只留撤回（已发送）与隐藏动作，
   *  不渲染解决/归类/删除。 */
  recallOnly?: boolean;
}) {
  const { t } = useT();
  return (
    <div className="fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2">
      {/* 窄屏（手机/分屏）动作按钮数随批量能力增长会超出屏宽（2026-11-14
          用户提醒「移动端宽度没有那么宽」）：max-w 封口 + 横向滚动兜底，
          滚动条隐藏（悬浮胶囊出滚动条很丑；flex 默认 nowrap）；按钮文字
          `hidden sm:inline` 已保证窄屏只留图标 */}
      <div className="flex items-center gap-0.5 overflow-x-auto rounded-full border bg-card/95 p-1 shadow-2xl backdrop-blur [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
        <span className="shrink-0 px-2.5 text-sm whitespace-nowrap text-muted-foreground">
          {t("board.selected")} <span className="font-semibold text-foreground">{count}</span>
        </span>
        <span className="h-4 w-px bg-border" />
        <Button
          variant="ghost"
          size="sm"
          className="rounded-full text-muted-foreground"
          onClick={onToggleAll}
        >
          {allSelected ? t("board.deselectAll") : t("board.selectAll")}
        </Button>
        {/* 批量「今日执行」（2026-11-05 collector_6c4110af）：待办视图多选
            放入今日分组；双态——选中全在组内时翻转为移出（图标与文案随
            todayAll 切换）。排「已解决」之前（2026-11-20 collector_4b5d5f73
            用户定案「把今日执行图标放到已完成图标的前边」——卡片动作行
            同序） */}
        {!recallOnly && onToday && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            onClick={onToday}
          >
            {todayAll ? <CalendarX className="h-4 w-4" /> : <CalendarCheck className="h-4 w-4" />}
            <span className="hidden sm:inline">
              {todayAll ? t("board.outToday") : t("board.toToday")}
            </span>
          </Button>
        )}
        {!recallOnly && onResolve && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            onClick={onResolve}
          >
            <Check className="h-4 w-4" />
            <span className="hidden sm:inline">{t("actions.resolved")}</span>
          </Button>
        )}
        {/* 批量归类（2026-09-29 用户需求：多选归入同一分类）——浮窗
            锚定工具条按钮；底层 db.transact(数组) 单事务原子批量 */}
        {!recallOnly && onCategorize && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            onClick={(e) => onCategorize(e.currentTarget)}
          >
            <FolderClosed className="h-4 w-4" />
            <span className="hidden sm:inline">{t("board.categorize")}</span>
          </Button>
        )}
        {!recallOnly && onPushToInbox && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            aria-label={t("projects.pushTo")}
            title={t("projects.pushTo")}
            onClick={(e) => onPushToInbox(e.currentTarget)}
          >
            <FolderKanban className="h-4 w-4" />
            <span className="hidden sm:inline">{t("projects.pushedBadge")}</span>
          </Button>
        )}
        {/* 批量复制（2026-11-14）：所选逐条拼一段进剪贴板（单条同款口径，
            `---` 分隔）——只读动作不退出多选（复制完可能接着删除/归类） */}
        {onCopy && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            onClick={onCopy}
          >
            <Copy className="h-4 w-4" />
            <span className="hidden sm:inline">{t("board.copyBatch")}</span>
          </Button>
        )}
        {/* 批量「复制并完成」（2026-11-14 用户追加）：复制 + 批量 resolve
            一次完成——收尾同「已解决」（退出多选），复制在前销账在后 */}
        {!recallOnly && onCopyResolve && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            onClick={onCopyResolve}
          >
            <ClipboardCheck className="h-4 w-4" />
            <span className="hidden sm:inline">{t("board.copyBatchResolve")}</span>
          </Button>
        )}
        {/* 批量「发项目」（2026-11-14）：所选一并发给 Mac 本机项目会话——
            锚定工具条按钮弹本地项目名单，选定即派（立即执行） */}
        {!recallOnly && onDispatchProject && (
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground"
            onClick={(e) => onDispatchProject(e.currentTarget)}
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">{t("board.dispatchProject")}</span>
          </Button>
        )}
        {recallOnly ? (
          <>
            {/* 消息视图同挂批量复制（2026-11-14）：复制所见内容，只读无
                工作流语义——「撤回/隐藏」是消息动作，复制是内容动作 */}
            {onCopy && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full text-muted-foreground"
                onClick={onCopy}
              >
                <Copy className="h-4 w-4" />
                <span className="hidden sm:inline">{t("board.copyBatch")}</span>
              </Button>
            )}
            {/* 批量撤回（2026-10-30 collector_20476c75）：确认内置于
                recallShares（Main 侧传入）；撤回非破坏（进「已撤回」分组
                可重发），不用 destructive 红钮 */}
            {onRecall && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full text-muted-foreground"
                onClick={onRecall}
              >
                <Undo2 className="h-4 w-4" />
                <span className="hidden sm:inline">{t("ed.share.recall")}</span>
              </Button>
            )}
            {/* 批量隐藏（2026-11-03 collector_2d96849a）：所选整批收进
                「已隐藏」——与撤回并列的轻量收纳（非破坏、toast 撤销兜底，
                不弹确认——用户已逐张勾选，意图明确） */}
            {onHide && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full text-muted-foreground"
                onClick={onHide}
              >
                <EyeOff className="h-4 w-4" />
                <span className="hidden sm:inline">{t("main.sentHide")}</span>
              </Button>
            )}
          </>
        ) : (
          onDelete && (
            <Button
              variant="destructive"
              size="sm"
              className="rounded-full"
              onClick={onDelete}
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">{t("common.delete")}</span>
            </Button>
          )
        )}
        {/* 分隔线两侧留距（2026-09-29 用户反馈离删除按钮太近） */}
        <span className="mx-1.5 h-4 w-px bg-border" />
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full text-muted-foreground"
          onClick={onExit}
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}
