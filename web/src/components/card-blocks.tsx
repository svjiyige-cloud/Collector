import { useT } from "@/i18n";
/**
 * 卡片展示原子（2026-10-03 从 item-card 拆出）：首图/命令块/代码块预览/
 * 标题键帽/复制按钮——item-card 与其他展示位（导入预览等）共用。
 * 展示逻辑纯函数在 lib/cards.ts。
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Terminal } from "lucide-react";
import { toast } from "sonner";
import { assignHues } from "@/lib/tags";
import { titleSegments } from "@/lib/cards";
import type { ExcerptPart } from "@/lib/cards";
import { LINK_PLACEHOLDER } from "@/lib/path-link-strip";
import { siteLogoUrl } from "@/lib/site-logo";
import { cn } from "@unified-service/ui/lib/utils";
import { isTouch } from "@/lib/platform";
import { relayUrl } from "@/lib/relay";
import { openExternal } from "@/features/items/actions";

export const hueStyle = (tags: string[], i: number) =>
  ({ "--tag-h": assignHues(tags)[i] }) as React.CSSProperties;

// CardImage 已拆至 ./card-image（2026-10-31 行数守卫拆分；re-export 保持消费方 import 不动）
export { CardImage } from "./card-image";


/** 命令行轻量高亮（不引语法高亮库）：命令名黑粗、--flag/-f 天蓝、
 *  其余参数常规——黑白体系里代码块给一档克制的信号色（2026-09-28 用户
 *  反馈纯黑白三档「太淡，感觉没有高亮」），暗色模式换 sky-400。 */
function CmdTokens({ cmd }: { cmd: string }) {
  let first = true;
  return (
    <>
      {cmd.split(/(\s+)/).map((t, i) => {
        if (!t) return null;
        if (!t.trim()) return <span key={i}>{t}</span>; // 空白原样（wrap 断点）
        const flag = /^--?[\w][\w.-]*/.test(t);
        const cls = first
          ? "font-semibold text-foreground"
          : flag
            ? "font-medium text-sky-600 dark:text-sky-400"
            : "text-foreground/80";
        first = false;
        return (
          <span key={i} className={cls}>
            {t}
          </span>
        );
      })}
    </>
  );
}

/** 复制按钮（通用，2026-09-28 用户需求「所有复制按钮点击后打绿色的勾」）：
 *  Copy ⇄ 绿色 Check 就地反馈 1.2s 后还原；样式与图标尺寸由调用方给
 *  （卡片 meta 行 size-3.5 / 命令块 size-3）。outline-hidden：纯图标不画
 *  UA 聚焦圈（2026-10-13 用户需求「去掉图标的聚焦效果」）。
 *  长按变体（2026-10-22 用户需求：长按复制按钮 = 复制图文——文本 + 图片
 *  以 image/png 文件进剪贴板，微信等聊天工具粘贴时图片是文件可直接发出）。
 *  挂 onLongPress 才启用，同项目长按手势契约：500ms 触发、位移 >10px 取消
 *  （滚动让位）、触发过吞掉松手 click；触摸事件不冒泡（不触发卡片长按
 *  归类手势——长按复制按钮的唯一语义是复制）。 */
