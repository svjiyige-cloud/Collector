import { useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import { Inbox } from "lucide-react";
import { activePushSuggestOf, applyPushPick, suggestPushes } from "@/lib/push-deco";
import { useT } from "@/i18n";

/** 最多展示候选数（超出 +N，CatSuggestBar/MentionSuggestBar 同款）。 */
const MAX = 6;

/**
 * 输入框下方 `》频道` 联想行（2026-11-20 collector_96d69c12 续做「quick 窗
 * 输入 》 没有提示也不高亮」）：光标紧跟 `》`/`>`+前缀（含刚敲 `》`）时按
 * 前缀过滤可推频道名单列候选 chip——点击补全（`》前缀` → `》完整名␣`）。
 * 唤起/收口在 lib/push-deco 的 plugin state（纯打字才唤起、回填不弹，
 * CatSuggestBar 同族）；⚠️ chip 必须 `onPointerDown preventDefault`（IME
 * 纪律，同家族）：编辑器焦点保持、软键盘不收。无候选不渲染（高度自适应
 * 自然收放）。名单由调用方注入（主窗 = pushableProjectNames()；quick 窗
 * = readPushMirror()——独立 JS 上下文读跨窗镜像）。
 * 唯一命中时尾注「Tab 补全」（2026-11-21 collector_24b910a6 用户需求
 * 「匹配到唯一的 thesaui，按下 tab 直接补全……提示那边也要说明一下」）——
 * QuickPushSuggest 的 Tab 键处理同口径（多候选不劫持 Tab，提示也不出现，
 * 两层零漂移）。
 */
export function PushSuggestBar({ editor, names }: { editor: Editor | null; names: string[] }) {
  const { t } = useT();
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && e.view ? activePushSuggestOf(e.state) : null),
  });
  if (!active || !names.length) return null;
  const all = suggestPushes(active.text, names);
  if (!all.length) return null;
  const list = all.slice(0, MAX);
  const rest = all.length - list.length;
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 text-[11px] leading-4 text-muted-foreground">
      {list.map((n) => (
        <button
          key={n}
          type="button"
          aria-label={"》" + n}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => editor && applyPushPick(editor, n)}
          className="flex shrink-0 items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-foreground transition-colors hover:bg-muted active:bg-muted"
        >
          <Inbox className="size-3 shrink-0 text-primary" />
          <span>{n}</span>
        </button>
      ))}
      {rest > 0 && <span className="px-1 opacity-60">+{rest}</span>}
      {all.length === 1 && <span className="px-1 opacity-60">{t("ed.hint.tabComplete")}</span>}
    </div>
  );
}
