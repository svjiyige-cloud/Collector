// ─── 快录触发词设置（2026-10-29 collector_90311304 用户需求「要在设置中
//     能看到并实时调整」）——`/分类` 快录语法的触发词配置面：问号+触发词
//     组合开关（2026-10-30 collector_71aa62b0 定案：裸问号不触发）、系统
//     分类触发词（内置中英双语 + 自定义）、联网参数词。词表存云端偏好
//     catTriggers（useSetting 镜像直读 = 保存/装饰路径即时生效，纯函数
//     cat-triggers 单点消费）。───
import { useState } from "react";
import { HelpCircle, RotateCcw, X } from "lucide-react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import {
  AUTO_TRIGGER_CATS,
  DEFAULT_ASK_WORDS,
  DEFAULT_AUTO_WORDS,
  DEFAULT_EXPLORE_WORDS,
  DEFAULT_TRIGGER_WORDS,
  TRIGGER_CATS,
  type CatTriggersConf,
} from "@/lib/cat-triggers";
import { systemCatLabel, TODO_CAT } from "@/lib/cats";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { Label } from "@unified-service/ui/components/label";
import { SettingCheck } from "./SettingCheck";

/** useSetting 的引用稳定 fallback（对象字面量每渲染新引用会干扰值比较）。 */
const EMPTY: CatTriggersConf = {};

/** 单行词表编辑器（chips + 添加框 + 恢复默认）：
 *  words = 当前**生效**词表（自定义存在则已是替换后的）；onPick(list|null)
 *  —— null = 删键回内置默认；custom = 该行有自定义（显示恢复按钮）。 */
