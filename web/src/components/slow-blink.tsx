import { useEffect, useState } from "react";
import { cn } from "@unified-service/ui/lib/utils";

// ─── 慢闪指示点（2026-10-31 耗电第三刀 collector_0c6cb7ac）───
// 常驻「状态点」此前用无限 CSS 动画（ping-wide 波纹 / diag-alert-blink），
// 实测（静置 performance trace）：任何无限动画都会让合成器以满刷新率连产
// 帧——DrawFrame 恒 60/s、主线程每秒 4 轮 layout→commit，WebView 前台渲染
// 管线永不休眠；动画暂停后 DrawFrame 归零。这是前台耗电的主体（ColorOS
// 实测前台 283mAh / 84.86%）。
// 修法：低频 JS 两态切换——每半周期翻转一次透明度，只在翻转瞬间产 1~2 帧，
// 其余时间管线完全空闲（平均帧率 ~1fps 级）。视觉即经典「呼吸灯」慢闪
// （AgentBanner 点 2026-10-24、诊断红点 2026-10-26 用户定案都要「慢闪」）。
// ⚠️ 耗电纪律：**常驻可见的指示点一律用本组件，勿再写 infinite CSS 动画**
//（transform/opacity 也一样——合成器动画同样按 vsync 连产帧）；短暂状态
//（加载中/面板内短场景）不受此限。
export function SlowBlink({
  className,
  /** 完整亮暗周期；AgentBanner 点 2800 / 诊断红点 2000，对齐旧动画节奏。 */
  periodMs = 2800,
  /** 暗态透明度（class），默认 opacity-30。 */
  dim = "opacity-30",
  ...rest
}: {
  className?: string;
  periodMs?: number;
  dim?: string;
} & React.ComponentProps<"span">) {
  const [bright, setBright] = useState(true);
  useEffect(() => {
    // prefers-reduced-motion：不闪（恒亮）——与旧 CSS 动画 @media gate 同语义
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => setBright((v) => !v), periodMs / 2);
    return () => window.clearInterval(t);
  }, [periodMs]);
  return (
    <span
      aria-hidden
      {...rest}
      // 无 transition：硬切换只在翻转帧产 1 帧；过渡会把活跃帧拉长成动画段
      className={cn(className, bright ? "opacity-100" : dim)}
    />
  );
}
