// ─── 定时任务配对定制卡（2026-11-10 collector_63987ff1 用户需求）───
// 「collector_0377b0cf（我手写的）+ collector_d00b3593（路由器领取后帮我建
// 的）是互相关联的，应该整合到一张卡片上显示。这种卡片需要定制，不要完全
// 复用现有的卡片。另外，循环 badge 要放到第一位。」
//
// 数据面：任务行 metadata.scheduleOrigin（顶层键）＝ 用户原话条目 id——
// POST /api/schedule 带 originId 登记（judge 从用户条目派生定时任务时写），
// 存量对子由 MCP 补写。本组件＝任务行 + 原话整合的定制正文，在 ItemCardView
// 壳内整体替换 ItemCardBody（与外部通知条目换 NoticeBody 同款模式——壳/多选/
// 长按菜单/动作行不动，正文按场景定制）。原话条目本身从「Agent 定时/循环」
// 视图退场（Main 吸收），编辑入口保留：点原话块走事件回 Main openItem
//（用户自己的条目 → 编辑弹窗）。
import type { ReactNode } from "react";
import { Quote, Repeat } from "lucide-react";
import { Badge } from "@unified-service/ui/components/badge";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { cardTitle, formatDate } from "@/lib/cards";
import { openExternal } from "@/features/items/actions";
import { relayUrl } from "@/lib/relay";
import { scheduleCycleLabel, scheduleOf } from "@/lib/schedule";
import { formatWhen } from "@/lib/when-parse";
import { MetaInfoSpot } from "@/components/meta-spot";
import { hueStyle } from "@/components/card-blocks";
import type { Item } from "@/lib/realtime";

/** 点原话块开原条目（编辑自己的记录）：卡片组件不拿全量池，事件到 Main
 *  宿主按 id 现查走 openItem（与 openShareThread 同款事件模式）。 */
export const OPEN_SCHEDULE_ORIGIN_EVENT = "collector-open-schedule-origin";

export function openScheduleOrigin(id: string) {
  window.dispatchEvent(new CustomEvent(OPEN_SCHEDULE_ORIGIN_EVENT, { detail: { id } }));
}

/** 原话正文行内链接识别：尖括号包裹（`<<url>>` / `<url>`——用户引用链接的
 * 书写形态，2026-11-10 collector_3d175a3b「链接要渲染出来，不要用尖括号包裹」）
 * 与裸 URL 三形态统一剥壳。URL 主体字符集与 cards.ts 的 URL_RE 同口径（排除
 * 尖括号/空白/CJK——CJK 必须排除，否则「URL 直接连写中文」会把中文吞进链接）。 */
const QUOTE_URL_CORE = "(?:https?:\\/\\/|localhost:\\d{1,5}|127\\.0\\.0\\.1:\\d{1,5})[^\\s<>()\\[\\]　-〿㐀-鿿＀-￯]*";
const QUOTE_URL_RE = new RegExp(`<{1,2}${QUOTE_URL_CORE}>{1,2}|${QUOTE_URL_CORE}`, "gi");

/** 行内 URL 段类型（splitQuoteUrls 出口）。raw = 原文形态（含尖括号壳），
 *  url = 剥壳归一（localhost 等无前缀形态补 http://），display = 剥协议显示。 */
type QuoteUrlPart = { url: string; display: string; raw: string };

