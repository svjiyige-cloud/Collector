/**
 * 编辑器代码块高亮（2026-09-29 用户需求「编辑器内咋没有代码高亮」）——
 * @tiptap/extension-code-block-lowlight + lowlight（common 语言集）。
 * 三编辑器（md-editor / quick-sheet / quick-capture）共用一个扩展实例，
 * 位于 TipTap lazy chunk（主包不受影响）。
 *
 * token 配色：lowlight 输出 hljs-* class，色板在 index.css（与卡片 prism
 * token 同一克制三色）。
 */
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight(common);
// curl 不在 common 语言集（highlight.js 没有独立 curl grammar）——shell 命令
// 语义，注册为 bash 别名（bash 定义自带 sh/zsh 别名；2026-10-04 用户实锤
// 「```curl 代码块无高亮」，未注册语言会落到 highlightAuto 猜测不可靠）
lowlight.registerAlias("bash", "curl");

/** 配置好的 codeBlock 扩展——替换 StarterKit 内置（codeBlock: false）。 */
export const CodeHighlight = CodeBlockLowlight.configure({ lowlight });
