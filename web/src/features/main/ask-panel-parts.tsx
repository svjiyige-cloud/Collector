import { BrandLogo } from "@/components/brand-logo";
// ─── Q&A 面板展示子组件群（2026-10-24 从 ask-panel.tsx 拆出——行数守卫；
//    与 ask-panel 同一 lazy chunk（被其静态 import），分包不变）───
import { useEffect, isValidElement, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Brain, Check, ChevronDown, Globe, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import type { AskRound } from "@/lib/ask";
import { openExternal } from "@/features/items/actions";
import { isOpenableHref } from "@/lib/notice-attach";
import { isTouch } from "@/lib/platform";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@unified-service/ui/components/dropdown-menu";

const fmtDur = (ms?: number) => (ms ? `${(ms / 1000).toFixed(1)}s` : "");

/** 阅读位置记忆（2026-10-31 collector_0dcd4bea 用户需求「AI 解答弹窗打开
 *  的时候，定位到之前的位置；没有就定位到最底部」）：itemId → 上次关闭时
 *  的 scrollTop，会话级（模块 Map，重开 app 自然复位——跨会话记位置会拿
 *  昨天的落点突袭今天的打开）。FIFO 上限防长会话无限增长。 */
const askScrollMemo = new Map<string, number>();
const ASK_SCROLL_MEMO_CAP = 100;
const memoAskScroll = (id: string, top: number) => {
  askScrollMemo.delete(id);
  askScrollMemo.set(id, top);
  if (askScrollMemo.size > ASK_SCROLL_MEMO_CAP) {
    const oldest = askScrollMemo.keys().next().value;
    if (oldest != null) askScrollMemo.delete(oldest);
  }
};
const getAskScroll = (id: string) => askScrollMemo.get(id);

/** 模型短名（z-ai/glm-5.3-flash → glm-5.3-flash；缺省回落调用方给的兜底文案）。 */
const shortModel = (m?: string, fallback = "") => {
  const s = m?.split("/").pop()?.trim();
  return s || fallback;
};

/** 代码块高亮（2026-10-20 用户反馈「疑问解答那边的代码块没有高亮」）：
 *  react-markdown 默认裸 <pre><code> 无配色——pre 覆盖接管，走卡片
 *  FenceBlock 同款 prismjs 链路（动态 import fence-highlight；ask-panel
 *  本就是 lazy chunk，prism 不进主包；token 配色是全局 pre code .token.*
 *  自动生效，与卡片观感一致）。不支持的语言/无标注 = 纯文本原样。 */
function AskCodeBlock({ children }: { children?: ReactNode }) {
  const codeEl = isValidElement<{ className?: string; children?: ReactNode }>(children)
    ? children
    : null;
  const lang = /language-([\w-]+)/.exec(codeEl?.props.className ?? "")?.[1] ?? "";
  const text = extractText(codeEl?.props.children);
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setHtml(null); // text/lang 变了先回纯文本，高亮回来再换
    if (!text) return;
    void import("@/lib/fence-highlight")
      .then(({ highlight }) => highlight(text, lang))
      .then((h) => {
        if (alive && h) setHtml(h);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [text, lang]);
  return (
    <pre>
      {html != null ? (
        <code dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <code>{text}</code>
      )}
    </pre>
  );
}

const extractText = (n: ReactNode): string =>
  typeof n === "string"
    ? n
    : Array.isArray(n)
      ? n.map(extractText).join("")
      : typeof n === "number"
        ? String(n)
        : "";

/** AI 回答的 markdown 渲染（轻样式——无 typography 插件，手写覆盖）。 */
function AnswerBody({ text }: { text: string }) {
  const { t } = useT();
  // 链接点击拦截（2026-10-24 collector_0bf56ab3 用户实锤「AI 解答块内的
  // 链接点击黑屏」）：markdown 默认 <a href> 导航——Android WebView 内直接
  // 导航离开 app（黑屏/无路可回），走 openExternal（恒系统默认浏览器），
  // 主 WebView 永不导航
  return (
    <div className="ask-md text-sm leading-relaxed">
      <ReactMarkdown
        // 删除线只认双波浪（2026-11-10 collector_07791368，与 vendor/ui
        // Markdown 组件同修）：remark-gfm 默认 singleTilde=true 会把
        // `10:41~10:43 …（10:37~13:29）` 单波浪时间区间间的整段误划删除线
        remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
        components={{
          pre: AskCodeBlock,
          a: ({ href, children }) => (
            <a
              href={href ?? undefined}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                // 全局外链守卫已在捕获层接管（lib/ext-link-guard.ts，
                // 2026-12-05 collector_f2e0de8e）——见 defaultPrevented 即让位
                if (e.defaultPrevented) return;
                if (!href) return;
                e.preventDefault();
                // 相对路径 / hash 路由（模型偶发写出的站内相对链接）交给系统
                // opener 只会报错——给可读提示（md 链接面统一口径，
                // 2026-12-24 collector_7dbeeac2）
                if (!isOpenableHref(href)) {
                  toast.info(t("main.attach.unopenableHint"));
                  return;
                }
                openExternal(href);
              }}
            >
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** 思考过程块（2026-10-07 用户定案「展示思考过程，思考完默认折叠」）：
 *  live（思考流式中）自动展开实时滚动，正文首字到达即自动收起；历史轮
 *  默认折叠、点击展开。 */
function ThinkBlock({ text, live }: { text: string; live?: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(!!live);
  useEffect(() => {
    if (!live) setOpen(false); // 思考完 → 折叠
  }, [live]);
  // 块内流式跟随（2026-10-24 collector_af110138 用户实锤「思考过程应该跟随
  // 生成自动滚动」）：块体是 max-h 限高内滚容器，外层列表的跟随滚不进来
  // ——live 态文本增长自动滚到块底看最新内容；用户上滚暂停、回底恢复
  //（同外层 followRef 的轻量版，阈值收窄到块内 176px 的小视口）
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const innerFollow = useRef(true);
  useEffect(() => {
    const el = bodyRef.current;
    if (el && live && open && innerFollow.current) el.scrollTop = el.scrollHeight;
  }, [text, live, open]);
  if (!text.trim()) return null;
  return (
    <div className="mb-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <Brain className={cn("size-3", live && "animate-pulse text-primary")} />
        {live ? t("ed.ask.thinkingLive") : t("ed.ask.thinkProcess")}
        <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <p
          ref={bodyRef}
          onScroll={() => {
            const el = bodyRef.current;
            if (el) innerFollow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          className="mt-1 max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/60 px-2 py-1.5 text-xs leading-4 text-muted-foreground"
        >
          {text}
        </p>
      )}
    </div>
  );
}

/** 单轮回答块（历史轮）：思考折叠条 + markdown 正文 + meta（具体模型名）。 */
function RoundAnswer({ r }: { r: AskRound }) {
  const { t } = useT();
  return (
    <div className="rounded-lg border border-primary/15 bg-primary/[0.04] p-2.5">
      <div className="mb-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <BrandLogo id={r.model} className="size-3 shrink-0" />
        <span>{shortModel(r.model, t("ed.ask.answerLabel"))}</span>
        {r.ms ? <span>· {fmtDur(r.ms)}</span> : null}
        {/* 联网轮标记（2026-10-24 collector_a2bf4401）：该轮带搜索结果 */}
        {r.search ? (
          <span className="inline-flex items-center gap-0.5">
            · <Globe className="size-3" /> {t("ed.ask.search")}
          </span>
        ) : null}
      </div>
      {r.think ? <ThinkBlock text={r.think} /> : null}
      <AnswerBody text={r.a} />
    </div>
  );
}

/** 追问问题行（「问」反色徽标 + 文本）——历史轮与飞行中追问共用同一渲染
 *  （2026-10-24 collector_2eda4986：追问发送即显示，不等写回 rounds）。 */
function RoundQ({ q }: { q: string }) {
  const { t } = useT();
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0 rounded bg-foreground px-1.5 text-[10px] font-medium leading-4 text-background">
        {t("ed.ask.questionBadge")}
      </span>
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
        {q}
      </p>
    </div>
  );
}

/** 历史单轮渲染（2026-10-27 从 ask-panel.tsx 拆出——行数守卫）：问题行 +
 *  回答块 + 悬浮动作按钮（联网重新生成 / 删除本轮）。首轮问题 = 原文全量
 *  （顶部原文块已展示）不重复渲染，只显示追问轮的提问。 */
function RoundItem({
  r,
  first,
  onRegenerate,
  onRemove,
}: {
  r: AskRound;
  /** 首轮（i===0）：跳过问题行渲染。 */
  first: boolean;
  onRegenerate: () => void;
  onRemove: () => void;
}) {
  const { t } = useT();
  return (
    <div className="group/round relative space-y-1.5">
      {!first && <RoundQ q={r.q} />}
      <RoundAnswer r={r} />
      {/* 联网重新生成本轮（2026-10-27 collector_277dfb0a「此前忘记
          勾选联网」补救）：只在该轮未联网时出现（联网轮无需重跑），
          显隐配方同删除按钮 */}
      {!r.search && (
        <button
          type="button"
          aria-label={t("ed.ask.regenSearch")}
          title={t("ed.ask.regenSearch")}
          onClick={onRegenerate}
          className={cn(
            "absolute top-1.5 right-8 rounded-md p-1 text-muted-foreground/50 transition-opacity hover:bg-muted hover:text-foreground",
            isTouch ? "opacity-70" : "opacity-0 group-hover/round:opacity-100"
          )}
        >
          <RefreshCw className="size-3.5" />
        </button>
      )}
      {/* 删除本轮（2026-10-24 collector_7b2ede0f「支持删除某次追问
          及其回答」）：hover 浮现（触屏常显半透明）——同卡片操作
          按钮的显隐配方。与模型名 meta 行对齐（同日 collector_f0db0c41
          「叉号应该和模型名称行对齐，现在太上边去了」）：top-1.5 =
          RoundAnswer 卡片 p-2.5 内 meta 行的视觉中线 */}
      <button
        type="button"
        aria-label={t("ed.ask.deleteRound")}
        title={t("ed.ask.deleteRound")}
        onClick={onRemove}
        className={cn(
          "absolute top-1.5 right-1 rounded-md p-1 text-muted-foreground/50 transition-opacity hover:bg-muted hover:text-foreground",
          isTouch ? "opacity-70" : "opacity-0 group-hover/round:opacity-100"
        )}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}


/** 模型选择下拉（2026-10-07 用户多轮定稿：模型选具体 id、带官方 logo，
 *  首项 = 默认模型）。从 ask-panel.tsx 拆出（行数守卫，2026-10-31
 *  collector_0dcd4bea 跟进）。 */
function AskModelPicker({
  model,
  modelList,
  onPick,
}: {
  model: string;
  modelList: Array<{ id: string; label: string }>;
  onPick: (m: string) => void;
}) {
  const { t } = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={t("ed.ask.modelTitle")}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card/80 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <BrandLogo id={model || modelList[0]?.id} />
            <span className="max-w-28 truncate">
              {model
                ? modelList.find((m) => m.id === model)?.label ??
                  shortModel(model, t("ed.ask.answerLabel"))
                : t("ed.ask.defaultModel")}
            </span>
            <ChevronDown className="size-3 opacity-60" />
          </button>
        }
      />
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuItem onClick={() => onPick("")} className="py-2.5">
          <BrandLogo id={modelList[0]?.id} className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("ed.ask.defaultModel")}</span>
          {!model && <Check className="size-3.5 shrink-0 text-primary" />}
        </DropdownMenuItem>
        {modelList.map((m) => (
          <DropdownMenuItem key={m.id} onClick={() => onPick(m.id)} className="py-2.5">
            <BrandLogo id={m.id} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{m.label}</span>
            {model === m.id && <Check className="size-3.5 shrink-0 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { fmtDur, shortModel, BrandLogo, AnswerBody, ThinkBlock, RoundAnswer, RoundQ, RoundItem, memoAskScroll, getAskScroll, AskModelPicker };
