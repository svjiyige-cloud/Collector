import { useEffect, useRef, useState } from "react";
import { Bot, X } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import type { Item } from "@/lib/realtime";
import { useSetting } from "@/lib/settings";
import { dragZoneMouseDown } from "@/lib/drag-zone";
import { useAgentFloatAutoSize } from "@/lib/float-size";
import { SlowBlink } from "@/components/slow-blink";
import { AnswerCard, useAgentChatFeed } from "@/features/main/agent-chat-pop";

/**
 * Agent 回答浮窗（桌面 #/agent-float 独立 WebView，2026-11-04 collector_734fa2c5
 * 「Collector Agent 的回答要悬浮到整个屏幕右上角！……之前的待办不是有浮窗嘛，
 * 就是类似那种」）——@collector 问答的答案不再是主窗内 fixed 浮层（主窗收起/
 * 隐藏就看不见），而是待办浮窗（todo-float）同款的**屏幕右上角常驻置顶小窗**。
 *
 * 两形态（2026-11-04 collector_82cd2e58 用户定案「收敛为一个 Collector Agent
 * 处理中... 的文本加上前边的慢闪绿点，还有右侧的叉号按钮；靠在一起，容器
 * 适应内容；之后处理完了，再动画展开」）：
 * - **纯处理中**＝收敛小 pill（慢闪绿点 + 文案 + 叉号，w-fit 宽随内容，
 *   窗口宽度也跟着收窄——不再是 420 宽只剩一行 header 的大条）；
 * - **答案到达**＝动画展开成完整浮窗（壳进场 + 答案卡片直排），从 pill
 *   长成浮窗的过程 = 展开动画。
 * 窗口宽度由 useAgentFloatAutoSize 随形态切换（pill 宽 ↔ 420），宽度变化
 * 保持右缘贴屏（浮窗定位锚的就是屏幕右上角）。
 *
 * 卡片不套卡片（2026-11-04 collector_c16b4e48 用户定案「为什么有卡片套卡片
 * 的感觉？直接外层一个容器就成。Collector agent 标题也只要一个」）：外层
 * 浮窗壳（border + bg + header）就是唯一容器，AnswerCard 以 bare 形态直排
 * （无边框/底色/阴影），"Collector agent" 标题只在 header 出现一次。
 *
 * 生命周期（通知型，与 todo-float 的显式入口模式不同）：主窗 watcher
 * （features/main/agent-chat-float.tsx）检测到处理中/未读答案 → spawn
 * agent_float（Rust get-or-create + 定位主窗屏右上角，不抢焦点）；本窗内
 * 内容清空（全「知道了」/超时）→ 自动销毁（close suppress:false）；用户
 * 叉号/Esc → 销毁 + 抑制重弹（close suppress:true → Rust emit 主窗记
 * 时间戳，只有**新的**回答/派发才会再弹——不然关了立刻被 watcher 再 spawn
 * 死循环）。
 *
 * 数据：与主窗浮层同一份 useAgentChatFeed（自持订阅 shareToUid=
 * "agent:collector"——按 shareToUid 订阅与 resolved 正交，agent 回写答案后
 * 随即 resolve 也不丢行）；「知道了」写云端 seen 集（agentChatSeen 跨端
 * 同步——手机上收掉，桌面浮窗同步消失）。
 *
 * 视觉 = todo-float 骨架但**不透明**（2026-11-04 collector_e2a04284 用户
 * 定案「出现的时候就要看的清楚」——通知型与常驻型不同，背景全实、无
 * backdrop-blur；失焦也不降 opacity 只弱化边框）：根容器零外边距贴内容、
 * data-drag-zone 整面可拖、高度随内容自适应（lib/float-size）+ 480 封顶
 * 内容内滚。
 */

/** 面板高度封顶（内容区 flex-1 内滚；与 Rust 初始 200 占位衔接）。 */
const WIN_H_MAX = 480;
/** 展开形态窗口宽（与 Rust build_agent_float 的 inner_size 一致；pill 态
 *  宽随内容由 useAgentFloatAutoSize 测量收窄）。内层固定宽防窗口尺寸
 *  到位前的内容回流闪变（pill→展开瞬间窗口还是窄的，内容先按 420 布局）。 */
const EXPAND_W = 420;

