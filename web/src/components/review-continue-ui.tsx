// ─── 待阅「指定下一步继续」UI 三件套（2026-10-31 collector_10999e7a 用户
//     需求「待阅那边的 AI 备注弹窗，也要允许指定下一步行动，然后继续」；
//     同日从 ai-note-block.tsx 拆出——该文件被本功能撑过 550 行守卫）───
// 与历史「暂停继续」形态不同：待阅条目已
//     resolve、归属键全清、没有会话在盯——「继续」必须**主动派发**（assignRouteProject
// 同款 gw 通道直派 cchive 会话），同时重开 + 归属原项目 + 指示写 resumeNote
//（MCP 拉新点名的既有键，两路兜底）。目标项目推断单点在 lib/review-continue
//（router.project → tags 唯一合法名）；推断不出 = 不出「继续」区（错项目
// 派发比不派更伤，宁缺勿错）。
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, X } from "lucide-react";
import { ExecutionOverride } from "@/components/agent-execution";
import { reviewPlan, type AgentExecution } from "@/lib/agent-execution";
import { useT } from "@/i18n";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { isTouch } from "@/lib/platform";
import { continueFromReview } from "@/features/items/actions";
import { reviewContinueProject, type ReviewContinueItem } from "@/lib/review-continue";

// 指示历史展示（原 ReviewDirectives/reviewDirectivesOf，2026-11-19
// collector_5e7527bc）2026-11-21 collector_a942a131 起并入 ai-note-block 的
// 轮次时间线（AiNoteTimeline：AI 备注 ∪ 指示按时间归并、最新在上）——本
// 文件只留待阅「继续」三件套，数据函数随迁。

/** 待阅继续的提交逻辑（两弹窗共用）：输入 state + 项目推断 + 派发。 */
export function useReviewContinue(
  item: ReviewContinueItem & { tags?: string[] | null },
  onDone?: () => void
) {
  const [next, setNext] = useState("");
  const [quote, setQuote] = useState("");
  const [choice, setChoice] = useState<{ id: string; value: AgentExecution }>();
  const setExecution = (value?: AgentExecution) => setChoice(value && { id: item.id, value });
  const { origin, execution } = useMemo(
    () => reviewPlan(item.metadata, choice?.id === item.id ? choice.value : undefined),
    [item.id, item.metadata, choice],
  );
  const [busy, setBusy] = useState(false);
  const project = useMemo(() => reviewContinueProject(item), [item]);
  // ⚠️ onDone 只在组件**仍挂载**时兑现（2026-11-21 collector_d05e502c 用户
  // 实锤「派发成功的 toast 出来了，我刚打开的弹窗也给我关了」）：
  // continueFromReview 是数秒级异步派发（含瞬态重试退避），且它开头的
  // transact 当场重开条目——条目退出待阅，宿主随数据关预览、本组件卸载；
  // await 回来后再兑现卸载前闭包里的 onDone（= 宿主 setReviewPreviewId
  // (null) 这类共享弹窗 state），关掉的是宿主**此刻**新开的另一个待阅
  // 弹窗。toast 已在 continueFromReview 里发过，卸载后的残余收尾
  // （setBusy/setNext/onDone）全部跳过。effect setup 显式回写 true：
  // StrictMode 双挂载的 cleanup 会把 ref 置 false，不回写则永远卡死 false。
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  // 乐观提交（2026-11-26 collector_1d91b497）：continueFromReview 开头的
  // db.transact 当场把条目重开 + 清待阅态（宿主随之关预览），派发才是数秒级
  // 往返——旧序让发送钮转圈干等、派发成功才清输入/关弹窗。现改为点击当帧
  // 清空 + onDone，派发后台跑；失败由它自己弹带「重试」的 toast（指示已写
  // 进 resumeNote，重试沿用同一份文本，输入框不留残稿也不会丢指令）。
  const submit = () => {
    if (busy) return;
    const text = next.trim();
    if (!text || !project) return;
    setBusy(true);
    setNext("");
    setQuote("");
    setExecution(undefined);
    onDone?.();
    void (async () => {
      try {
        await continueFromReview(item, text, project, execution, quote);
      } finally {
        if (aliveRef.current) setBusy(false);
      }
    })();
  };
  return { next, setNext, quote, setQuote, origin, execution, setExecution, busy, project, submit };
}

