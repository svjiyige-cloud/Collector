/**
 * 归类浮窗 + 分类编辑面板（2026-09-28；2026-10-06 子类体系改造）。
 * 分类值 = 斜杠路径 "A/B"（见 lib/cats.ts）：浮窗按树形缩进展示全展开；
 * 新建分类在分类视图下默认建子类（可切一级，fe387de3 用户定案）。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { Button } from "@unified-service/ui/components/button";
import { Input } from "@unified-service/ui/components/input";
import { useT } from "@/i18n";
import { cardExcerpt, cardTitle } from "@/lib/cards";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { buildCatTree, cleanCatSegment, filterCatTree, lastSeg, systemCatLabel } from "@/lib/cats";
import { db } from "@/lib/realtime";
import { ASK_CATEGORY, askOptsMeta } from "@/lib/ask";
import { forceLearnDesc, learnOnFixEnabled } from "@/lib/cat-learn";
import { moveToInbox } from "@/features/items/actions";
import type { Item } from "@/lib/realtime";

/** 目标条目一行预览（2026-09-28 用户定：标题 + 描述合并一行、过长省略——
 *  只显标题信息量不够）。cardExcerpt 自带与标题的去重（标题来自 body 时
 *  摘要跳过标题源行），空条目兜底「无标题内容」。t 注入（模块级函数）。 */
function previewLine(t: (key: string, params?: Record<string, unknown>) => string, item: Item): string {
  const body = cardExcerpt(item);
  const title = cardTitle(item);
  if (!title) return body || t("actions.untitled");
  return body ? `${title} ${body}` : title;
}

/** 指针端（有 hover 的设备 = web/桌面浏览器；触屏走长按链不自动聚焦）。 */
const IS_POINTER =
  typeof matchMedia !== "undefined" && !matchMedia("(hover: none)").matches;

// ── 开态单例（2026-10-30 collector_387b6d4d）──
// 本浮窗叠在 Base UI 弹层（Agent sheet）之上时，浮窗 DOM 在 sheet 的 Popup
// 之外——Base UI 的 outside-dismiss 会把「点浮窗」判成「点 sheet 外部」误收
// sheet（归类完列表就没了）。AgentBanner 读本 store，浮窗开态给 Sheet 挂
// disablePointerDismissal；浮窗关闭恢复常态（点蒙层收 sheet 照旧）。
let catPopoverOpen = false;
const catPopoverSubs = new Set<() => void>();
function setCatPopoverOpen(v: boolean) {
  if (catPopoverOpen === v) return;
  catPopoverOpen = v;
  for (const cb of catPopoverSubs) cb();
}
export function useCatPopoverOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      catPopoverSubs.add(cb);
      return () => {
        catPopoverSubs.delete(cb);
      };
    },
    () => catPopoverOpen,
  );
}

