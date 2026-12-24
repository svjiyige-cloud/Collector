// ─── 消息卡正文呈现（2026-10-29 collector_e5c3080b「标题和摘要的处理
//     好像有问题，学一下一般条目，该复用复用」）───
// SentCard（已发送）/SharedCard（发给我的）消息卡的标题+摘要渲染，与
// 一般条目卡片（item-card）同体系复用纯函数族与展示件：TitleText 分段
// 标题（kbd 键帽/行内 code）、引用行样式摘要（cardExcerptParts +
// ExcerptText）、列表摘要（listExcerpt 黑点/有序——此前列表裸 `- ` 符号
// 拼进纯文本摘要）、单行长文剩余灰字（cardTitleRest）。消息卡是紧凑
// 形态：不带代码块/命令块视图（预览弹窗里有完整原文），空间给
// 「一眼抓重点」的标题/列表/摘要三件。2026-11-02 collector_219f7ab5
// 起首图例外：图片直显在标题下方（用户原话「或者直接就显示图片啊，
// 这样更方便」——不带图视图的消息卡看不出有没有图，得点开才能看到；
// 摘要管线 cleanInline 本就剥图片语法，不会与首图重复），点图放大走
// onImageClick（一般条目卡同款 useImageViewer 委托，Main 注入）。
// 2026-11-04 collector_a8a797e7 链接行对齐：消息卡此前只渲染标题/剩余/
// 首图/列表/摘要五件，正文里的裸 URL（含 <url> 尖括号 autolink 形态）
// 被摘要管线剥除后**整条消失**（用户实锤「这个条目的链接怎么没在卡片上
// 渲染？要向一般的卡片靠齐」）——补一般卡片同款链接行（firstUrl →
// text-primary 小字 + ExternalLink，点击语义走 onUrlClick：点复制 /
// ⌘修饰键跳转），槽位同一般卡：标题之后、图片之前。
import { useEffect, useRef } from "react";
import { ExternalLink, Paperclip } from "lucide-react";
import { cardTitle, cardTitleRest, cardExcerptParts, listExcerpt, firstImage, firstAttachment, titleZoneLink, imageCountOf } from "@/lib/cards";
import { LINK_PLACEHOLDER } from "@/lib/path-link-strip";
import { openExternal } from "@/features/items/actions";
import { relayUrl } from "@/lib/relay";
import { ExcerptText, TitleText } from "./card-blocks";
import { CardImage } from "./card-image";
import { cn } from "@unified-service/ui/lib/utils";

/** 伪 item（title/body 喂纯函数族——cardTitle 等都是 Pick<Item,...> 口径）。 */
type Src = { title?: string | null; body?: string | null };

/** 触屏长按阈值（与 item-card 卡片手势同款口径） */
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;

