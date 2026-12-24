/**
 * 「归入探索 · 立即探索」提示行（2026-11-02 collector_269f99a5 用户需求
 * 「我在编辑框触发探索归类时，应该要允许我立即触发（像疑问联网那样，加个
 * 开关）。`、探索 现在/立即/马上` 也要能打开开关」）。
 *
 * 归类目标 = 探索 时由各保存面渲染（归类浮窗确认区、快录/编辑面板的分类
 * 提示行）：一个开关，**默认关**（现状语义：归入探索分类后 idle 等手动点
 * 徽标触发）；开 = 保存时写 metadata.explore={status:"requested",agent:"user"}
 * ——路由器 SSE 订阅探索分类行（指纹=explore.status）秒级唤醒派发，名副其实
 * 的「立即」。token 后紧跟参数词（`/探索 现在`）自动拨开（CatHintBar 边沿
 * 联动，保存剥词在 parseInput）。样式对齐 AskSearchRow（11px muted，浅底
 * 圆角）——两行同现（`/疑问 联网 /探索 现在` 罕见）时视觉同族不跳。
 */
import { Compass } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { useInstantToggle } from "@/lib/instant-toggle";

export function ExploreNowRow({
  now,
  onChange,
  className,
}: {
  now: boolean;
  onChange: (v: boolean) => void;
  className?: string;
}) {
  const { t } = useT();
  // 本地即时态（2026-11-04 collector_1f0791eb）：与 AskSearchRow 同根——
  // 受控 state 在面板顶层，拨一下全面板重渲，慢 WebView 视觉被挤住
  const { local, toggle } = useInstantToggle(now, onChange);
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg bg-muted/50 px-2 py-1.5",
        className
      )}
    >
      <Compass className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11px] leading-4 font-medium">
          {t("ed.explore.nowTitle")}
        </div>
        <div className="truncate text-[11px] leading-4 text-muted-foreground">
          {local ? t("ed.explore.nowOn") : t("ed.explore.nowOff")}
        </div>
      </div>
      {/* 开关（同 AskSearchRow「子类」开关形态）。⚠️ onPointerDown preventDefault
          是必需配方（chip/清空按钮同款）：该行在快录/编辑面板里紧贴输入框，
          默认焦点转移会把编辑器焦点抢走 → Android WebView 立刻收软键盘
          （2026-10-07 用户实锤「切分类收起软键盘」，比事后 focus 可靠）；
          click 照常触发不吞 */}
      <button
        type="button"
        role="switch"
        aria-checked={local}
        aria-label={t("ed.explore.nowAria")}
        onPointerDown={(e) => e.preventDefault()}
        onClick={toggle}
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          local ? "bg-primary" : "bg-input"
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform",
            local ? "translate-x-[18px]" : "translate-x-0"
          )}
        />
      </button>
    </div>
  );
}
