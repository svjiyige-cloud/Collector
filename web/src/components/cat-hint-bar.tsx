import { useEffect, useRef } from "react";
import { useEditorState } from "@tiptap/react";
import { CalendarCheck, FolderClosed, Hourglass, ListTodo, NotebookPen, Plus } from "lucide-react";
import { currentCatToken, currentDeferToken, currentStashToken, currentTodayToken, currentTodoToken } from "@/lib/quick-extensions";
import { ASK_CATEGORY } from "@/lib/ask";
import { EXPLORE_CAT } from "@/lib/cats";
import { useT } from "@/i18n";
import { AskSearchRow } from "@/components/ask-search-row";
import { ExploreNowRow } from "@/components/explore-now-row";

/**
 * 输入框下方分类提示行（2026-10-20 用户需求「触发的时候，在输入框下边
 * 提示一下吧，不然用户不知道是干啥的」）：当前有生效分类 token 时显示
 * 一行 muted 文案——归入已有分类（紫）/ 将创建并归入新分类（绿），并告知
 * 点击高亮处可取消；无 token 不渲染（quick 面板高度自适应跟随时自然收放）。
 * 数据源与装饰/保存同源（quick-extensions 的 scanCatTokens + 取消集合），
 * useEditorState selector 随 doc 变化重算。
 *
 * 2026-10-27 collector_05fa4c36「触发疑问分类的时候自动提示，默认选中不联网」：
 * 目标分类 = 疑问 时（手敲 token 或 chip 落点），提示行下方渲染 AskSearchRow
 * ——联网开关默认关，选择经 askSearch/onAskSearchChange 由保存方写进
 * metadata.askOpts（见 lib/ask）。chipCat = 无 token 时的落点（快录/编辑
 * 面板的分类 chip；quick 窗无 chip 传 null）。
 * 同日 collector_73102211：`/疑问 联网` 参数词自动拨开联网开关（见下方
 * 边沿联动 effect；保存剥词与 token 意图在 parseInput）。
 * 2026-11-02 collector_269f99a5「编辑框触发探索归类时允许立即触发（像疑问
 * 联网那样加个开关）」：目标分类 = 探索 时下方渲染 ExploreNowRow——立即
 * 探索开关默认关（现状：归入后 idle 等手动点徽标），开 = 保存时写
 * metadata.explore={status:"requested"} 秒级派发；`/探索 现在` 参数词同款
 * 边沿联动。
 * 2026-10-28 `/待办` 提示行（同款形态，amber）：token 生效时显示「将标记
 * 为待办」——与分类 token 并存（`/待办 /工作` 组合两行都出）。
 */
