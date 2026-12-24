// ─── 语音条目就地编辑框（2026-10-08 用户定案「直接在 diff 视图里进行
//     编辑，不要关掉弹窗 / 不要再弹 sheet」）───
// 两处共用：卡片「AI 整理」徽标弹窗（voice-fix-badge）与语音优化记录的
// 「条目现状」段（voice-log-view）。textarea 预填当前内容，挂载即聚焦拉
// 软键盘（点击手势激活窗内的 mount-effect focus 可拉 IME——category-sheet
// /QuickSheet 改名同款实证）；保存只送 body（服务端 update 是字段级 SET，
// 不碰 title/tags/状态字段——「编辑保存只送内容字段」原则）。
import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@unified-service/ui/lib/utils";
import { db } from "@/lib/realtime";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { isPrimarySubmit } from "@/lib/primary-submit";
import { useT } from "@/i18n";

const BTN =
  "flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[11px] transition-colors disabled:opacity-40";

export function InlineEditBody({
  itemId,
  initial,
  baseMeta,
  onDone,
}: {
  itemId: string;
  /** 编辑起点文本（条目当前 body）。 */
  initial: string;
  /** 条目现有 metadata（必传——前端 transact 的 metadata 是整字段覆盖，
   *  保存需在完整基线上 merge；undefined 时仅内容字段不带 metadata）。 */
  baseMeta?: Record<string, unknown> | null;
  /** 收口回调（saved=true 已保存，next=新文本；false=取消）。 */
  onDone: (saved: boolean, next: string) => void;
}) {
  const { t } = useT();
  const [val, setVal] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // 挂载即聚焦 + 光标置尾（软键盘跟起）
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(initial.length, initial.length);
  }, [initial.length]);
  // 保存（按钮与 ⌘/Ctrl+Enter 共用）：完整 metadata 基线上打 voiceEdited
  const save = () => {
    if (!val.trim() || val === initial) return; // 与按钮 disabled 同口径
    // 手动编辑打标（2026-10-31 collector_89ac2640 铅笔显式标记制）：本
    // 组件就是「手动编辑语音条目」的语义场景（diff 弹窗就地改），保存
    // 在完整 metadata 基线上带 voiceEdited；无基线（调用方未传）维持
    // 只送 body 的旧行为（不打标）
    const meta = baseMeta
      ? { ...baseMeta, voiceEdited: { at: Date.now() } }
      : undefined;
    void db.transact(
      db.tx.items[itemId].update({ body: val, ...(meta && { metadata: meta }) })
    )
      .then(() => {
        toast.success(t("misc.saved"), { duration: 1600 });
        onDone(true, val);
      })
      .catch(() => toast.error(t("misc.saveFail")));
  };
  return (
    <div
      className="space-y-1.5"
      // 阻断 React portal 的组件树冒泡（编辑框可能渲染在卡片树的 Dialog
      // 里——textarea/按钮的点击冒到卡片 onClick 会误开编辑 sheet）
      onClick={(e) => e.stopPropagation()}
    >
      <textarea
        {...NO_IME_SUGGEST}
        ref={ref}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          // ⌘/Ctrl+Enter 保存（2026-11-07 collector_4bb3cc56「command+enter
          // 直接触发主动作」）：多行编辑 Enter 是换行，主动作走组合键
          if (!isPrimarySubmit(e)) return;
          e.preventDefault();
          save();
        }}
        rows={Math.min(16, Math.max(4, val.split("\n").length + 1))}
        className="w-full resize-none rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4 text-foreground outline-none focus:ring-1 focus:ring-ring"
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => onDone(false, val)}
          className={cn(BTN, "text-muted-foreground hover:text-foreground")}
        >
          <X className="size-3" />
          {t("common.cancel")}
        </button>
        <button
          type="button"
          disabled={!val.trim() || val === initial}
          onClick={save}
          className={cn(BTN, "border-primary/30 text-primary hover:text-primary")}
        >
          <Check className="size-3" />
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}