/** 待阅「继续」按钮（emerald 绿——进行中徽标
 *  一脉）；空输入禁用（用户要的是「指定下一步行动」，无指示的重开语义
 *  弱、也别让误触派发空任务书）。 */
export function ReviewContinueButton({
  cont,
}: {
  cont: ReturnType<typeof useReviewContinue>;
}) {
  const { t } = useT();
  return (
    <button
      type="button"
      disabled={!cont.next.trim() || cont.busy}
      onClick={() => void cont.submit()}
      className="outline-hidden flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-1.5 text-sm font-medium text-emerald-600 hover:bg-emerald-500/20 disabled:opacity-60 dark:text-emerald-400"
    >
      {cont.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
      {t("actions.reviewContinue.go")}
    </button>
  );
}

/** composer 的受控接口：useReviewContinue 的返回值天然满足；「可选说明」
 *  输入按同形自组（2026-11-22 用户定案「弹窗那边的下一步
 *  指令输入框要学一学待阅弹窗」——一个输入框组件两处复用）。 */
export type ReviewComposerCont = {
  next: string;
  quote?: string;
  setQuote?: (text: string) => void;
  setNext: (v: string) => void;
  origin?: AgentExecution;
  execution?: AgentExecution;
  setExecution: (v?: AgentExecution) => void;
  busy: boolean;
  submit: () => void;
};

/** 「下一步指示」输入行·AI 聊天形态（2026-11-20 collector_8d5fae68 用户
 *  需求「待阅弹窗……最后一行要放下一步指示输入框，其他的都放上边」）：
 *  外框圆角容器 + 无边框 textarea + 框内右下角圆形发送钮（通知「下一步指令」
 *  输入行同款，2026-11-20 collector_24a46ba4「做成常见的 AI 聊天输入框的
 *  形式」——两个下一步指令入口一个交互语言）。分体式 ReviewContinueInput/
 *  ReviewContinueButton 保留给 AI 备注弹窗（那里底栏还有删除/复制一排，
 *  形态不同）。提交/换行语义与分体式完全一致（Enter 换行、⌘/Ctrl+Enter
 *  发送、IME 组合态不提交）。
 *  ⚠️ 发送钮一律随内容亮起、空输入禁用（2026-11-22 collector_f054579b
 *  用户实锤「输入框里什么都没有，那个继续按钮怎么就亮了？还能点击？」——
 *  曾开过 allowEmpty 例外，同款输入框两副面孔被当回归点名，
 *  例外已撤销：AI 聊天形态的发送钮就按 ChatGPT/Claude 的通用语言来，
 *  空输入恒灰不可点）。 */
export function ReviewContinueComposer({
  cont,
  inputRef,
  placeholder,
  submitLabel,
}: {
  cont: ReviewComposerCont;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  /** 发送钮的可见名/无障碍名（缺省「继续」——待阅派发文案）。 */
  submitLabel?: string;
}) {
  const { t } = useT();
  // 单行起步、换行符决定行数（ReviewContinueInput 同款 rows 原生语义）
  const rows = Math.min(7, Math.max(1, cont.next.split("\n").length));
  const label = submitLabel ?? t(cont.quote ? "actions.review.send" : "actions.reviewContinue.go");
  return (
    <div className="@container rounded-xl border border-border p-1.5 transition-colors focus-within:bg-muted/35">
      {cont.quote && (
        <div className="mb-1 flex items-start gap-2 rounded-lg bg-sky-500/10 p-2 text-sm text-foreground/80">
          <span className="line-clamp-2 min-w-0 flex-1 border-l-2 border-sky-500/60 pl-2 [overflow-wrap:anywhere]" title={cont.quote}>{cont.quote}</span>
          <button
            type="button" aria-label={t("actions.review.remove")}
            className="shrink-0 rounded p-0.5 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => {
              cont.setQuote?.("");
              inputRef?.current?.focus({ preventScroll: true });
            }}
          >
            <X className="size-4" />
          </button>
        </div>
      )}
      <textarea
        ref={inputRef}
        rows={rows}
        value={cont.next}
        onChange={(e) => cont.setNext(e.target.value)}
        onKeyDown={(e) => {
          if (!isPrimarySubmit(e)) return;
          // ⌘/Ctrl+Enter 的默认动作是插入换行——空输入/忙时同样吞掉，只是不提交
          e.preventDefault();
          if (!cont.next.trim() || cont.busy) return;
          cont.submit();
        }}
        // 触屏用短文案（2026-11-22 用户定案「下一步指令输入框内的 placeholder，
        // 在移动端不需要那么多」）：一行输入框放不下长句
        placeholder={placeholder ?? t(cont.quote ? "actions.review.comment" : isTouch ? "actions.reviewContinue.hintTouch" : "actions.reviewContinue.hint")}
        className="block max-h-40 w-full resize-none bg-transparent px-1.5 py-1 text-sm outline-none"
      />
      <div className="flex items-center justify-between gap-1">
        <ExecutionOverride origin={cont.origin} value={cont.execution} onChange={cont.setExecution} />
        <button
          type="button"
          disabled={!cont.next.trim() || cont.busy}
          onClick={() => cont.submit()}
          title={label}
          aria-label={label}
          className="outline-hidden flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white transition-colors hover:bg-emerald-600 disabled:bg-muted disabled:text-muted-foreground/60"
        >
          {cont.busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
        </button>
      </div>
    </div>
  );
}

