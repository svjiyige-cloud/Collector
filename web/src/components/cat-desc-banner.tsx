import { ModelChoices } from "@/components/model-choices";
// ─── 分类页描述块（2026-10-06 jev 自学习，用户定案「放到具体的分类页最开
//     头，可以编辑」）───
// 描述 = AI 归类的判断依据（classify 时随词表发给 jev 的 criteria）。展示在
// 分类视图提示条之下、瀑布流之前；点击即进编辑（保存 = manual 落库，自动
// 学习不再覆盖）。
// ✨ = 学习配置弹窗（2026-10-06 用户需求「点 ✨ 弹窗展示系统提示词和模型、
// 都要能改」+「学的条数也要能自定义」）：模型 / 每分类样本条数 / 系统提示
// 词三项可改（settings learnModel/learnSamples/learnPrompt 云端同步），确认
// 后才触发本轮重学。
// meta 行带学习信息：样本数 + 模型处理耗时（用户要求「带上模型的处理时间」）。
// 📜 History 按钮（2026-10-06 用户需求「再加一个图标按钮，点击可显示当前描述
// 输出的原始过程」）：弹窗列出该分类参与的学习轮次（LearnLogList 过滤形态，
// 默认展开最新一条）——与设置里的「学习记录」同源同渲染。
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, History, Pencil, RotateCcw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import {
  fetchLearnModels,
  forceLearnDesc,
  readLearnPrompt,
  runCrossCheck,
  LEARN_CHECK_CONF_DEFAULT,
  LEARN_CHECK_N_DEFAULT,
  LEARN_GAP_DEFAULT,
  LEARN_MIN_DEFAULT,
  LEARN_MODEL_DEFAULT,
  LEARN_MODELS,
  LEARN_PROMPT_DEFAULT,
  LEARN_SAMPLE_OPTIONS,
  LEARN_SAMPLES_DEFAULT,
  type CatDesc,
} from "@/lib/cat-learn";
import { useSetting } from "@/lib/settings";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { currentLocale, useT } from "@/i18n";
import { formatWhen } from "@/lib/when-parse";
import { LearnLogList } from "@/features/settings/learn-log";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";

const fmtSec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** 上次学习时间（2026-10-09 用户需求「描述框左下加时间」）：今天只显时刻、
 *  今年「M月D日 时刻」、跨年带年份——手动编辑保留原值（编辑不改写学习时刻）。
 *  locale 化（2026-10-25）：复用 when-parse 的 formatWhen（time.* 词典，
 *  en 走 Intl 短月名）。 */
const fmtLearnAt = (ms: number) => formatWhen(ms, new Date(), currentLocale());

