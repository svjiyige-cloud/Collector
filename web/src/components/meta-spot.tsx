// ─── 卡片元数据聚合图标（2026-10-06 用户需求，从 item-card 拆出）───
// 来源/分类来源（catOrigin）/创建·编辑·解决时间收进一个 Info 图标——卡片
// meta 行内「时间左、图标右」；桌面 hover Tooltip、移动端点击 Popover。
import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { toast } from "sonner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@unified-service/ui/components/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@unified-service/ui/components/tooltip";
import { cn } from "@unified-service/ui/lib/utils";
import { isTouch } from "@/lib/platform";
import { formatDate, shortenSource, isAgentSource, agentSourceName } from "@/lib/cards";
import { displayItemId } from "@/lib/item-id";
import { SHEET_OPEN_EVENT } from "@/lib/ui-events";
import type { Item } from "@/lib/realtime";
import { CopyButton } from "./card-blocks";
import { useT } from "@/i18n";

/** 来源全称 key 集（2026-10-06 聚合图标；2026-10-07 用户需求「来源要更具体
 *  更细致」——语音通道独立后按「方式 · 端」两级细化）。文案在字典
 *  meta.src.*（i18n 分片 A）；表外的存量裸值原样显示（SOURCE_LABEL 兜底
 *  语义不变）。 */
const SOURCE_KEYS = new Set([
  "quick-droid",
  "quick-voice",
  "quick-pc",
  "quick-overlay",
  "desktop",
  "web",
  "import",
  "mcp",
]);