function splitQuoteUrls(text: string): (string | QuoteUrlPart)[] {
  const out: (string | QuoteUrlPart)[] = [];
  let last = 0;
  for (const m of text.matchAll(QUOTE_URL_RE)) {
    const raw = m[0];
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    const bare = raw.replace(/^<{1,2}/, "").replace(/>{1,2}$/, "");
    const url = /^https?:\/\//.test(bare) ? bare : `http://${bare}`;
    out.push({ url, display: url.replace(/^https?:\/\//, ""), raw });
    last = i + raw.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** 原话正文带行内链接渲染：URL 段渲染成 <a>（点击与卡片链接行同语义——
 *  onUrlClick 接管 = 点复制 / ⌘跳转；缺省原生导航，ViewerBody 的 md 链接
 *  同口径）；其余文本纯文本原样（引用块语义：「我当时记的」，不改写）。 */
function QuoteBodyLinks({
  text,
  onUrlClick,
}: {
  text: string;
  onUrlClick?: (url: string, mod?: boolean) => void;
}) {
  const parts = splitQuoteUrls(text);
  if (!parts.some((p) => typeof p !== "string")) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        typeof p === "string" ? (
          <span key={i}>{p}</span>
        ) : (
          <a
            key={i}
            href={p.url}
            title={p.raw}
            data-link-own=""
            /* 链接点击不冒泡到原话块（点链接 ≠ 开原条目编辑）；data-link-own =
               偏好语义自管（全局外链守卫见标记让位，2026-12-05
               collector_f2e0de8e）；onUrlClick 缺省不再裸原生导航（WebView 内
               =整页换走），openExternal 兜底——「与 ViewerBody md 链接同口径」
               注释的本意（系统浏览器）由此真正成立 */
            onClick={(e) => {
              e.stopPropagation();
              if (!onUrlClick) {
                e.preventDefault();
                openExternal(relayUrl(p.url));
                return;
              }
              e.preventDefault();
              onUrlClick(p.url, e.metaKey || e.ctrlKey);
            }}
            /* 键盘激活链接不冒泡成「开原条目」（块级 Enter 语义） */
            onKeyDown={(e) => e.stopPropagation()}
            /* 灰化（2026-11-10 collector_898aa295「原话链接不要显示成白色的，
               要灰化」）：不用 primary（主题下偏亮显白），与正文同灰靠下划线
               表达链接语义，hover 提深 */
            className="break-all text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {p.display}
          </a>
        )
      )}
    </>
  );
}

/** 用户原话引用块（卡片整合卡 / AgentPreview 共用）：title 有则显 title，
 *  正文原样引用（卡片渲染与原始输入解耦——引用块就是「我当时记的」，不改写
 *  不提炼；正文里的 URL 渲染成可点链接——`<<url>>` 尖括号包裹形态剥壳，
 *  2026-11-10 collector_3d175a3b）；点击走事件回 Main openItem（用户自己
 *  的条目 → 编辑弹窗）。外边距由调用方 className 给（卡片内紧跟徽标行、
 *  预览内后面接正文，间距口径不同——2026-11-10 collector_d718d463 重排）。 */
export function ScheduleOriginQuote({
  origin,
  className,
  onUrlClick,
}: {
  origin: Item;
  className?: string;
  onUrlClick?: (url: string, mod?: boolean) => void;
}) {
  const { t } = useT();
  // 标题行只认用户**显式写过**的 title——cardTitle 对无题条目是从正文提取
  // 首行（本就是正文的一部分），再显一遍纯重复（11-10 首版实锤重复展示）
  const originTitle = (origin.title ?? "").trim();
  const originBody = origin.body?.trim() ?? "";
  if (!originTitle && !originBody) return null;
  return (
    <blockquote
      role="button"
      tabIndex={0}
      title={t("card.sched.pairHint")}
      onClick={(e) => {
        e.stopPropagation(); // 不触发外层点击（弹窗内无卡片 onClick，防御性保留）
        openScheduleOrigin(origin.id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          openScheduleOrigin(origin.id);
        }
      }}
      className={cn(
        "animate-section-in cursor-pointer rounded-xl bg-muted/40 py-2 pr-2.5 pl-3 text-left transition-colors hover:bg-muted/70",
        className
      )}
    >
      <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground/80">
        {/* 引号图标（2026-11-22 collector_7a5c39bf 用户需求「原话不要用左边
            框的样式，用 ” 图标放到『我的原话』前边」）：去 blockquote 左竖
            线，引语身份由 Quote 图标 + 标签表达 */}
        <Quote className="size-3 shrink-0 text-primary/70" />
        {t("card.sched.pair")}
      </span>
      {originTitle && originTitle !== originBody && (
        <div className="line-clamp-1 text-sm font-medium text-foreground/85">{originTitle}</div>
      )}
      {originBody && (
        <div className="line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
          <QuoteBodyLinks text={originBody} onUrlClick={onUrlClick} />
        </div>
      )}
    </blockquote>
  );
}

/** 配对定时任务的定制卡正文：任务标题 + 用户原话引用块 + 徽标行（整合循环
 *  badge）+ meta 行。schedule 键丢失（脏数据）由调用方兜底回普通卡，本组件
 *  假定 info 非空。 */
export function ScheduleTaskBody({
  item,
  origin,
  actions,
  onUrlClick,
}: {
  item: Item;
  origin: Item | null;
  actions?: ReactNode;
  onUrlClick?: (url: string, mod?: boolean) => void;
}) {
  const { t, locale } = useT();
  const info = scheduleOf(item.metadata);
  if (!info) return null; // 防御：调用方已判，理论到不了
  const stopped = item.archived === true;
  const tags = (item.tags ?? []).slice(0, 4);
  // 整合徽标文案：与普通卡（item-card.tsx schedText）完全同口径——周期 +
  // 状态/下次执行收进一个 badge，不再分「每天」「等待执行」「下次执行」
  // 三处（2026-11-10 collector_898aa295「整合成一个循环 badge 就成」）
  const schedLabel = info.recurring ? scheduleCycleLabel(info, locale) : t("card.sched.oneTime");
  let schedText = "";
  if (stopped) schedText = t("card.sched.stopped", { label: schedLabel });
  else if (info.status === "running") schedText = t("card.sched.running", { label: schedLabel });
  else if (info.status === "done") schedText = t("card.sched.done", { label: schedLabel });
  else if (info.status === "failed") schedText = t("card.sched.failed", { label: schedLabel });
  else if (info.dueAt != null)
    schedText = t("card.sched.next", { label: schedLabel, when: formatWhen(info.dueAt, new Date(), locale) });
  else schedText = schedLabel;

  return (
    <div className="flex flex-col gap-2">
      {/* 任务标题（judge 起的任务名；无题回落原话标题） */}
      <div className="line-clamp-1 text-base font-medium">
        {cardTitle(item) || (origin ? cardTitle(origin) : "")}
      </div>

      {/* 用户原话引用块（整合的核心）：点开原条目可编辑；正文 URL 行内
          链接化（onUrlClick 与卡片链接行同语义） */}
      {origin && <ScheduleOriginQuote origin={origin} onUrlClick={onUrlClick} />}

      {/* 徽标行：整合循环 badge 第一位（周期 + 状态/下次执行一体，样式与
          普通卡 sched badge 同款——2026-11-10 collector_898aa295「每天、等待
          执行、下次执行这些要和其他条目一样，整合成一个循环 badge」），tags
          收尾。整行排在原话块之后（collector_d718d463）——与普通卡同构：
          内容在上、徽标行收尾在内容之后、meta 行之前 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          title={t("card.sched.title", { text: schedText })}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/25 bg-primary/[0.06] py-0.5 pr-2 pl-1.5 text-[11px] leading-4 text-primary"
        >
          <Repeat className="size-3 shrink-0" />
          <span className="truncate tabular-nums">{schedText}</span>
        </span>
        {tags.map((tag, i, arr) => (
          <Badge key={tag} variant="secondary" style={hueStyle(arr, i)} className="tag-tone text-[11px]">
            {tag}
          </Badge>
        ))}
      </div>

      {/* meta 行（与普通卡同构：日期 + 元信息聚合 + 动作组右贴） */}
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{formatDate(item.createdAt, locale)}</span>
        <MetaInfoSpot item={item} />
        {actions && <span className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</span>}
      </div>
    </div>
  );
}