export function CatDescBanner({
  cat,
  desc,
  onChange,
}: {
  cat: string;
  desc: CatDesc | undefined;
  onChange: (updater: (prev: Record<string, CatDesc>) => Record<string, CatDesc>) => void;
}) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(desc?.text ?? "");
  const [cfgOpen, setCfgOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [learning, setLearning] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const descPRef = useRef<HTMLParagraphElement>(null);
  /** 进编辑时锁展示态描述高度为 textarea 下限（2026-10-06 用户定案「编辑
   * 不要改变高度」）——固定 rows=3 会把一行描述撑出三行的高度跳变 */
  const editMinHRef = useRef(0);

  // 视图切换到别的分类时重置草稿（desc 云端更新不动草稿——正在编辑不能被洗）
  useEffect(() => {
    setEditing(false);
    setText(desc?.text ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat]);

  // textarea 自适应内容行数（超出下限才长高——编辑中增行自然撑开）
  useEffect(() => {
    const ta = taRef.current;
    if (!ta || !editing) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, text]);

  const startEdit = () => {
    editMinHRef.current = descPRef.current?.offsetHeight ?? 0;
    setText(desc?.text ?? "");
    setEditing(true);
    // 等 textarea 挂载后聚焦（移动端点开即拉键盘——点按手势链内）
    requestAnimationFrame(() => taRef.current?.focus());
  };

  const save = () => {
    const trimmed = text.trim().slice(0, 200);
    onChange((prev) => ({
      ...prev,
      [cat]: {
        text: trimmed,
        manual: true,
        samples: prev[cat]?.samples ?? 0,
        ms: prev[cat]?.ms,
        at: prev[cat]?.at,
      },
    }));
    setEditing(false);
    toast.success(t("catdesc.savedManual"));
  };

  if (editing) {
    return (
      <div className="mb-4 flex flex-col gap-1.5 rounded-lg border border-input bg-muted/30 p-3">
        <textarea
          {...NO_IME_SUGGEST}
          ref={taRef}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 200))}
          onKeyDown={(e) => {
            // ⌘/Ctrl+Enter 保存（2026-11-07 collector_4bb3cc56「command+enter
            // 直接触发主动作」）：描述可多行，Enter 换行、主动作走组合键
            if (!isPrimarySubmit(e)) return;
            e.preventDefault();
            save();
          }}
          placeholder={t("catdesc.placeholder")}
          rows={2}
          style={{ minHeight: editMinHRef.current || undefined }}
          className="w-full resize-none overflow-hidden bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60"
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">{text.length}/200</span>
          <div className="flex gap-1">
            <button
              type="button"
              aria-label={t("common.cancel")}
              onClick={() => setEditing(false)}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t("common.save")}
              onClick={save}
              className="rounded-md p-1.5 text-primary transition-colors hover:bg-muted"
            >
              <Check className="size-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group/desc mb-4 flex flex-col gap-1 rounded-lg border border-input/60 bg-muted/20 px-3 py-2">
      {desc?.text ? (
        <>
          {/* 点描述文本本身直接进编辑（2026-10-06 用户定案）——不必瞄准右下
              的铅笔；右下按钮行不在 p 内，无冒泡重复触发 */}
          <p
            ref={descPRef}
            onClick={startEdit}
            className="cursor-text text-sm leading-relaxed text-muted-foreground transition-colors hover:text-foreground"
          >
            {desc.text}
          </p>
          {/* 操作按钮沉底与 meta 信息同行（2026-10-06 用户定案「放右下，
              和左边信息同一行」）：窄屏不再挤压左侧描述文字 */}
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-2 truncate text-[11px] text-muted-foreground/70">
              {desc.manual ? t("catdesc.manual") : t("catdesc.aiLearned", { n: desc.samples })}
              {desc.ms ? ` · ${fmtSec(desc.ms)}` : ""}
              {desc.at ? t("catdesc.lastLearned", { t: fmtLearnAt(desc.at) }) : ""}
            </p>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                aria-label={t("catdesc.editAria")}
                onClick={startEdit}
                className="rounded-md p-1.5 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
              >
                <Pencil className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("catdesc.viewLogAria")}
                title={t("catdesc.viewLogTitle")}
                // 弹窗单显：开学习记录时若配置弹窗还开着先收掉
                onClick={() => {
                  setCfgOpen(false);
                  setLogOpen(true);
                }}
                className="rounded-md p-1.5 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
              >
                <History className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("catdesc.relearnAria")}
                title={t("catdesc.relearnTitle")}
                onClick={() => {
                  setLogOpen(false);
                  setCfgOpen(true);
                }}
                className="rounded-md p-1.5 text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
              >
                <Sparkles className="size-3.5" />
              </button>
            </div>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={startEdit}
          className="text-left text-sm text-muted-foreground/70 transition-colors hover:text-foreground"
        >
          {t("catdesc.addHint")}
        </button>
      )}
      <LearnConfigDialog
        cat={cat}
        open={cfgOpen}
        onClose={() => setCfgOpen(false)}
        onStarted={() => setLearning(true)}
        onDone={() => setLearning(false)}
        learning={learning}
      />
      {/* 学习记录弹窗（2026-10-06 用户需求）：该分类参与的学习轮次，默认展开
          最新一条 = 当前描述的原始过程 */}
      <Dialog open={logOpen} onOpenChange={(o) => !o && setLogOpen(false)}>
        <DialogContent finalFocus={false} className="flex max-h-[80vh] flex-col gap-3 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("catdesc.logTitle", { cat })}</DialogTitle>
            <DialogDescription>
              {t("catdesc.logDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-[16vh] flex-col">
            <LearnLogList filterCat={cat} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** ✨ 学习配置弹窗：模型 / 每分类样本条数 / 系统提示词——三项实时保存
 * （useSetting 云端同步），「开始学习」触发本轮重学。 */
function LearnConfigDialog({
  cat,
  open,
  onClose,
  learning,
  onStarted,
  onDone,
}: {
  cat: string;
  open: boolean;
  onClose: () => void;
  learning: boolean;
  onStarted: () => void;
  onDone: () => void;
}) {
  const { t } = useT();
  const [model, setModel] = useSetting<string>("learnModel", LEARN_MODEL_DEFAULT);
  const [samples, setSamples] = useSetting<number>("learnSamples", LEARN_SAMPLES_DEFAULT);
  const [, setPrompt] = useSetting<string>("learnPrompt", LEARN_PROMPT_DEFAULT);
  // 可调阈值（2026-10-06 用户需求「阈值数据都要能随时调整」）
  const [min, setMin] = useSetting<number>("learnMin", LEARN_MIN_DEFAULT);
  const [gap, setGap] = useSetting<number>("learnGap", LEARN_GAP_DEFAULT);
  const [checkN, setCheckN] = useSetting<number>("learnCheckN", LEARN_CHECK_N_DEFAULT);
  const [checkConf, setCheckConf] = useSetting<number>("learnCheckConf", LEARN_CHECK_CONF_DEFAULT * 100);
  const [checking, setChecking] = useState(false);
  const [draft, setDraft] = useState(LEARN_PROMPT_DEFAULT);
  // 模型列表动态拉取（每周更新，2026-10-06 用户需求）：glm/deepseek 前沿
  // +flash 跟随 OpenRouter 上新；失败回落静态
  const [models, setModels] = useState<Array<[string, string, number?, number?]>>(LEARN_MODELS);
  const promptTaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) void fetchLearnModels().then(setModels);
  }, [open]);
  useEffect(() => {
    // 展示**当前生效**提示词：自定义值优先，空/未配置回落默认全文（用户
    // 定案「要展示默认的」——勿让空镜像洗成空白）
    if (open) setDraft(readLearnPrompt());
  }, [open]);
  // 提示词 textarea 自适应长高（2026-10-06 用户定案「滚动条只允许一个，
  // 放最外边」）——textarea 不内滚，长文自然撑开由外层滚动区接管
  useEffect(() => {
    const ta = promptTaRef.current;
    if (!ta || !open) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft]);

  const start = () => {
    // 只在用户真改过提示词时才写云端——否则默认措辞会被固化成快照，
    // 之后改默认提示词（如删「什么不该进」）用户端就不跟随了
    if (draft.trim() !== readLearnPrompt().trim()) {
      setPrompt(draft.trim().length >= 8 ? draft.slice(0, 2000) : "");
    }
    onClose();
    onStarted();
    forceLearnDesc(cat)
      .then((ok) =>
        ok ? toast.success(t("catdesc.relearnOk")) : toast.error(t("catdesc.relearnFail"))
      )
      .finally(onDone);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent finalFocus={false} className="flex max-h-[85vh] flex-col gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("catdesc.settingsTitle")}</DialogTitle>
          <DialogDescription>
            {t("catdesc.settingsDesc", { cat })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t("catdesc.model")}</span>
            {/* chips 自然换行展开不内滚（2026-10-06 用户定案「滚动条只留最
                外层一个」） */}
            <ModelChoices models={models} value={model} onChange={setModel} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t("catdesc.sampleLimit")}</span>
            <div className="flex flex-wrap gap-1.5">
              {LEARN_SAMPLE_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSamples(n)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs transition-colors",
                    samples === n
                      ? "border-primary bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t("catdesc.nItems", { n })}
                </button>
              ))}
            </div>
          </div>
          {/* 可调阈值（2026-10-06 用户需求）：默认收起，点开随时调——原生
              三角太尖，换圆润 Chevron 图标（展开旋转 180°） */}
          <details className="group/th rounded-lg border border-border/60 px-2.5 py-2">
            <summary className="flex cursor-pointer list-none select-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-3.5 text-muted-foreground transition-transform duration-200 group-open/th:rotate-180" />
              {t("catdesc.threshold")}
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
              {(
                [
                  ["catdesc.paramMin", min, setMin, 1, 10, "catdesc.paramMinHint"],
                  ["catdesc.paramGap", gap, setGap, 2, 30, "catdesc.paramGapHint"],
                  ["catdesc.paramCheckN", checkN, setCheckN, 5, 100, "catdesc.paramCheckNHint"],
                  ["catdesc.paramConf", checkConf, setCheckConf, 50, 100, "catdesc.paramConfHint"],
                ] as Array<[string, number, (v: number) => void, number, number, string]>
              ).map(([labelKey, val, set, lo, hi, hintKey]) => (
                <label key={labelKey} className="flex flex-col gap-0.5">
                  <span className="text-xs text-muted-foreground" title={t(hintKey)}>
                    {t(labelKey)}
                  </span>
                  <input
                    type="number"
                    min={lo}
                    max={hi}
                    value={val}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) set(Math.min(hi, Math.max(lo, Math.round(n))));
                    }}
                    className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs tabular-nums outline-none focus-visible:border-ring"
                  />
                </label>
              ))}
            </div>
          </details>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t("catdesc.prompt")}</span>
              <button
                type="button"
                onClick={() => setDraft(LEARN_PROMPT_DEFAULT)}
                className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <RotateCcw className="size-3" /> {t("catdesc.resetPrompt")}
              </button>
            </div>
            <textarea
              {...NO_IME_SUGGEST}
              ref={promptTaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 2000))}
              rows={7}
              className="w-full resize-none overflow-hidden rounded-lg border border-input bg-transparent px-3 py-2 text-xs leading-relaxed outline-none placeholder:text-muted-foreground/60 focus-visible:border-ring"
            />
            <span className="text-right text-[11px] text-muted-foreground">
              {draft.length}/2000
            </span>
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={checking}
            onClick={() => {
              setChecking(true);
              runCrossCheck(cat)
                .then((ok) =>
                  ok
                    ? toast.success(t("catdesc.checkDone"), {
                        duration: 5000,
                      })
                    : toast.error(t("catdesc.checkFail"))
                )
                .finally(() => setChecking(false));
            }}
            className="flex-1 rounded-lg"
          >
            {checking ? t("catdesc.checking") : t("catdesc.checkBtn")}
          </Button>
          <Button type="button" onClick={start} disabled={learning} className="flex-1 rounded-lg">
            <Sparkles className="size-4" />
            {learning ? t("catdesc.learning") : t("catdesc.learnBtn")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
