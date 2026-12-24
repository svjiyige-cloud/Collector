// ─── 疑问条目 Q&A 面板（2026-10-06 用户需求「呈现样式专门定制」）───
// 「疑问」分类条目点开不再进编辑器，而是这份 Q&A 视图：原文 + AI 解答
// 轮次（markdown 渲染）+ 追问（带上下文、流式输出）+ 标记解决 / 编辑内容。
// 数据走 live（Main 传最新 item），写回经 db.transact 自然刷新。
// 2026-10-07 二轮定案：思考过程（reasoning）流式展开显示、完成后默认折叠
// 可点开；首轮问题即原文不重复渲染；回答容器满宽（移动端不浪费横向空间）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Globe, Send, Sparkles, Square } from "lucide-react";
import { toast } from "sonner";
import type { Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import {
  askAIStream,
  askOptsMeta,
  askSearchOf,
  readAsk,
  type AskRound,
  type AskStreamState,
} from "@/lib/ask";
import { resolveItem } from "@/features/items/actions";
import { cardTitle } from "@/lib/cards";
import { displayItemId } from "@/lib/item-id";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { LEARN_MODELS, fetchLearnModels } from "@/lib/learn-models";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { cn } from "@unified-service/ui/lib/utils";
import { CopyButton } from "@/components/card-blocks";
import { useT } from "@/i18n";

import { shortModel, AnswerBody, ThinkBlock, RoundQ, RoundItem, memoAskScroll, getAskScroll, AskModelPicker } from "@/features/main/ask-panel-parts";

export function AskPanel({
  item,
  onClose,
}: {
  item: Item;
  onClose: () => void;
}) {
  const { t } = useT();
  const ask = readAsk(item);
  const [question, setQuestion] = useState("");
  /** 追问飞行中。 */
  const [pending, setPending] = useState(false);
  /** 飞行中的追问问题文本（2026-10-24 collector_2eda4986 用户反馈「追问的
   *  问题为什么一开始不显示？要解答完毕后才显示」）：发送即渲染进轮次
   *  列表，不等流式完成写回 rounds 才出现；失败还原输入框时一并清掉。 */
  const [sentQ, setSentQ] = useState("");
  /** 流式累计（null = 无飞行中的流；think/content 见 lib/ask）。 */
  const [stream, setStream] = useState<AskStreamState | null>(null);
  const [retrying, setRetrying] = useState(false);
  /** 追问模型（2026-10-07 用户需求「追问时能选其他模型（具体 id）」）：
   *  本机记忆上次选择（localStorage），空 = 服务端默认。列表 = 每周动态
   *  更新的 glm/deepseek 候选（与学习模型同源白名单）。 */
  const [model, setModel] = useState(() => {
    try {
      return localStorage.getItem("collector:askModel") ?? "";
    } catch {
      return "";
    }
  });
  const [modelList, setModelList] = useState<Array<{ id: string; label: string }>>(() =>
    LEARN_MODELS.map((m) => ({ id: m[0], label: m[1] }))
  );
  useEffect(() => {
    void fetchLearnModels()
      .then((list) => setModelList(list.map((m) => ({ id: m[0], label: m[1] }))))
      .catch(() => {});
  }, []);
  const pickModel = (m: string) => {
    setModel(m);
    try {
      if (m) localStorage.setItem("collector:askModel", m);
      else localStorage.removeItem("collector:askModel");
    } catch {}
  };
  /** 联网搜索开关（2026-10-24 collector_a2bf4401「AI 解答要能搜索」）：开启
   *  时 worker 先调 DeepSeek Search API 拿搜索结果注入 system（回答带参考
   *  链接、时效性问题能答）；失败静默降级为普通回答。默认取条目留档
   *  （2026-10-27 collector_05fa4c36 用户定案「疑问不要默认联网处理，除非
   *  我在分类的时候指定」，推翻 2026-10-26 d8QfsX7h 的默认联网）：分类时
   *  选的 metadata.askOpts 决定初值，缺省不联网；面板里改 = 写回留档，
   *  后续追问轮次同口径（不再跨条目记忆——每个条目按自己的分类选择来）。 */
  const [searchOn, setSearchOn] = useState(() => askSearchOf(item));
  const toggleSearch = () => {
    const next = !searchOn;
    setSearchOn(next);
    db.transact(
      db.tx.items[item.id].update({
        metadata: {
          ...((item.metadata as Record<string, unknown> | undefined) ?? {}),
          ...askOptsMeta(next),
        },
      })
    );
  };
  /** 内容变化/流式增量滚到底部（追问后看新回答）。 */
  const bottomRef = useRef<HTMLDivElement>(null);
  /** Q&A 滚动容器 + 流式跟随开关（2026-10-24 collector_2eda4986 用户反馈
   *  「生成时想往上看之前的内容，不应该一直把我往下拉」）：用户上滚距底
   *  超阈值即暂停自动跟随、滚回底部自动恢复——聊天列表标准模式；只动 ref
   *  不触发重渲（流式高频帧）。新追问/重试发送时重置为跟随。 */
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const onRoundsScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    // 记忆阅读位置（collector_0dcd4bea）：滚到哪记到哪（用户滚动与程序
    // 定位都会经过这里），关闭即留存、下次打开恢复
    memoAskScroll(item.id, el.scrollTop);
  };
  /** 打开时定位（collector_0dcd4bea）：面板每次打开都是全新挂载（asking
   *  state 条件渲染），恢复上次位置 / 无记忆滚底部。layout 阶段执行——
   *  正文是同步 ReactMarkdown（ask-panel 本身即 lazy chunk，无二次 suspense），
   *  首帧布局已定，且早于 roundsKey 的 useEffect，followRef 先按落点重算、
   *  流式跟随不抢跑（恢复到中部 = 不跟随；落底部 = 保持跟随）。轮次被删
   *  导致内容变短时夹到新上限。 */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = getAskScroll(item.id);
    const max = el.scrollHeight - el.clientHeight;
    if (saved != null && max > 0) el.scrollTop = Math.min(saved, max);
    else bottomRef.current?.scrollIntoView({ block: "end" });
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);
  /** 打开时的初始聚焦目标（标题容器——见 DialogContent 注释）。 */
  const headerFocusRef = useRef<HTMLDivElement>(null);
  const roundsKey = `${ask ? ask.rounds.length : 0}|${stream?.think.length ?? -1}|${stream?.content.length ?? -1}`;
  useEffect(() => {
    if (followRef.current) bottomRef.current?.scrollIntoView({ block: "end" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundsKey]);
  /** 追问输入框高度自适应内容（2026-10-24 collector_2217c728 用户需求
   *  「高度要适应内容」）：cat-desc-banner 同款 auto→scrollHeight 模式；
   *  max-h-28 封顶后内滚，清空/发送自然还原单行。 */
  const taRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }, [question]);

  /** 写回一轮（spread 保留 metadata 其他键；写回前重读防他端并发）。 */
  const appendRound = (round: AskRound) => {
    const still = readAsk(item);
    db.transact(
      db.tx.items[item.id].update({
        metadata: {
          ...(item.metadata as Record<string, unknown> | undefined),
          ask: { rounds: [...(still?.rounds ?? ask?.rounds ?? []), round] },
        },
      })
    );
  };

  /** 中途停止（2026-10-24 collector_7b2ede0f「就算发出去了，也要支持中途
   *  停止」）：追问/重试流式共用一个 AbortController——abort 后 askAIStream
   *  返回已生成部分（不抛），照常写回一轮（内容太早为空则还原输入框）。 */
  const abortRef = useRef<AbortController | null>(null);

  /** 删除某轮对话（2026-10-24 collector_7b2ede0f「支持删除某次追问及其回答」）：
   *  读-改-写整 metadata（appendRound 同款防并发）；rounds 删空时**保留空
   *  rounds 骨架**（2026-10-24 collector_e61991f7 用户实锤「删完过了一会儿
   *  又自动生成了」：整键清掉会让条目回到「疑问分类 + 无档案」，watcher
   *  sweep 候选再次命中重新问询——readAsk 只认数组即有档案，空骨架既让
   *  sweep 跳过、面板照常回「还没有 AI 解答」空态、追问 append 读-改-写
   *  从空数组续接无竞态；「彻底清除问询记录」语义仍走移回收集箱的
   *  confirmClearAsk）。 */
  const removeRound = (idx: number) => {
    const still = readAsk(item);
    const rounds = (still?.rounds ?? ask?.rounds ?? []).filter((_, i) => i !== idx);
    const meta = { ...(item.metadata as Record<string, unknown> | undefined) };
    meta.ask = { rounds };
    db.transact(db.tx.items[item.id].update({ metadata: meta }));
  };

  /** 追问（带全部历史轮次上下文，流式渲染）→ rounds 追加写回。 */
  const send = async () => {
    const q = question.trim();
    if (!q || pending || retrying) return;
    setQuestion("");
    setPending(true);
    setSentQ(q); // 问题行立即渲染（不等流式完成写回）
    followRef.current = true; // 新追问 = 要看新回答，恢复底部跟随
    setStream({ think: "", content: "" });
    const t0 = performance.now();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const st = await askAIStream(q, ask?.rounds ?? [], setStream, model || undefined, ac.signal, searchOn);
      if (st.aborted && !st.content.trim()) {
        // 停得太早（一个字没出）：这轮不留档，问题还原输入框
        setQuestion(q);
        toast(t("ed.ask.stopped"));
      } else {
        if (st.aborted) toast(t("ed.ask.stoppedPartial"));
        appendRound({
          q,
          a: st.content,
          at: Date.now(),
          ms: Math.round(performance.now() - t0),
          ...(model ? { model } : {}),
          ...(st.think ? { think: st.think } : {}),
          ...(searchOn ? { search: true } : {}),
        });
      }
    } catch (e) {
      setQuestion(q); // 还原输入
      toast.error(t("ed.ask.followUpFailed", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setPending(false);
      setStream(null);
      setSentQ("");
      abortRef.current = null;
    }
  };

  /** 首答失败/未触发时手动重试（流式——用户就在面板前看着）。停止与追问
   *  共用 abortRef（2026-10-24 collector_7b2ede0f）。 */
  const retryFirst = async () => {
    if (pending || retrying) return;
    setRetrying(true);
    followRef.current = true; // 重试 = 要看新回答，恢复底部跟随
    setStream({ think: "", content: "" });
    const t0 = performance.now();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const fullQ = `${item.title ? item.title + "\n\n" : ""}${item.body ?? ""}`.trim();
      const st = await askAIStream(fullQ.slice(0, 4000), [], setStream, undefined, ac.signal, searchOn);
      if (st.aborted && !st.content.trim()) {
        toast(t("ed.ask.stopped"));
        return;
      }
      db.transact(
        db.tx.items[item.id].update({
          metadata: {
            ...(item.metadata as Record<string, unknown> | undefined),
            ask: {
              rounds: [
                {
                  q: fullQ,
                  a: st.content,
                  at: Date.now(),
                  ms: Math.round(performance.now() - t0),
                  ...(st.think ? { think: st.think } : {}),
                  ...(searchOn ? { search: true } : {}),
                },
              ],
            },
          },
        })
      );
    } catch (e) {
      toast.error(t("ed.ask.answerFailed", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setRetrying(false);
      setStream(null);
      abortRef.current = null;
    }
  };

  /** 联网重新生成某轮（2026-10-27 collector_277dfb0a「此前忘记勾选联网的
   *  话，要支持联网重新生成回答」）：该轮问题强制带联网重跑，**原位替换**
   *  该轮、后续追问轮保留（重生成不是追加——上下文里同题两答会互相污染）。
   *  首轮 q = 原文全量（retryFirst 同口径），追问轮 q = 该轮提问；上下文只
   *  带该轮之前的历史。成功后留档置联网 + 开关同步（面板里改联网态 = 写回
   *  留档，toggleSearch 既有口径——补救过的条目后续追问自然同口径）。 */
  const regenerateRound = async (idx: number) => {
    if (pending || retrying) return;
    const rounds = ask?.rounds ?? [];
    const r = rounds[idx];
    if (!r) return;
    setRetrying(true);
    followRef.current = true;
    setStream({ think: "", content: "" });
    const t0 = performance.now();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const q = idx === 0 ? `${item.title ? item.title + "\n\n" : ""}${item.body ?? ""}`.trim() : r.q;
      const st = await askAIStream(q.slice(0, 4000), rounds.slice(0, idx), setStream, model || undefined, ac.signal, true);
      if (st.aborted && !st.content.trim()) {
        toast(t("ed.ask.stopped"));
        return;
      }
      if (st.aborted) toast(t("ed.ask.stoppedPartial"));
      // 写前重读防他端并发（appendRound 同款）；生成期间该轮被删（idx 越界）
      // 则落到尾部——内容不丢，用户自己排序
      const latest = readAsk(item)?.rounds ?? rounds;
      const next = [...latest];
      const fresh: AskRound = {
        q,
        a: st.content,
        at: Date.now(),
        ms: Math.round(performance.now() - t0),
        ...(model ? { model } : {}),
        ...(st.think ? { think: st.think } : {}),
        search: true,
      };
      if (idx < next.length) next[idx] = fresh;
      else next.push(fresh);
      db.transact(
        db.tx.items[item.id].update({
          metadata: {
            ...(item.metadata as Record<string, unknown> | undefined),
            ask: { rounds: next },
            ...askOptsMeta(true),
          },
        })
      );
      setSearchOn(true);
    } catch (e) {
      toast.error(t("ed.ask.answerFailed", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setRetrying(false);
      setStream(null);
      abortRef.current = null;
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* 打开不聚焦追问输入框（2026-10-07 用户定案：主要看原始问题的回答，
          追问低频）——Base UI 默认初始聚焦会落到输入框，移动端即拉软键盘。
          initialFocus 指向标题容器（tabIndex=-1 不画环不拉 IME）接管焦点 */}
      <DialogContent
        initialFocus={headerFocusRef}
        className="ask-panel flex max-h-[calc(100svh-5rem)] flex-col gap-3 overflow-hidden p-4 sm:max-w-lg"
      >
        <DialogHeader ref={headerFocusRef} tabIndex={-1} className="shrink-0 outline-hidden">
          <DialogTitle className="flex items-center gap-1.5 pr-6">
            <Sparkles className="size-4 shrink-0 text-primary" />
            <span className="truncate">{cardTitle(item) || t("ed.ask.titleFallback")}</span>
            {item.resolved && (
              <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-1.5 text-[10px] leading-4 text-primary">
                {t("ed.ask.resolved")}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {/* Q&A 滚动区：原文 → 轮次（回答块满宽——移动端不浪费横向空间）。
            onScroll 驱动流式跟随的暂停/恢复（见 followRef 注释） */}
        <div
          ref={scrollRef}
          onScroll={onRoundsScroll}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5"
        >
          <div className="rounded-lg border border-border/60 bg-muted/40 p-2.5">
            {/* label 行右侧条目 id（2026-11-25 collector_37f919a1「给 AI 疑问
                解答也整一个 id，方便 copy 引用」）：meta 气泡 ID 行同款——展示
                去前缀短 id（displayItemId）、复制写完整 id，引用「collector_xxx
                这条」直达；卡片 meta ⓘ 里要翻浮窗才见，这里常驻一眼可 copy */}
            <div className="mb-1 flex items-center justify-between gap-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("ed.ask.original")}
              </p>
              {/* id 与复制钮间距 gap-1（2026-11-30 collector_e75f161d「靠 id
                  太近了些」）——meta 气泡 ID 行同款（此前写的 0.5 与它不齐） */}
              <span className="flex min-w-0 items-center gap-1 font-mono text-[10px] text-muted-foreground/70">
                <span className="truncate">{displayItemId(item.id)}</span>
                <CopyButton
                  onCopy={() => {
                    navigator.clipboard
                      ?.writeText(item.id)
                      .then(() => toast.success(t("meta.idCopied")))
                      .catch(() => toast.error(t("actions.copyFail")));
                  }}
                  label={t("meta.copyId")}
                  iconClass="size-3"
                  className="shrink-0 text-muted-foreground/60 transition-colors hover:text-foreground"
                />
              </span>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90">
              {item.body || t("ed.ask.noContent")}
            </p>
          </div>

          {/* 空态按 rounds 长度判（2026-10-24 collector_e61991f7：删空保留
              {rounds: []} 骨架防 sweep 重问——对象恒 truthy，空骨架要照常
              显示「还没有 AI 解答」+ 立即问询） */}
          {ask && ask.rounds.length > 0 ? (
            ask.rounds.map((r, i) => (
              <RoundItem
                key={i}
                r={r}
                first={i === 0}
                onRegenerate={() => void regenerateRound(i)}
                onRemove={() => removeRound(i)}
              />
            ))
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              {retrying || stream ? (
                <p className="text-sm text-muted-foreground">{t("ed.ask.answering")}</p>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">{t("ed.ask.empty")}</p>
                  <Button variant="outline" size="sm" onClick={() => void retryFirst()}>
                    {t("ed.ask.askNow")}
                  </Button>
                </>
              )}
            </div>
          )}

          {/* 流式回答（追问/重试飞行中）：追问问题发送即显示（2026-10-24
              collector_2eda4986）+ 思考过程实时展开 → 正文逐字 + 光标 */}
          {stream && (
            <div className="space-y-1.5">
              {sentQ && <RoundQ q={sentQ} />}
              <div className="rounded-lg border border-primary/15 bg-primary/[0.04] p-2.5">
                <div className="mb-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <Sparkles className="size-3 animate-pulse text-primary" />
                  {stream.content
                    ? shortModel(model || undefined, t("ed.ask.answerLabel"))
                    : stream.think
                      ? t("ed.ask.thinking")
                      : t("ed.ask.connecting")}
                </div>
                <ThinkBlock text={stream.think} live={!stream.content} />
                {stream.content ? (
                  <>
                    <AnswerBody text={stream.content} />
                    <span className="ask-caret" />
                  </>
                ) : (
                  !stream.think && <p className="text-sm text-muted-foreground">{t("ed.ask.generating")}</p>
                )}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* 追问输入 + 动作行（固定底部；2026-10-24 collector_2217c728 用户
            定案去上方分隔线——内容区与输入区靠 DialogContent 的 gap 分隔） */}
        <div className="shrink-0 space-y-2">
          <div className="flex items-end gap-2">
            <textarea
              ref={taRef}
              {...NO_IME_SUGGEST}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                // Enter 换行、⌘/Ctrl+Enter 发送（2026-10-24 collector_7b2ede0f
                // 用户实锤「不要一点换行就直接发出去了」——原 Enter 即发送把
                // 换行键吞了；移动端软键盘换行键同理不再误发，发送走 ⌘Enter
                // 或右侧按钮）；输入法组合（中文选词）不触发发送——判定收敛
                // lib/primary-submit 单点（2026-11-07 collector_4bb3cc56）
                if (isPrimarySubmit(e)) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              placeholder={t("ed.ask.followUpPlaceholder")}
              className="max-h-28 min-h-9 flex-1 resize-none overflow-y-auto rounded-lg border border-border bg-card/80 px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground/70 focus:ring-1 focus:ring-ring"
            />
            {/* 流式进行中变「停止」（2026-10-24 collector_7b2ede0f）——
                abort 已生成部分保留为一轮；无内容则还原输入 */}
            {(pending || retrying) && stream ? (
              <Button
                size="icon"
                className="size-9 shrink-0"
                onClick={() => abortRef.current?.abort()}
                aria-label={t("ed.ask.stopAria")}
              >
                <Square className="size-3.5" />
              </Button>
            ) : (
              <Button
                size="icon"
                className="size-9 shrink-0"
                disabled={!question.trim() || pending || retrying}
                onClick={() => void send()}
                aria-label={t("ed.ask.sendAria")}
              >
                <Send className="size-4" />
              </Button>
            )}
          </div>
          {/* 动作行：模型下拉（官方 logo + 全局同款菜单，实现拆至 parts 的
              AskModelPicker）+ 标记解决。2026-10-07 用户多轮定稿：去编辑
              按钮、模型选具体 id、带官方 logo */}
          <div className="flex items-center justify-center gap-2">
            <AskModelPicker model={model} modelList={modelList} onPick={pickModel} />
            {/* 联网搜索开关（2026-10-24 collector_a2bf4401）：开启 = 每次
                问询先搜网（DeepSeek Search，回答带参考链接）。选中态实底
                反白（2026-10-24 collector_05e80d8a 用户实锤「选中和不选中
                没太大区别」——描边点亮不够，实心一眼可辨） */}
            <button
              type="button"
              title={searchOn ? t("ed.ask.searchOn") : t("ed.ask.searchOff")}
              aria-pressed={searchOn}
              // 触屏防收软键盘（2026-11-01 collector_7d8e70bb「点联网按钮
              // 不该隐藏软键盘」）：pointerdown 阻止默认焦点转移——Android
              // WebView 点按钮会让聚焦中的追问输入框 blur、IME 收起；阻止
              // 后 click 照常触发、焦点留在输入框（QuickSheetHeader 分类
              // chip 2026-10-07 同款配方，比事后 focus() 可靠）
              onPointerDown={(e) => e.preventDefault()}
              onClick={toggleSearch}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
                searchOn
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card/80 text-muted-foreground hover:text-foreground"
              )}
            >
              <Globe className={cn("size-3.5", searchOn && "animate-pulse")} />
              {t("ed.ask.search")}
            </button>
            <Button
              size="sm"
              className={cn("h-8", item.resolved && "opacity-70")}
              onClick={() => {
                if (item.resolved)
                  db.transact(db.tx.items[item.id].update({ resolved: false, resolvedAt: null }));
                else {
                  resolveItem(item);
                  onClose();
                }
              }}
            >
              <Check className="size-3.5" />
              {item.resolved ? t("ed.ask.reopen") : t("ed.ask.resolve")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
