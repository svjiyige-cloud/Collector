import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Info, OctagonX, TriangleAlert } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";

/**
 * 全局 toast 浮窗（桌面 #/toast-float 独立 WebView，2026-11-07
 * collector_b5fe21d1「quick 窗的输入如果触发了 toast，那不要放到 quick 窗内，
 * 应该放到屏幕右上角。专门做一个全局性的 toast 渠道吧……用浮窗来做，黑底
 * 白字那种，做好看一点」）。
 *
 * quick 窗（含 ⌘N 多窗）内的一切 sonner toast 被 lib/quick-toast-relay.ts
 * 转发到 Rust pop_toast → 本浮窗显示：屏幕右上角、通知型（show 不抢焦点、
 * 不动主窗、无交互——TTL 自动退场，全部退场即 hide 保活，Rust 侧 120s
 * 闲置销毁 + 6.5s 兜底 hide）。
 *
 * 数据流：listen("toast-float-pop")（热窗口秒收）+ 挂载时 toast_float_ready
 * 拉 30s 内补发（冷建窗口监听器未挂，emit 会丢——opened-file 双触发同款）。
 * 尺寸：RO 测内容 offsetWidth/Height（不信 innerWidth 的铁律）→ invoke
 * resize_toast_float（Rust setSize + 重贴右上角，前端零 window API）。
 *
 * 样式（用户点名「黑底白字那种，做好看一点」）：实底 zinc-900/95（agent-float
 * 教训「出现的时候就要看的清楚」——通知型不半透明不 blur）、白 90% 文字、
 * 类别色小图标、右侧轻落淡入（motions.css 的 toast-item-in/out + 收拢容器）。
 */

type Kind = "info" | "success" | "error" | "warning" | string;

type Entry = { id: number; kind: Kind; text: string; out: boolean };

/** 在场时长（主窗 Toaster 1.8s 快进快出调性的浮窗版——黑底醒目稍长一点） */
const TTL_MS = 2600;
/** 退场（淡出 + grid-rows 收拢）总时长，退完移除条目 */
const OUT_MS = 320;

const KIND_ICON = {
  success: CheckCircle2,
  error: OctagonX,
  warning: TriangleAlert,
  info: Info,
} as const;
const KIND_CLS: Record<string, string> = {
  success: "text-emerald-400",
  error: "text-red-400",
  warning: "text-amber-400",
  info: "text-sky-400",
};

export function ToastFloat() {
  const [items, setItems] = useState<Entry[]>([]);
  const seen = useRef<Set<number>>(new Set());
  const everHad = useRef(false);

  // ── 收消息（事件 + ready 补发 + 浏览器 dev 后门共用一个 push）──
  const push = (msg: { id: number; kind: Kind; text: string }) => {
    if (seen.current.has(msg.id) || msg.id <= 0) return;
    seen.current.add(msg.id);
    everHad.current = true;
    setItems((prev) => [{ ...msg, out: false }, ...prev]);
  };

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in globalThis)) {
      // 浏览器 dev（#/toast-float hash 直开）：无 tauri 事件，留注入后门做
      // 渲染验证（生产桌面窗走 tauri 分支，此口不可达）
      (window as unknown as { __toastFloatPop?: (text: string, kind?: Kind) => void }).__toastFloatPop = (
        text,
        kind = "info",
      ) => push({ id: Date.now() + Math.random(), kind, text });
      return;
    }
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ id: number; kind: Kind; text: string }>("toast-float-pop", (e) => push(e.payload)),
      )
      .then((unlisten) => {
        un = unlisten;
        // 挂载即拉补发（冷建窗口 emit 早于监听器的兜底）；ready 前到达的事件
        // 已由 seen 去重
        import("@tauri-apps/api/core")
          .then(({ invoke }) => invoke<{ id: number; kind: Kind; text: string }[]>("toast_float_ready"))
          .then((list) => list.forEach(push))
          .catch(() => {});
      })
      .catch(() => {});
    return () => un?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 生命周期：每条 TTL → out（播退场）→ OUT_MS 后移除；空了延迟 hide ──
  // 调度记 id（scheduled）：items 每变一次 effect 重跑，已调度的条目不重计
  // 时（新条目到来不能给旧条目续命）
  const scheduled = useRef<Set<number>>(new Set());
  useEffect(() => {
    for (const e of items) {
      if (e.out || scheduled.current.has(e.id)) continue;
      scheduled.current.add(e.id);
      setTimeout(() => markOut(e.id), TTL_MS);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const markOut = (id: number) => {
    setItems((prev) => prev.map((e) => (e.id === id && !e.out ? { ...e, out: true } : e)));
    setTimeout(() => setItems((prev) => prev.filter((e) => e.id !== id)), OUT_MS);
  };

  // 全部退场 → 350ms 后 hide 浮窗（延迟防「最后一条退场瞬间新 toast 到来」
  // 的 show/hide 抖动——新条目到来本 effect 重跑，清理取消 hide）
  useEffect(() => {
    if (items.length > 0 || !everHad.current) return;
    const t = setTimeout(() => {
      import("@tauri-apps/api/core")
        .then(({ invoke }) => invoke("hide_toast_float"))
        .catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [items.length]);

  // ── 尺寸上报：RO 测内容（宽随最宽条目，不信 innerWidth）→ Rust setSize
  //    + 重贴右上角。80ms 防抖（跨 IPC resize 冻结 WKWebView 纪律）+ 1px 去重 ──
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let lastW = 0;
    let lastH = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      timer = undefined;
      const el = rootRef.current;
      if (!el) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h || (Math.abs(w - lastW) < 1 && Math.abs(h - lastH) < 1)) return;
      lastW = w;
      lastH = h;
      import("@tauri-apps/api/core")
        .then(({ invoke }) => invoke("resize_toast_float", { w, h }))
        .catch(() => {});
    };
    const ro = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(apply, 80);
    });
    if (rootRef.current) ro.observe(rootRef.current);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // 右上角通知堆叠：新条目在顶（macOS 通知同方向），窗口顶边由 Rust 钉在
  // 屏幕右上角，高度只向下长
  return (
    <div ref={rootRef} className="w-fit">
      {items.map((e) => {
        const Icon = KIND_ICON[e.kind as keyof typeof KIND_ICON] ?? Info;
        return (
          <div key={e.id} className="toast-collapse" data-out={e.out || undefined}>
            {/* 收拢裁剪层：呼吸位打在裁剪层本身（outset 边框/阴影裁切纪律），
                条目间距走内层 pb（随收拢一起被裁，不残留死隙） */}
            <div className="min-h-0 overflow-hidden -mx-2 px-2">
              <div className="pb-2">
                <div
                  className={cn(
                    "flex items-start gap-2 rounded-xl border border-white/10 bg-zinc-900/95 px-3.5 py-2.5",
                    e.out ? "toast-item-out" : "toast-item-in",
                  )}
                >
                  <Icon className={cn("mt-[2.5px] size-3.5 shrink-0", KIND_CLS[e.kind] ?? KIND_CLS.info)} />
                  <span className="max-w-[340px] whitespace-pre-wrap break-words text-[13px] font-medium leading-snug text-zinc-100">
                    {e.text}
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
