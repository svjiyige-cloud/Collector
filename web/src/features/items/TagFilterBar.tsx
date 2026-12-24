/** 标签过滤条（彩色色环徽章 + 计数 + 清除）——首页与「已处理」分组共用
 *  （2026-09-27 用户需求：两区各有独立筛选态，统计源各算各的）。
 *  hover 徽章出叉号一键移除标签（2026-10-18 用户需求：全库条目摘掉该 tag，
 *  破坏性操作在 actions 里 toast 撤销兜底）。 */
import { ListTodo, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Badge } from "@unified-service/ui/components/badge";
import { cn } from "@unified-service/ui/lib/utils";
import { assignHues } from "@/lib/tags";
import { isTouch } from "@/lib/platform";
import { useT } from "@/i18n";

// tag 色环：标签名哈希 → 8 档色相（同一标签颜色稳定）
export const hueStyle = (tags: string[], i: number) =>
  ({ "--tag-h": assignHues(tags)[i] }) as React.CSSProperties;

/** 待办筛选 badge（2026-10-18 用户需求）：与 tag 样式刻意不同（实底 + 图标
 *  vs outline 色环）。独立导出——两处渲染位共用：归档视图的 TagFilterBar
 *  流内（本组件下方 todo prop）+ TaskZones 的视图切换器组旁（2026-10-18
 *  用户插话「移动端与切换按钮组同一行」——从标签流里拆出，chips 溢出
 *  换行时保证与切换器同排）。 */
export function TodoBadge({
  on,
  count,
  onToggle,
  className,
}: {
  on: boolean;
  count: number;
  onToggle: () => void;
  className?: string;
}) {
  const { t } = useT();
  return (
    // ⚠️ button 必须 flex items-center（2026-10-23 用户实锤「待办 badge 总
    // 偏上一点点，修了 4-5 次没好」真根因）：badge 是 inline-flex，在默认
    // button 里走 baseline 对齐——本 badge 内容带图标（svg 参与 baseline
    // 推导），与纯文字 tag badge 的 baseline 差 ~2px = 视觉偏上；flex 居中
    // 让 badge 在 button 内绝对居中，与 chips 同拍（chips 的 button 同修）
    <button
      type="button"
      data-todo-badge
      onClick={onToggle}
      aria-pressed={on}
      className={cn("flex items-center", className)}
    >
      <Badge variant={on ? "default" : "secondary"} className="cursor-pointer gap-1">
        <ListTodo className="size-3" />
        {t("tagbar.todo")}
        {count > 0 && (
          <span className={cn("tabular-nums", on ? "opacity-80" : "opacity-60")}>{count}</span>
        )}
      </Badge>
    </button>
  );
}

export function TagFilterBar({
  counts,
  active,
  onToggle,
  onClear,
  onRemove,
  todo,
  className,
}: {
  counts: [string, number][];
  active: string[];
  onToggle: (t: string) => void;
  onClear: () => void;
  onRemove?: (t: string) => void;
  /** 待办筛选 badge（2026-10-18 用户需求）：与 tag 样式刻意不同（实底 +
   *  图标 vs outline 色环）；无 tag 时也可独立出现。同日用户定位置——
   *  放 tags 右侧（首版在 最左被否）。 */
  todo?: { on: boolean; count: number; onToggle: () => void };
  className?: string;
}) {
  if (counts.length === 0 && !todo) return null;
  return (
    <TagFilterFold counts={counts} active={active} onToggle={onToggle} onClear={onClear} onRemove={onRemove} todo={todo} className={className} />
  );
}

/** 折叠内核（2026-10-24 collector_48143fb7「tags 最多显示 2 行，多余的省略，
 *  点击省略展开；得给待办 Badge 留位置，不能挤到第三行」）：
 * - 全量渲染态用 layout effect 按 offsetTop 把 chips 分行（root 在看板
 *   场景是 display:contents——自身无盒，但 children 参与外层流有布局，
 *   offsetTop 依然有效）；超两行 **或待办 badge 被挤出 chips 最后一行**
 *   （2026-10-26 collector_9de7dd6b「badge 始终跟随 tags 同一行」——chips
 *   恰好占满两行时 chips-only 行数判不出独行）→ 折叠 = chips.slice(0, k)
 *   + 「+N」+ 待办 badge + 清除，k 在前两行容量上砍位（「+N」与 badge 各
 *   一位、筛选中再给清除留一位）；折叠后 badge 仍独行（位宽≠chip 宽砍不
 *   够）由 badgeSolo 收敛器再砍——badge 保证与 chips 同行，见下方注释；
 * - 测量只在全量态做（fold === null），折叠态跳过——防「折叠后 ≤2 行 →
 *   判不折叠 → 全量 → 又 >2 行」的振荡；counts/筛选/窗口/字体变化 →
 *   remeasure() 回全量重测（tick 强制信号——治「装得下状态数据变多不重测
 *   卡全量」，见 measured 注释），重测的全量帧在测量完成前恒 invisible；
 * - 「+N」/「收起」与 badge 恒序 chips → （+N｜收起）→ 待办 → 清除。 */
