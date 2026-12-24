import { tCurrent } from "@unified-service/i18n";
// ─── Android 快捷浮层（悬浮球唤起）───
// 真浮层形态（2026-09-26）：Service 的系统 overlay 窗口内嵌独立 WebView
// 渲染本入口（#/overlay）——零 task 切换、原应用保持可见（scrim 半透 +
// html.quick-overlay 透明）。不挂 Main：不建 useQuery；SDK 模块级已在，
// 保存走离线队列照常。收起经 CollectorBridge（原生注入的 JS 桥）。
import { Component, Suspense, useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useSetting } from "@/lib/settings";
import { logDiag, type DiagLevel } from "@/lib/diag";
import { readOverlayDispatchStatus } from "@/lib/overlay-dispatch";
import { QuickSheet } from "@/features/quick/lazy";

export const OVERLAY_ENTRY =
  typeof location !== "undefined" &&
  location.hash.indexOf("#/overlay") === 0 &&
  /android/i.test(navigator.userAgent);

/** 浮层面板的错误边界：浮层是独立 WebView 环境（无主窗的诊断红条），
 *  崩了必须可见——显示错误文本而不是无声白屏（scrim 点外仍可收起）。 */
class OverlayBoundary extends Component<
  { children: React.ReactNode },
  { err: string | null }
> {
  state = { err: null as string | null };
  componentDidCatch(e: unknown) {
    this.setState({ err: e instanceof Error ? e.message : String(e) });
  }
  render() {
    if (this.state.err)
      return (
        <div className="rounded-t-3xl bg-popover px-5 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-sm text-destructive">
          {tCurrent("ui.panelError", { msg: this.state.err })}
          {/* 崩溃自救（2026-09-27 真机 React #310 后浮层死锁「关也关不了」）：
              半收/关闭都经前端 JS，树崩即全哑——重载页面是唯一恢复口 */}
          <button
            type="button"
            onClick={() => location.reload()}
            className="mt-3 block rounded-md border border-input px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-muted"
          >
            {tCurrent("ui.reload")}
          </button>
        </div>
      );
    return this.props.children;
  }
}

function QuickOverlay({ onClose }: { onClose: () => void }) {
  // 与主窗 FAB 同时序：先挂 QuickSheet（editing=null，sheet 关着），挂载
  // **完成信号**（onReady——lazy chunk 加载有快慢，时间窗不可靠：真机冷启
  // 首开 chunk 未缓存时 60ms 根本不够，editing 先到 = 挂载即非空 = tiptap
  // v3 useEditor 的 1ms 销毁竞态窗，commands 为 null 即崩）后的下一拍再开。
  const [editing, setEditing] = useState<null | { mode: "new" }>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    document.documentElement.classList.add("quick-overlay");
    return () => {
      document.documentElement.classList.remove("quick-overlay");
    };
  }, []);
  // 编辑路径 idle 预热（2026-12-10 collector_3beb9e55）：浮层独立 WebView
  // 不经过 QuickEntry 的预热入口——页面常驻，模块就绪后幂等空跑一次，
  // 热掉首开「parse + 首键 + 序列化」的冷执行路径
  useEffect(() => {
    void import("@/components/quick-sheet-warmup").then((m) => m.prewarmQuickEditor());
  }, []);
  useEffect(() => {
    if (!ready || editing !== null) return;
    const t = setTimeout(() => setEditing({ mode: "new" }), 60);
    return () => clearTimeout(t);
  }, [ready, editing]);
  // 收起：原生桥隐藏浮层窗口（QuickPanel 注入 CollectorBridge；浏览器
  // 调试无桥时 noop）
  // useCallback（2026-12-08 collector_831fa938）：QuickSheet 已 memo，回调
  // 引用不稳会让浮层树的重渲照旧穿透 sheet
  const close = useCallback(() => {
    (window as unknown as { CollectorBridge?: { close: () => void } })
      .CollectorBridge?.close();
    onClose();
  }, [onClose]);
  const sheetReady = useCallback(() => setReady(true), []);
  return (
    <div className="flex min-h-svh items-end justify-center">
      <div className="w-full">
        <Suspense
          fallback={
            <div className="flex justify-center py-16 text-muted-foreground">
              <RefreshCw className="size-6 animate-spin" />
            </div>
          }
        >
          <OverlayBoundary>
            <QuickSheet
              editing={editing}
              onClose={close}
              onReady={sheetReady}
              overlay
            />
          </OverlayBoundary>
        </Suspense>
      </div>
    </div>
  );
}

