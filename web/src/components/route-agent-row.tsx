/**
 * 「交给路由 Agent」显式开关行（2026-12-13 collector_4d4fcfc4 用户定案
 * 「所有的记录放到收集箱，默认不交给路由 Agent 处理，要交给它，必须显式
 * 指定。记录这边，要有显式的开关（默认关），一旦开，就立即进入路由
 * Agent」）。
 *
 * 快录/编辑面板常驻渲染（quick-sheet / quick-capture / Editor 三保存面 +
 * 浮层同显）：一个开关，**默认关**（现状语义：所有记录只进收集箱，云端
 * 路由 Agent 不自动分拣）；开 = 保存时写 metadata.routeNow=true——路由器
 * SSE 订阅 items 行秒级唤醒巡检（不等 5 分钟节拍），名副其实的「立即」。
 * 编辑态初始值取条目现状（routeNowOf），拨 off 保存 = 真解除（与 `/稍后`
 * token 的「缺席不洗」不同：开关有负向表达）。每条记录独立——保存后回默认
 * 关（下次记录还要路由得再拨开，默认面永远是最安静的收集箱）。
 * 此处只控制当前记录，设置里的全局自动分拣不受影响。
 */
import type { RefObject } from "react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { useInstantToggle } from "@/lib/instant-toggle";

export function RouteAgentRow({
  on,
  onChange,
  className,
  tabToggle,
  onEnter,
  buttonRef,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  className?: string;
  /** 开关按钮的 ref（2026-12-15 collector_fb151fdf quick 窗 Tab 键位流）：
   *  编辑器侧拦截裸 Tab 后程序化 focus() 直达本开关——onFocus 的 relatedTarget
   *  判定对程序化聚焦同样成立（焦点从编辑器 DOM 移来，非 null），tabToggle
   *  自动翻转照常触发，与原生 Tab 行为一致。 */
  buttonRef?: RefObject<HTMLButtonElement | null>;
  /** Tab 聚焦即自动切换开关（2026-12-13 collector_d1ac6b57 quick 窗键位流
   *  「tab 后自动切换开关；回车后直接确认保存」）：开关收到 Tab/Shift+Tab
   *  聚焦的瞬间就地翻转，省掉空格/回车二段确认——打字 → Tab（开路由）→
   *  Enter（保存）三键成流。relatedTarget 判真实文档内焦点转移：窗口失焦
   *  重新激活时 focus 事件的 relatedTarget 为 null（activeElement 原地重放
   *  focus），不当 Tab 切换（否则切窗回来开关自己翻转）。点击路径不受影响
   *  （onPointerDown preventDefault 本就不落焦点）。 */
  tabToggle?: boolean;
  /** 回车动作（collector_d1ac6b57）：开关聚焦时 Enter 直接执行该动作（quick
   *  窗 = 确认保存），拦截原生按钮回车=click（那会变成切开关）。不传 = 原生
   *  行为（回车切开关）。 */
  onEnter?: () => void;
}) {
  const { t } = useT();
  // 本地即时态（与 AskSearchRow / ExploreNowRow 同根——受控 state 在面板
  // 顶层，拨一下全面板重渲，慢 WebView 视觉被挤住）
  const { local, toggle } = useInstantToggle(on, onChange);
  return (
    // 保持编辑器焦点，避免移动端点击开关收起软键盘。
    <button
      ref={buttonRef}
      type="button"
      role="switch"
      aria-checked={local}
      aria-label={t("ed.routeNow.aria")}
      onPointerDown={(e) => e.preventDefault()}
      onFocus={(e) => {
        if (tabToggle && e.relatedTarget) toggle();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && onEnter) {
          e.preventDefault();
          onEnter();
        }
      }}
      onClick={toggle}
      title={t("ed.routeNow.title") + " · " + t(local ? "ed.routeNow.on" : "ed.routeNow.off")}
      className={cn("route-switch flex h-8 shrink-0 items-center gap-2 rounded-md text-[13px] font-medium", className)}
    >
      <span aria-hidden className={cn(
        "relative h-4 w-7 rounded-full transition-colors motion-reduce:transition-none",
        local ? "bg-[var(--run-accent)]" : "bg-foreground/25"
      )}>
        <span className={cn(
          "absolute top-0.5 left-0.5 size-3 rounded-full bg-white transition-transform motion-reduce:transition-none",
          local && "translate-x-3"
        )} />
      </span>
      <span className={local ? "text-[var(--run-ink)]" : "text-muted-foreground"}>{t("run.route")}</span>
    </button>
  );
}
