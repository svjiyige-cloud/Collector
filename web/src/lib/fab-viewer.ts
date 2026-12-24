/**
 * 查看类弹窗的 FAB 提层注册中心（2026-10-28 collector_a68efd75 用户需求
 * 「查看通知的时候，也要显示右下 fab，方便边看边记录。其他类似的场景
 * 没有显示的也要显示」）。
 *
 * 背景：FAB 是 fixed z-40，Dialog 蒙层 z-50 会盖住它——查看类弹窗（通知
 * 中心/单条通知、AI 备注、探索成果、分享/已发送预览、总结）打开期间
 * 右下角没有快速记录入口。先例两处各自为政：ask 面板（QuickEntry 的
 * fabAbove prop）与 AI 备注弹窗（ai-note-block 的模块级广播）——本模块
 * 把后者通用化，供所有查看类弹窗共用：
 * - 任一注册弹窗开着 → QuickEntry 的 FAB 提层到弹窗之上（z-60）；
 * - 两种定位形态（QuickEntry 的 askFloat/noteAbove 定案语义）：
 *   float 型（全屏/长文弹窗，如总结月报——2026-10-28 collector_4075362a
 *   用户定案「放屏幕右侧居中的位置，隐入屏幕一部分，像 AI 解答弹窗那边
 *   的 fab 一样」）：右缘垂直中点沉入；点 FAB **不关弹窗**、sheet 叠上
 *   （z-70，ask 面板先例——记录完回来继续读）。
 *   非 float 型（通知/AI 备注等局部弹窗）：右下原位仅提层；
 * - 点 FAB 开快录时关不关本弹窗，由 keep 决定。**默认 keep = true（不关）**
 *   ——FAB 是「边看边记」入口，不是关闭意图（2026-10-29 collector_dc44b35d
 *   实锤分享/已发送预览被隐藏「应该保留的」，同日 collector_2b47b496 实锤
 *   通知预览「按下 fab 就不应该把预览弹窗给关掉，我还要继续看」）。不关时
 *   sheet 叠上（z-70 恒最高，蒙层盖住弹窗，观感仍单弹层），收起 sheet 回来
 *   继续读；float 型恒不关。keep = false 是显式退出口（先关弹窗再开快录，
 *   弹窗单显纪律）——查看类弹窗目前无一处需要；
 * - 弹窗态禁长按语音（弹窗语境不该起语音蒙层，QuickEntry 同款守卫）；
 * - **长弹窗自动让位（2026-10-29 collector_b60fcf91 用户定案「系统通知弹窗
 *   过长的话，右下 fab 就会部分覆盖操作按钮，这时候可以移到右缘中间，像
 *   AI 解答弹窗那样。这个应该自动化、机制化，不要每次都要我提醒！」）**：
 *   不再按弹窗类型逐个标注 float / 逐个给底部动作栏让位——FAB 右下原位占位
 *   矩形与任一打开中的查看弹窗面板矩形**相交**（长弹窗伸进右下角 = 必然遮住
 *   弹窗底部操作按钮）时自动切 float 形态；居中且短的弹窗不撞 → 维持右下
 *   原位。面板按 Base UI 的 `data-slot="dialog-content"` 自动发现，新增弹窗
 *   零配置自动纳入（见本文件下方 recompute）。
 *
 * 用法——开态 state 的弹窗在 effect 里按开关门注册：
 *   useEffect(() => {
 *     if (!open) return;
 *     return registerFabViewer("notice", () => setOpen(null));
 *   }, [open]);
 * 挂载即开的弹窗（SharedPreview/SentPreview）无门直接 register。
 * 理论上同时只有一个查看弹窗开着（弹窗单显规矩），栈式只是防御。
 */

type Viewer = { id: string; close: () => void; float: boolean; keep: boolean };
const stack: Viewer[] = [];
const cbs = new Set<() => void>();

function emit() {
  for (const cb of cbs) cb();
}

