// ─── ⌘/Ctrl+Enter 主动作键（多行输入标准映射，2026-11-07 collector_4bb3cc56
//    「command + enter 可以直接触发主动作」）───
// 适用：多行 textarea/MdEditor 里 Enter 已让给换行、主动作（发送/保存/确认）
// 需要显式组合键的输入面板。单行 input 用 `e.key === "Enter"` 判定的天然
// 涵盖组合键（key 属性不受修饰键影响），无需本判定。
// mac 主键 ⌘Enter（mod），Windows/Linux 主键 Ctrl+Enter；实现双收
// （metaKey || ctrlKey）——mac 的 Ctrl+Enter 无原生语义、Windows 的
// Win+Enter 难按，双收最省心（ask-panel 2026-10-24 / review-continue
// 2026-11-02 起的内联实现同口径，收敛为单点，勿再各写一份）。
// ⚠️ IME 组合门：中文输入组合期的回车是确认候选词，绝不能当提交——取
// e.nativeEvent.isComposing（React 合成事件自身的 isComposing 在部分内核
// 不透传，原生事件才可靠）。

import type { KeyboardEvent } from "react";

/** 是否「主动作键」（⌘/Ctrl+Enter）。命中后调用方自行 preventDefault 并触发
 *  主动作；守卫（禁用态/空输入 no-op）与按钮 disabled 同口径由调用方负责。 */
export function isPrimarySubmit(e: KeyboardEvent<HTMLElement>): boolean {
  return (
    e.key === "Enter" &&
    (e.metaKey || e.ctrlKey) &&
    !e.nativeEvent.isComposing
  );
}

/** 主动作键的平台串（serializeKey 形态，如 "mod+Enter"）——Kbd 键位标注用
 *  （prettyKey(this) → "⌘⏎"/"⌃⏎"）；与 ReplySharedButton 的 sendKey 同口径。 */
export const PRIMARY_SUBMIT_KEY: string = /macintosh|mac os x/i.test(
  navigator.userAgent
)
  ? "mod+Enter"
  : "ctrl+Enter";
