/**
 * JS 分列瀑布流（2026-09-27，移植自 accounts-cards 的定案方案——
 * webkit-columns-translate-bug 教训）：
 *
 * **不用 CSS columns**：WebKit（Safari + WKWebView 同犯）的 multi-column
 * 布局里，子元素重绘会偶发画错列（transform/opacity/样式值变化全触发，
 * 没有安全效果集——accounts-cards 9 轮排查定论）。桌面 Tauri 是
 * WKWebView，卡片的 hover -translate-y/选中 ring 过渡都会踩。JS 竖切
 * 分列 + flex 列容器从布局上根治。
 *
 * 分配算法 = CSS columns 平衡的 JS 等价物：估算高度贪心放最矮列；渲染后
 * useLayoutEffect 实测每张卡真实 offsetHeight 再重排一轮（估算对折行/
 * 图片等有系统偏差，纯估算列底参差）。卡高与所在列无关 → 实测一轮即收敛
 * （同「卡集 + 列数」不重测，防循环；故意无 deps 每轮渲染兜底）。
 *
 * 2026-09-28 重排动画 + 均衡自愈（用户需求「插入的时候重新计算排布，动画
 * 调整卡片的位置，让整体流畅、均衡」）：
 * - FLIP：每轮渲染后对比各卡上次位置，位移的用 WAAPI 平滑过渡到新位置
 *   （列间搬移 = React 跨父容器重建元素，rect 差照算——First 来自上一轮
 *   记录的视口坐标，与元素是否存活无关）。delta 过大（>500px，滚动叠加
 *   渲染的场景）跳过动画防「卡片飞过屏幕」。
 * - 均衡自愈：列底差 > 48px（典型：图片加载撑高卡片，而项集引用没变、
 *   实测轮被跳过）→ 打破持久分配按实测高度全量重分；分配结果与现状相同
 *   则不再 set（收敛，无循环）。
 */