// ─── 长弹窗自动让位：几何碰撞判定（2026-10-29 collector_b60fcf91）──────────
// FAB 右下原位占位矩形（与 QuickEntry 的 `right-4 bottom-[calc(1.5rem+env(
// safe-area-inset-bottom))] size-14` 同源）与打开中的弹窗面板相交 → 遮挡了
// 弹窗底部操作按钮 → 自动 float 到右缘中点。常量与那串 class 一一对应，
// 改 FAB 定位必须同步这里。
const FAB_SIDE_PX = 16; // right-4
const FAB_BOTTOM_PX = 24; // bottom-1.5rem
const FAB_SIZE_PX = 56; // size-14

let fabSafeBottom: number | null = null; // 安全区（QuickEntry 上报；null = FAB 不可见）
let recomputeCount = 0; // 诊断用
let dynamicFloat = false; // 碰撞判定结果（面板盖到右下角 = true）
let ro: ResizeObserver | null = null;
let observed = new Set<Element>();
let scheduled = false;

/** QuickEntry 上报 FAB 右下原位的底部安全区（`env(safe-area-inset-bottom)`
 *  的实际像素；桌面/多选态 FAB 不渲染时传 null）。**必须只在非 float 形态
 *  下量**——float 后 rect 已移位，拿它当基准会让判定自激震荡。 */
export function reportFabSafeBottom(px: number | null): void {
  if (px === fabSafeBottom) return;
  fabSafeBottom = px;
  scheduleRecompute();
}

/** 合并高频触发（RO 连续回调 / 拖拽缩放窗口）。**rAF + setTimeout 双通道**：
 *  只挂 rAF 时页面在后台标签/被冻结的 WebView 里 rAF 不跑，门闩会永久卡死
 *  ——之后所有尺寸变化都不再重算（判定冻在旧值，实测复现）。setTimeout 兜底
 *  保证任何情况下都会收敛。 */
function scheduleRecompute() {
  if (scheduled) return;
  scheduled = true;
  const run = () => {
    if (!scheduled) return;
    scheduled = false;
    recompute();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  setTimeout(run, 32);
}

/** 打开中的查看类弹窗面板：Base UI Dialog 的内容元素（SentPreview/
 *  SharedPreview/通知/AI 备注/探索/设置/总结全走它，新增弹窗自动纳入）。
 *  关闭动画中（data-ending-style）与零尺寸节点不算——让位要跟可见态走。 */
function viewerPanels(): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('[data-slot="dialog-content"]')) {
    if (el.hasAttribute("data-ending-style")) continue;
    if (el.getClientRects().length === 0) continue;
    out.push(el);
  }
  return out;
}

function recompute(): void {
  recomputeCount++;
  const panels = viewerPanels();
  // 面板尺寸会随内容变（md 懒加载落地、展开译文、删除条目收拢）：RO 全跟
  if (typeof ResizeObserver !== "undefined") {
    ro ??= new ResizeObserver(() => scheduleRecompute());
    const next = new Set<Element>(panels);
    for (const el of observed) if (!next.has(el)) ro.unobserve(el);
    for (const el of next) if (!observed.has(el)) ro.observe(el);
    observed = next;
  }
  let float = false;
  if (stack.length > 0 && fabSafeBottom !== null) {
    const right = window.innerWidth - FAB_SIDE_PX - FAB_SIZE_PX;
    const bottom = window.innerHeight - FAB_BOTTOM_PX - fabSafeBottom;
    const top = bottom - FAB_SIZE_PX;
    for (const el of panels) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > right && r.left < right + FAB_SIZE_PX && r.bottom > top && r.top < bottom) {
        float = true;
        break;
      }
    }
  }
  if (float !== dynamicFloat) {
    dynamicFloat = float;
    emit();
  }
}

// 视口变化（旋转、桌面窗口缩放、Android IME 压缩布局视口）都要重算；
// 回前台补算一次——后台标签/被冻结 WebView 里 rAF 与 ResizeObserver 都不
// 投递，期间的尺寸变化要靠这次对齐（visibilitychange 是唯一可靠的唤醒点）
if (typeof window !== "undefined") {
  window.addEventListener("resize", scheduleRecompute);
  window.visualViewport?.addEventListener("resize", scheduleRecompute);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleRecompute();
  });
}

/** 注册一个开着的查看类弹窗；返回注销器（effect cleanup 用）。
 *  第三参：float = true（或 { float: true }）时 FAB 用右缘中点沉入形态；
 *  { keep: false } = 点 FAB 开快录时**先关本弹窗**（显式退出，默认不关，
 *  见头注释）。 */