export function CopyButton({
  onCopy,
  onLongPress,
  label: suppliedLabel,
  title,
  iconClass = "size-3.5",
  className,
  text,
}: {
  onCopy: (withMods?: boolean) => void;
  onLongPress?: () => void;
  label?: string;
  title?: string;
  iconClass?: string;
  className?: string;
  /** 可见文本（2026-10-07 语音记录「复制全部」）：不传 = 纯图标（原行为）。 */
  text?: string;
}) {
  const { t } = useT();
  const label = suppliedLabel ?? t("common.copy");
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(undefined);
  // ── 长按（onLongPress 存在才激活；阈值/位移同卡片长按手势）──
  const lpTimer = useRef<number>(undefined);
  const lpFired = useRef(false);
  const lpXY = useRef<[number, number]>([0, 0]);
  const clearLp = () => window.clearTimeout(lpTimer.current);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      clearLp(); // 卸载兜底（长按中卡片被删/列表重排）
    },
    []
  );
  const lpTouchStart = (e: React.TouchEvent) => {
    if (!onLongPress) return;
    e.stopPropagation();
    lpFired.current = false;
    lpXY.current = [e.touches[0].clientX, e.touches[0].clientY];
    clearLp();
    lpTimer.current = window.setTimeout(() => {
      lpFired.current = true;
      try {
        navigator.vibrate?.(12); // 触觉确认（best-effort）
      } catch {}
      onLongPress();
      setCopied(true); // 就地绿勾反馈（同点击复制路径）
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1200);
    }, 500);
  };
  const lpTouchMove = (e: React.TouchEvent) => {
    if (!onLongPress || lpFired.current) return;
    const [sx, sy] = lpXY.current;
    if (Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > 10)
      clearLp();
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      onTouchStart={lpTouchStart}
      onTouchMove={lpTouchMove}
      onTouchEnd={clearLp}
      onTouchCancel={clearLp}
      // 触屏长按压掉系统菜单（Android 长按副作用）；仍冒泡——指针端右键
      // 继续走卡片根的条目右键菜单，与既有行为一致
      onContextMenu={onLongPress ? (e) => e.preventDefault() : undefined}
      onClick={(e) => {
        e.stopPropagation(); // 不让卡片 onClick（编辑/选择）接管
        if (lpFired.current) {
          lpFired.current = false; // 长按已处理——吞掉松手 click（手势契约）
          return;
        }
        onCopy(e.metaKey || e.ctrlKey); // 修饰键透传（⌘/Ctrl 点击 = 增强语义）
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), 1200);
      }}
      className={cn("outline-hidden flex items-center gap-1 whitespace-nowrap", className)}
    >
      {copied ? (
        <Check className={cn(iconClass, "shrink-0 text-emerald-600 dark:text-emerald-400")} />
      ) : (
        <Copy className={cn(iconClass, "shrink-0")} />
      )}
      {text && <span>{copied ? t("ui.copied") : text}</span>}
    </button>
  );
}

/** 卡片命令块（2026-09-28 用户需求）：body 首个行内 code span 单独成块、
 *  一键复制纯命令（反转义后，无反引号无反斜杠）。 */
export function CommandBlock({ cmd }: { cmd: string }) {
  const { t } = useT();
  const copy = () => {
    navigator.clipboard
      ?.writeText(cmd)
      .then(() => toast.success(t("ui.commandCopied")))
      .catch(() => toast.error(t("actions.copyFail")));
  };
  return (
    <div className="group/cmd flex items-start gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1.5 font-mono text-xs leading-relaxed">
      <Terminal className="mt-[3px] size-3 shrink-0 text-muted-foreground/70" />
      <code className="min-w-0 flex-1 break-all">
        <CmdTokens cmd={cmd} />
      </code>
      <CopyButton
        onCopy={copy}
        label={t("ui.copyCommand")}
        iconClass="size-3"
        className={cn(
          "-mt-0.5 -mr-1 shrink-0 rounded-md p-1 text-muted-foreground/60 transition-all hover:bg-background hover:text-foreground",
          isTouch ? "opacity-60" : "opacity-0 group-hover/cmd:opacity-100"
        )}
      />
    </div>
  );
}

/** 卡片 fence 预览（2026-09-29 用户定：代码块展示一小部分 + 轻量高亮，
 *  高亮交给 prismjs——动态 import（无代码条目的列表零加载）；不支持的语言
 *  纯文本。截前 8 行 + 底注「共 N 行」，点开编辑看全量。 */