export function CardSummary({
  src,
  className,
  onImageClick,
  onImageLongPress,
  onUrlClick,
}: {
  src: Src;
  className?: string;
  /** 点首图放大（useImageViewer 委托——CardImage 自带 stopPropagation
   *  不触发卡片点开编辑，与一般条目卡同语义）。 */
  onImageClick?: (e: React.MouseEvent) => void;
  /** 触屏长按首图（2026-11-07 collector_d644013e「长按图片就要弹出操作
   *  菜单」）：消息卡（已发送族）没有卡片级手势层，首图自带——按住
   *  500ms 触发（位移超 10px 取消），触发后吞松手 click（不开编辑/不放
   *  大）。src = 首图原始 body URL（CardImage 的 data-src 同值）。 */
  onImageLongPress?: (x: number, y: number, src: string) => void;
  /** 点链接行（一般条目卡 onUrlClick 同语义：点复制、⌘/Ctrl 修饰键点击
   *  跳转——App 端按 linkClick 偏好分发；不传则 <a> 走原生导航打开）。 */
  onUrlClick?: (url: string, mod?: boolean) => void;
}) {
  const it = { title: src.title ?? "", body: src.body ?? "" };
  const titleText = cardTitle(it);
  const parts = cardExcerptParts(it);
  const hasExcerpt = parts.length > 0;
  // 单行长文剩余只在无常规摘要时显示（item-card 的 titleRestNode 同分支）：
  // 单行条目首行整行做了标题，常规摘要必空
  const rest = !hasExcerpt ? cardTitleRest(it) : "";
  const listEx = listExcerpt(it);
  const img = firstImage(it.body);
  // 附件行（2026-11-14 collector_56721fae 用户定案「这个条目真正该在卡片上
  // 显示的，应该是那个上传的文件」）：消息卡（已发送/对话）此前完全没有
  // 附件展示位——`[文件名](…/files/…)` 只能点开预览才看见。一般条目卡
  // （item-card attachNode）同款纸夹行，排在正文摘要前（传了文件就是要看它）
  const attachment = firstAttachment(it.body);
  // 裸链接行素材（collector_a8a797e7；2026-11-14 collector_56721fae 起走
  // titleZoneLink 标题区闸门——与一般卡同源：正文深处的链接不提升，只有
  // 标题/标题下灰字里被占位省略的链接才渲染链接行）；firstUrl 本身已排除
  // 图片 URL（首图已渲染）与附件 href（纸夹行已渲染）
  const url = titleZoneLink(it);
  // 多图角标（+N）：消息卡只显第一张，还有几张用角标提示——完整原文在
  // 点开弹窗里；角标 pointer-events-none 不挡点图放大
  const imgMore = Math.max(0, imageCountOf(it.body) - 1);
  // ── 触屏长按首图手势（onImageLongPress 存在才激活；item-card 根手势
  //    同款口径：500ms / 10px slop / 触发后吞松手 click）──
  const lpTimer = useRef<number>(undefined);
  const lpXY = useRef<[number, number]>([0, 0]);
  const lpFired = useRef(false);
  const clearLp = () => window.clearTimeout(lpTimer.current);
  useEffect(() => clearLp, []); // 卸载兜底（长按中卡片被删/列表重排）
  const imgTouchHandlers = onImageLongPress
    ? {
        onTouchStart: (e: React.TouchEvent) => {
          if (!(e.target as HTMLElement).closest?.("img")) return; // 首图区内的角标等非 img 目标不触发
          lpFired.current = false;
          lpXY.current = [e.touches[0].clientX, e.touches[0].clientY];
          clearLp();
          lpTimer.current = window.setTimeout(() => {
            lpFired.current = true;
            try {
              navigator.vibrate?.(12); // 触觉确认（best-effort）
            } catch {}
            const [x, y] = lpXY.current;
            if (img) onImageLongPress(x, y, img);
          }, LONG_PRESS_MS);
        },
        onTouchMove: (e: React.TouchEvent) => {
          if (lpFired.current) return;
          const [sx, sy] = lpXY.current;
          if (Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > LONG_PRESS_SLOP)
            clearLp();
        },
        onTouchEnd: clearLp,
        onTouchCancel: clearLp,
        // 触发过 → 吞掉松手 click（捕获阶段拦在 CardImage img 的 onClick
        // 之前——不放大；也到不了卡片 onClick——不进编辑/预览）
        onClickCapture: (e: React.MouseEvent) => {
          if (!lpFired.current) return;
          lpFired.current = false;
          e.preventDefault();
          e.stopPropagation();
        },
        // Android 长按派发的系统 contextmenu（图片保存/搜索气泡）吞掉——
        // 长按只有我们的菜单语义（item-card 根手势同款处理）
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : undefined;
  return (
    <div className={cn("min-w-0", className)}>
      {titleText && (
        // 标题 15px（2026-10-29 collector_1986aefd 质感）：与 text-sm 摘要
        // 拉开层级——一般条目标题 text-base，消息卡紧凑形态取中间值
        <p className="truncate text-[15px] font-medium">
          <TitleText line={titleText} />
        </p>
      )}
      {rest && (
        <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground">{rest}</p>
      )}
      {attachment && (
        // 附件行（纸夹 + 文件名）：item-card attachNode 同款——点击/长按走
        // onUrlClick（复制 / ⌘点击下载打开），不传则 <a> 原生打开；max-w-full
        // + truncate 防长文件名撑爆布局视口（ICB 铁律）。stopPropagation 不让
        // 卡片 onClick（进预览）接管
        <a
          href={attachment.url}
          title={attachment.url}
          data-link-own=""
          onClick={(e) => {
            // data-link-own：自带「复制/⌘打开」偏好（全局外链守卫见标记让位，
            // 2026-12-05 collector_f2e0de8e）。onUrlClick 缺省不再裸原生导航
            //（WebView 内=整页换走），改 openExternal 兜底——与「原生打开」
            // 注释的本意（md 链接同口径=系统浏览器）一致
            if (!onUrlClick) {
              e.preventDefault();
              openExternal(relayUrl(attachment.url));
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            onUrlClick(attachment.url, e.metaKey || e.ctrlKey);
          }}
          className="mt-1 flex w-fit max-w-full items-center gap-1 text-xs text-primary hover:underline"
        >
          <Paperclip className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{attachment.name}</span>
        </a>
      )}
      {url && url !== attachment?.url && (
        // 链接行（collector_a8a797e7 对齐一般卡片）：形态与 item-card 的
        // linkNode 同款——剥协议前缀的 URL + ExternalLink 图标，text-xs
        // text-primary；点击/长按走 onUrlClick（复制 / ⌘点击跳转），不传
        // 则 <a> 原生打开。max-w-full + truncate 防长 URL 撑爆布局视口
        //（ICB 铁律，item-card linkNode 同注释）。stopPropagation 不让
        // 卡片 onClick（进编辑）接管
        <a
          href={url}
          title={url}
          data-link-own=""
          onClick={(e) => {
            // data-link-own 同上（附件行注释）：守卫让位 + 缺省兜底外开
            if (!onUrlClick) {
              e.preventDefault();
              openExternal(relayUrl(url));
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            onUrlClick(url, e.metaKey || e.ctrlKey);
          }}
          className="mt-0.5 flex w-fit max-w-full items-center gap-1 text-xs text-primary hover:underline"
        >
          {/* 占位呼应标记（2026-11-07 collector_dce3716c）：标题占位 ↔ 链接行
              前缀同款小键帽。⚠️ 只在标题里真有占位时呼应（collector_15d19263
              「标题下的链接就不要加占位了，只有位于标题中间、被占位表示的链接
              才需要」——item-card linkNode 2026-11-09 已收口，此处补齐同口径）：
              独占行让位/压根不进标题的链接，前缀无对应物 = 纯噪音 */}
          {titleText.includes(LINK_PLACEHOLDER) && (
            <kbd className="shrink-0 rounded border border-border bg-muted px-1 font-mono text-[10px] leading-4 font-normal text-foreground/80">
              {LINK_PLACEHOLDER}
            </kbd>
          )}
          <span className="min-w-0 truncate">{url.replace(/^https?:\/\//, "")}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      )}
      {img && (
        // 首图直显（collector_219f7ab5）：位置同 item-card 默认槽位序——
        // 标题/剩余之后、列表/摘要之前；纯图消息（无标题无摘要）就是图
        // 本身占卡（用户的原始场景）。max-h-44 封顶 object-cover 同一般卡
        <div
          className={cn("relative", (titleText || rest) && "mt-2")}
          {...imgTouchHandlers}
        >
          <CardImage src={img} onClick={onImageClick} />
          {imgMore > 0 && (
            <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white/95">
              +{imgMore}
            </span>
          )}
        </div>
      )}
      {listEx && (
        // 黑点用 before 伪元素自绘（item-card 同款：Tailwind preflight 下
        // list-disc 的 ::marker 渲染不可靠）；有序列表项文本自带原序号，
        // 不画黑点不缩进
        <ul className="mt-1 space-y-0.5 text-sm text-muted-foreground">
          {listEx.items.map((li, i) => (
            <li
              key={i}
              className={cn(
                "relative line-clamp-1",
                listEx.ordered
                  ? "pl-0"
                  : "pl-3 before:absolute before:top-[0.65em] before:left-0.5 before:size-1 before:rounded-full before:bg-muted-foreground/60 before:content-['']"
              )}
            >
              {li}
            </li>
          ))}
        </ul>
      )}
      {hasExcerpt && (
        <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground">
          <ExcerptText parts={parts} />
        </p>
      )}
    </div>
  );
}