export function CatHintBar({
  editor,
  cats,
  chipCat,
  askSearch,
  onAskSearchChange,
  exploreNow,
  onExploreNowChange,
  stash,
}: {
  editor: Parameters<typeof useEditorState>[0]["editor"];
  cats: string[];
  chipCat?: string | null;
  askSearch?: boolean;
  onAskSearchChange?: (v: boolean) => void;
  exploreNow?: boolean;
  onExploreNowChange?: (v: boolean) => void;
  stash?: boolean;
}) {
  const { t } = useT();
  const tok = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? currentCatToken(e, cats, stash === true) : null),
  });
  const todoTok = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? currentTodoToken(e) : null),
  });
  // `/今日` 提示（2026-11-21 collector_019f9b06）：与待办提示同形态（蓝）
  const todayTok = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? currentTodayToken(e) : null),
  });
  const stashTok = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view && stash === true ? currentStashToken(e) : null),
  });
  // `/稍后` 提示（2026-11-17 collector_2540a4e9）：恒挂（quick 两端保存都支持）
  const deferTok = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? currentDeferToken(e) : null),
  });
  // `/疑问 联网` 参数联动（2026-10-27 collector_73102211）：token 带联网参数
  // 时自动拨开开关、参数消失（删词/换分类）自动回落——**边沿触发**：只在
  // 存在性变化沿动作，用户此后手动拨开关不被翻回（手输 `/疑问 联网` 又手动
  // 关掉是自相矛盾输入，尊重最后动作）；挂载首帧 false 不动作（编辑态的
  // 存量 askSearchOf 初始化不被覆盖）。保存侧另有 parseInput 的 askSearch
  // 兜底（token 意图恒生效，与本联动双保险）
  const argRef = useRef<boolean | null>(null);
  const arg = tok?.askSearch === true;
  useEffect(() => {
    if (argRef.current === arg) return;
    const had = argRef.current;
    argRef.current = arg;
    if (arg) onAskSearchChange?.(true);
    else if (had === true) onAskSearchChange?.(false);
  }, [arg, onAskSearchChange]);
  // `/探索 现在` 参数联动（2026-11-02 collector_269f99a5）：与联网参数同款
  // 边沿触发，目标换成探索开关
  const expRef = useRef<boolean | null>(null);
  const expArg = tok?.exploreNow === true;
  useEffect(() => {
    if (expRef.current === expArg) return;
    const had = expRef.current;
    expRef.current = expArg;
    if (expArg) onExploreNowChange?.(true);
    else if (had === true) onExploreNowChange?.(false);
  }, [expArg, onExploreNowChange]);
  // 目标分类（token 优先于 chip 落点——与 resolveNewCat 同口径）
  const target = tok ? (tok.hit ?? tok.name) : (chipCat ?? null);
  const askTarget = target === ASK_CATEGORY && onAskSearchChange != null;
  const exploreTarget = target === EXPLORE_CAT && onExploreNowChange != null;
  if (!tok && !todoTok && !todayTok && !stashTok && !deferTok && !askTarget && !exploreTarget) return null;
  const existing = tok != null && tok.hit != null;
  return (
    /* 进场轻落淡入（2026-11-14 collector_9299e0e0「提示出来得太快、突兀」）：
         提示行出现/切换时不高亮跳变，按 motions.css 统一曲线淡入 */
    <div className="animate-section-in flex flex-col gap-1.5">
      {todoTok && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
          <ListTodo className="size-3 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            {t("ed.hint.todo")}
            <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
          </span>
        </div>
      )}
      {todayTok && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
          <CalendarCheck className="size-3 shrink-0 text-blue-600 dark:text-blue-400" />
          <span>
            {t("ed.hint.today")}
            <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
          </span>
        </div>
      )}
      {stashTok && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
          <NotebookPen className="size-3 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>
            {t("ed.hint.stash")}
            <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
          </span>
        </div>
      )}
      {/* `/稍后`（2026-11-26 collector_9d2d63dc）：只认 token 本身，不解析
          时间参数——定时取消到卡片徽标 / 菜单里设 */}
      {deferTok && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
          <Hourglass className="size-3 shrink-0 text-orange-600 dark:text-orange-400" />
          <span>
            {t("ed.hint.defer")}
            <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
          </span>
        </div>
      )}
      {tok && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground">
          {existing ? (
            <>
              <FolderClosed className="size-3 shrink-0 text-violet-600 dark:text-violet-400" />
              <span>
                {t("ed.hint.catFile", { cat: target })}
                <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
              </span>
            </>
          ) : (
            <>
              <Plus className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {t("ed.hint.catCreate", { cat: target })}
                <span className="opacity-60"> · {t("ed.hint.clickToCancel")}</span>
              </span>
            </>
          )}
        </div>
      )}
      {askTarget && (
        <AskSearchRow
          search={askSearch === true}
          onChange={(v) => onAskSearchChange?.(v)}
          className="mx-1"
        />
      )}
      {exploreTarget && (
        <ExploreNowRow
          now={exploreNow === true}
          onChange={(v) => onExploreNowChange?.(v)}
          className="mx-1"
        />
      )}
    </div>
  );
}
