// ─── quick-sheet 头部行：状态标签 + 分类落点 chip + 清空（2026-10-06 从
//    quick-sheet.tsx 拆出控行数）───
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, FilePlus2, FolderClosed, FolderKanban, History, Sparkles, Undo2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { lastSeg, splitCatDisplay, TODO_CAT } from "@/lib/cats";
import { TRIGGER_CATS } from "@/lib/cat-triggers";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { useExitKeep } from "@/lib/enter-exit";

/** 左箭头回退按钮（2026-10-26 collector_de79a17e）：多开层状态图标位换可点
 *  回退（ChevronLeft，点击弹回上一层继续编辑）。**底层新建态不渲染**
 *  （2026-10-27 collector_de6a9d63 用户实锤「快速记录左侧一开始不能是左箭
 *  头——还没新建窗口，不需要切换」：初始态给箭头像窗口切换控件，实无层可
 *  回，底层维持 Sparkles 状态图标）。手势配方同历史按钮：onMouseDown
 *  preventDefault 防抢编辑器焦点（IME 不收）、onTouchStart stopPropagation
 *  不喂全屏上拉手势（collector_74ed5049）。 */
function BackButton({ onBack }: { onBack: () => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      aria-label={t("ed.quick.backAria")}
      title={t("ed.quick.backAria")}
      onMouseDown={(e) => e.preventDefault()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={onBack}
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
    >
      <ChevronLeft className="size-4" />
    </button>
  );
}

/** 恢复刚清空的内容（2026-11-20 collector_223c52ef「输入到一半不小心清空了」
 *  误触保险）：active 由父组件的清空快照槽驱动（清空落槽 → true，恢复/槽空
 *  → false）。进出场动画化（useExitKeep 延迟卸载 + pill 进出场同款淡入轻落，
 *  动画纪律 2026-10-29）；焦点/触摸配方同清空按钮——onMouseDown preventDefault
 *  不抢编辑器焦点（IME 不收）、onTouchStart stopPropagation 不喂全屏上拉手势
 *  （collector_74ed5049）。
 *  图标形态（2026-11-23 collector_3a022b3e「新开记录后上边挤压」）：多开层
 *  状态 header 一行最多 9 元素（箭头+新开记录+层号+chip+新建+历史+恢复+清空
 *  ≈ 350px > 可用 ~320px），文本按钮两两竖排折行——「恢复」是清空后的补救
 *  通道，Undo2 图标 + title 足以表意（清空是破坏性动作保文字），40→24px 让
 *  最挤状态全行单行放下。 */
function RestoreButton({ active, onRestore }: { active: boolean; onRestore: () => void }) {
  const { t } = useT();
  const { visible, leaving } = useExitKeep(active, 200);
  if (!visible) return null;
  return (
    <button
      type="button"
      aria-label={t("ed.quick.restoreTitle")}
      title={t("ed.quick.restoreTitle")}
      onMouseDown={(e) => e.preventDefault()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={onRestore}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md text-primary/90 transition-colors hover:bg-primary/10 hover:text-primary",
        leaving ? "pill-leave" : "animate-pill-in"
      )}
    >
      <Undo2 className="size-3.5" />
    </button>
  );
}