export function FenceBlock({ lang, code }: { lang: string; code: string }) {
  const { t } = useT();
  const [html, setHtml] = useState<string | null>(null);
  const MAX_LINES = 3; // 2026-09-29 用户定：3 行足以
  const lines = code.split("\n");
  const shown = lines.slice(0, MAX_LINES).join("\n");
  useEffect(() => {
    let alive = true;
    void import("@/lib/fence-highlight")
      .then(({ highlight }) => highlight(shown, lang))
      .then((h) => {
        if (alive) setHtml(h);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [shown, lang]);
  return (
    <div className="group/fence relative overflow-hidden rounded-md border border-border bg-muted/50">
      {/* 复制全量代码（2026-09-29 用户需求——不只预览的 8 行）；触屏常显、
          指针端 hover 浮现（同命令块模式） */}
      <CopyButton
        className={cn(
          "absolute right-1 top-1 z-10 rounded-md bg-background/80 p-1 text-muted-foreground/70 backdrop-blur transition-all hover:bg-background hover:text-foreground",
          isTouch ? "opacity-60" : "opacity-0 group-hover/fence:opacity-100"
        )}
        iconClass="size-3"
        label={t("ui.copyCode")}
        onCopy={() => {
          void navigator.clipboard
            ?.writeText(code)
            .then(() => toast.success(t("ui.codeCopied")))
            .catch(() => toast.error(t("actions.copyFail")));
        }}
      />
      {/* 移动端不显示横向滚动条（2026-10-04 用户定）：代码直接折行展示
          （whitespace-pre-wrap + break-all——代码无「词」语义，任意断点无妨）；
          web/桌面保持横向滚动 */}
      <pre
        className={cn(
          "max-h-44 p-2 font-mono text-xs leading-relaxed",
          isTouch ? "whitespace-pre-wrap break-all" : "overflow-x-auto"
        )}
      >
        {html != null ? (
          <code dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code>{shown}</code>
        )}
      </pre>
      {lines.length > MAX_LINES && (
        <p className="border-t border-border bg-muted/30 px-2 py-1 text-[10px] text-muted-foreground">
          {t("ui.lines", { n: lines.length })}
        </p>
      )}
    </div>
  );
}

/** favicon 是深色单色的站点（暗色模式黑标在深卡上隐身——GitHub 的黑
 *  Octocat 实锤，用户点名暗色下用白色那种）：dark:invert 反转，亮色不动。
 *  遇到新站照此积累（同 KNOWN_LOGOS 口径，判定 = 该站 favicon 纯深色单色）。 */
const MONO_DARK_HOSTS = new Set(["github.com"]);

/** 站点 logo（2026-10-08 链接卡片）：探测流三级——①站点声明的真 logo
 *  （siteLogoUrl → /api/logo 解析首页 HTML 的 <link rel=icon>，登录墙站
 *  favicon.ico 302 也能拿到真身——火山控制台实锤，真身在 res.volccdn.com
 *  专属路径）；探测期间先渲染 favicon.ico 直连占位（多数站直接 200，探
 *  测回来同 URL 无感切换）；②域名首字母块（host 哈希色，同标签色环
 *  assignHues——黑白体系里 logo 是内容信号，允许一档彩色）。字母块
 *  在图片加载失败时显示，加载期间使用流光占位。以 host 为 key 隔离异步探测状态。 */
export function SiteLogo({
  url,
  host,
  className,
}: {
  url: string;
  host: string;
  className?: string;
}) {
  // 探测结果（null = 探测中/失败，走 favicon.ico）；shown = img 加载完成
  const [logo, setLogo] = useState<{ host: string; url: string }>();
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    let alive = true;
    siteLogoUrl(host)
      .then((u) => {
        if (alive) setLogo({ host, url: u });
      })
      .catch(() => {}); // 探测失败时沿用 favicon.ico
    return () => {
      alive = false;
    };
  }, [host]);
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {}
  const hue = assignHues([host])[0] ?? 220;
  const letter = host.replace(/^www\./, "").charAt(0).toUpperCase() || "?";
  const src = (logo?.host === host ? logo.url : null) ?? (origin ? relayUrl(`${origin}/favicon.ico`) : null);
  // 只匹配当前 src，旧站点加载状态不影响新图。
  const shown = !!src && loaded === src;
  const pending = !!src && !shown && failed !== src;
  const invertDark = MONO_DARK_HOSTS.has(host.replace(/^www\./, ""));
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/50",
        pending && "img-shimmer",
        className
      )}
    >
      <span
        className={cn(
          "flex size-full items-center justify-center text-sm font-semibold text-white transition-opacity",
          (shown || pending) && "opacity-0"
        )}
        style={{ backgroundColor: `hsl(${hue} 42% 40%)` }}
      >
        {letter}
      </span>
      {src && (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
          className={cn(
            "absolute inset-0 size-full object-contain p-[14%] transition-opacity motion-reduce:transition-none",
            invertDark && "dark:invert",
            shown ? "opacity-100" : "opacity-0"
          )}
        />
      )}
    </span>
  );
}

/** 链接卡片头（2026-10-08 用户需求「链接条目专门渲染 + 站点 logo」）：
 *  logo 与标题同排、链接行替代普通卡片的独立链接行——显示完整 URL（剥
 *  协议前缀，同普通链接行口径；长 URL truncate 兜底、title 悬停见全），
 *  点击语义同链接行（onUrlClick 分发：点复制 / ⌘修饰键跳转）。host 只喂
 *  SiteLogo。2026-10-27 collector_0cd19282：完整链接替代仅域名 + w-fit
 *  点击范围适应内容（不再撑满整行）。 */
