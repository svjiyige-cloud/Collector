import { useEffect, useRef } from "react";

/**
 * 浮窗宽高双自适应 + 宽度变化保持右缘（agent-float 专用，2026-11-04
 * collector_82cd2e58 用户定案「指示应该小一些，刚好适应内容」）：与
 * useFloatAutoSize（todo-float，只动高、宽度保持）不同，agent-float 是
 * 通知型浮窗——处理中收敛为小 pill（宽随内容 ~190），答案到达展开成
 * 完整浮窗（固定 420），形态切换需要窗口宽度跟着变。
 *
 * ⚠️ 宽度变化保持右缘：tauri setSize 以窗口左上角为锚，宽度 420→190 时
 * 右缘会左移悬空（浮窗本就贴屏幕右上角定位）——setSize 前先按宽度差
 * setPosition 右移（x += 旧宽 − 新宽），右缘钉在屏幕右缘不动。宽度来源
 * 由 widthOf() 给（pill 态测 pill 元素 offsetWidth——w-fit 元素宽由内容
 * 决定不依赖视口；展开态常量），返回 null = 尚未量到，跳过本轮等下次 RO
 * （形态切换必然伴随高度变化，RO 一定会再触发）。
 *
 * 拖动 hold / 松手补偿 / 高度封顶 maxH：与 useFloatAutoSize 同款纪律。
 */
export function useAgentFloatAutoSize(maxH: number, widthOf: () => number | null) {
  const rootRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef(widthOf);
  widthRef.current = widthOf;
  useEffect(() => {
    let lastW = 0;
    let lastH = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dragging = false;
    const apply = () => {
      timer = undefined;
      if (dragging) return;
      const w = widthRef.current();
      if (!w) return; // 宽度未量到（pill 未挂载）：等形态稳定后的下一次 RO
      const h = Math.min(rootRef.current?.offsetHeight ?? 0, maxH);
      if (!h) return;
      if (Math.abs(w - lastW) < 1 && Math.abs(h - lastH) < 1) return;
      lastW = w;
      lastH = h;
      import("@tauri-apps/api/window")
        .then(async ({ getCurrentWindow, PhysicalPosition }) => {
          const { LogicalSize } = await import("@tauri-apps/api/dpi");
          const win = getCurrentWindow();
          const [size, scale, pos] = await Promise.all([
            win.innerSize(),
            win.scaleFactor(),
            win.outerPosition(),
          ]);
          const curW = size.toLogical(scale).width;
          // 宽度变了先右移保右缘（差值按当前窗口真实宽算，不信传入值），
          // 再 setSize（锚左上）——顺序无碍，两步之间无用户交互窗口
          if (Math.abs(curW - w) >= 1) {
            const dx = Math.round((curW - w) * scale);
            await win.setPosition(new PhysicalPosition(pos.x + dx, pos.y));
          }
          await win.setSize(new LogicalSize(w, h));
        })
        .catch(() => {});
    };
    const ro = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(apply, 80);
    });
    if (rootRef.current) ro.observe(rootRef.current);
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || dragging) return;
      if (!(e.target as HTMLElement | null)?.closest?.("[data-drag-zone]")) return;
      dragging = true;
      if (timer) { clearTimeout(timer); timer = undefined; }
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      apply();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("mouseup", onUp, true);
    window.addEventListener("blur", onUp);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("mouseup", onUp, true);
      window.removeEventListener("blur", onUp);
    };
  }, [maxH]);
  return rootRef;
}

/**
 * 浮窗高度随内容自适应（todo-float 2026-10-19 原实现抽出共用，2026-11-04
 * agent-float 复用）：ResizeObserver 观察根容器，80ms 防抖 setSize——高频
 * resize 跨 IPC 会冻结 WKWebView 渲染（quick 实锤）；宽度保持当前值
 * （用户拖过的宽度不被顶掉），高度封顶 maxH（CSS 侧同值 max-h 内滚）。
 * enabled=false 停发 setSize（2026-11-20 todo-float 缩球态：球固定 48×48，
 * 窗口几何由 Rust collapse/expand 接管——缩窗后内容仍量出面板高度，不停用
 * 会把刚缩好的球又 setSize 拉回 400+ 高）。
 *
 * ⚠️ 宽度必须取 tauri 窗口真实尺寸，**不信 window.innerWidth**（2026-11-04
 * collector_e2a04284「右侧内容被截断，隐入右侧屏幕内」）：WKWebView 首次
 * 布局完成前 innerWidth 可能给视口怪值（默认 980 之类），拿它 setSize 会
 * 把窗口拉宽——而浮窗定位已按初始宽算好贴屏右上，拉宽即右缘越出屏幕。
 *
 * ⚠️ 拖动窗口期间 hold setSize + 松手补偿（2026-10-24 collector_c3229cee
 * 「quick 窗首次拖动时会异动，不跟手」）：自适应 setFrame 与拖动位移竞争，
 * 按住 drag region 期间（mousedown→mouseup capture 监听）一律不发 setSize，
 * 松手 apply 补一次。
 */
export function useFloatAutoSize(maxH: number, enabled = true) {
  const rootRef = useRef<HTMLDivElement>(null);
  // enabled 用 ref 读——不随开关重挂 RO（todo-float 缩球态切 True/False 只是
  // 停发 setSize，窗口几何由 Rust collapse/expand 接管）
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dragging = false; // 拖动窗口进行中（drag region 上按住）——hold setSize
    const apply = () => {
      timer = undefined;
      if (dragging || !enabledRef.current) return; // 拖动中 hold（mouseup 的 apply 兜底补偿）；停用时 hold（球态固定 48×48，Rust 接管几何）
      const h = Math.min(rootRef.current?.offsetHeight ?? 0, maxH);
      if (!h || Math.abs(h - last) < 1) return;
      last = h;
      import("@tauri-apps/api/window")
        .then(async ({ getCurrentWindow }) => {
          const { LogicalSize } = await import("@tauri-apps/api/dpi");
          const win = getCurrentWindow();
          // 宽度回读窗口真实值（physical→logical），高度按内容——只动高
          const [size, scale] = await Promise.all([win.innerSize(), win.scaleFactor()]);
          win.setSize(new LogicalSize(size.toLogical(scale).width, h));
        })
        .catch(() => {});
    };
    const ro = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(apply, 80);
    });
    if (rootRef.current) ro.observe(rootRef.current);
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || dragging) return;
      if (!(e.target as HTMLElement | null)?.closest?.("[data-drag-zone]")) return;
      dragging = true;
      if (timer) { clearTimeout(timer); timer = undefined; }
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      apply(); // 补偿 hold 住的高度（last 去重，未变则 no-op）
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("mouseup", onUp, true);
    window.addEventListener("blur", onUp);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("mouseup", onUp, true);
      window.removeEventListener("blur", onUp);
    };
  }, [maxH]);
  return rootRef;
}
