/**
 * 「归入疑问 · 联网搜索」提示行（2026-10-27 collector_05fa4c36 用户需求
 * 「疑问不要默认联网处理，除非我在分类的时候指定；触发疑问分类的时候自动
 * 提示吧，默认选中不联网」）。
 *
 * 归类目标 = 疑问 时由各保存面渲染（归类浮窗确认区、快录/编辑面板的分类
 * 提示行、quick 窗 `/分类` 提示行）：一个开关，**默认关**，用户的实时选择
 * 随保存写进 metadata.askOpts（见 lib/ask 的 askOptsMeta），watcher 照此
 * 决定自动首答是否联网。样式对齐 CatHintBar（11px muted，浅底圆角）。
 */
import { Sparkles } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { askAutoEnabled } from "@/lib/ask";
import { useInstantToggle } from "@/lib/instant-toggle";

export function AskSearchRow({
  search,
  onChange,
  className,
}: {
  search: boolean;
  onChange: (v: boolean) => void;
  className?: string;
}) {
  const { t } = useT();
  // 本地即时态（2026-11-04 collector_1f0791eb 移动端「点联网按钮半天不换
  // 选中态」）：受控 state 在面板顶层，拨一下全面板重渲（4x 节流 635ms），
  // 慢 WebView 上视觉被挤住——本地镜像同帧先行，父重渲慢也不影响开关本身
  const { local, toggle } = useInstantToggle(search, onChange);
  // 自动处理关闭（askAuto=false，2026-11-04 collector_8b001a95）：这一行预设
  // 「AI 会自动问、选要不要联网」——不自动问了就没有联网可选，整行隐藏
  if (!askAutoEnabled()) return null;
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg bg-muted/50 px-2 py-1.5",
        className
      )}
    >
      <Sparkles className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11px] leading-4 font-medium">
          {t("ed.ask.catSearchTitle")}
        </div>
        <div className="truncate text-[11px] leading-4 text-muted-foreground">
          {local ? t("ed.ask.catSearchOn") : t("ed.ask.catSearchOff")}
        </div>
      </div>
      {/* 开关（同归类浮窗「子类」开关形态）。⚠️ onPointerDown preventDefault
          是必需配方（chip/清空按钮同款）：该行在快录/编辑面板里紧贴输入框，
          默认焦点转移会把编辑器焦点抢走 → Android WebView 立刻收软键盘
          （2026-10-07 用户实锤「切分类收起软键盘」，比事后 focus 可靠）；
          click 照常触发不吞 */}
      <button
        type="button"
        role="switch"
        aria-checked={local}
        aria-label={t("ed.ask.catSearchAria")}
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