export function LinkHead({
  title,
  url,
  host,
  onUrlClick,
}: {
  title: string;
  url: string;
  host: string;
  onUrlClick?: (url: string, mod?: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <SiteLogo url={url} host={host} className="size-10" />
      <div className="min-w-0 flex-1">
        <div className="collection-title line-clamp-2 text-base font-semibold">
          <TitleText line={title} />
        </div>
        <a
          href={url}
          title={url}
          data-link-own=""
          onClick={(e) => {
            // data-link-own：偏好语义自管（全局外链守卫见标记让位，
            // 2026-12-05 collector_f2e0de8e）。缺省不再裸原生导航，openExternal 兜底
            if (!onUrlClick) {
              e.preventDefault();
              openExternal(relayUrl(url));
              return;
            }
            e.preventDefault(); // 不让卡片 onClick（编辑/选择）接管
            e.stopPropagation();
            onUrlClick(url, e.metaKey || e.ctrlKey);
          }}
          className="mt-0.5 flex w-fit max-w-full items-center gap-1 text-xs text-primary hover:underline"
        >
          <span className="min-w-0 truncate">{url.replace(/^https?:\/\//, "")}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      </div>
    </div>
  );
}

/** 标题行文本：code span 渲染成键帽样式（`` `Shift + Enter` `` 这类快捷键
 *  2026-09-28 用户需求），其余纯文本；无 span 走纯字符串快路径。 */
export function TitleText({ line }: { line: string }) {
  const segs = titleSegments(line);
  if (segs.length <= 1) return line;
  return (
    <>
      {segs.map((s, i) =>
        "k" in s ? (
          <kbd
            key={i}
            className="mx-px rounded border border-border bg-muted px-1 py-px font-mono text-[0.82em] font-normal text-foreground/90"
          >
            {s.k}
          </kbd>
        ) : (
          <span key={i}>{s.t}</span>
        )
      )}
    </>
  );
}

/** 摘要占位键帽段（2026-11-10 collector_7fbb90e8「灰字里边的链接咋没了？
 *  可以用链接占位嘛」）：cleanInline 剥链接留 [链接] 占位——渲染成小键帽
 *  （TitleText 键帽同款样式），与标题层占位（`` `[链接]` `` code span 键帽）、
 *  链接行前缀键帽三处同款呼应。纯文本出口（cardExcerpt → notice/高度估算
 *  等）仍是字面 [链接] 字样，不受渲染层影响。无占位走纯字符串快路径。 */
function ExcerptSpan({ text }: { text: string }) {
  if (!text.includes(LINK_PLACEHOLDER)) return <>{text}</>;
  return (
    <>
      {text.split(LINK_PLACEHOLDER).map((s, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <kbd className="mx-px rounded border border-border bg-muted px-1 py-px font-mono text-[0.82em] font-normal text-foreground/90">
              {LINK_PLACEHOLDER}
            </kbd>
          )}
          {s}
        </Fragment>
      ))}
    </>
  );
}

/** 卡片摘要（2026-10-27 collector_b51030ed「右箭头的引用在摘要那边要渲染成
 *  对应的样式，不要显示成原始符号」）：普通片段照旧纯文本；来自 markdown
 *  引用行（`> …`）的片段套引用样式——左竖线 + 弱化色（与编辑器 blockquote
 *  同款），`>` 前缀已在 cardExcerptParts 里剥掉。无引用片段且无占位时拼回
 *  原纯文本（零视觉变化快路径；占位键帽 2026-11-10 起也走分段路径）。 */
export function ExcerptText({ parts }: { parts: ExcerptPart[] }) {
  if (!parts.some((p) => p.quote || p.text.includes(LINK_PLACEHOLDER)))
    return <>{parts.map((p) => p.text).join(" ")}</>;
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 ? " " : ""}
          {p.quote ? (
            <span className="border-l-2 border-border pl-1.5 text-muted-foreground/80">
              <ExcerptSpan text={p.text} />
            </span>
          ) : (
            <ExcerptSpan text={p.text} />
          )}
        </Fragment>
      ))}
    </>
  );
}