/** 待阅继续的输入行（弹窗统一 placeholder/样式）。
 *  2026-11-02 collector_4cde9f71 用户需求「给 AI 夅注的那个下一步指示，
 *  也要支持换行」：input 换 textarea——Enter 换行、⌘/Ctrl+Enter 触发继续
 *  （多行输入标准映射，2026-10-31 collector_eafba0e7「回车触发继续」在
 *  多行形态下的延续——单行输入直接 ⌘Enter 不比裸 Enter 多费事，但指示
 *  常是多步叙述，换行是刚需）。
 *  2026-11-19 collector_89290436 用户需求「改成单行的，要换行之后再换，
 *  不要一开始就显示成两行」：高度不再走 scrollHeight 自增（height:auto
 *  读值再写回的跨引擎算术在 WebView 系引擎上首帧即算出两行高），交还
 *  rows 原生语义——空输入 rows=1 各引擎一致单行，行数 = 内容换行符数
 *  （按一次 Enter 才多一行），封顶 7 行（max-h-40 内的整行数）后内滚。 */
export function ReviewContinueInput({
  cont,
}: {
  cont: ReturnType<typeof useReviewContinue>;
}) {
  const { t } = useT();
  // 单行起步、换行符决定行数（提交清空自然回单行）；max-h 由样式封顶
  const rows = Math.min(7, Math.max(1, cont.next.split("\n").length));
  return (
    <>
      <textarea
        rows={rows}
        value={cont.next}
        onChange={(e) => cont.setNext(e.target.value)}
        onKeyDown={(e) => {
          // ⌘/Ctrl+Enter 触发继续（Enter 让给换行）——判定收敛 lib/primary-submit
          // 单点（IME 组合态回车是确认候选词不是提交；空输入时 submit 自带守卫
          // 直接 no-op，与按钮 disabled 同口径）
          if (!isPrimarySubmit(e)) return;
          e.preventDefault();
          void cont.submit();
        }}
        placeholder={t(isTouch ? "actions.reviewContinue.hintTouch" : "actions.reviewContinue.hint")}
        // block：textarea 默认 inline-block 会在包裹行盒底部留基线空隙（约
        // 6px），外层 flex items-end 对齐的是被撑高的包裹 div 底边 → 右侧
        // 「继续」按钮比输入框实际底边肉眼可见地偏下（2026-11-15
        // collector_c3854648）。block 后包裹高度 = 输入框高度，底边齐平。
        className="block max-h-40 w-full shrink-0 resize-none rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring"
      />
      <ExecutionOverride origin={cont.origin} value={cont.execution} onChange={cont.setExecution} />
    </>
  );
}