function WordChips({
  words,
  custom,
  onPick,
  placeholder,
  resetTitle,
  slash = true,
  allowEmpty = false,
}: {
  words: string[];
  custom: boolean;
  onPick: (list: string[] | null) => void;
  placeholder: string;
  resetTitle: string;
  /** 触发词 chip 带 `/` 前缀展示；联网参数词是后随词不带（`/疑问 联网`）。 */
  slash?: boolean;
  /** 删空 = 写空数组（显式停用）而非删键回默认——自动归类词内置默认常只有
   *  一个词（探索「探一下」），删掉它必须是停用，回默认会原地弹回。 */
  allowEmpty?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const w = draft.trim().toLowerCase().slice(0, 24);
    setDraft("");
    if (!w || words.includes(w) || words.length >= 8) return;
    onPick([...words, w]);
  };
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {words.map((w) => (
        <span
          key={w}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pl-2.5 pr-1 text-xs"
        >
          <span className="truncate font-mono">{slash ? `/${w}` : w}</span>
          <button
            type="button"
            aria-label={`remove ${w}`}
            className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={() => {
              const next = words.filter((x) => x !== w);
              // 删空 = 回内置默认（词表永远非空，永远可触发）；
              // allowEmpty 时删空 = 停用（写 []，不弹回默认）
              onPick(next.length ? next : allowEmpty ? [] : null);
            }}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        {...NO_IME_SUGGEST}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder={placeholder}
        className="w-28 shrink-0 rounded-full border border-dashed border-border bg-transparent px-2.5 py-1 text-xs outline-none placeholder:text-muted-foreground/60 focus:border-solid focus:ring-1 focus:ring-ring"
      />
      {custom && (
        <button
          type="button"
          title={resetTitle}
          aria-label={resetTitle}
          className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          onClick={() => onPick(null)}
        >
          <RotateCcw className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** 设置面板：快录触发词（云端偏好 catTriggers）。语义 = 「给出即替换该分类
 *  内置词表」（cat-triggers 的 cleanWords/readConf 单点），改完即生效——
 *  parseInput/装饰层每次调用直读镜像，无需重启。 */
export function TriggerWordsSetting() {
  const [conf, setConf] = useSetting<CatTriggersConf>("catTriggers", EMPTY);
  const { t } = useT();
  const words = conf.words ?? {};
  const setWords = (cat: string, list: string[] | null) =>
    setConf((prev) => {
      const w = { ...(prev.words ?? {}) };
      if (list == null) delete w[cat];
      else w[cat] = list;
      return { ...prev, words: w };
    });
  const setAuto = (cat: string, list: string[] | null) =>
    setConf((prev) => {
      const w = { ...(prev.autoWords ?? {}) };
      if (list == null) delete w[cat];
      else w[cat] = list;
      return { ...prev, autoWords: w };
    });
  return (
    <div id="set-catTriggers" className="flex flex-col gap-2">
      <Label>{t("settings.triggers.label")}</Label>
      <p className="text-sm text-muted-foreground">{t("settings.triggers.desc")}</p>
      <SettingCheck checked={conf.qmark !== false} onChange={(on) => setConf((p) => ({ ...p, qmark: on }))}>
        {t("settings.triggers.qmark")}
      </SettingCheck>
      <div className="mt-1 flex flex-col gap-3">
        <span className="text-sm text-muted-foreground">{t("settings.triggers.words")}</span>
        {TRIGGER_CATS.map((cat) => {
          const custom = words[cat] != null;
          const eff = custom ? words[cat]! : (DEFAULT_TRIGGER_WORDS[cat] ?? []);
          return (
            <div key={cat} className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5">
                {cat === TODO_CAT && (
                  <HelpCircle
                    className="size-3 shrink-0 text-muted-foreground/70"
                    aria-label={t("settings.triggers.todoHint")}
                  />
                )}
                <span className="text-xs text-muted-foreground">
                  {systemCatLabel(t, cat)}
                </span>
              </div>
              <WordChips
                words={eff}
                custom={custom}
                onPick={(list) => setWords(cat, list)}
                placeholder={t("settings.triggers.addPh")}
                resetTitle={t("settings.triggers.reset")}
              />
            </div>
          );
        })}
        {/* 自动归类词（2026-11-04 collector_3d4d59f8「"探一下" 自动归为探索，
            可在设置中设置触发分类关键词」）：裸词触发（无 `/`），正文出现即
            归类并剥除；删空 = 停用（不弹回默认），恢复默认走旋转按钮 */}
        <div className="mt-1 flex flex-col gap-0.5">
          <span className="text-sm text-muted-foreground">{t("settings.triggers.auto")}</span>
        </div>
        {AUTO_TRIGGER_CATS.map((cat) => {
          const auto = conf.autoWords ?? {};
          const custom = auto[cat] != null;
          const eff = custom ? auto[cat]! : (DEFAULT_AUTO_WORDS[cat] ?? []);
          return (
            <div key={cat} className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">{systemCatLabel(t, cat)}</span>
              <WordChips
                words={eff}
                custom={custom}
                allowEmpty
                slash={false}
                onPick={(list) => setAuto(cat, list)}
                placeholder={t("settings.triggers.addPh")}
                resetTitle={t("settings.triggers.reset")}
              />
            </div>
          );
        })}
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("settings.triggers.ask")}</span>
          <WordChips
            words={conf.askWords ?? DEFAULT_ASK_WORDS}
            custom={conf.askWords != null}
            slash={false}
            onPick={(list) =>
              setConf((p) => {
                const next = { ...p };
                if (list == null) delete next.askWords;
                else next.askWords = list;
                return next;
              })
            }
            placeholder={t("settings.triggers.addPh")}
            resetTitle={t("settings.triggers.reset")}
          />
        </div>
        {/* 立即探索参数词（2026-11-02 collector_269f99a5「`/探索 现在` 也要能
            打开开关」）：词表可调，语义同联网参数词 */}
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("settings.triggers.explore")}</span>
          <WordChips
            words={conf.exploreWords ?? DEFAULT_EXPLORE_WORDS}
            custom={conf.exploreWords != null}
            slash={false}
            onPick={(list) =>
              setConf((p) => {
                const next = { ...p };
                if (list == null) delete next.exploreWords;
                else next.exploreWords = list;
                return next;
              })
            }
            placeholder={t("settings.triggers.addPh")}
            resetTitle={t("settings.triggers.reset")}
          />
        </div>
      </div>
    </div>
  );
}
