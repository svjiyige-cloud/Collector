// ─── diff 对比块（红删绿增，2026-10-07 随语音优化记录引入；2026-10-08 从
//     voice-log-view 抽出共用——卡片「AI 整理」徽标的即时 diff 弹窗同款）───
import { cn } from "@unified-service/ui/lib/utils";
import { diffHasChange, diffText } from "@/lib/diff";

/** 对比段（diff 红绿）：from → to，无实质差异时纯文本渲染。 */
export function DiffBlock({ from, to }: { from: string; to: string }) {
  const ops = diffText(from, to);
  if (!diffHasChange(ops))
    return (
      <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
        {to}
      </pre>
    );
  return (
    <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-4">
      {ops.map((o, i) => (
        <span
          key={i}
          className={cn(
            o.t === "same" && "text-muted-foreground",
            o.t === "del" && "rounded-sm bg-red-500/15 text-red-700 line-through decoration-red-700/50 dark:text-red-400 dark:decoration-red-400/50",
            o.t === "ins" && "rounded-sm bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
          )}
        >
          {o.s}
        </span>
      ))}
    </pre>
  );
}
