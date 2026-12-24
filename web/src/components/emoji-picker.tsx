import { useT } from "@/i18n";
// ─── 移动端快捷栏的表情面板（2026-10-21 collector_873cab5b）───
// 微信/淘宝/闲鱼聊天场景的高频 emoji 静态表——自定常量网格，不做搜索/
// 分类（一屏滚动网格即够）；零新依赖（不引 emoji-mart 类库，emoji 就是
// 字符串）。点选 = onPick 回调，由 quick-toolbar 经 tr.insertText 纯文本
// 插入（emoji 无 markdown 解析风险，# 按钮同款链）；面板不关可连点，
// 再点工具栏「表情」按钮收起（选图网格同款交互，不做点外部收起）。
// ⚠️ 按钮 onPointerDown preventDefault：不抢编辑器焦点（IME 不收——
// chip 按钮同款纪律，非手势链内的 focus 拉不回键盘）；按钮显式高度——
// 触屏 WebView 的 grid 行高对「高由宽派生」的策略不可靠（OverlayImage
// Picker 的实锤教训，这里内容是文本但同样给死高度防歧义）。
// data-no-shrink：quick-sheet 浮层形态的空白点击分层收缩排除本面板
//（点到格子间的 gap 不该当「点空白」收面板）。

/** 高频 emoji（聊天场景人工挑选，按使用频率粗排，非字典序）。 */
const EMOJIS = [
  "😂", "🤣", "😄", "😆", "😅", "🥹", "😊", "🙂",
  "😉", "😍", "🥰", "😘", "😜", "🤪", "🤔", "🤨",
  "😏", "😒", "🙄", "😬", "🥺", "😢", "😭", "😤",
  "😖", "😫", "🥱", "😴", "🤤", "😵", "🤯", "🥳",
  "😎", "🤠", "🥵", "🥶", "😷", "🤒", "🙈", "💀",
  "👍", "👎", "👌", "✌️", "🤝", "🙏", "💪", "👏",
  "❤️", "💔", "💕", "💯", "🔥", "🌹", "🎁", "🎉",
];

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useT();
  return (
    <div
      data-no-shrink
      className="grid max-h-44 grid-cols-8 gap-0.5 overflow-y-auto rounded-lg border border-input p-1"
    >
      {EMOJIS.map((e) => (
        <button
          key={e}
          type="button"
          aria-label={t("ui.emoji", { emoji: e })}
          onPointerDown={(ev) => ev.preventDefault()}
          onClick={() => onPick(e)}
          className="flex h-9 items-center justify-center rounded-md text-2xl leading-none [@media(hover:hover)]:hover:bg-muted"
        >
          {e}
        </button>
      ))}
    </div>
  );
}