export function CategoryPopover({
  target,
  categories,
  counts,
  unassignedCount,
  inInboxView,
  parentContext,
  onCategorized,
  onCategoriesChange,
  onClose,
}: {
  /** 归类目标（null = 关闭）：**条目数组**（多选批量归类同一分类，2026-09-29
   *  用户需求）+ 锚定元素。单条走 toggle 语义；多条点选即全量写入即关闭。 */
  target: { items: Item[]; anchor: HTMLElement | null } | null;
  /** 类别词表（全路径集合，settings 行 categories，useSetting 云端同步）。 */
  categories: string[];
  /** 各路径**直接**条目计数（Main 从全量条目聚合；树形展示聚合成含后代数）。 */
  counts: Map<string, number>;
  /** 收集箱（未分类）计数——浮窗「收集箱」项显示。 */
  unassignedCount: number;
  /** 当前是否在收集箱（首页）视图——按上下文（2026-09-29 用户定）：
   *  首页里条目已在收集箱，「收集箱」项不显示；其他分类/归档视图显示
   *  （移回收集箱有意义）。 */
  inInboxView: boolean;
  /** 新建分类的父上下文（2026-10-06 子类体系）：在分类视图里打开浮窗时，
   *  新建默认建该分类的**子类**（可切一级）；收集箱/归档视图 = null。 */
  parentContext: string | null;
  /** 归入某类别后回调（归入即关闭 + 条目移出首页进分类——App 用它提供
   *  toast「查看」跳转）。null = 移回收集箱（非首页视图的「收集箱」项——
   *  同样要通知：批量多选移回后工具条退出全靠它，2026-10-06 用户实锤
   *  「移动到收集箱后操作栏没隐藏」）。 */
  onCategorized?: (cat: string | null) => void;
  /** 词表更新（函数式，prev = 词表真值——离线乐观：useSetting 的 optimistic
   *  立即可见，不依赖 live query 推回；断网新建/改名/删除即时反映到菜单）。
   *  显示列表（含条目聚合兜底）与词表真值分离，聚合孤儿不会被误固化。 */
  onCategoriesChange: (updater: (prev: string[]) => string[]) => void;
  onClose: () => void;
}) {
  const items = target?.items ?? [];
  const { t } = useT();
  // 本地选中态：props 的 item 是打开时的快照（归类写回后 live query 推新是
  // 异步的），以 local 为权威；目标条目切换时重置
  /** 多选当前类别：全部条目同类别 = 该值，混合 = null（无勾选态）。 */
  const sharedCategory = (): string | null => {
    if (items.length === 0) return null;
    const first = items[0]?.category ?? null;
    return items.every((it) => (it.category ?? null) === first) ? first : null;
  };
  const [local, setLocal] = useState<string | null>(sharedCategory);
  const [newCat, setNewCat] = useState("");
  /** 新建落点：子类（默认，有父上下文时）/ 一级。 */
  const [newUnder, setNewUnder] = useState<"sub" | "top">("sub");
  /** 落点开关行可见性（2026-10-06 用户需求：子类/一级 chip 不常驻——点输入
   *  框（聚焦）后才在输入框上方浮现开关；浮窗关闭重置）。「子类」默认选中。 */
  const [cfgVisible, setCfgVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // 指针端（web/桌面，按钮点击触发）：打开即聚焦输入框——无软键盘负担，
  // 光标就位直接打字新建（2026-09-28 用户需求「方便快速新建」）；触屏端
  // （长按触发）不自动聚焦——软键盘突兀，点输入框才聚焦（此前定案）。
  // 选择已有分类点菜单项即可，与输入框互不影响
  useEffect(() => {
    if (!target || !IS_POINTER) return; // 关闭态 / 触屏端（长按链）不聚焦
    const t = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(t);
    // deps 用 target（每次打开都是新对象）——多选/单条打开都重跑；多选时
    // item?.id 恒 undefined 不会触发（2026-09-29 实锤多选浮窗不聚焦）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  useEffect(() => {
    setLocal(sharedCategory());
    setNewCat("");
    setNewUnder("sub");
    setCfgVisible(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  // 开态同步给单例 store（见顶部 useCatPopoverOpen——Agent sheet 据此暂禁
  // outside-dismiss，点浮窗不误收 sheet）
  useEffect(() => {
    setCatPopoverOpen(!!target);
  }, [target]);

  /** 关闭收键盘（Android WebView 对「聚焦元素随浮窗隐藏」不自动收 IME）。 */
  const closeWithIme = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    onClose();
  };
  // Esc 关闭
  useEffect(() => {
    if (!target) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeWithIme();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  /** 归类写回（null = 取消归类）——多选全量单事务写入。**分类来源留档**
   * （2026-10-06 用户需求「每个条目要记录分类来源，是手工还是 ai」）：
   * metadata.catOrigin = {src:"manual", at}——自学习的语料判定与追溯依据；
   * 取消归类删键（回未分类，来源无意义）。spread 保留其他键。
   * 归入同时清 autoCat.pending（2026-10-07 用户需求「手动归类后审查条消
   * 失」）：手动归类即结束审查，判断档保留（归类记录可查）。
   * **归档条目归入同时解除归档**（2026-10-07 用户实锤「归档条目已入分类
   * 咋不生效、条目还在归档」）：归档视图与分类视图的 pool 各看 archived
   * 一侧——只写 category 两边都看不见；「归类 = 收纳」，进了明确分类就
   * 离开归档暂存区（归档视图消失、分类视图立即可见）。取消归类不动
   * archived（收集箱语义不变）。
   * **纠正即学**（2026-10-07 用户需求「拒绝/改派 AI 结果后立即重学描述」
   * 默认开）：改派 AI 归过（catOrigin.src==="ai"）或建议过（autoCat.cat
   * 与旧分类一致）的条目 → force 重学目标分类（多选去重一次）。 */
  const apply = (cat: string | null) => {
    if (items.length === 0) return;
    setLocal(cat);
    db.transact(
      items.map((it) => {
        const meta = { ...(it.metadata ?? {}) } as Record<string, unknown>;
        if (cat === null) {
          delete meta.catOrigin;
        } else {
          meta.catOrigin = { src: "manual", at: Date.now() };
          // 归类即收纳：撤回中的条目归入分类时清撤回留档（2026-11-02
          // collector_f606093c 撤回落位——「已撤回」分组是撤回消息的家，
          // 用户主动归类 = 留下来的决定，条目进分类视图、不再挂分组）
          delete meta.recalledAt;
          delete meta.recalledTo;
          // 归入疑问 = 自动问询不联网留档（2026-10-27 collector_05fa4c36 默认
          // 不联网；2026-11-03 collector_654e9852 用户定案「不需要选择开关，
          // 直接归入」——浮窗不再弹联网确认区，直归落默认 false；要联网走
          // 快录/编辑分类提示行的开关或 `/疑问 联网`，归入后 Q&A 面板可再拨）
          if (cat === ASK_CATEGORY) Object.assign(meta, askOptsMeta(false));
          const mark = meta.autoCat as Record<string, unknown> | undefined;
          if (mark && mark.pending === true) {
            // autoCat 引用共享（浅 spread），重建一个不带 pending 的
            const rest = { ...mark };
            delete rest.pending;
            meta.autoCat = rest;
          }
        }
        return db.tx.items[it.id].update({
          category: cat,
          metadata: meta,
          ...(cat !== null && it.archived ? { archived: false } : {}),
        });
      })
    );
    // 纠正即学（写回后触发——force 全量重学该分类吸收边界样本）
    if (cat !== null && learnOnFixEnabled()) {
      const fixed = items.some(
        (it) =>
          it.category !== cat &&
          ((it.metadata?.catOrigin as { src?: string } | undefined)?.src === "ai" ||
            (it.metadata?.autoCat as { cat?: string } | undefined)?.cat === it.category)
      );
      if (fixed) void forceLearnDesc(cat);
    }
  };
  /** 菜单点选即归入并关闭（菜单语义：任何选择都给明确反馈；单条点已勾选
   *  = 取消归类，多选点选即全量归入——单/多统一路径。归入的 toast 由
   *  App 的 onCategorized 统一发（带「查看」跳分类））。取消归类走
   *  moveToInbox（2026-10-07 用户需求：带 AI 问答记录的条目移回收集箱时
   *  先问要不要彻底清除记录）——浮窗先收再弹确认（弹窗单显规矩）。 */
  const toggle = (cat: string) => {
    const was = items.length === 1 && local === cat;
    if (was) {
      closeWithIme();
      setLocal(null);
      void moveToInbox(items);
      return;
    }
    // 疑问/探索与普通分类同路径直接归入（2026-11-03 collector_654e9852 用户
    // 定案「不需要选择开关，直接归入」——推翻 2026-10-27 疑问联网确认区与
    // 2026-11-02 探索立即确认区）：疑问落默认不联网留档（见 apply）、探索
    // 不写 explore 记录 = idle 等手动点徽标触发
    apply(cat);
    closeWithIme();
    onCategorized?.(cat);
  };

  /** 移回收集箱（列表「收集箱」行与搜索命中回车共用，2026-10-19 抽出）：
   *  moveToInbox（2026-10-07 用户需求）——带 AI 问答记录的条目先问要不要
   *  彻底清除；浮窗先收再弹确认（弹窗单显规矩）。 */
  const toInbox = () => {
    closeWithIme();
    void moveToInbox(items);
    onCategorized?.(null);
  };

  /** 新建类别：按落点拼全路径（子类 = 父上下文/名字），词表 append + 立即
   *  归入本条目（单事务原子）+ 关闭。词表已有（含尾空白差异）直接归入。 */
  const submitNew = () => {
    const name = cleanCatSegment(newCat);
    setNewCat("");
    // gate 用 items（多选时 item 单条引用为 null——曾因此短路，多选新建
    // 直接没反应，2026-09-29 用户真机实锤）
    if (!name || items.length === 0) return;
    const full =
      newUnder === "sub" && parentContext ? `${parentContext}/${name}` : name;
    if (categories.includes(full)) {
      toggle(full);
      return;
    }
    setLocal(full);
    // 词表走 useSetting 乐观更新（离线立即可见）；条目走 SDK 离线队列（多选全量）；
    // 新建即归 = 手工来源（catOrigin 同 apply）
    onCategoriesChange((prev) => [...prev, full]);
    db.transact(
      items.map((it) =>
        db.tx.items[it.id].update({
          category: full,
          metadata: {
            ...(it.metadata ?? {}),
            catOrigin: { src: "manual", at: Date.now() },
          },
        })
      )
    );
    closeWithIme();
    onCategorized?.(full);
  };

  // ── 定位双模式（2026-09-28 用户定案；2026-10-06 修订；2026-10-25 键盘
  //    联动重做）：
  //    anchor = 锚定触发元素（rect 下方优先、不足翻上方，水平 clamp 视口）
  //    center = 点输入框（软键盘将弹出）→ 浮窗贴键盘上方。⚠️ 一旦进入
  //    center **不再回锚定**（2026-10-06 用户真机实锤两连 bug 的共同根因）：
  //    触屏点「新建」/点蒙层时事件序 = pointerdown → input blur → click，
  //    blur 若把浮窗从键盘上方跳回锚定位，DOM 在 click 派发前移动 → click
  //    落空（「新建分类没建成、条目没归类」「点外部浮窗弹回原位不关」都是
  //    它）——center 是单向门。进 center 不立即重定位（等键盘 resize 滑入，
  //  防「先沉屏底再跳上来」抖动）、键盘收起 = 连带关浮窗（见 onFocus/onResize）。
  //    resize/visualViewport（MainActivity ime padding 缩 WebView）按当前
  //    模式重算。浮窗整体限高 + 列表内滚，分类多不撑破屏 ──
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH?: number } | null>(null);
  const [mode, setMode] = useState<"anchor" | "center">("anchor");
  // 键盘联动状态（2026-10-25 用户需求：弹出别抖、收起连带关浮窗）。
  // kbSeen：进 center 后**确认过键盘弹出**（视口较进入时明显收缩）；fullH：
  // 进 center 那刻的视口全高（键盘未弹）——恢复到接近它 = 键盘收起。
  // kbArm：等键盘 resize 的兜底 timer（无键盘环境超时沉底）；closeArm：
  // 键盘收起 → 延迟关闭 timer（让路给 click，见 onResize 注释）。
  const kbSeenRef = useRef(false);
  const fullHRef = useRef(0);
  const kbArmRef = useRef(0);
  const closeArmRef = useRef(0);
  /** center 已实际定位过（resize 确认或 650ms 兜底）——RO 跟随的 gate 之一：
   *  键盘确认前浮窗还在 anchor 位，此时重算会用全高沉底（见 RO effect 注释）。 */
  const centerPlacedRef = useRef(false);
  const place = useCallback(
    (m: "anchor" | "center") => {
      const pop = popRef.current;
      if (!target) return;
      const w = pop?.offsetWidth ?? 224;
      const h = pop?.offsetHeight ?? 200;
      if (m === "center") centerPlacedRef.current = true;
      // visualViewport 优先：iOS 键盘是 overlay，window.innerHeight 不缩、
      // 只有 visualViewport.height 缩（Android ime padding 下两者一致）
      const vv = window.visualViewport;
      const vh = Math.round(vv?.height ?? window.innerHeight);
      const vw = Math.round(vv?.width ?? window.innerWidth);
      if (m === "center" || !target.anchor) {
        // 键盘上方模式（2026-09-29 用户定：贴软键盘上边 + 12px 间距，不再
        // 居中）——vh 已是键盘弹出后缩过的可视高（调用时机见 onFocus/
        // onResize：只在确认键盘弹出/视口就位后才 place，不再「focus 瞬间
        // 全屏高先沉底、resize 再上移」——那个先下后上正是 2026-10-25 用户
        // 报的抖动）。
        // maxH 同步夹到可视高（svh 单位不随 ime padding 缩——浮窗比键盘上
        // 方空间高时会伸到键盘后面；夹住后列表内滚，浮窗整体可见，
        // 2026-10-06 用户报「粘顶的条目预览底部被截」一并修）。2026-10-07
        // 用户反馈「太高了降一点」：再夹到可视高的 62%——分类多时列表内滚
        // （thin-sb 细滚动条），不再贴着键盘顶占满剩余空间
        setPos({
          top: Math.max(8, vh - h - 12),
          left: Math.max(8, (vw - w) / 2),
          maxH: Math.min(vh - 20, Math.round(vh * 0.62)),
        });
        return;
      }
      const ar = target.anchor.getBoundingClientRect();
      const below = ar.bottom + 6;
      const top = below + h > vh - 8 ? Math.max(8, ar.top - h - 6) : below;
      const left = Math.min(Math.max(8, ar.left), Math.max(8, vw - w - 8));
      setPos({ top, left });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target]
  );
  useLayoutEffect(() => {
    if (!target) return;
    // 上一次会话排程的关闭/兜底 timer 清掉——键盘收起排程关闭期间用户
    // 长按另一卡片重开浮窗，残留 timer 会把新浮窗关掉
    window.clearTimeout(kbArmRef.current);
    window.clearTimeout(closeArmRef.current);
    setPos(null);
    setMode("anchor");
    kbSeenRef.current = false;
    centerPlacedRef.current = false;
    place("anchor");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!target) return;
    const vpH = () =>
      Math.round(window.visualViewport?.height ?? window.innerHeight);
    const onResize = () => {
      const vh = vpH();
      if (modeRef.current !== "center") return place(modeRef.current);
      if (!kbSeenRef.current) {
        // 键盘弹出判定：视口较进 center 时明显收缩（>80px 才算——地址栏
        // 微调之类的抖动不算）。确认后清兜底 timer、滑到键盘上方（一次
        // 平滑位移，配合容器 transition；ime padding 若随键盘动画逐帧
        // resize，place 跟随、transition 插值，整体贴着键盘升起）
        if (fullHRef.current - vh > 80) {
          kbSeenRef.current = true;
          window.clearTimeout(kbArmRef.current);
          place("center");
        }
        return;
      }
      // 键盘弹过、现在恢复到接近全高 = 键盘收起 → **连带隐藏浮窗**
      // （2026-10-25 用户需求「隐藏软键盘就应该连带隐藏浮窗，而不是
      // 沉到底下去」——旧 resize 重算贴屏底的行为废除）。⚠️ 延迟 300ms
      // 让路：点浮窗内按钮（新建/列表项）时 blur 同样收键盘，click 在
      // pointerdown/blur 后几十 ms 内到达——立即关会把按钮的 click 打到
      // 空 DOM（2026-10-06「点新建没建成」事故同根因）；300ms 内正常
      // click 路径自己会关浮窗，timer 到点时已关=no-op
      if (vh >= fullHRef.current - 60) {
        window.clearTimeout(closeArmRef.current);
        closeArmRef.current = window.setTimeout(() => {
          (document.activeElement as HTMLElement | null)?.blur?.();
          onCloseRef.current();
        }, 300);
        return;
      }
      place("center"); // 键盘高度微变（候选条等）跟随
    };
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      window.clearTimeout(kbArmRef.current);
      window.clearTimeout(closeArmRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  // ── 浮窗自身尺寸跟随重放（2026-10-26 collector_550019c6「点输入框弹软
  //    键盘、输入框被遮盖」）：place 的 top 用当下的 offsetHeight 定死，但
  //    点输入框**同一瞬间**落点开关行 0fr→1fr 展开过渡（200ms）、输入后
  //    列表筛选增删行——浮窗随后长高，top 不跟随 → 底边（输入行在面板底，
  //    正是被遮的输入框）溢进键盘后面；反向（maxH 夹取收缩）则悬空不贴
  //    键盘。ResizeObserver 观察浮窗自身，高度变化即重 place（底边重新钉
  //    回键盘上方 12px）。gate（kbSeen 已确认或兜底 place 过 center）：浮窗
  //    还在 anchor 位（键盘未确认、center 未定位）时重算会用全高沉底
  //    （「先下后上」抖动，onFocus 同款防御）。place 幂等收敛：高度稳定后
  //    RO 不再触发 ──
  useEffect(() => {
    if (!target) return;
    const pop = popRef.current;
    if (!pop || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (modeRef.current === "center") {
        if (kbSeenRef.current || centerPlacedRef.current) place("center");
      } else {
        // 锚定模式长高（落点行展开/live 列表变化）——重算上下翻防伸出视口底
        place("anchor");
      }
    });
    ro.observe(pop);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  if (!target) return null;

  /** 树形列表（全展开 + 缩进；计数 = 含后代总数，与视图所见一致）。 */
  const tree = buildCatTree(categories, counts);

  // ── 输入框二合一（2026-10-19 用户需求「搜索 + 新建」）：输入即实时筛选
  //    上方分类（filterCatTree 纯函数见 lib/cats），清空恢复全列表；
  //    「收集箱」行按名参与匹配 ──
  const q = newCat.trim().toLowerCase();
  const { shown, flatMatches } = filterCatTree(tree, q);
  const inboxHit = !!q && !inInboxView && t("cat.inbox").toLowerCase().includes(q);
  const hasMatch = inboxHit || flatMatches.length > 0;

  /** 回车（二合一）：有匹配 = 选中首个；无匹配/清空 = 新建（原行为）。
   *  搜到的正是当前分类时关窗确认即可——不走 toggle 的取消归类分支（搜索
   *  选中的语境下「移回收集箱」是意外动作）。 */
  const submit = () => {
    if (!q || !hasMatch) return submitNew();
    if (inboxHit) return toInbox();
    const first = flatMatches[0];
    if (items.length === 1 && local === first) closeWithIme();
    else toggle(first);
  };
  const renderNode = (node: ReturnType<typeof buildCatTree>[number], depth: number) => {
    const on = local === node.path;
    return (
      <div key={node.path}>
        <button
          type="button"
          aria-pressed={on}
          onClick={() => toggle(node.path)}
          style={{ paddingLeft: 10 + depth * 12 }}
          className={`flex w-full items-center gap-1.5 rounded-lg pr-2 py-1.5 text-sm transition-colors ${
            on ? "bg-muted font-medium" : "hover:bg-muted/60"
          }`}
        >
          <Check
            className={`size-4 shrink-0 ${on ? "opacity-100" : "opacity-0"}`}
          />
          <span className="min-w-0 flex-1 truncate text-left" title={node.path}>
            {systemCatLabel(t, node.path) ?? node.name}
          </span>
          <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
            {node.total}
          </span>
          <span className="size-2 shrink-0" aria-hidden />
        </button>
        {node.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <>
      {/* 蒙层（2026-09-29 用户定：**仅移动端**可见——半透明黑 + 模糊；桌面
          保持轻量菜单感用透明 scrim）。点击关闭；touch-none + wheel 拦截
          防滚动穿透 */}
      <div
        className={cn(
          // z-[55]/[56]（2026-10-30 collector_387b6d4d）：面板叠在 Base UI
          // Sheet/Dialog（z-50，portal 挂 body 末尾）之上——Agent sheet 里点
          // 条目文件夹图标弹本浮窗，同 z-50 被 portal 靠后的 sheet 盖住
          // （用户实锤「浮窗没出来，被 Agent sheet 覆盖」）；仍在 FAB（z-60）
          // 与 quick-sheet（z-70）之下，维持既有相对次序
          "fixed inset-0 z-[55] touch-none overscroll-none",
          !IS_POINTER && "bg-black/30 supports-backdrop-filter:backdrop-blur-sm"
        )}
        onClick={closeWithIme}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={(e) => e.preventDefault()}
      />
      <div
        ref={popRef}
        // role=dialog：Android 返回键协商（main.tsx __collectorBack）对
        // role=dialog 派 Esc 自关——浮窗打开时返回键关浮窗而不是退出 app
        role="dialog"
        aria-label={t("cat.dialogAria")}
        className="fixed z-[56] flex max-h-[45svh] w-56 flex-col rounded-xl border border-border bg-popover p-1.5 shadow-lg transition-[top,left,max-height] duration-200 ease-out"
        style={
          // null 态（首帧测量期）只 hidden 不设坐标：top/left 留 auto → 定位
          // 帧是 auto→数值，CSS 无法插值不触发 transition（设 -9999 会被
          // 过渡成「从屏外飞入」的开窗动画）；后续 top→top 才平滑滑动
          pos
            ? { top: pos.top, left: pos.left, ...(pos.maxH ? { maxHeight: pos.maxH } : {}) }
            : { visibility: "hidden" }
        }
      >
        {/* 目标预览（确认归的是哪条）——多选只显「N 条内容」足够
            （2026-09-29 用户定：不展示具体内容）。shrink-0：浮窗高度受限
            （max-h/center 夹取）时 flex 负空间会压缩它几像素，truncate 的
            overflow-hidden 把文字底部切掉（2026-10-06 用户报「粘顶的条目
            文本底部被截了一部分」）——列表区才是唯一可压缩项 */}
        <p className="shrink-0 truncate px-2 pt-0.5 pb-1.5 text-xs text-muted-foreground">
          {items.length > 1
            ? t("actions.nItems", { n: items.length })
            : items.length === 1
              ? previewLine(t, items[0])
              : ""}
        </p>
        {/* 分类菜单：树形缩进全展开，当前分类打勾；flex-1 内滚（浮窗整体
            限高，分类多时列表区让位滚动；thin-sb = 细滚动条可见——2026-10-07
            用户需求）。点击即归入并关闭；点已勾选 = 取消归类（也关闭）。
            缩进行左缩进、右侧计数对齐 */}
        <div className="thin-sb min-h-0 flex-1 overflow-y-auto pr-0.5">
          {/* 渲染序列（2026-09-29 用户定）：非收集箱视图时头部插「收集箱」项
           *  ——与分类项**同一模板**渲染（零手拼零漂移，天然对齐）+ 分隔线；
           *  收集箱视图（首页）不显示（条目已在收集箱）。
           *  筛选态（2026-10-19 二合一）：分类树按 q 过滤、「收集箱」行按名
           *  参与；全部无匹配 = 「新建」行（点击/回车即新建，同空态可发现） */}
          {(() => {
            if (q && !hasMatch)
              return (
                <button
                  type="button"
                  onClick={submitNew}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted/60"
                >
                  <Check className="size-4 shrink-0 opacity-0" />
                  <span className="min-w-0 flex-1 truncate text-left">
                    {t("cat.newWithName", { name: newCat.trim() })}
                  </span>
                  <span className="size-2 shrink-0" aria-hidden />
                </button>
              );
            if (!q && inInboxView && tree.length === 0)
              return (
                <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                  {t("cat.emptyHint")}
                </p>
              );
            return (
              <>
                {!inInboxView && (!q || inboxHit) && (
                  <div>
                    <button
                      type="button"
                      onClick={toInbox}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-muted/60"
                    >
                      <Check className="size-4 shrink-0 opacity-0" />
                      <span className="min-w-0 flex-1 truncate text-left">{t("cat.inbox")}</span>
                      <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                        {unassignedCount}
                      </span>
                      <span className="size-2 shrink-0" aria-hidden />
                    </button>
                    {/* 收集箱与分类列表之间的分隔线（2026-09-29 用户定：要隔开，
                        线在收集箱**下方**） */}
                    <div className="mx-1 my-1 h-px bg-border" />
                  </div>
                )}
                {(q ? shown : tree).map((n) => renderNode(n, 0))}
              </>
            );
          })()}
        </div>
        {/* 落点开关行（2026-10-06 用户需求「子类和一级分类不要常驻这里，
            点击输入框后……做成开关（子类，默认选中），放到输入框上方」）：
            仅父上下文（分类视图）+ 输入框聚焦过才浮现；开关 on = 子类、
            off = 一级分类。⚠️ onPointerDown preventDefault 防抢输入框焦点
            （触屏焦点转移会收软键盘——quick chip 同款教训）。
            展开过渡（2026-10-14 用户反馈「浮现突兀」）：grid-rows 0fr→1fr
            高度平滑 + 淡入（DOM 常驻防高度跳变，收起态 pointer-events 关）。
            （疑问/探索的联网·立即确认区已撤——2026-11-03 collector_654e9852
            用户定案「不需要选择开关，直接归入」，点选即写库关闭） */}
        {parentContext && (
          <div
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
              cfgVisible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 pointer-events-none",
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="flex shrink-0 items-center justify-between gap-2 px-1 pt-1.5">
                <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                  {newUnder === "sub"
                    ? t("cat.subHint", { parent: lastSeg(parentContext) })
                    : t("cat.topHint")}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={newUnder === "sub"}
                  aria-label={t("cat.asSubAria")}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => setNewUnder((v) => (v === "sub" ? "top" : "sub"))}
                  className={cn(
                    "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                    newUnder === "sub" ? "bg-primary" : "bg-input"
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform",
                      newUnder === "sub" ? "translate-x-[18px]" : "translate-x-0"
                    )}
                  />
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="mt-1 flex shrink-0 items-center gap-1.5 border-t border-border px-0.5 pt-1.5 pb-0.5">
          <Input
            {...NO_IME_SUGGEST}
            ref={inputRef}
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            onFocus={() => {
              // 聚焦 = 新建意图：浮现落点开关行（父上下文时，2026-10-06 用户
              // 需求——开关不常驻浮窗，点输入框才出现）
              setCfgVisible(true);
              // 点输入框（软键盘将弹出）→ 浮窗切到键盘上方模式（2026-09-28
              // 用户定案）——**仅触屏端**：指针端无软键盘，聚焦不动浮窗
              //（居中会让浮窗往左跳，web 端实锤不符合预期）。
              // ⚠️ 切模式但**不立即 place**（2026-10-25 修「先下后上」抖动）：
              // focus 先于键盘弹出，此刻视口还是全高，立刻 place 会把浮窗
              // 先甩到屏幕底、键盘弹出 resize 后再跳上来。留在 anchor 位等
              // 视口收缩的 resize 一次滑到键盘上方（见 onResize）；650ms
              // 内视口没动静（无键盘环境/dev 模拟）兜底沉底。重入 focus
              // （键盘已弹着）不重置——fullH 会被缩水视口污染、误判恢复
              if (IS_POINTER) return;
              if (modeRef.current === "center") {
                // 键盘收起已排程关浮窗（onResize 的 300ms 让路窗）期间重聚焦
                // = 用户又点回输入框（键盘将再弹）——撤销排程，否则 timer 到
                // 点会把正打字的浮窗整个关掉
                window.clearTimeout(closeArmRef.current);
                return;
              }
              setMode("center");
              kbSeenRef.current = false;
              fullHRef.current =
                Math.round(window.visualViewport?.height ?? window.innerHeight);
              window.clearTimeout(kbArmRef.current);
              kbArmRef.current = window.setTimeout(() => place("center"), 650);
            }}
            // 不挂 onBlur：center 单向门（2026-10-06 修订，见 place 注释）——
            // blur 回锚定会把随后到达的 click 打到空处（新建落空/蒙层关不
            // 掉都是它）；键盘收起的处理在 onResize（视口恢复 → 连带关浮窗）
            onKeyDown={(e) => {
              // isComposing 门（quick-history 同款）：中文组合期 Enter 是选
              // 候选词/提交组合串，不能当确认键
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={t("cat.searchOrCreate")}
            enterKeyHint="done"
            autoCapitalize="off"
            autoCorrect="off"
            className="h-8 flex-1 rounded-md text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={submitNew}
            disabled={!cleanCatSegment(newCat)}
            className="h-8 shrink-0 rounded-md px-2 text-xs"
          >
            {t("cat.newBtn")}
          </Button>
        </div>
      </div>
    </>
  );
}
