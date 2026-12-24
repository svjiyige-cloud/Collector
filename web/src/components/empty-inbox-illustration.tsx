// ─── 收集箱空态插图（2026-11-21 collector_33ba0000）───
// 用户原话「收集箱没有条目不要一片空白，加上插图占位」。
// 纯手绘线条 SVG：描边/填充一律吃 currentColor + Tailwind 主题色类
// （text-primary / text-muted-foreground，即 CSS 变量），浅色/深色主题自动
// 适配，不写死颜色、不引第三方插画库、不放位图。静态图形——进场动画由外
// 层 animate-section-in 承担（motions.css，含 prefers-reduced-motion 兜底）。
import { cn } from "@unified-service/ui/lib/utils";

export function EmptyInboxIllustration({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 176 132"
      fill="none"
      aria-hidden="true"
      className={cn("block shrink-0", className)}
    >
      {/* 柔光底：主色极淡填充，撑住画面重心 */}
      <circle cx="88" cy="66" r="50" className="text-primary" fill="currentColor" fillOpacity="0.06" />
      {/* 卡片落入口（虚线，示意「想法落进收集箱」） */}
      <path
        d="M70 74c6 4 14 6 22 6s16-2 22-6"
        className="text-muted-foreground/40"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="2 5"
      />
      {/* 后卡（弱化线条） */}
      <g
        className="text-muted-foreground/60"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="70" y="16" width="50" height="34" rx="7" transform="rotate(-8 95 33)" />
        <path d="M79 28h26" transform="rotate(-8 95 33)" />
      </g>
      {/* 前卡（主色，内容线条更像一条记录） */}
      <g
        className="text-primary/70"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="52" y="32" width="56" height="36" rx="7" transform="rotate(5 80 50)" />
        <path d="M62 46h24" transform="rotate(5 80 50)" />
        <path d="M62 55h16" transform="rotate(5 80 50)" />
      </g>
      {/* 小火花：条目录入的轻提示 */}
      <g className="text-primary" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M126 26v10M121 31h10" />
        <circle cx="141" cy="52" r="1.6" fill="currentColor" stroke="none" />
      </g>
      {/* 托盘：经典收集箱开口形态 */}
      <g
        className="text-muted-foreground/70"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M34 84h34l6 10h32l6-10h34" />
        <path d="M34 84l12 30a10 10 0 0 0 9.5 7h49a10 10 0 0 0 9.5-7l12-30" />
      </g>
      {/* 托盘里露出的一角卡片 */}
      <rect
        x="70"
        y="77"
        width="36"
        height="14"
        rx="4"
        className="text-primary/40"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