/** 浮层入口壳：useSetting 的 live query 驱动 SDK 建连——浮层没有 Main
 *  就没有任何订阅，SDK 永不连 WS，保存的 mutation 会一直躺队列；挂一个
 *  轻查询（settings）连接即建立，保存即推送。 */
export function OverlayEntry({ onClose }: { onClose: () => void }) {
  const [, setBallPref] = useSetting<"on" | "off">("floatingBall", "off");
  void setBallPref; // 只借它的订阅，写通道用不上
  // 原生直写结果上云（2026-12-01 collector_c0283c8e）：:ball 进程把上次保存
  // 的原生直写结果落在状态文件里（CrossSaveWriter.writeStatus），这里取一次
  // 写进 deviceLog `cross-save-native` kind——保存当时进程就冻了的场景，事后
  // 也能在 get_device_log 里看清「到底发没发出去/卡在哪」。
  useEffect(() => {
    const raw = (
      window as unknown as { CollectorBridge?: { readDrainStatus?: () => string | null } }
    ).CollectorBridge?.readDrainStatus?.();
    if (!raw) return;
    try {
      const s = JSON.parse(raw) as {
        sent?: number;
        failed?: number;
        authMissing?: boolean;
        error?: string;
      };
      logDiag(
        "cross-save-native",
        `原生直写 ${s.sent ?? 0} 成功 / ${s.failed ?? 0} 失败${s.authMissing ? "（凭据缺失）" : ""}${s.error ? `：${s.error}` : ""}`
      );
    } catch {
      /* 坏状态文件跳过 */
    }
  }, []);
  // 直派任务执行结果上云（2026-12-22 collector_da47a8b9）：浮层「直派项目」点保存
  // 即收，占位 → 派发 → 终态在原生后台线程跑（见 lib/overlay-dispatch.ts）；原生把
  // 最近一条任务的终态落在状态文件里，这里启动时 + 每次面板打开各取走一次，写进
  // deviceLog `overlay-dispatch` kind——后台的成败只能靠这条留痕（get_device_log 可查）。
  useEffect(() => {
    const read = () => {
      const raw = readOverlayDispatchStatus();
      if (!raw) return;
      try {
        const s = JSON.parse(raw) as {
          id?: string; project?: string; result?: string; key?: string; where?: string; error?: string;
        };
        const head = `直派 ${s.id ?? "?"} → ${s.project ?? "?"}`;
        const line: [string, DiagLevel | undefined] =
          s.result === "dispatched" ? [`${head} 已派出 key=${s.key ?? ""} where=${s.where ?? ""}`, undefined] :
          s.result === "queued" ? [`${head} 已受理排队 where=${s.where ?? "waiting-mac"}`, "warn"] :
          s.result === "failed" ? [`${head} 失败，条目已回收集箱：${s.error ?? ""}`, "error"] :
          s.result === "expired" ? [`${head} 超时未派出，已存入收集箱`, "warn"] :
          [`${head} ${s.result ?? "已结束"}`, undefined];
        logDiag("overlay-dispatch", line[0], line[1]);
      } catch {
        /* 坏状态文件跳过 */
      }
    };
    read();
    window.addEventListener("collector-panel-shown", read);
    return () => window.removeEventListener("collector-panel-shown", read);
  }, []);
  return <QuickOverlay onClose={onClose} />;
}