const pad2 = (n: number) => String(n).padStart(2, "0");
const fullTime = (ms?: number) => {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** 元数据聚合图标（2026-10-06 用户需求：来源/是否手动分类/时间等收进一个
 * 图标，放卡片底部左侧原时间+来源的位置）——桌面 hover 出 Tooltip，移动端
 * 点击弹浮窗。catOrigin（分类来源留档）与 autoCat（AI 判断档）都在这里露出。 */
export function MetaInfoSpot({
  item,
  /** 本 spot 位于弹层内部（预览弹窗头部）——弹窗开着时仍允许打开自己的
   *  tooltip；列表卡片（默认）在弹窗开着时不允许弹出。 */
  inSheet = false,
}: {
  item: Pick<Item, "id" | "createdAt" | "source" | "category" | "metadata">;
  inSheet?: boolean;
}) {
  const { t, locale } = useT(); // i18n 分片 A：行标签/来源/分类口径
  // 悬浮层受控开合（2026-11-07 collector_b9678ec1）：编辑 sheet 弹起时广播
  // 收起——Tooltip/Popover 各自的「指针离开/外部按压」在 sheet 抢占场景不一定
  // 触发，浮层会压在编辑面上。受控 open 置 false 后不会再自动重开（重开只由
  // 新的 hover-enter / focus 事件驱动，当前交互已在进行中不会再发）。
  const [open, setOpen] = useState(false);
  // 弹层出现后的抑制窗（2026-11-14 collector_00ce505a「弹窗出来的时候这个
  // 元信息 tooltip 怎么还留着」实锤）：只把 open 置 false 不够——弹窗在指针
  // 正下方打开时，残留 hover / 指针微动会驱动 Base UI 再发一次 open(true)，
  // tooltip 就地「复活」压在新弹窗上。收到 SHEET_OPEN_EVENT 起 600ms 内的
  // 打开请求一律忽略（之后照常可 hover 打开；指针离开再进入也立即恢复）。
  const blockUntilRef = useRef(0);
  useEffect(() => {
    const close = () => {
      blockUntilRef.current = Date.now() + 600;
      setOpen(false);
    };
    window.addEventListener(SHEET_OPEN_EVENT, close);
    return () => window.removeEventListener(SHEET_OPEN_EVENT, close);
  }, []);
  const onOpenChange = (v: boolean) => {
    if (!v) {
      setOpen(false);
      return;
    }
    if (Date.now() < blockUntilRef.current) return;
    // 弹窗开着时，**弹窗外**的元信息 tooltip 一律不许打开（2026-11-14
    // collector_6e588805「一点这条消息 tooltip 就弹出来」：列表卡片的 ⓘ 在
    // 弹窗底下，残留 hover 会把它重新弹出并压在新弹窗上，指针又不在触发元素
    // 上，没人来关 → 就地卡住）。弹窗内部的 ⓘ（预览头部）由 inSheet 放行。
    if (!inSheet && document.querySelector('[data-slot="dialog-content"]')) return;
    setOpen(true);
  };
  const meta = item.metadata as
    | { catOrigin?: { src?: unknown; at?: unknown }; autoCat?: { cat?: unknown; conf?: unknown; at?: unknown }; voiceFix?: { at?: unknown } }
    | null
    | undefined;
  const origin = meta?.catOrigin;
  const auto = meta?.autoCat;
  const voiceFixedAt = typeof meta?.voiceFix?.at === "number" ? meta.voiceFix.at : null;
  const { updated_at: updatedAt, resolvedAt } = item as Pick<Item, "updated_at" | "resolvedAt">;
  // 分类来源口径与 manualSamplesOf（学习语料判定）一致：显式 catOrigin 优先，
  // 旧数据推断（autoCat.cat 命中当前分类 = AI 归的，否则手工）
  const conf = typeof auto?.conf === "number" ? ` · ${Math.round(auto.conf * 100)}%` : "";
  // 无分类且无 AI 归类历史 → null 整行不渲染（2026-10-31 collector_685b9659
  // 用户需求「未分类就隐藏这个字段」——占位值不占行；reverted（曾 AI 判过
  // 后回箱）是有信息量的历史留档，保留）
  const catLine = item.category
    ? origin?.src === "manual" || (!origin && auto?.cat !== item.category)
      ? t("meta.manualCat", { cat: item.category })
      : t("meta.aiCat", { conf, cat: item.category })
    : auto && typeof auto.cat === "string"
      ? t("meta.aiCat.reverted", { cat: auto.cat })
      : null;
  const short = item.source ? shortenSource(item.source) : "";
  const rel = formatDate(item.createdAt, locale);
  const edited =
    typeof updatedAt === "number" && updatedAt > (item.createdAt ?? 0) + 60_000; // 1min 内的兜底写不算编辑
  const content = (
    <div className="flex flex-col gap-1">
      {/* 条目 id（2026-10-21 用户需求「meta 里边要显示当前条目的 id，右侧放
          复制按钮」）——Agent 协作时贴 id 直达条目，一键复制。复制图标紧贴
          id 文本（2026-10-22 用户实锤「应该紧贴 id」）：组靠左，id 仍 truncate、
          按钮 shrink-0 跟在文本后面，不再 flex-1 顶到整行最右 */}
      <p className="flex items-center gap-2">
        <span className="w-8 shrink-0 opacity-55">ID</span>
        <span className="flex min-w-0 flex-1 items-center gap-1">
          {/* 展示去前缀（collector_cbf91a43），复制仍写完整 id */}
          <span className="min-w-0 truncate font-mono">{displayItemId(item.id)}</span>
          <CopyButton
            onCopy={() => {
              navigator.clipboard
                ?.writeText(item.id)
                .then(() => toast.success(t("meta.idCopied")))
                .catch(() => toast.error(t("actions.copyFail")));
            }}
            label={t("meta.copyId")}
            iconClass="size-3"
            className="shrink-0 text-background/60 transition-colors hover:text-background"
          />
        </span>
      </p>
      {short && (
        <p className="flex gap-2">
          <span className="w-8 shrink-0 opacity-55">{t("meta.source")}</span>
          <span className="min-w-0 flex-1 font-medium">
            {/* Agent 写入（2026-10-13 标识；2026-10-14 口径升级）：isAgentSource
                统一判定——agent: 前缀 / 存量 mcp / 裸自报名（如 "cchive-session"）
                都显示「Agent 写入 · 名」；人写渠道走 meta.src.* 字典 */}
            {isAgentSource(short)
              ? agentSourceName(short)
                ? t("meta.agent.from", { name: agentSourceName(short) })
                : t("card.agent")
              : SOURCE_KEYS.has(short)
                ? t(`meta.src.${short}`)
                : short}
          </span>
        </p>
      )}
      {voiceFixedAt && (
        <p className="flex gap-2">
          <span className="w-8 shrink-0 opacity-55">{t("meta.process")}</span>
          <span className="min-w-0 flex-1 font-medium tabular-nums">
            {t("meta.process.done", { time: fullTime(voiceFixedAt) })}
          </span>
        </p>
      )}
      {catLine && (
        <p className="flex gap-2">
          <span className="w-8 shrink-0 opacity-55">{t("meta.category")}</span>
          <span className="min-w-0 flex-1 font-medium">{catLine}</span>
        </p>
      )}
      <p className="flex gap-2">
        <span className="w-8 shrink-0 opacity-55">{t("meta.created")}</span>
        <span className="min-w-0 flex-1 font-medium tabular-nums">
          {fullTime(item.createdAt)}
          {rel && t("meta.relSuffix", { rel })}
        </span>
      </p>
      {edited && typeof updatedAt === "number" && (
        <p className="flex gap-2">
          <span className="w-8 shrink-0 opacity-55">{t("meta.edited")}</span>
          <span className="min-w-0 flex-1 font-medium tabular-nums">{fullTime(updatedAt)}</span>
        </p>
      )}
      {typeof resolvedAt === "number" && resolvedAt && (
        <p className="flex gap-2">
          <span className="w-8 shrink-0 opacity-55">{t("meta.resolved")}</span>
          <span className="min-w-0 flex-1 font-medium tabular-nums">{fullTime(resolvedAt)}</span>
        </p>
      )}
    </div>
  );
  const icon = (cls?: string) => (
    <span
      tabIndex={0}
      className={cn(
        "inline-flex size-4 items-center justify-center rounded-full text-muted-foreground/60 transition-colors [@media(hover:hover)]:hover:bg-foreground/10 [@media(hover:hover)]:hover:text-foreground",
        cls
      )}
    >
      <Info className="size-3" />
    </span>
  );
  // 移动端点击浮窗（hover 不存在）；桌面 hover Tooltip
  if (isTouch) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger
          render={(props) => (
            <button
              type="button"
              aria-label={t("meta.view")}
              {...props}
              onClick={(e) => {
                e.stopPropagation(); // 不让卡片 onClick（编辑/选择）接管
                props.onClick?.(e);
              }}
              className="outline-hidden leading-none"
            >
              {icon()}
            </button>
          )}
        />
        {/* 深色气泡与桌面 Tooltip 同款（2026-10-06 用户反馈「和 web 不同、
            没有层次感」）——反白底上 opacity 层次依旧成立 */}
        <PopoverContent
          align="start"
          className="w-64 rounded-xl bg-foreground px-3 py-2 text-xs text-background ring-0"
        >
          {content}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger
        render={(props) => (
          <button
            type="button"
            aria-label={t("meta.view")}
            {...props}
            onClick={(e) => e.stopPropagation()}
            className="outline-hidden leading-none"
          >
            {icon()}
          </button>
        )}
      />
      <TooltipContent side="top" align="start" className="max-w-64" arrow={false}>
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