export function AgentFloat() {
  const { t } = useT();
  const [indicator] = useSetting<boolean>("agentChatIndicator", true);
  const { loading, processing, top, leavingOnly, rest, dismiss } = useAgentChatFeed();

  // 形态：有答案（含退场快照）＝展开浮窗；否则（纯处理中）＝收敛 pill。
  // rest 不参与判定——它只是 top 之外的计数，有 rest 必有 top。
  const expanded = top.length > 0 || leavingOnly.length > 0;

  // 宽度源（useAgentFloatAutoSize）：展开＝常量；pill＝测 pill 元素宽
  //（w-fit 元素宽由内容决定，不依赖视口——不信 innerWidth 的铁律）
  const pillRef = useRef<HTMLDivElement>(null);
  const rootRef = useAgentFloatAutoSize(WIN_H_MAX, () =>
    expanded ? EXPAND_W : pillRef.current?.offsetWidth ?? null
  );

  // 浮窗内是否还有可渲染内容（退场快照也算——播完收拢动画再自毁）
  const hasContent =
    (indicator && processing.length > 0) || top.length > 0 || leavingOnly.length > 0 || rest > 0;

  // 浏览器/dev（无 tauri 命令）静默——渲染验证不受影响
  const close = (suppress: boolean) => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("close_agent_float", { suppress }))
      .catch(() => {});
  };
  // 自动销毁：首帧数据已到且无任何内容（全知道了/超时）→ 关窗不抑制
  //（watcher 此刻也判定无内容，不会回弹）
  useEffect(() => {
    if (loading || hasContent) return;
    close(false);
  }, [loading, hasContent]);

  // 点「打开条目」：唤回主窗 + 带条目快照（主窗优先用自己全集里的新鲜行，
  // resolved 条目不在主窗活跃列表时用快照兜底——openItem 打开弹窗只需要
  // Item 对象，不依赖列表挂载，collector_734fa2c5「点了没用」的修法）
  const openItem = (it: Item) => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("open_agent_item", { payload: { id: it.id, item: it } }))
      .catch(() => {});
  };

  // Esc = 手动关闭（抑制重弹，与叉号同语义）
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 失焦态：不隐藏（常驻置顶是它的存在意义），只弱化边框——**不降
  // opacity**（collector_e2a04284「出现的时候就要看的清楚」：通知型浮窗
  // spawn 不抢焦点，出现时必为失焦态，降透明 = 用户恰好在最想看的一刻
  // 看到最淡的内容）。**聚焦过的失焦**另论——Rust 侧 Focused 事件驱动整个
  // 窗口滑入屏幕缘半隐（见下 tuck），这里的 focused 只管边框弱化。
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);

  // ── 失焦隐入屏幕边缘（2026-11-20 collector_2fdca3a3「隐入屏幕边缘的
  //    时候，能不能在屏幕上来一段移动动画」）── Rust Focused 事件驱动窗口
  // 滑出/滑回（纯平移动画，尺寸不动），前端只渲染隐入态把手：窗口滑到屏缘
  // 后屏内只露 LIP(20px) 宽——把手贴滑出侧的对侧内缘（right=true 贴左缘），
  // 点击 invoke untuck 滑回聚焦。正常内容淡出不卸载（退场纪律 opacity 过渡，
  // 与窗口滑动同步进行）。tucked 由 Rust 单点持有（防丢包：挂载时拉取）。
  const [tuck, setTuck] = useState<{ tucked: boolean; right: boolean }>({ tucked: false, right: true });
  useEffect(() => {
    let un: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        un = await listen<{ tucked?: boolean; right?: boolean }>("agent-float-tuck", (e) => {
          setTuck({ tucked: !!e.payload?.tucked, right: e.payload?.right !== false });
        });
        const { invoke } = await import("@tauri-apps/api/core");
        const cur = (await invoke("is_agent_float_tucked")) as { tucked?: boolean; right?: boolean };
        setTuck({ tucked: !!cur?.tucked, right: cur?.right !== false });
      } catch {
        // 非 tauri 环境（浏览器/dev 组件验证）静默——隐入是桌面窗口行为
      }
    })();
    return () => un?.();
  }, []);
  const reveal = () => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("untuck_agent_float"))
      .catch(() => {});
  };

  // 订阅首帧未到：透明等待（根容器挂着保 RO 观察，0 高不触发 setSize），
  // 窗口已 show 但内容透明——不闪白不闪形
  if (loading) {
    return <div ref={rootRef} className="w-full" />;
  }

  // 隐入把手：贴滑出侧的对侧内缘（right=true 贴左缘——屏内露出的是窗口左
  // 侧）。Bot 图标竖排居中；处理中/还有答案时叠呼吸点（隐入≠静默，来了新
  // 东西有微指示）。mousedown 阻断拖拽把手（drag-zone 在根容器上）。
  const handle = tuck.tucked && (
    <button
      type="button"
      aria-label={t("agentChat.reveal")}
      title={t("agentChat.reveal")}
      onClick={reveal}
      onMouseDown={(e) => e.stopPropagation()}
      className={cn(
        "animate-pill-in absolute inset-y-0 z-10 flex w-5 cursor-pointer flex-col items-center justify-center gap-1 border-y border-border bg-background/95 shadow-md transition-opacity hover:bg-muted",
        tuck.right
          ? "left-0 rounded-l-xl border-l"
          : "right-0 rounded-r-xl border-r"
      )}
    >
      <Bot className="size-3.5 shrink-0 text-primary" />
      {((indicator && processing.length > 0) || top.length > 0) && (
        <SlowBlink className="size-1.5 shrink-0 rounded-full bg-emerald-500" periodMs={2800} />
      )}
    </button>
  );
  // 内容退场（隐入时淡出不卸载；滑回时淡入——与 Rust 窗口滑动同步）
  const contentFade = cn(
    "transition-opacity duration-200",
    tuck.tucked && "pointer-events-none opacity-0"
  );

  // ── 形态一：纯处理中——收敛小 pill（绿点 + 文案 + 叉号，宽随内容）──
  if (!expanded) {
    return (
      <div ref={rootRef} data-drag-zone onMouseDown={dragZoneMouseDown} className="w-full">
        {handle}
        <div
          ref={pillRef}
          className={cn(
            "animate-pill-in flex w-fit items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-xs text-foreground shadow-md transition-colors duration-200",
            focused ? "border-border" : "border-border/30",
            contentFade
          )}
        >
          <SlowBlink className="size-1.5 shrink-0 rounded-full bg-emerald-500" periodMs={2800} />
          <span className="whitespace-nowrap text-muted-foreground">
            {t("agentChat.processing")}
            {processing.length > 1 && (
              <span className="tabular-nums opacity-70"> · {processing.length}</span>
            )}
          </span>
          <button
            type="button"
            aria-label={t("agentChat.close")}
            title={t("agentChat.close")}
            onClick={() => close(true)}
            className="-mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-muted"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // ── 形态二：展开浮窗（答案到达动画展开；header 唯一标题 + bare 答案直排）──
  return (
    <div ref={rootRef} data-drag-zone onMouseDown={dragZoneMouseDown} className="w-full">
      {handle}
      <div
        style={{ width: EXPAND_W, maxHeight: WIN_H_MAX }}
        className={cn(
          "animate-pill-in flex flex-col gap-2 rounded-xl border bg-background px-4 py-4 text-foreground transition-colors duration-200",
          focused ? "border-border" : "border-border/30",
          contentFade
        )}
      >
        {/* header = 拖拽把手（todo-float 同款负 margin 盖顶 padding）：
            唯一标题 + 处理中呼吸点（只显绿点不带文案——文案含名字，与标题
            并排就重复了，collector_82cd2e58）+ 叉号（手动关闭＝抑制重弹） */}
        <div className="-mt-4 flex cursor-grab select-none items-center gap-2 px-4 pb-1 pt-4 text-xs text-muted-foreground active:cursor-grabbing">
          <Bot className="size-3.5 shrink-0 text-primary" />
          <span className="shrink-0 font-medium text-foreground">{t("agentChat.title")}</span>
          {indicator && processing.length > 0 && (
            <span
              className="flex shrink-0 items-center gap-1"
              title={`${t("agentChat.processing")}${processing.length > 1 ? ` · ${processing.length}` : ""}`}
            >
              <SlowBlink className="size-1.5 rounded-full bg-emerald-500" periodMs={2800} />
              {processing.length > 1 && <span className="tabular-nums opacity-70">{processing.length}</span>}
            </span>
          )}
          <span className="ml-auto shrink-0">
            <button
              type="button"
              aria-label={t("agentChat.close")}
              title={t("agentChat.close")}
              onClick={() => close(true)}
              className="-mr-2 flex size-6 items-center justify-center rounded-md hover:bg-muted"
            >
              <X className="size-3.5" />
            </button>
          </span>
        </div>
        {/* 内容区：bare 答案直排（外层浮窗壳是唯一容器，卡片不套卡片——
            collector_c16b4e48；AnswerCard 自带收拢裁剪层），限高内滚 */}
        <div className="thin-sb flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto">
          {top.map(({ it, chat }) => (
            <AnswerCard
              key={it.id}
              it={it}
              chat={chat}
              leaving={false}
              onGotIt={() => dismiss(it, chat)}
              onOpen={openItem}
              bare
            />
          ))}
          {leavingOnly.map(({ it, chat }) => (
            <AnswerCard
              key={it.id}
              it={it}
              chat={chat}
              leaving
              onGotIt={() => {}}
              onOpen={openItem}
              bare
            />
          ))}
          {rest > 0 && (
            <div className="px-1 text-right text-[11px] text-muted-foreground">
              {t("agentChat.more", { n: rest })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