export function registerFabViewer(
  id: string,
  close: () => void,
  opts: boolean | { float?: boolean; keep?: boolean } = false
): () => void {
  const o = typeof opts === "object" ? opts : undefined;
  const float = opts === true || o?.float === true;
  // 显式 keep:false 优先于 float（2026-11-22 collector_f108f2b6）：Agent
  // sheet 是 float 形态（右缘中点让位）但**不是**查看类弹窗——点 FAB 开快录
  // 时先收它（弹窗单显），记完再由返回链重开；旧公式 `float || keep!==false`
  // 把 float 弹窗一律钉成 keep，表达不了这个组合
  const keep = o?.keep !== false;
  // 同 id 先退旧再进新（StrictMode 双跑/防御场景），数组序即栈序
  const i = stack.findIndex((x) => x.id === id);
  if (i >= 0) stack.splice(i, 1);
  stack.push({ id, close, float, keep });
  // 同步量一次（effect 里注册时弹窗 DOM 已 commit，避免先右下再跳 float 的闪动），
  // 再排一帧兜底（portal 延迟挂载/首帧尺寸未定）
  recompute();
  scheduleRecompute();
  emit();
  return () => {
    const j = stack.findIndex((x) => x.id === id);
    if (j < 0) return;
    stack.splice(j, 1);
    recompute();
    emit();
  };
}

/** 任一查看类弹窗开着（QuickEntry 的 FAB 提层判定）。 */
export function fabViewerOpen(): boolean {
  return stack.length > 0;
}

/** 除点名 id 外还有注册弹窗开着（Agent sheet 的 outside-dismiss 保护，
 *  2026-11-22 collector_bd929bfc：sheet 点卡片不再收起后，上层弹窗
 *  （备注/预览/通知等查看类，都注册在本栈）打开期间点其蒙层不得被
 *  Base UI 判成「点 sheet 外部」误收 sheet——归类浮窗同款防护。 */
export function fabViewerOthersOpen(excludeId: string): boolean {
  return stack.some((x) => x.id !== excludeId);
}

/** 当前该用右缘中点沉入形态（QuickEntry 的 askFloat 判定）：静态标注的
 *  float 弹窗（总结月报）**或**动态碰撞判定命中（长弹窗盖到右下 FAB 区，
 *  2026-10-29 collector_b60fcf91）。 */
export function fabViewerFloat(): boolean {
  return dynamicFloat || stack.some((x) => x.float);
}

/** 订阅开态变化（立即同步当前态；回调里读 fabViewerOpen()/fabViewerFloat() 取值）。 */
export function onFabViewerChange(cb: () => void): () => void {
  cb();
  cbs.add(cb);
  return () => {
    cbs.delete(cb);
  };
}

/** 诊断快照（dev 排障：让位没生效时看是哪一环——安全区没上报 / 栈空 /
 *  面板没找到 / 矩形算错）。只读，无副作用。 */
export function fabViewerDebug() {
  return {
    open: stack.length,
    recomputeCount,
    staticFloat: stack.some((x) => x.float),
    safeBottom: fabSafeBottom,
    dynamicFloat,
    fabZone:
      fabSafeBottom === null
        ? null
        : {
            left: window.innerWidth - FAB_SIDE_PX - FAB_SIZE_PX,
            top: window.innerHeight - FAB_BOTTOM_PX - fabSafeBottom - FAB_SIZE_PX,
            size: FAB_SIZE_PX,
          },
    panels: viewerPanels().map((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
    }),
  };
}

/** 关掉栈顶**显式 keep:false** 的查看类弹窗（点 FAB 开快录前——弹窗单显）。
 *  默认 keep 的弹窗（全部查看类，见头注释）不关：sheet 恒 z-70 叠在弹窗
 *  之上，记录完回来继续读；全不关时无动作。关闭即出栈（不等 React 的
 *  effect cleanup 链——极速连点 FAB 时防同一次关闭重入；注册侧注销幂等，
 *  双路径安全）。 */
export function closeOpenFabViewer(): void {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (!stack[i]!.keep) {
      const [v] = stack.splice(i, 1);
      v!.close();
      emit();
      return;
    }
  }
}
