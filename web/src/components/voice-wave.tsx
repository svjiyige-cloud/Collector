import { cn } from "@unified-service/ui/lib/utils";

// ─── 聆听态渐变波浪指示（2026-10-08 用户定案：聆听氛围 = 渐变波浪动起来，
//     绿色系——红色像报错被否；桌面 quick 状态行与移动端语音蒙层共用）───
// ⚠️ 性能红线（2026-10-08 桌面实锤「转写光标延迟、网页端测不出」）：
//  1. 动画必须挂在**外层 HTML span** 的 transform 上（合成器驱动、零主线程
//     paint）——SVG path 的 CSS transform 动画在 WebKit 走主线程逐帧重绘，
//     转写全程 60fps 持续 paint 会挤占文字/光标的渲染（网页端测试时
//     listening=false 不渲染波浪，测不出这条）；
//  2. 单层波浪：双层副浪当初为层次感，实为双倍渲染负担，已砍。
// 无缝约束：svg 铺两份完整波形（span w-[200%]），translateX(-50%) = 平移
// 一个副本宽 = 4 个波周期 = 1 个渐变 reflect 周期，循环边界完全对齐；
// 渐变 userSpaceOnUse + reflect（60 单位全周期）——默认包围盒渐变跟着
// path 平移且无周期性，循环跳回时渐变图案瞬移 = 每圈闪一下。
const WAVE = `M0 8 ${"q3.75 -7 7.5 0 t7.5 0 ".repeat(8)}`;

export function VoiceWave({
  className,
  id = "vw",
}: {
  className?: string;
  /** SVG 渐变 id：同屏多处实例时各传不同值避免引用撞车 */
  id?: string;
}) {
  return (
    <span className={cn("inline-block overflow-hidden", className)} aria-hidden>
      <span className="voice-wave-t block h-full w-[200%]">
        <svg viewBox="0 0 120 16" preserveAspectRatio="none" className="block h-full w-full">
          <defs>
            <linearGradient
              id={id}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="30"
              y2="0"
              spreadMethod="reflect"
            >
              <stop offset="0" stopColor="#34d399" />
              <stop offset="1" stopColor="#059669" />
            </linearGradient>
          </defs>
          <path d={WAVE} fill="none" stroke={`url(#${id})`} strokeWidth="2" strokeLinecap="round" />
        </svg>
      </span>
    </span>
  );
}