export function QuickSheetHeader({
  saved,
  isEdit,
  /** 当前落点（chip 显示值）。 */
  sheetCat,
  /** 选分类（null = 收集箱）。2026-10-07 终案：FAB 恒落收集箱，分类在
   *  chip 上手动调——chip 从二态切换升级为全词表选择（含子类，字典序
   *  平铺 = 树序），任何时候新建都可用。 */
  onPickCat,
  /** 清空草稿+正文（仅新建显示）。 */
  onClear,
  /** 恢复刚清空的内容（2026-11-20 collector_223c52ef「输入到一半不小心清空
   *  了」误触保险）：有清空快照才渲染（父组件 readQuickCleared 驱动），点击
   *  回填编辑器并清快照槽。仅新建态（与清空同 gate——编辑态无清空入口）。 */
  canRestore,
  onRestore,
  /** 历史召回态（2026-10-24 collector_914f3abf）：已从历史载入一条记录/草稿
   *  ——保存语义已切换（更新原条目/草稿新建），状态标签给可见信号。 */
  recall,
  /** 打开历史列表（切换记录）。不传不显示（overlay 快进快出不传）。 */
  onHistory,
  /** 新开一层编辑 sheet（2026-10-25 collector_2b2396b2「快速新建其他编辑
   *  sheet，不销毁上一个记录」）：当前现场压栈暂存、面板切空白新建——保存
   *  后弹回上一层继续编辑。不传不显示。 */
  onNewSheet,
  /** 当前层号（0/不传 = 底层；N ≥ 2 = onNewSheet 新开的第 N 层）——
   *  状态标签给「新开记录 N」指示（collector_6f806ce2）。 */
  layer,
  /** 左箭头回退（2026-10-26 collector_de79a17e「新开记录 sheet 允许回退/取消」）：
   *  多开层状态图标位换成可点的左箭头——回上一层继续编辑；底层不渲染
   *  （2026-10-27 collector_de6a9d63「还没新建窗口，不需要切换」）。浮层
   *  同样传（2026-10-29 collector_4408cc08：多开层回退是纯组件内状态，
   *  与窗口形态无关——「它们不是复用的吗」）。 */
  onBack,
  /** 直加条目的公共项目归属（2026-11-20 collector_51c14bdd「没必要填啊，
   *  保存后不就属于公共项目了」）：公共项目组头「+」开的编辑器不预填
   *  》token，落点由 editing.proj 隐式携带——header 给可见归属 pill（纯
   *  展示，title 说明保存去向），消除「编辑器看不出会存去哪」的盲区。 */
  projName,
}: {
  saved: boolean;
  isEdit: boolean;
  sheetCat: string | null;
  projName?: string | null;
  onPickCat: (cat: string | null) => void;
  onClear: () => void;
  canRestore?: boolean;
  onRestore?: () => void;
  recall?: boolean;
  onHistory?: () => void;
  onNewSheet?: () => void;
  layer?: number;
  onBack?: () => void;
}) {
  const { t } = useT();
  const [categories] = useSetting<string[]>("categories", []);
  // 候选源 = 词表 ∪ 系统分类（2026-10-30 collector_1812734a「怎么提醒分类又
  // 没有」）：系统分类不进词表（isSystemCat 挡在词表写入外），纯词表源让
  // 「提醒/疑问/链接/探索」在 chip 浮窗恒不可达——与 /联想（cat-suggest 的
  // suggestCats）同口径补齐；待办是虚拟分类（无 category 语义，chip 选它只会
  // 造出同名真实分类）排除。字典序平铺不变。
  const catItems = [...new Set([...categories, ...TRIGGER_CATS.filter((c) => c !== TODO_CAT)])].sort();

  // ── 分类选择菜单（2026-10-25 collector_jfoh8f8v「点分类 Badge 软键盘会收
  //    起，能不能不收起」）：弃 DropdownMenu 换手写 portal 菜单——Base UI
  //    菜单 open 必把焦点移进菜单项（roving focus，2026-10-24 collector_74ed5049
  //    已证「菜单自身的焦点管理防不住」，当时的修法只是选完把键盘拉回来，
  //    打开瞬间仍收）；手写菜单全程不碰焦点 = 编辑器持焦、IME 不落。行级
  //    onMouseDown preventDefault（chip 终修同款配方：阻焦点转移且不吞 click）
  //    + data-overlay 标记（清 toast 白名单）+ 外点/Esc/滚动关闭，外壳模式同
  //    actions.ts 的 showItemMenuAt（fixed 定位 + 视口防溢出）。portal 到 body：
  //    sheet 容器带 transform（下拉跟手）时 fixed 后代会被它劫持定位 ──
  const [catOpen, setCatOpen] = useState(false);
  const chipRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const openCatMenu = () => {
    const r = chipRef.current?.getBoundingClientRect();
    if (r) setMenuPos({ left: r.left, top: r.bottom + 6 });
    setCatOpen(true);
  };
  useEffect(() => {
    if (!catOpen) return;
    // 防溢出：渲染后按实际尺寸夹回视口（同 showItemMenuAt）
    const r = menuRef.current?.getBoundingClientRect();
    if (r)
      setMenuPos((p) =>
        p
          ? {
              left: Math.min(p.left, window.innerWidth - r.width - 8),
              top: Math.min(p.top, window.innerHeight - r.height - 8),
            }
          : p
      );
    const onDocDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !chipRef.current?.contains(t)) setCatOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCatOpen(false);
    };
    const onScroll = (e: Event) => {
      // 菜单自身列表内滚（分类多时在 max-h-64 里滑动找目标）不是「面板动了」：
      // 滚动容器在菜单内就放行——否则滚一下菜单就没了（2026-10-27
      // collector_08fc5982「滚一下就消失了，我还没划到目标分类呢」）
      const t = e.target as Node | null;
      if (t && menuRef.current?.contains(t)) return;
      setCatOpen(false); // 不跟随滚动，面板一动就关
    };
    window.addEventListener("pointerdown", onDocDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onDocDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catOpen]);

  return (
    // 行收纳（2026-11-23 collector_3a022b3e「新开记录后上边挤压」）：多开层
    // 状态一行最多 9 元素，~320px 可用宽装不下 ~350px 内容——文本元素 flex
    // 默认收缩把 CJK 文字挤成竖排折行（「新开记/录」「恢/复」「清/空」实锤）。
    // 三招收口：全部固定元素 shrink-0 + whitespace-nowrap（永不折行）；行距
    // gap-2→gap-1.5（7 个间隙省 14px）；chip 从 shrink-0 改 min-w-0——真装
    // 不下时由它截断省略号兜底（收集箱 3 字常态从不触发，长分类名才截断），
    // 恢复按钮图标化（见 RestoreButton 注释）另省 16px。
    <div className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      {saved ? (
        <>
          <Check className="size-3.5 shrink-0 text-primary" />
          <span className="shrink-0 whitespace-nowrap font-medium text-primary">{t("ed.quick.saved")}</span>
        </>
      ) : recall ? (
        <>
          <History className="size-3.5 shrink-0 text-primary" />
          <span className="shrink-0 whitespace-nowrap font-medium">{t("ed.quick.history")}</span>
        </>
      ) : layer ? (
        <>
          {/* 新开层指示（2026-10-25 collector_6f806ce2「新建的编辑 sheet 要和
              之前的有所不同，至少得有点指示」）：onNewSheet 压栈开的层与底
              层外观一致难分辨——状态标签显层号（recall/saved 优先级更高：
              历史召回改变保存语义、保存提示转瞬即逝，都盖过层指示）。
              左箭头（2026-10-26 collector_de79a17e）：多开新建层的「回退」=
              弹回上一层继续编辑（popSheet）——回退箭头只在这出现
              （2026-10-27 collector_de6a9d63：底层撤回，见下方）。 */}
          {onBack ? <BackButton onBack={onBack} /> : <FilePlus2 className="size-3.5 shrink-0 text-primary" />}
          <span className="shrink-0 whitespace-nowrap font-medium">{t("ed.quick.newLayer")}</span>
          <span className="shrink-0 whitespace-nowrap rounded bg-muted px-1 font-medium tabular-nums text-foreground/70">
            {layer}
          </span>
        </>
      ) : (
        <>
          {/* 新建态状态图标（2026-10-27 collector_de6a9d63 用户实锤「一开始
              不能是左箭头，还没新建窗口不需要切换」）：底层新建态撤回
              yXdNvgyD 的回退箭头，维持 Sparkles——回退只属于多开层（上方
              layer 分支）；收起面板走系统返回键/Esc（closeWithIme 存草稿）
              既有链路。 */}
          <Sparkles className="size-3.5 shrink-0 text-primary" />
          <span className="shrink-0 whitespace-nowrap text-sm font-semibold text-foreground">{isEdit ? t("ed.quick.edit") : t("ed.quick.new")}</span>
        </>
      )}
      {/* 分类落点 chip（2026-10-06 3b238c28；2026-10-07 终案恒显示）。编辑
          模式同样可用（2026-10-24 collector_c2dfae65 推翻「编辑不显示」旧取
          舍）：chip 切换 = 即时写库改条目分类（归类浮窗同款），保存路径不带
          category 的「只送内容字段」原则不变。
          ⚠️ 防抢焦点改挂 onMouseDown preventDefault（2026-10-24 collector_95f9fb7c
          「chip 还是不能点击切换」终修）：原 onPointerDown preventDefault 会
          **抑制后续 mousedown 派发**（Pointer Events 规范），而 Base UI
          MenuTrigger 走 floating-ui useClick 的 event:'mousedown' 打开菜单
          ——mousedown 被吞 = 菜单永远不弹（改了两次都没好的真因）。mousedown
          的 preventDefault 同样阻焦点转移（编辑器焦点保持、IME 不收）且不影
          响 click 合成链，防抢焦点语义不变（手写菜单后此配方继续沿用）
          ⚠️ onTouchStart stopPropagation（2026-10-24 collector_74ed5049「滑动
          的时候又会把编辑 sheet 往上拉到全屏」）：header 是全屏上拉手势区，
          chip 上的滑动冒泡喂了手势（生长片 + 松手越阈进全屏）——按钮触摸
          不该当拖动，挡在源头；click 照常（stopPropagation 只断 React 冒泡） */}
      <button
        ref={chipRef}
        type="button"
        aria-label={t("ed.quick.pickCatAria")}
        aria-haspopup="menu"
        aria-expanded={catOpen}
        onMouseDown={(e) => e.preventDefault()}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onClick={openCatMenu}
        className={cn(
          "inline-flex min-w-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs leading-4 transition-colors",
          sheetCat
            ? "bg-primary/10 text-primary"
            : "bg-muted text-muted-foreground [@media(hover:hover)]:hover:text-foreground"
        )}
      >
        <FolderClosed className="size-3 shrink-0" />
        <span className="min-w-0 max-w-28 truncate">
          {sheetCat ? lastSeg(sheetCat) : t("ed.inbox")}
        </span>
      </button>

      {/* 公共项目归属 pill（2026-11-20 collector_51c14bdd）：组头直加的
          编辑器显示「保存去向」——纯展示（不可点取消；落点是上下文语义，
          要留收集箱就从首页新建），title 给完整说明。样式同分类 chip 的
          active 态（primary 系），与分类落点视觉区分（folder=分类、
          folder-kanban=项目桶） */}
      {projName && (
        <span
          title={t("projects.projPillTitle", { name: projName })}
          className="inline-flex min-w-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] leading-4 font-normal text-primary"
        >
          <FolderKanban className="size-3 shrink-0" />
          <span className="min-w-0 max-w-28 truncate">{projName}</span>
        </span>
      )}

      {/* 分类菜单本体（见顶部状态块注释：不碰焦点的手写 portal 菜单——
          打开期间编辑器保持焦点、软键盘不收，即 collector_jfoh8f8v 的诉求） */}
      {catOpen && menuPos &&
        createPortal(
          <div
            ref={menuRef}
            data-overlay="menu"
            // ⚠️ 触摸三件套 stopPropagation（2026-10-27 collector_05eeec01「浮窗
            // 滚动依然触发整个 sheet 的上拉」）：portal 的 React 合成事件**沿
            // 组件树**冒泡（DOM 层 fixed 定位挡不住，同 DialogContent 一刀切
            // 配方）——菜单列表里滑动找分类时 touchstart/move 冒泡回 header
            // 手势面：baseTouchStart 记起点 → capSet 生长片 → 松手越阈进全屏。
            // 上一轮（6I3XyI9b）只修了 chip 与 header 按钮，菜单本体（后来
            // jfoh8f8v portal 重建）漏了；overscroll-none 只挡滚动链（原生
            // 层），React 合成 touch 冒泡与它无关。容器层挡一次，菜单项不必
            // 逐个加；菜单项 onClick 在容器之前触发，选择照常。
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            // overscroll-none：列表滚到底继续拉不把滚动链传给 sheet/页面
            //（一旦 sheet 跟着滚，滚动源在菜单外照样触发关闭）
            className="fixed z-[999] max-h-64 w-52 overflow-y-auto overscroll-none rounded-lg border border-border bg-popover py-1 text-sm shadow-lg"
            style={menuPos}
          >
            {[null, ...catItems].map((path) => (
              <button
                key={path ?? "__inbox__"}
                type="button"
                onMouseDown={(e) => e.preventDefault()} // 同 chip 配方：行选择不抢编辑器焦点（IME 不收）
                onClick={() => {
                  onPickCat(path);
                  setCatOpen(false);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-foreground transition-colors hover:bg-muted"
              >
                {path === null && <FolderClosed className="size-3.5 shrink-0" />}
                <span
                  className="flex-1 truncate"
                  // 缩进按展示拆段（2026-11-03）：「Agent 定时/循环」是原子
                  // 分类名（含 "/" 但不是层级），不缩进、整名一行
                  style={
                    path
                      ? { marginLeft: (splitCatDisplay(path).length - 1) * 10 }
                      : undefined
                  }
                >
                  {path ? lastSeg(path) : t("ed.inbox")}
                </span>
                {sheetCat === path && <Check className="size-3.5 shrink-0 text-primary" />}
              </button>
            ))}
            {catItems.length === 0 && (
              <p className="px-2 py-2 text-center text-[11px] text-muted-foreground">
                {t("ed.quick.noCats")}
              </p>            )}
          </div>,
          document.body
        )}

      {/* 新开一层（2026-10-25 collector_2b2396b2「历史图标左侧加新建按钮」）：
          当前记录压栈暂存（不销毁）、面板切空白新建，保存后弹回继续编辑——
          记着 A 想到 B 的临时插录场景。手势配方同历史按钮（防抢焦点保 IME、
          不喂全屏上拉手势）；ml-auto 在此（右侧组起点），历史按钮跟排。 */}
      {onNewSheet && (
        <button
          type="button"
          aria-label={t("ed.quick.newSheetAria")}
          title={t("ed.quick.newSheetTitle")}
          onMouseDown={(e) => e.preventDefault()}
          onTouchStart={(e) => e.stopPropagation()} // 不喂全屏手势（同 chip，6I3XyI9b）
          onClick={onNewSheet}
          className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
        >
          {/* 新建语义用新建图标（2026-10-25 collector_6f806ce2「历史图标左边
              的那个应该用新建图标，不要用编辑图标」）——SquarePen 是编辑笔 */}
          <FilePlus2 className="size-3.5" />
        </button>
      )}
      {/* 切换记录（2026-10-24 collector_914f3abf）：打开历史列表（quick* 记录
          ∪ 遗留草稿）挑一条载入编辑——已存条目 = 召回编辑（保存更新原条目）。
          ⚠️ onMouseDown preventDefault 防抢编辑器焦点（同 chip 配方——键盘
          不收、click 照常触发；pointerdown 版会吞 mousedown，见 chip 注释）。
          浮层也显示（同日 collector_4b3fc2dc「浮层也要历史召回」——列表视图
          经桥加高面板窗口）。 */}
      {onHistory && (
        <button
          type="button"
          aria-label={t("ed.quick.historyAria")}
          title={t("ed.quick.historyTitle")}
          onMouseDown={(e) => e.preventDefault()}
          onTouchStart={(e) => e.stopPropagation()} // 不喂全屏手势（同 chip，6I3XyI9b）
          onClick={onHistory}
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground",
            !onNewSheet && "ml-auto" // 新建按钮已顶右时跟排其后；无新建按钮保持自己顶右
          )}
        >
          <History className="size-3.5" />
        </button>
      )}
      {/* 恢复刚清空的内容（collector_223c52ef）：清空快照存在才显示，排「清空」
          左侧（恢复渲染时清空必在渲染——同 gate 前缀，无需自己 ml-auto）。
          仅新建态（编辑态无清空入口，也无所谓误触清空） */}
      {!isEdit && onRestore && <RestoreButton active={!!canRestore} onRestore={onRestore} />}
      {!isEdit && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()} // 同 chip：不抢编辑器焦点（键盘不收），onClear 自己 focus 回
          onTouchStart={(e) => e.stopPropagation()} // 不喂全屏手势（同 chip，6I3XyI9b）
          onClick={onClear}
          className={cn(
            "shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground",
            !onHistory && "ml-auto" // 历史按钮已 ml-auto 时跟排其后；无历史按钮（overlay）保持自己顶右
          )}
        >
          {t("ed.quick.clear")}
        </button>
      )}
    </div>
  );
}