/** 折叠结论跨挂载记忆（2026-11-14 collector_639e8638 二次实锤「切回收集箱
 *  时 tags 区块先被裁/空一下再「扩散」，要一上来就展示好」）：组件随视图
 *  切换重挂载，fold/measured 归零 → 首帧全量态 invisible、测量后再折上，
 *  外加挂载后 500ms 的「布局落定补测」再 invisible 一次——每次切回来都要
 *  重演两轮不可见帧。结论按「数据指纹」缓存：同一批 chips 再挂载直接以
 *  缓存折叠数可见落屏，测量被跳过；指纹变了（标签集/筛选/待办数真变）
 *  才回落到 invisible→测量。 */
let foldMemo: { key: string; fold: number | null; expanded: boolean } | null = null;
/** 启动补测（WebView 布局异步落定）只在**进程内首挂载**跑一次——它是为了
 *  首帧字体/inset 未定时纠偏，不该跟着视图切换反复触发。 */
let lateRemeasureDone = false;

function TagFilterFold({
  counts,
  active,
  onToggle,
  onClear,
  onRemove,
  todo,
  className,
}: {
  counts: [string, number][];
  active: string[];
  onToggle: (t: string) => void;
  onClear: () => void;
  onRemove?: (t: string) => void;
  todo?: { on: boolean; count: number; onToggle: () => void };
  className?: string;
}) {
  /** 折叠显示数；null = 全量（未折叠/测量态）。 */
  const { t } = useT();
  const depsKey =
    JSON.stringify(counts) + "|" + active.join(",") + "|" + (todo ? `${todo.on}/${todo.count}` : "-");
  const memoHit = foldMemo && foldMemo.key === depsKey ? foldMemo : null;
  const [fold, setFold] = useState<number | null>(memoHit ? memoHit.fold : null);
  const [expanded, setExpanded] = useState(memoHit ? memoHit.expanded : false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0); // 强制重测信号：fold 本就是 null 时 setFold(null) 是 bailout，tick 才保证测量 effect 重跑
  // 全量态「测量完成」标记（2026-10-24 启动全量闪现第三轮根治——前两轮
  // invisible 补丁后真机 Android WebView 仍见「启动先全量再折叠」，真根因
  // 两层）：
  // ① 卡在全量（主根因）——重测 effect 只 setFold(null)，对**本就 null** 的
  //   fold 是 bailout、测量 effect deps [fold, tick] 不变不重跑：首测判
  //   「两行装得下」（Inter 是 Google Fonts display=swap 非阻塞晚到，首测
  //   落在 fallback 字体度量上易误判；字体 swap 改布局又不发 resize）后
  //   live 数据涌入 tags 变多 → 全量溢出多行**稳定可见**，直到某次
  //   resize/筛选变化才折上——即用户看到的「先全量、过一会儿才折叠」；
  // ② 首挂载首测前的全量帧不受旧 foldedOnce ref 保护（只认「折叠过之后」）。
  // 修法：重测一律走 remeasure()（tick bump 强制重测，治①）；全量态在
  // measured 前恒 invisible（首帧几十 ms 可接受，治②）——WebView 重负载
  // 下任何抢先 paint 的中间帧对用户不可见，测完要么折叠可见、要么确认
  // 两行装得下恢复全量可见；布局占位保留（visibility 不脱流，root 是
  // display:contents 时经继承照样生效——真机 hit-test 实证）。
  // 命中缓存 = 已有可信折叠结论，首帧即可见（不再走 invisible 测量帧）
  const [measured, setMeasured] = useState(!!memoHit);
  // 回全量重测：数据/筛选/窗口/字体变化共用一条路
  const remeasure = () => {
    setFold(null);
    setMeasured(false);
    setTick((t) => t + 1);
  };
  useEffect(() => {
    window.addEventListener("resize", remeasure);
    // 侧栏开合也会改变可用宽度，display:contents 自身没有可测盒子。
    const slot = rootRef.current?.closest<HTMLElement>("[data-tags-row-slot]");
    let width = slot?.clientWidth;
    const observer = slot && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (width === slot.clientWidth) return;
      width = slot.clientWidth;
      remeasure();
    }) : null;
    if (slot) observer?.observe(slot);
    // 字体晚到重测（治首测 fallback 度量失真）：loadingdone 连「样式表
    // 晚到才注册的字体面」也能收到，fonts.ready 只管当前批次；重复触发
    // 无害（重测帧 invisible）
    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", remeasure);
    fonts?.ready.then(remeasure).catch(() => {});
    // WebView 启动期布局异步落定（字体/viewport/inset 各自到位）的兜底：
    // 尘埃落定后补测一轮（invisible 保护下无感）。只在进程内首挂载跑——
    // 视图切换重挂载不该再触发（见 foldMemo 注释）。
    const late = lateRemeasureDone ? undefined : setTimeout(() => {
      lateRemeasureDone = true;
      remeasure();
    }, 500);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", remeasure);
      fonts?.removeEventListener("loadingdone", remeasure);
      if (late) clearTimeout(late);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 数据/筛选变化 → 回全量重测（counts/todo 由调用方 memo 稳定——裸引用
  // 每渲染一新会让重测连发）。⚠️ 内容比对守卫（2026-10-24「新建后列表
  // 抖动」第二根因）：tagCounts 的 useMemo deps 是 [all, viewCategory]——
  // 任何 items 推送（live query 常态，服务端 ack ~1.5s 一拍）都换引用，
  // 裸引用触发会让每次推送都「回全量重测」一轮：全量中间态 invisible 但
  // **占布局**（折叠 2 行 → 全量 3 行），平移下方列表——与 masonry 项集
  // 变化同拍就污染 FLIP 播出可见动画；也是每次推送的无谓 reflow。内容
  // 真变（标签集/计数/筛选/待办数）才重测，引用变内容不变直接跳过。
  const lastDepsKey = useRef("");
  useLayoutEffect(() => {
    if (depsKey === lastDepsKey.current) return;
    lastDepsKey.current = depsKey;
    remeasure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counts, active, todo]);
  useLayoutEffect(() => {
    if (fold !== null) return; // 折叠态跳过测量（防振荡，见头注释）
    // 测量收尾：每个早退分支都要落地可见态，别把组件留在 invisible
    const done = () => setMeasured(true);
    const root = rootRef.current;
    if (!root) {
      done();
      return;
    }
    const chips = [...root.querySelectorAll<HTMLElement>("[data-tag-chip]")];
    if (chips.length === 0) {
      done(); // 无 chips（纯待办 badge）——装得下
      return;
    }
    // 待办 badge 独行 = 溢出（2026-10-26 collector_9de7dd6b「始终跟随 tags 同
    // 一行」）：chips 恰好占满前两行（或一行）时 badge 被挤到下一行独占——
    // chips-only 行数判不出，badge 掉出最后一枚 chip 的行同样触发折叠
    const badge = root.querySelector<HTMLElement>("[data-todo-badge]");
    const badgeDropped = !!badge && badge.offsetTop > chips[chips.length - 1]!.offsetTop;
    const rowTops = [...new Set(chips.map((c) => c.offsetTop))].sort((a, b) => a - b);
    if (rowTops.length <= 2 && !badgeDropped) {
      foldMemo = { key: depsKey, fold: null, expanded: false };
      done(); // 两行装得下且 badge 未掉行——恢复全量可见
      return;
    }
    // badge 独行时 chips ≤2 行（全部算进两行容量），第三行 top 取不到 → ∞
    const thirdTop = rowTops[2] ?? Number.POSITIVE_INFINITY;
    const twoRowN = chips.filter((c) => c.offsetTop < thirdTop).length;
    const k = Math.max(0, twoRowN - 1 - (todo ? 1 : 0) - (active.length > 0 ? 1 : 0));
    if (counts.length - k > 0) {
      setFold(k);
      foldMemo = { key: depsKey, fold: k, expanded: false };
    } else {
      foldMemo = { key: depsKey, fold: null, expanded: false };
    }
    done();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fold, tick]);
  // 待办 badge 换行独行 → 先砍位治本、右贴兜底（2026-10-26 collector_9de7dd6b
  // 用户升级诉求「始终跟随 tags 在同一行」，此前 collector_30b93d28 只要求独行
  // 时右贴）：
  // - 折叠态独行 = 砍位不够（k 按 chip 位数估、badge 带图标计数比 chip 宽）→
  //   收敛再砍一位直到同行或 k=0；独行才砍、砍后重判，k=0（极窄屏）封底停；
  // - k=0 仍独行 / 展开态（用户主动看全量 chips）独行 = 物理放不下，ml-auto
  //   右贴（FjiDdoVU 定案降级为兜底）：justify-center 容器（TaskZones 两条
  //   路径）下独行 badge 落在**居中**、桌面 justify-start 下**靠左**——都不是
  //   好按的位置，ml-auto 吸掉该行剩余空间推到右缘。
  // 判定基准 = badge 的前一个兄弟（chips→+N/收起→badge→清除 的恒序；折叠
  // k=0 时 chips 已空、+N 是前邻），无前邻（纯 badge 独苗）不算独行——
  // 2026-10-19「整行居中」定案保持。无反馈循环：ml-auto 只分配行内剩余空间，
  // 不改变 flex-wrap 的行分配（auto margin 不参与换行宽度计算），badge 的
  // offsetTop 不因 ml-auto 变化；每次渲染后跑（折叠/展开/±N 都会改变行分布），
  // 同值 setState bailout 无谓重渲；砍位在 layout effect 内同步收敛，中间帧
  // 不上屏。
  const [badgeSolo, setBadgeSolo] = useState(false);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const badge = root.querySelector<HTMLElement>("[data-todo-badge]");
    if (!badge) {
      setBadgeSolo(false);
      return;
    }
    const prev = badge.previousElementSibling as HTMLElement | null;
    const solo = !!prev && badge.offsetTop > prev.offsetTop;
    if (solo && fold != null && !expanded && fold > 0) {
      if (foldMemo && foldMemo.key === depsKey) foldMemo = { ...foldMemo, fold: fold - 1 };
      setFold(fold - 1); // 砍一枚 chips 换 badge 回行；砍完重渲重判直至不独行
    }
    setBadgeSolo(solo);
  });
  const k = fold;
  const showCounts = expanded || k == null ? counts : counts.slice(0, k);
  // 全量态可见性闸门（measured 见 state 块注释）；expanded（用户手动展开）
  // 恒可见
  const hidden = fold === null && !measured && !expanded;
  return (
    <div ref={rootRef} className={cn("flex flex-wrap gap-2", hidden && "invisible", className)}>
      {showCounts.map(([tag, n], i) => {
        const on = active.includes(tag);
        // button flex 居中（2026-10-23 待办 badge 偏上同修——baseline 对齐
        // 对不同内容的 badge 有 ±2px 漂移，统一 flex items-center 拍平）
        return (
          <button key={tag} type="button" data-tag-chip aria-pressed={on} title={tag} onClick={() => onToggle(tag)} className="group/tag flex items-center">
            <Badge
              variant={on ? "default" : "outline"}
              style={hueStyle(counts.map(([x]) => x), i)}
              className={cn("cursor-pointer", !on && "tag-tone")}
            >
              <span className="truncate">{tag}</span>
              {/* 叉号不占位（2026-10-18 用户定案）：hover 时覆盖在计数数字的
                  位置——数字淡出、叉淡入，badge 宽度恒定；触屏无 hover，
                  叉不渲染（计数常显可读，移除标签走编辑路径） */}
              <span className="relative ml-1 inline-flex items-center justify-center tabular-nums">
                <span
                  className={cn(
                    "opacity-60 transition-opacity",
                    onRemove && !isTouch && "group-hover/tag:opacity-0"
                  )}
                >
                  {n}
                </span>
                {onRemove && !isTouch && (
                  <span
                    role="button"
                    aria-label={t("tagbar.removeTagAria", { tag })}
                    title={t("tagbar.removeTagTitle")}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      onRemove(tag);
                    }}
                    className="absolute left-1/2 top-1/2 flex size-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full opacity-0 transition-opacity group-hover/tag:opacity-100 [@media(hover:hover)]:hover:bg-foreground/15"
                  >
                    <X className="size-2.5" />
                  </span>
                )}
              </span>
            </Badge>
          </button>
        );
      })}
      {k != null && !expanded && counts.length - k > 0 && (
        <button
          type="button"
          onClick={() => {
            setExpanded(true);
            if (foldMemo && foldMemo.key === depsKey) foldMemo = { ...foldMemo, expanded: true };
          }}
          aria-label={t("tagbar.moreAria", { n: counts.length - k })}
        >
          <Badge variant="outline" className="cursor-pointer tabular-nums">+{counts.length - k}</Badge>
        </button>
      )}
      {k != null && expanded && (
        <button
          type="button"
          onClick={() => {
            setExpanded(false);
            if (foldMemo && foldMemo.key === depsKey) foldMemo = { ...foldMemo, expanded: false };
          }}
        >
          <Badge variant="outline" className="cursor-pointer border-dashed">{t("tagbar.collapse")}</Badge>
        </button>
      )}
      {todo && (
        <TodoBadge
          on={todo.on}
          count={todo.count}
          onToggle={todo.onToggle}
          className={badgeSolo ? "ml-auto" : undefined}
        />
      )}
      {active.length > 0 && (
        <button type="button" onClick={onClear}>
          <Badge variant="outline" className="cursor-pointer border-dashed">{t("tagbar.clear")}</Badge>
        </button>
      )}
    </div>
  );
}