import { ViewportCard } from "./viewport-card";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** 瀑布流列数（视口断点，对齐 Tailwind sm/lg）。 */
export function useColumnCount(breakpoints = [640, 1024]): number {
  const [n, setN] = useState(() => typeof window === "undefined" ? 1 :
    1 + breakpoints.filter(w => window.matchMedia(`(min-width: ${w}px)`).matches).length
  );
  useLayoutEffect(() => {
    const mqs = breakpoints.map((w) => window.matchMedia(`(min-width: ${w}px)`));
    const update = () => setN(1 + mqs.filter((m) => m.matches).length);
    update();
    for (const m of mqs) m.addEventListener("change", update);
    return () => {
      for (const m of mqs) m.removeEventListener("change", update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return n;
}

/** FLIP 动画参数。 */
const FLIP_MS = 260;
const FLIP_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** 退出幽灵渐隐时长（与 FLIP 补位节奏匹配）。 */
const GHOST_MS = 240;
/** 一轮移除超过此数视为数据修正/快照换血（reconcile、搜索过滤变化），不播动画。 */
const GHOST_MAX_BATCH = 6;
/** 位移超过此值不做动画（滚动叠加渲染——避免整屏卡片横飞）。 */
const FLIP_MAX_DELTA = 500;
/** 列底差超过此值触发均衡自愈重分。 */
const BALANCE_SPREAD = 48;
/** 列/行间距 px（gap-4 = 组件默认，与容器 gap 一致）——平衡判断的 gap 项。 */
const GAP = 16;

export function Masonry<T>({
  items,
  estimate,
  keyOf,
  gap = "gap-4",
  viewport,
  children,
}: {
  items: T[];
  /** 高度粗估（px）——量级对即可让各列底齐，实测轮兜底修正。 */
  estimate: (item: T) => number;
  /** 稳定键（如 item.id）：FLIP 基线 / 实测高度 / 分配 sig 都按键对齐——
   *  同 id 内容更新（live query 推新对象引用）高度与动画基线不断链。 */
  keyOf?: (item: T) => string;
  /** 列/行间距 class（与容器 gap 一致，默认 gap-4）。 */
  gap?: string;
  /** 长列表按视口挂载。首屏预算由各组共享，定位按条目 id 直接唤起。 */
  viewport?: { eager: number; ids: (item: T) => string[] };
  /** 单项渲染（调用方注入卡片）。 */
  children: (item: T) => ReactNode;
}) {
  const windowCols = useColumnCount();
  const [fit, setFit] = useState(3);
  const colCount = Math.min(windowCols, fit);
  // 全量 Z 流分配（2026-10-06 真机实锤改版）：任何项集变化都按 items 序
  // 重放贪心——旧实现「持久分配 + 本轮第一张新卡强制列 0」在连续新增时
  // 每张新卡都是『第一张未持久化』全堆列 0（「收集箱都排在第一列」）。
  // 全量重放下 items[0]（最新）天然落列 0 首位（初始各列高 0 平局取前列），
  // 前三张横排一行 = 「先横向后竖向」；删除/归类的补位换列由 FLIP 动画化
  // （09-27「不整列跳」的持久分配退役——当年的观感顾虑是没有动画的闪变）。
  const assign = (h: (it: T) => number): T[][] => {
    // 高度估算涉及 Markdown 和媒体解析，同一轮平衡每项只算一次。
    const sizes = items.map(it => h(it));
    const cols: T[][] = Array.from({ length: colCount }, () => []);
    const heights = new Array<number>(colCount).fill(0);
    const counts = new Array<number>(colCount).fill(0);
    const colOf = new Map<number, number>();
    // 1) 放置：按 items 序（createdAt 倒序 = 最新在前）逐张放当前最矮列
    //    （平局取前列）＝ 行优先 Z 流（「先横向后竖向，横向放不下了才
    //    下一行」）。LPT（高度降序贪心）首版被否——平衡虽好但新卡会被
    //    按高度排到任意列底部，平衡改由下方挪尾 pass 补。
    items.forEach((it, i) => {
      let col = 0;
      for (let c = 1; c < colCount; c++)
        if (heights[c]! < heights[col]!) col = c;
      colOf.set(i, col);
      cols[col]!.push(it);
      heights[col]! += sizes[i]!;
      counts[col]!++;
    });
    // 2) 挪尾平衡（修「某列排超长」）：按序贪心的终态差 ≤ 最后放的那张
    //    卡高，大卡压轴时一步歪 100px+ 且自愈轮重跑同一贪心得到同一劣解
    //    （sameContent 永远 skip，死锁）。把最长列的卡挪到最短列（选挪
    //    后列底差最小者，迭代至无改善）；items[0]（最新卡，首位红线——
    //    全量重放下恒在列 0）不参与。列内序仍是 items 序（被挪的旧卡按
    //    时间落位沉底）。
    if (colCount > 1) {
      const spreadOf = (hs: number[]) => Math.max(...hs) - Math.min(...hs);
      // 长列表只在尾部调平，避免两两交换遍历全库，也不搬动已显示的首屏。
      const tail = Math.max(1, items.length - 24);
      for (let guard = Math.min(items.length, 24) * 2; guard > 0; guard--) {
        const hs = heights.map((sum, c) => sum + (counts[c]! - 1) * GAP);
        const cur = spreadOf(hs);
        if (cur <= BALANCE_SPREAD) break;
        const L = hs.indexOf(Math.max(...hs));
        const S = hs.indexOf(Math.min(...hs));
        // 两个动作择优：挪（L 的卡 → S）/ 换（L 的大卡 ↔ S 的小卡——
        // 差按 2(a-b) 收缩，纯挪常卡在局部最优，实测 90 → 58）
        let best:
          | { kind: "move"; i: number; spread: number }
          | { kind: "swap"; i: number; j: number; spread: number }
          | null = null;
        for (let i = tail; i < items.length; i++) {
          if (colOf.get(i) !== L) continue;
          const alt = [...hs];
          alt[L]! -= sizes[i]! + GAP;
          alt[S]! += sizes[i]! + GAP;
          const sp = spreadOf(alt);
          if (sp < cur - 1 && (!best || sp < best.spread)) best = { kind: "move", i, spread: sp };
          for (let j = tail; j < items.length; j++) {
            if (colOf.get(j) !== S) continue;
            const sw = [...hs];
            sw[L]! += sizes[j]! - sizes[i]!;
            sw[S]! += sizes[i]! - sizes[j]!;
            const sp2 = spreadOf(sw);
            if (sp2 < cur - 1 && (!best || sp2 < best.spread))
              best = { kind: "swap", i, j, spread: sp2 };
          }
        }
        if (!best) break;
        if (best.kind === "move") {
          heights[L]! -= sizes[best.i]!;
          heights[S]! += sizes[best.i]!;
          counts[L]!--;
          counts[S]!++;
          colOf.set(best.i, S);
        } else {
          heights[L]! += sizes[best.j]! - sizes[best.i]!;
          heights[S]! += sizes[best.i]! - sizes[best.j]!;
          colOf.set(best.i, S);
          colOf.set(best.j, L);
        }
      }
      // 平衡改动过的分配统一重建列（列内 items 原序）
      if (colOf.size) {
        for (let c = 0; c < colCount; c++) cols[c] = [];
        items.forEach((it, i) => cols[colOf.get(i) ?? 0]!.push(it));
      }
    }
    return cols;
  };
  const [cols, setCols] = useState<T[][]>(() => assign(estimate));
  // ── 退出幽灵（2026-10-29 collector_70f721df「以后都要动画化」）──
  // items 里消失的卡片在原位渐隐（absolute 不占布局，其余卡由 FLIP 平滑
  // 补位——节奏同为 ~240ms，覆盖 resolve/归档/删除/归类移出的卡片消失）。
  // 位置取本轮基线 flipRef（diff effect 注册在主 effect 之前：主 effect
  // 每轮覆盖基线，被移除项的位置只在上一轮基线里有）。批量闸：一轮移除
  // >GHOST_MAX_BATCH 视为数据修正/快照换血（reconcile、搜索过滤），不播。
  const [ghosts, setGhosts] = useState<
    { key: string; item: T; left: number; top: number; width: number }[]
  >([]);
  const prevKeysRef = useRef<string[] | null>(null);
  const prevItemsRef = useRef<T[]>(items);
  const ghostTimers = useRef<number[]>([]);
  useEffect(
    () => () => {
      for (const t of ghostTimers.current) window.clearTimeout(t);
    },
    []
  );
  useLayoutEffect(() => {
    if (!keyOf) return;
    const keys = items.map(keyOf);
    const prevKeys = prevKeysRef.current;
    prevKeysRef.current = keys;
    const prevItems = prevItemsRef.current;
    prevItemsRef.current = items;
    if (!prevKeys) return; // 首轮无基线
    const cur = new Set(keys);
    const removed = prevKeys.filter((k) => !cur.has(k));
    if (removed.length === 0 || removed.length > GHOST_MAX_BATCH) return;
    const gs = removed
      .map((k) => {
        const p = flipRef.current.get(k);
        const it = prevItems.find((x) => keyOf(x) === k);
        return p && it ? { key: k, item: it, left: p.left, top: p.top, width: p.width } : null;
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);
    if (gs.length === 0) return;
    setGhosts((prev) => [...prev.filter((g) => !cur.has(g.key)), ...gs]);
    const t = window.setTimeout(() => {
      setGhosts((prev) => prev.filter((g) => !gs.some((x) => x.key === g.key)));
    }, GHOST_MS);
    ghostTimers.current.push(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  const containerRef = useRef<HTMLDivElement>(null);
  /** 已按哪个（项集, 列数）实测过（相同则不重测——实测分配后布局即稳定） */
  const measuredRef = useRef<{ items: T[] | null; colCount: number }>({
    items: null,
    colCount: 0,
  });
  /** FLIP 基线：稳定键 → 上一轮布局位置。⚠️ 用 offsetTop/offsetLeft（布局值，
   *  不含 transform）——getBoundingClientRect 是视觉位置，动画进行中采样会
   *  把中间态记成基线，下一轮再补偿 → 自激抖动（2026-09-28 用户实锤「卡片
   *  在抖」）。offset 值也不受页面滚动影响。width 一并记录（退出幽灵要
   *  absolute 复位原尺寸）。 */
  const flipRef = useRef(new Map<string, { left: number; top: number; width: number }>());
  /** FLIP 只在分配变化的渲染轮做（cols 引用变化），别的渲染（状态更新/
   *  live query 推送）不动卡片。 */
  const lastColsRef = useRef<T[][] | null>(null);
  /** 均衡自愈振荡冻结：上次 fresh 分配 sig——与本次相同说明已收敛（或
   *  A/B 振荡），冻结 fresh 直到 items 变化解冻。 */
  const freshSigRef = useRef<string | null>(null);
  /** 图片尺寸就绪广播（2026-10-06）：懒加载图完成后卡片高度才真——监听
   *  collector:imgsize（image-size-cache 的 rememberImgSize 发）触发一次重
   *  渲染，spread 自愈轮才有机会按真实列底重分（图片加载不触发 React 渲染，
   *  不听则歪布局挂到下一次无关渲染）。200ms 合并连发（一列多图陆续就绪）。 */
  const [, setImgTick] = useState(0);
  /** spread 自愈的准入闸（2026-10-14 用户实锤「勾选一条整个视图竖直都在
   *  动」）：此前任意渲染轮都会做列底差检查，勾选等无关渲染一旦撞上「列底
   *  差 >48px（图片布局常态偏差）」就全量重分 + FLIP——违背「状态变化只
   *  影响自己」。自愈的初衷场景（图片加载/容器尺寸变化撑高）都有专属信号：
   *  imgsize 广播与 resize，只有这些信号后的渲染轮才准做 spread 检查。 */
  const spreadArmedRef = useRef(false);
  useLayoutEffect(() => {
    let t: number | undefined;
    let rt: number | undefined;
    const h = () => {
      spreadArmedRef.current = true;
      window.clearTimeout(t);
      t = window.setTimeout(() => setImgTick((x) => x + 1), 200);
    };
    // 宽度变化但列数不变（640-1024 间拖动）也会全列变高——resize 自己就
    // 是信号（防抖合并，与 imgsize 同走 setImgTick 触发重渲染）
    const onResize = () => {
      spreadArmedRef.current = true;
      window.clearTimeout(rt);
      rt = window.setTimeout(() => setImgTick((x) => x + 1), 200);
    };
    window.addEventListener("collector:imgsize", h);
    // 开合侧栏只改变容器宽度，不触发窗口 resize。忽略卡片内容引起的高度变化。
    const container = containerRef.current;
    // 普通宽度展开侧栏后，卡片可用宽度变窄，按容器限制最大列数。
    let width = container?.clientWidth;
    const fitColumns = () => {
      if (width) setFit(width < 560 ? 1 : width < 810 ? 2 : 3);
    };
    fitColumns();
    const observer = container && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (width === container.clientWidth) return;
      width = container.clientWidth;
      fitColumns();
      onResize();
    }) : null;
    if (container && observer) observer.observe(container);
    else window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("collector:imgsize", h);
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
      window.clearTimeout(t);
      window.clearTimeout(rt);
    };
  }, []);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const colsChanged = lastColsRef.current !== cols;
    // 1) 收集当前布局（键 → 元素 + 布局位置）
    const cur = new Map<string, { el: HTMLElement; left: number; top: number; width: number }>();
    ([...el.children] as HTMLElement[]).forEach((col, ci) => {
      ([...col.children] as HTMLElement[]).forEach((child, i) => {
        const it = cols[ci]?.[i];
        if (!it) return;
        const k = keyOf?.(it) ?? `${ci}:${i}`;
        cur.set(k, { el: child, left: child.offsetLeft, top: child.offsetTop, width: child.offsetWidth });
      });
    });

    // 2) FLIP：分配变化轮 + 有基线 + 位移 → WAAPI 过渡到新位置（结束后
    //    自动清理，不碰内联样式——hover 的 CSS translate 不受残留污染）
    // 首次实测、断点换列时没有稳定的旧位置，不从临时列布局播放跨列动画。
    const stableColumns = lastColsRef.current?.length === cols.length;
    if (colsChanged && stableColumns && keyOf && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const [k, c] of cur) {
        const prev = flipRef.current.get(k);
        if (!prev || prev.width !== c.width) continue;
        const dx = prev.left - c.left;
        const dy = prev.top - c.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        if (Math.abs(dx) > FLIP_MAX_DELTA || Math.abs(dy) > FLIP_MAX_DELTA) continue;
        c.el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px)` },
            { transform: "translate(0, 0)" },
          ],
          { duration: FLIP_MS, easing: FLIP_EASE }
        );
      }
    }
    lastColsRef.current = cols;
    flipRef.current = new Map(
      [...cur].map(([k, c]) => [k, { left: c.left, top: c.top, width: c.width }])
    );

    // 3) 实测轮 + 均衡自愈：项集/列数变化，或（imgsize/resize 信号后）
    //    列底差超阈值——按实测高度重分；分配不变则不 set（收敛）
    const needMeasure =
      measuredRef.current.items !== items || measuredRef.current.colCount !== colCount;
    if (needMeasure) freshSigRef.current = null; // 项集变化解冻
    let spread = 0;
    if (!needMeasure && spreadArmedRef.current && colCount > 1 && cols.every((c) => c.length > 0)) {
      const bottoms = ([...el.children] as HTMLElement[]).map((col) => {
        const last = col.lastElementChild as HTMLElement | null;
        return last ? last.offsetTop + last.offsetHeight : 0;
      });
      const live = bottoms.filter((b) => b > 0);
      if (live.length > 1) spread = Math.max(...live) - Math.min(...live);
    }
    // 本轮 spread 检查到此为止：信号消费掉（无信号轮 spread 恒 0，不碰布局）
    spreadArmedRef.current = false;
    const wantFresh = spread > BALANCE_SPREAD && freshSigRef.current !== "frozen";
    if (needMeasure || wantFresh) {
      measuredRef.current = { items, colCount };
      // 实测高度按稳定键记（keyOf 有时用键，否则退对象引用）——同 id 内容
      // 更新（编辑保存后 live query 推新对象引用）高度也能对上，不退化回估算
      const hk = (it: T): string | T => (keyOf ? keyOf(it) : it);
      const heights = new Map<string | T, number>();
      ([...el.children] as HTMLElement[]).forEach((col, ci) => {
        ([...col.children] as HTMLElement[]).forEach((child, i) => {
          const it = cols[ci]?.[i];
          if (it) heights.set(hk(it), child.offsetHeight);
        });
      });
      // 均衡重分（wantFresh）与常规实测轮共用全量重放——同高度输入下贪心
      // 确定性，非均衡轮 sameContent 拦住不重画
      const next = assign((c) => heights.get(hk(c)) ?? estimate(c));
      if (keyOf) {
        const sig = (c: T[][]) =>
          c.map((col) => col.map(keyOf).join(",")).join("|");
        // 分配与对象引用都未变才跳过（2026-09-29 修「编辑保存后卡片不刷新，
        // 新增一条才看到」）：只比 id 序列（sig）会把同 id 内容更新也吞掉——
        // cols 里留着旧引用，卡片画旧内容，直到项集变化才重画。引用比较涵盖
        // 原 sig 场景（items 未变的重渲染轮引用必然相同，防循环照旧）。
        const sameContent =
          next.length === cols.length &&
          next.every((c, i) =>
            c.length === (cols[i]?.length ?? -1) &&
            c.every((it, j) => it === cols[i]?.[j])
          );
        if (sameContent) return;
        const nextSig = sig(next);
        // fresh 结果与上次 fresh 相同 = 振荡（A↔B 交替，sig 只比当前轮拦不
        // 住）——冻结 fresh 直到项集变化
        if (wantFresh && freshSigRef.current === nextSig) {
          freshSigRef.current = "frozen";
          return;
        }
        if (wantFresh) freshSigRef.current = nextSig;
      }
      setCols(next);
    }
    // 故意不带 deps：items/colCount 变化后新一轮渲染都要来这兜底实测
  });

  return (
    // ⚠️ relative（2026-10-24「新建后列表抖动」根因修复）：FLIP 基线/位移用
    // offsetTop/offsetLeft，此前卡片 offsetParent=BODY——列表**上方**任何内容
    // 的高度变化都会平移全体卡片的 offset 值（TagFilterFold 重测的「全量
    // invisible 中间态」占布局 52→76px、横幅出现/收起同理）；与项集变化同拍
    // 落进 FLIP 轮就会把「页面级平移」当「卡片挪位」播动画——invisible 中间
    // 态本不该可见，但它派生的 FLIP 动画可见（真机「新建后过一会儿列表
    // 上、下、停抖动」实锤：服务端 ack 推送让 masonry setCols 与 tags 重测
    // 同拍，dy=-24 动画出闸后布局又折回，首帧跳上再滑下）。relative 把 offset
    // 坐标系收进容器：FLIP 只认**容器内**的挪位（换列/排序变化），页面级
    // 平移不再触发卡片动画、基线也不再被瞬时态污染（双向根治）。
    <div className={`relative flex items-start ${gap}`} ref={containerRef}>
      {cols.map((col, ci) => (
        <div className={`flex min-w-0 flex-1 flex-col ${gap}`} key={ci}>
          {col.map((it, row) => viewport && keyOf ? (
            <ViewportCard key={keyOf(it)} item={it} estimate={estimate} ids={viewport.ids}
              eager={row * colCount + ci < viewport.eager}>
              {children}
            </ViewportCard>
          ) : children(it))}
        </div>
      ))}
      {/* 退出幽灵：被移除的卡片 absolute 复位原位渐隐（不占布局，FLIP 补位
          与渐隐同时进行；left/top 为容器内 offset 坐标，与 absolute 包含盒
          同坐标系） */}
      {ghosts.map((g) => (
        <div
          key={`ghost-${g.key}`}
          className="masonry-ghost absolute"
          style={{ left: g.left, top: g.top, width: g.width }}
        >
          {children(g.item)}
        </div>
      ))}
    </div>
  );
}
